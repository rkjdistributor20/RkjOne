import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
 assertActivePosShiftMember: vi.fn(),
 assertCanAccessPosBranch: vi.fn(),
 assertOfficialPosDevice: vi.fn(),
 createAdminClient: vi.fn(),
 getOpenPosBranchShiftId: vi.fn(),
 getCurrentProfile: vi.fn(),
 isFiuuVtNewSaleEnabledForBranch: vi.fn(),
}));

vi.mock('@/lib/auth/session', () => ({
 getCurrentProfile: mocks.getCurrentProfile,
}));
vi.mock('@/lib/pos/access', () => ({
 assertActivePosShiftMember: mocks.assertActivePosShiftMember,
 assertCanAccessPosBranch: mocks.assertCanAccessPosBranch,
 getOpenPosBranchShiftId: mocks.getOpenPosBranchShiftId,
 posAccessErrorStatus: vi.fn(() => 403),
}));
vi.mock('@/lib/pos/device-auth', () => ({
 assertOfficialPosDevice: mocks.assertOfficialPosDevice,
}));
vi.mock('@/lib/pos/fiuu-vt', async () => ({
 ...await import('../../../../../../lib/pos/fiuu-vt'),
}));
vi.mock('@/lib/pos/fiuu-vt-server', async (importOriginal) => ({
 ...await importOriginal<typeof import('@/lib/pos/fiuu-vt-server')>(),
 isFiuuVtNewSaleEnabledForBranch: mocks.isFiuuVtNewSaleEnabledForBranch,
 normalizeFiuuVtBranchCode: vi.fn((value: unknown) => (
  typeof value === 'string' ? value.trim().toUpperCase() : null
 )),
}));
vi.mock('@/lib/security/rate-limit', () => ({
 enforceRateLimit: vi.fn(() => null),
}));
vi.mock('@/lib/supabase/admin', () => ({
 createAdminClient: mocks.createAdminClient,
}));

import { buildFiuuVtCallbackHost } from '../../../../../../lib/pos/fiuu-vt';
import { POST } from './route';

const PAYMENT_ID = '0122709a-a1f6-4c94-a8c7-dda63262a474';
const ATTEMPT_ID = '123e4567-e89b-42d3-a456-426614174000';
const CALLBACK_HOST = buildFiuuVtCallbackHost(ATTEMPT_ID);
const RETRY_ATTEMPT_ID = '223e4567-e89b-42d3-a456-426614174000';
const RETRY_CALLBACK_HOST = buildFiuuVtCallbackHost(RETRY_ATTEMPT_ID);
const ORDER_ID = 'RKJ_0122709AA1F64C94A8C7DDA63262A474';
const PROFILE = {
 id: '123e4567-e89b-42d3-a456-426614174111',
 organization_id: 'org-1',
};

type Row = Record<string, unknown>;
type RpcReply = {
 data: unknown;
 error: { message?: string } | null;
};
type RpcImplementation = (name: string, args: Row) => Promise<RpcReply>;

function payment(overrides: Row = {}): Row {
 return {
  id: PAYMENT_ID,
  organization_id: 'org-1',
  branch_id: 'branch-1',
  shift_id: 'shift-1',
  created_by: PROFILE.id,
  provider: 'fiuu_vt',
  status: 'PENDING',
  amount_rm: 2.5,
  sale_payload: {
   fiuu_branch_code: 'BR001',
   fiuu_device_id: 'device-1',
   fiuu_device_code: 'POS-BR001-TEST',
   fiuu_enrollment_generation: 1,
   branchId: 'branch-1',
   shiftId: 'shift-1',
   payment_method: 'QR',
   cash_amount: 0,
   qr_amount: 2.5,
  },
  provider_order_id: ORDER_ID,
  provider_transaction_id: 'TX-FIUU-1',
  provider_sale_reported_at: new Date().toISOString(),
  fiuu_vt_review_required: false,
  fiuu_vt_cashier_released_at: null,
  ...overrides,
 };
}

function leaseAttempt(
 opType: 'SALE' | 'STATUS' | 'VOID',
 overrides: Row = {},
): Row {
 return {
  id: ATTEMPT_ID,
  callback_host: CALLBACK_HOST,
  expires_at: new Date(Date.now() + 5 * 60_000).toISOString(),
  op_type: opType,
  state: 'LAUNCHED',
  lease_generation: 1,
  lease_expires_at: new Date(Date.now() + 25_000).toISOString(),
  ...overrides,
 };
}

function launchDecision(
 opType: 'SALE' | 'STATUS' | 'VOID',
 overrides: Row = {},
): RpcReply {
 return {
  data: {
   outcome: 'LAUNCH',
   attempt: leaseAttempt(opType, overrides),
   reused: Number(overrides.lease_generation ?? 1) > 1,
   reason: 'NEW_ATTEMPT',
  },
  error: null,
 };
}

function activeDecision(
 opType: 'SALE' | 'STATUS' | 'VOID',
 overrides: Row = {},
): RpcReply {
 return {
  data: {
   outcome: 'ACTIVE',
   active_operation: leaseAttempt(opType, overrides),
   retry_after_ms: 25_000,
   reason: 'LAUNCH_LEASE_ACTIVE',
  },
  error: null,
 };
}

function makeAdmin(
 rpcImplementation: RpcImplementation,
 initialPayment: Row = payment(),
 attempts: { count: number | null; error: object | null } = { count: 0, error: null },
) {
 const rpc = vi.fn(rpcImplementation);
 const query = {
  select: vi.fn(() => query),
  eq: vi.fn(() => query),
  maybeSingle: vi.fn(async () => ({ data: { ...initialPayment }, error: null })),
 };
 const admin = {
  from: vi.fn((table: string) => {
   if (table === 'pos_fiuu_vt_attempts') {
    return { select: vi.fn(() => ({ eq: vi.fn(async () => attempts) })) };
   }
   if (table !== 'pos_online_payments') throw new Error(`Unexpected table ${table}`);
   return query;
  }),
  rpc,
 };
 return { admin, rpc };
}

function request(opType: 'SALE' | 'STATUS' | 'VOID', originalOrderCheck = false, parkUnlaunched = false) {
 return new Request('http://localhost/vt-attempt', {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({
   op_type: opType, original_order_check: originalOrderCheck, park_unlaunched_original: parkUnlaunched,
   ...(opType === 'SALE' ? { fiuu_vt_sale_protocol: 1 } : {}),
  }),
 });
}

async function invoke(opType: 'SALE' | 'STATUS' | 'VOID', originalOrderCheck = false, parkUnlaunched = false) {
 return POST(request(opType, originalOrderCheck, parkUnlaunched), {
  params: Promise.resolve({ paymentId: PAYMENT_ID }),
 });
}

const expiredStatus: RpcReply = {
 data: { outcome: 'RETRY_LIMIT', reason: 'PAYMENT_EXPIRED', retry_after_ms: 30_000 },
 error: null,
};
const missingSale: RpcReply = {
 data: { outcome: 'FORBIDDEN', reason: 'DETACHED_STATUS_WITHOUT_SALE_EVIDENCE' }, error: null,
};
const originalQuarantined: Row = {
 outcome: 'QUARANTINED', payment_id: PAYMENT_ID, payment_status: 'QUARANTINED',
 review_state: 'PROVIDER_ERROR_REVIEW', cashier_lane_released: true,
};
const oldUnlaunched: Row = {
 expires_at: new Date(Date.now() - 30 * 60_000).toISOString(),
 provider_sale_reported_at: null, provider_transaction_id: null, provider_result: null,
};

describe('Fiuu VT launch retry leases', () => {
 afterEach(() => vi.unstubAllEnvs());
 beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv('FIUU_VT_RECOVERY_ENABLED', 'true');
  vi.stubEnv('CRON_SECRET', 'a'.repeat(32));
  mocks.getCurrentProfile.mockResolvedValue(PROFILE);
  mocks.assertOfficialPosDevice.mockResolvedValue({
   id: 'device-1',
   deviceCode: 'POS-BR001-TEST',
   branchCode: 'BR001',
   enrollmentGeneration: 1,
   management: { nativeApp: true, packageName: 'com.rkjone.staff', versionCode: 25,
    reportedAt: new Date().toISOString() },
  });
  mocks.assertCanAccessPosBranch.mockResolvedValue(undefined);
  mocks.assertActivePosShiftMember.mockResolvedValue(undefined);
  mocks.getOpenPosBranchShiftId.mockResolvedValue('shift-1');
  mocks.isFiuuVtNewSaleEnabledForBranch.mockReturnValue(true);
 });

 it.each([undefined, 0, '1'])('rejects stale cached SALE protocol %s before claiming a bank launch', async (protocol) => {
  const { admin, rpc } = makeAdmin(async () => launchDecision('SALE'), payment({
   provider_transaction_id: null, provider_sale_reported_at: null,
  }));
  mocks.createAdminClient.mockReturnValue(admin);
  const response = await POST(new Request('http://localhost/vt-attempt', {
   method: 'POST', body: JSON.stringify({ op_type: 'SALE', fiuu_vt_sale_protocol: protocol }),
  }), { params: Promise.resolve({ paymentId: PAYMENT_ID }) });
  expect(response.status).toBe(409);
  expect(await response.json()).toMatchObject({ mode: 'FIUU_VT_REFRESH_REQUIRED' });
  expect(rpc).not.toHaveBeenCalled();
 });

 it('cannot launch an older unstarted SALE on a branch limited to recovery', async () => {
  const { admin, rpc } = makeAdmin(async () => launchDecision('SALE'), payment({
   provider_transaction_id: null,
   provider_sale_reported_at: null,
  }));
  mocks.createAdminClient.mockReturnValue(admin);
  mocks.isFiuuVtNewSaleEnabledForBranch.mockReturnValue(false);

  const response = await invoke('SALE');

  expect(response.status).toBe(409);
  await expect(response.json()).resolves.toMatchObject({ mode: 'FIUU_VT_BRANCH_NOT_ENABLED' });
  expect(mocks.isFiuuVtNewSaleEnabledForBranch).toHaveBeenCalledWith('BR001');
  expect(rpc).not.toHaveBeenCalled();
 });

 it.each([undefined, { nativeApp: true, packageName: 'com.rkjone.staff', versionCode: 24, reportedAt: new Date().toISOString() },
  { nativeApp: true, packageName: 'com.rkjone.staff', versionCode: 25, reportedAt: '2020-01-01T00:00:00Z' },
 ])('rejects unready SALE telemetry before allocating a launch lease %#', async (management) => {
  const { admin, rpc } = makeAdmin(async () => launchDecision('SALE'), payment({ provider_transaction_id: null, provider_sale_reported_at: null }));
  mocks.createAdminClient.mockReturnValue(admin);
  mocks.assertOfficialPosDevice.mockResolvedValue({ id: 'device-1', deviceCode: 'POS-BR001-TEST', branchCode: 'BR001', enrollmentGeneration: 1, management });
  expect((await invoke('SALE')).status).toBe(409);
  expect(rpc).not.toHaveBeenCalled();
 });

 it.each(['STATUS', 'VOID'] as const)('preserves %s recovery when new SALE runtime and telemetry are unavailable', async (opType) => {
  const { admin, rpc } = makeAdmin(async () => launchDecision(opType));
  mocks.createAdminClient.mockReturnValue(admin);
  mocks.assertOfficialPosDevice.mockResolvedValue({ id: 'device-1', deviceCode: 'POS-BR001-TEST', branchCode: 'BR001', enrollmentGeneration: 1 });
  vi.stubEnv('FIUU_VT_RECOVERY_ENABLED', 'false');
  expect((await invoke(opType)).status).toBe(200);
  expect(rpc).toHaveBeenCalledOnce();
 });

 it.each(['STATUS', 'VOID'] as const)('keeps %s available on a branch limited to recovery', async (opType) => {
  const { admin, rpc } = makeAdmin(async () => launchDecision(opType));
  mocks.createAdminClient.mockReturnValue(admin);
  mocks.isFiuuVtNewSaleEnabledForBranch.mockReturnValue(false);

  const response = await invoke(opType);

  expect(response.status).toBe(200);
  expect(rpc).toHaveBeenCalledWith('claim_pos_fiuu_vt_launch_lease', expect.objectContaining({
   p_op_type: opType,
  }));
  expect(mocks.isFiuuVtNewSaleEnabledForBranch).not.toHaveBeenCalled();
 });

 it('claims the normal shift-bound lease for the current cashier STATUS launch', async () => {
  const { admin, rpc } = makeAdmin(async () => launchDecision('STATUS'));
  mocks.createAdminClient.mockReturnValue(admin);

  const response = await invoke('STATUS');
  const body = await response.json();

  expect(response.status).toBe(200);
  expect(body).toMatchObject({
   attempt: {
    id: ATTEMPT_ID,
    callback_host: CALLBACK_HOST,
    op_type: 'STATUS',
    lease_generation: 1,
   },
   reused: false,
   retry_lease: { generation: 1 },
  });
  expect(rpc).toHaveBeenCalledTimes(1);
  const [name, args] = rpc.mock.calls[0] as [string, Row];
  expect(name).toBe('claim_pos_fiuu_vt_launch_lease');
  expect(args).toMatchObject({
   p_payment_id: PAYMENT_ID,
   p_op_type: 'STATUS',
   p_actor_id: PROFILE.id,
  });
  expect(args.p_callback_host).toBe(buildFiuuVtCallbackHost(String(args.p_attempt_id)));
 });

 it.each([
  'PAYMENT_EXPIRED',
  'STATUS_ATTEMPT_BUDGET_EXHAUSTED',
 ] as const)('preserves the public STATUS circuit-breaker reason %s', async (reason) => {
  const { admin, rpc } = makeAdmin(async () => ({
   data: {
    outcome: 'RETRY_LIMIT',
    reason,
    retry_after_ms: 30_000,
   },
   error: null,
  }));
  mocks.createAdminClient.mockReturnValue(admin);

  const response = await invoke('STATUS');

  expect(response.status).toBe(409);
  expect(await response.json()).toMatchObject({
   mode: 'FIUU_VT_RELEASE_RETRY_LIMIT',
   retry_after_ms: 30_000,
   reason,
  });
  expect(response.headers.get('Retry-After')).toBe('30');
  expect(rpc).toHaveBeenCalledWith(
   'claim_pos_fiuu_vt_launch_lease',
   expect.objectContaining({
    p_payment_id: PAYMENT_ID,
    p_op_type: 'STATUS',
   }),
  );
 });

 it('does not expose an unapproved internal retry-limit reason', async () => {
  const { admin } = makeAdmin(async () => ({
   data: {
    outcome: 'RETRY_LIMIT',
    reason: 'INTERNAL_SECRET_DETAIL',
    retry_after_ms: 30_000,
   },
   error: null,
  }));
  mocks.createAdminClient.mockReturnValue(admin);

  const response = await invoke('STATUS');

  expect(response.status).toBe(409);
  expect(await response.json()).toMatchObject({
   mode: 'FIUU_VT_RELEASE_RETRY_LIMIT',
   reason: null,
  });
 });

 it('uses the bounded recovery lease for an explicit STATUS on an expired original, even if the SALE callback was lost', async () => {
  const { admin, rpc } = makeAdmin(async (name) => (
   name === 'claim_pos_fiuu_vt_launch_lease' ? expiredStatus : launchDecision('STATUS')
  ), payment({ provider_transaction_id: null, provider_sale_reported_at: null }));
  mocks.createAdminClient.mockReturnValue(admin);

  const response = await invoke('STATUS', true);

  expect(response.status).toBe(200);
  expect(await response.json()).toMatchObject({ attempt: { op_type: 'STATUS' } });
  expect(rpc.mock.calls.map(([name]) => name)).toEqual([
   'claim_pos_fiuu_vt_launch_lease', 'claim_pos_fiuu_vt_review_status_lease',
  ]);
  expect(rpc.mock.calls[0]?.[1]).toMatchObject({ p_payment_id: PAYMENT_ID, p_actor_id: PROFILE.id, p_op_type: 'STATUS' });
  expect(rpc.mock.calls[1]?.[1]).toMatchObject({ p_payment_id: PAYMENT_ID, p_actor_id: PROFILE.id });
  expect(rpc.mock.calls[1]?.[1]).not.toHaveProperty('p_op_type');
 });

 it('routes a missing SALE intent to HQ without reporting a payment outcome', async () => {
  const { admin, rpc } = makeAdmin(async (name) => (
   name === 'claim_pos_fiuu_vt_launch_lease' ? expiredStatus : missingSale
  ), payment(oldUnlaunched));
  mocks.createAdminClient.mockReturnValue(admin);
  const response = await invoke('STATUS', true);
  expect(response.status).toBe(409);
  expect(await response.json()).toMatchObject({ mode: 'FIUU_VT_ORIGINAL_ORDER_REVIEW_REQUIRED' });
  expect(rpc).toHaveBeenCalledTimes(2);
 });

 it('quarantines an expired unlaunched original on explicit review, without a provider operation', async () => {
  const { admin, rpc } = makeAdmin(async (name) => (
   name === 'claim_pos_fiuu_vt_launch_lease' ? expiredStatus
    : name === 'claim_pos_fiuu_vt_review_status_lease' ? missingSale
    : { data: originalQuarantined, error: null }
  ), payment(oldUnlaunched));
  mocks.createAdminClient.mockReturnValue(admin);

  const response = await invoke('STATUS', true, true);
  expect(response.status).toBe(409);
  const body = await response.json();
  expect(body.mode).toBe('FIUU_VT_ORIGINAL_ORDER_QUARANTINED');
  expect(body).not.toHaveProperty('attempt');
  expect(rpc.mock.calls.map(([name]) => name)).toEqual([
   'claim_pos_fiuu_vt_launch_lease', 'claim_pos_fiuu_vt_review_status_lease',
   'park_pos_fiuu_vt_status_retry_limit',
  ]);
  expect(rpc).toHaveBeenLastCalledWith('park_pos_fiuu_vt_status_retry_limit', {
   p_payment_id: PAYMENT_ID, p_actor_id: PROFILE.id,
   p_device_id: 'device-1', p_enrollment_generation: 1,
  });
 });

 it.each([
  [{ expires_at: new Date(Date.now() - 2 * 60_000).toISOString() }, { count: 0, error: null }],
  [{ provider_result: { opType: 'SALE', status: '00' } }, { count: 0, error: null }],
  [{ transaction_id: 'original-transaction' }, { count: 0, error: null }],
  [{}, { count: 1, error: null }],
  [{}, { count: null, error: { message: 'read unavailable' } }],
 ])('leaves the lane protected if grace or evidence checks fail: %j %j', async (overrides, attempts) => {
  const { admin, rpc } = makeAdmin(async (name) => (
   name === 'claim_pos_fiuu_vt_launch_lease' ? expiredStatus : missingSale
  ), payment({ ...oldUnlaunched, ...overrides }), attempts);
  mocks.createAdminClient.mockReturnValue(admin);
  expect(await (await invoke('STATUS', true, true)).json()).toMatchObject({
   mode: 'FIUU_VT_ORIGINAL_ORDER_REVIEW_REQUIRED',
  });
  expect(rpc).toHaveBeenCalledTimes(2);
 });

 it.each([
  { data: { outcome: 'CALLBACK_ACTIVE' }, error: null },
  { data: { ...originalQuarantined, payment_id: 'another-original' }, error: null },
  { data: null, error: { message: 'RPC unavailable' } },
 ])('never reports release without the exact audited quarantine: %j', async (reply) => {
  const { admin } = makeAdmin(async (name) => (
   name === 'claim_pos_fiuu_vt_launch_lease' ? expiredStatus
    : name === 'claim_pos_fiuu_vt_review_status_lease' ? missingSale : reply
  ), payment(oldUnlaunched));
  mocks.createAdminClient.mockReturnValue(admin);
  expect(await (await invoke('STATUS', true, true)).json()).toMatchObject({
   mode: 'FIUU_VT_ORIGINAL_ORDER_REVIEW_REQUIRED',
  });
 });

 it('does not bypass an active lease, the regular STATUS budget, or a rate-limited recovery lease', async () => {
  const checks: Array<[RpcReply, string, number]> = [
   [activeDecision('SALE'), 'FIUU_VT_OPERATION_ACTIVE', 1],
   [{ data: { outcome: 'RETRY_LIMIT', reason: 'STATUS_ATTEMPT_BUDGET_EXHAUSTED' }, error: null }, 'FIUU_VT_RELEASE_RETRY_LIMIT', 1],
   [expiredStatus, 'FIUU_VT_RELEASE_RETRY_LIMIT', 2],
  ];
  for (const [first, mode, count] of checks) {
   const { admin, rpc } = makeAdmin(async (name) => (
    name === 'claim_pos_fiuu_vt_launch_lease' ? first : {
     data: { outcome: 'RETRY_LIMIT', reason: 'NATIVE_RELEASE_RATE_LIMIT', retry_after_ms: 2_000 }, error: null,
    }
   ));
   mocks.createAdminClient.mockReturnValue(admin);
   const response = await invoke('STATUS', true);
   expect(response.status).toBe(409);
   expect(await response.json()).toMatchObject({ mode });
   expect(rpc).toHaveBeenCalledTimes(count);
  }
 });

 it.each([
  { created_by: 'previous-cashier' },
  { shift_id: 'shift-other' },
  { provider_order_id: `${ORDER_ID}-other` },
  { fiuu_vt_cashier_released_at: '2026-11-30T11:00:00.000Z' },
  { amount_rm: 3.5 },
  { sale_payload: { ...payment().sale_payload as Row, payment_method: 'MIXED', cash_amount: 1 } },
  { sale_payload: { ...payment().sale_payload as Row, fiuu_enrollment_generation: 2 } },
 ])('rejects ineligible original-order recovery: %j', async (overrides) => {
  const { admin, rpc } = makeAdmin(async () => expiredStatus, payment(overrides));
  mocks.createAdminClient.mockReturnValue(admin);
  expect((await invoke('STATUS', true)).status).toBeGreaterThanOrEqual(403);
  expect(rpc).not.toHaveBeenCalled();
 });

 it.each(['SALE', 'VOID'] as const)('never selects the original-order recovery lease for %s', async (opType) => {
  const { admin, rpc } = makeAdmin(async () => launchDecision(opType),
   payment({ provider_transaction_id: null, provider_sale_reported_at: null }));
  mocks.createAdminClient.mockReturnValue(admin);
  expect((await invoke(opType, true, true)).status).toBe(200);
  expect(rpc).toHaveBeenCalledExactlyOnceWith('claim_pos_fiuu_vt_launch_lease',
   expect.objectContaining({ p_op_type: opType }));
 });

 it('keeps SALE on the shift-bound launch lease', async () => {
  const { admin, rpc } = makeAdmin(
   async () => launchDecision('SALE'),
   payment({ provider_transaction_id: null, provider_sale_reported_at: null }),
  );
  mocks.createAdminClient.mockReturnValue(admin);

  const response = await invoke('SALE');

  expect(response.status).toBe(200);
  expect(rpc).toHaveBeenCalledWith(
   'claim_pos_fiuu_vt_launch_lease',
   expect.objectContaining({
    p_payment_id: PAYMENT_ID,
    p_op_type: 'SALE',
    p_actor_id: PROFILE.id,
   }),
  );
  expect(mocks.assertActivePosShiftMember).toHaveBeenCalledWith(
   admin,
   PROFILE,
   'shift-1',
   'branch-1',
  );
 });

 it('allows only STATUS to reconcile a quarantined review-locked payment', async () => {
  const { admin, rpc } = makeAdmin(
   async () => launchDecision('STATUS'),
   payment({ status: 'QUARANTINED', fiuu_vt_review_required: true }),
  );
  mocks.createAdminClient.mockReturnValue(admin);

  const response = await invoke('STATUS');

  expect(response.status).toBe(200);
  expect(await response.json()).toMatchObject({
   attempt: { op_type: 'STATUS' },
  });
  expect(rpc).toHaveBeenCalledWith(
   'claim_pos_fiuu_vt_review_status_lease',
   expect.objectContaining({
    p_payment_id: PAYMENT_ID,
    p_actor_id: PROFILE.id,
   }),
  );
  expect(rpc.mock.calls[0]?.[1]).not.toHaveProperty('p_op_type');
  expect(mocks.assertActivePosShiftMember).toHaveBeenCalledWith(
   admin,
   PROFILE,
   'shift-1',
   'branch-1',
  );
 });

 it('allows a later active cashier on the same official tablet to release quarantine', async () => {
  const { admin, rpc } = makeAdmin(
   async () => launchDecision('STATUS'),
   payment({
    created_by: '223e4567-e89b-42d3-a456-426614174222',
    shift_id: 'closed-shift-1',
    status: 'QUARANTINED',
    fiuu_vt_review_required: true,
   }),
  );
  mocks.createAdminClient.mockReturnValue(admin);

  const response = await invoke('STATUS');

  expect(response.status).toBe(200);
  expect(rpc).toHaveBeenCalledWith(
   'claim_pos_fiuu_vt_review_status_lease',
   expect.objectContaining({ p_actor_id: PROFILE.id }),
  );
  expect(mocks.getOpenPosBranchShiftId).toHaveBeenCalled();
  expect(mocks.assertActivePosShiftMember).toHaveBeenCalledWith(
   admin,
   PROFILE,
   'shift-1',
   'branch-1',
  );
 });

 it('rejects turnover recovery from a different tablet enrollment', async () => {
  const { admin, rpc } = makeAdmin(
   async () => launchDecision('STATUS'),
   payment({
    created_by: 'previous-cashier',
    shift_id: 'closed-shift-1',
    status: 'QUARANTINED',
    fiuu_vt_review_required: true,
   }),
  );
  mocks.createAdminClient.mockReturnValue(admin);
  mocks.assertOfficialPosDevice.mockResolvedValue({
   id: 'device-2',
   deviceCode: 'POS-BR001-OTHER',
   branchCode: 'BR001',
   enrollmentGeneration: 2,
  });

  const response = await invoke('STATUS');

  expect(response.status).toBe(403);
  expect(rpc).not.toHaveBeenCalled();
 });

 it('stops quarantined native-release STATUS attempts at the server retry limit', async () => {
  const { admin } = makeAdmin(
   async () => ({
    data: {
     outcome: 'RETRY_LIMIT',
     reason: 'NATIVE_RELEASE_RATE_LIMIT',
     retry_after_ms: 12_000,
    },
    error: null,
   }),
   payment({ status: 'QUARANTINED', fiuu_vt_review_required: true }),
  );
  mocks.createAdminClient.mockReturnValue(admin);

  const response = await invoke('STATUS');

  expect(response.status).toBe(409);
  expect(await response.json()).toMatchObject({
   mode: 'FIUU_VT_RELEASE_RETRY_LIMIT',
   retry_after_ms: 12_000,
  });
  expect(response.headers.get('Retry-After')).toBe('12');
 });

 it.each(['SALE', 'VOID'] as const)(
  'keeps %s blocked for a quarantined review-locked payment',
  async (opType) => {
   const { admin, rpc } = makeAdmin(
    async () => launchDecision(opType),
    payment({ status: 'QUARANTINED', fiuu_vt_review_required: true }),
   );
   mocks.createAdminClient.mockReturnValue(admin);

   const response = await invoke(opType);

   expect(response.status).toBe(409);
   expect(await response.json()).toMatchObject({
    mode: 'FIUU_VT_RECONCILIATION_REQUIRED',
   });
   expect(rpc).not.toHaveBeenCalled();
  },
 );

 it.each(['PAID', 'REPORTED', 'FAILED', 'EXPIRED', 'CANCELLED'] as const)(
  'does not widen review STATUS recovery to a %s payment',
  async (status) => {
   const { admin, rpc } = makeAdmin(
    async () => launchDecision('STATUS'),
    payment({ status, fiuu_vt_review_required: false }),
   );
   mocks.createAdminClient.mockReturnValue(admin);

   const response = await invoke('STATUS');

   expect(response.status).toBe(409);
   expect(await response.json()).toMatchObject({ mode: 'FIUU_ATTEMPT_TERMINAL' });
   expect(rpc).not.toHaveBeenCalled();
  },
 );

 it('does not use the review lane for a pending review-locked payment', async () => {
  const { admin, rpc } = makeAdmin(
   async () => launchDecision('STATUS'),
   payment({ status: 'PENDING', fiuu_vt_review_required: true }),
  );
  mocks.createAdminClient.mockReturnValue(admin);

  const response = await invoke('STATUS');

  expect(response.status).toBe(409);
  expect(await response.json()).toMatchObject({ mode: 'FIUU_VT_RECONCILIATION_REQUIRED' });
  expect(rpc).not.toHaveBeenCalled();
 });

 it.each(['SALE', 'STATUS', 'VOID'] as const)(
  'does not launch %s against an old payment after its cashier lane was released',
  async (opType) => {
   const { admin, rpc } = makeAdmin(
    async () => launchDecision(opType),
    payment({ fiuu_vt_cashier_released_at: new Date().toISOString() }),
   );
   mocks.createAdminClient.mockReturnValue(admin);

   const response = await invoke(opType);

   expect(response.status).toBe(409);
   expect(await response.json()).toMatchObject({
    mode: 'FIUU_ATTEMPT_CASHIER_RELEASED',
   });
   expect(rpc).not.toHaveBeenCalled();
  },
 );

 it('returns one launch and one deterministic active response for concurrent retries', async () => {
  let leaseGranted = false;
  const { admin } = makeAdmin(async () => {
   if (!leaseGranted) {
    leaseGranted = true;
    await Promise.resolve();
    return launchDecision('STATUS');
   }
   return activeDecision('STATUS');
  });
  mocks.createAdminClient.mockReturnValue(admin);

  const responses = await Promise.all([invoke('STATUS'), invoke('STATUS')]);
  const statuses = responses.map((response) => response.status).sort();
  const bodies = await Promise.all(responses.map((response) => response.json()));

  expect(statuses).toEqual([200, 409]);
  expect(bodies.filter((body) => body.mode === 'FIUU_VT_OPERATION_ACTIVE')).toHaveLength(1);
  expect(bodies.every((body) => (
   body.attempt?.id === ATTEMPT_ID || body.active_operation?.id === ATTEMPT_ID
  ))).toBe(true);
 });

 it('rotates to a fresh STATUS callback identity after the bounded lease expires', async () => {
  let call = 0;
  const { admin } = makeAdmin(async () => {
   call += 1;
   if (call === 1) return launchDecision('STATUS');
   if (call === 2) return activeDecision('STATUS');
   return launchDecision('STATUS', {
    id: RETRY_ATTEMPT_ID,
    callback_host: RETRY_CALLBACK_HOST,
    lease_generation: 1,
    lease_expires_at: new Date(Date.now() + 25_000).toISOString(),
   });
  });
  mocks.createAdminClient.mockReturnValue(admin);

  const first = await invoke('STATUS');
  const blocked = await invoke('STATUS');
  const retry = await invoke('STATUS');
  const firstBody = await first.json();
  const blockedBody = await blocked.json();
  const retryBody = await retry.json();

  expect(first.status).toBe(200);
  expect(blocked.status).toBe(409);
  expect(blockedBody).toMatchObject({
   mode: 'FIUU_VT_OPERATION_ACTIVE',
   retry_after_ms: 25_000,
  });
  expect(retry.status).toBe(200);
  expect(retryBody).toMatchObject({
   reused: false,
   attempt: {
    id: RETRY_ATTEMPT_ID,
    callback_host: RETRY_CALLBACK_HOST,
    op_type: 'STATUS',
    lease_generation: 1,
   },
  });
  expect(retryBody.attempt.id).not.toBe(firstBody.attempt.id);
  expect(retryBody.attempt.callback_host).not.toBe(firstBody.attempt.callback_host);
 });

 it.each([
  ['STATUS', 'VOID'],
  ['VOID', 'STATUS'],
 ] as const)(
  'arbitrates requested %s behind active %s without launching another operation',
  async (requested, active) => {
   const { admin } = makeAdmin(async () => activeDecision(active, {
    lease_generation: 3,
   }));
   mocks.createAdminClient.mockReturnValue(admin);

   const response = await invoke(requested);

   expect(response.status).toBe(409);
   expect(await response.json()).toMatchObject({
    mode: 'FIUU_VT_OPERATION_ACTIVE',
    active_operation: { op_type: active, id: ATTEMPT_ID },
   });
  },
 );

 it('never converts a prior SALE into another provider launch', async () => {
  const { admin } = makeAdmin(async () => ({
   data: { outcome: 'STATUS_REQUIRED' },
   error: null,
  }), payment({
   provider_transaction_id: null,
   provider_sale_reported_at: null,
  }));
  mocks.createAdminClient.mockReturnValue(admin);

  const response = await invoke('SALE');

  expect(response.status).toBe(409);
  expect(await response.json()).toMatchObject({
   mode: 'FIUU_VT_STATUS_REQUIRED',
  });
 });

 it('keeps a callback-owned RECEIVED attempt fail-closed', async () => {
  const { admin } = makeAdmin(async () => activeDecision('STATUS', {
   state: 'RECEIVED',
   lease_generation: 0,
   lease_expires_at: null,
  }));
  mocks.createAdminClient.mockReturnValue(admin);

  const response = await invoke('STATUS');

  expect(response.status).toBe(409);
  expect(await response.json()).toMatchObject({
   mode: 'FIUU_VT_OPERATION_ACTIVE',
   active_operation: { state: 'RECEIVED' },
  });
 });

 it('fails closed when the lease RPC returns a malformed operation', async () => {
  const { admin } = makeAdmin(async () => ({
   data: { outcome: 'LAUNCH', attempt: { id: 'not-an-attempt' } },
   error: null,
  }));
  mocks.createAdminClient.mockReturnValue(admin);

  const response = await invoke('STATUS');

  expect(response.status).toBe(400);
  expect(await response.json()).toMatchObject({
   error: 'Respons lease pelancaran Fiuu VT tidak sah',
  });
 });
});

describe('Fiuu VT retry lease database contract', () => {
 const leaseMigration = readFileSync(
  resolve(
   process.cwd(),
   'supabase/migrations/20261112140000_arbitrate_fiuu_vt_retry_leases.sql',
  ),
  'utf8',
 );
 const rotationMigration = readFileSync(
  resolve(
   process.cwd(),
   'supabase/migrations/20261112160000_rotate_fiuu_vt_retry_callback_identity.sql',
  ),
  'utf8',
 );
 const terminalReconciliationMigration = readFileSync(
  resolve(
   process.cwd(),
   'supabase/migrations/20261122123000_allow_terminal_fiuu_vt_status_reconciliation.sql',
  ),
  'utf8',
 );
 const nativeReleaseLivenessMigration = readFileSync(
  resolve(
   process.cwd(),
   'supabase/migrations/20261122143000_restore_fiuu_vt_native_release_liveness.sql',
  ),
  'utf8',
 );
 const attemptRoute = readFileSync(
  resolve(process.cwd(), 'app/api/pos/qr-payments/[paymentId]/vt-attempt/route.ts'),
  'utf8',
 );
 const resultRoute = readFileSync(
  resolve(process.cwd(), 'app/api/pos/qr-payments/[paymentId]/vt-result/route.ts'),
  'utf8',
 );

 it('serializes claims and bounds missing-callback retry to at most 25 seconds', () => {
  expect(leaseMigration).toContain('claim_pos_fiuu_vt_launch_lease');
  expect(rotationMigration).toContain('FOR UPDATE');
  expect(leaseMigration).toContain("interval '25 seconds'");
  expect(rotationMigration).toContain("'reason', 'MISSING_CALLBACK_ROTATED'");
  expect(attemptRoute).toContain("'claim_pos_fiuu_vt_launch_lease'");
 });

 it('enforces one STATUS-or-VOID reconciliation operation per payment', () => {
  const reconciliationIndex = leaseMigration.match(
   /CREATE UNIQUE INDEX IF NOT EXISTS idx_pos_fiuu_vt_attempts_one_active_reconciliation[\s\S]*?;/,
  )?.[0];
  expect(reconciliationIndex).toContain('ON public.pos_fiuu_vt_attempts(payment_id)');
  expect(reconciliationIndex).toContain("op_type IN ('STATUS', 'VOID')");
  expect(reconciliationIndex).toContain("state IN ('PREPARED', 'LAUNCHED', 'RECEIVED')");
  expect(leaseMigration).toContain("'reason', 'OPERATION_CONFLICT'");
 });

 it('permits a bounded STATUS-only reconciliation after quarantine', () => {
  expect(terminalReconciliationMigration).toContain('claim_pos_fiuu_vt_review_status_lease');
  expect(terminalReconciliationMigration).toContain("v_payment.status <> 'QUARANTINED'");
  expect(terminalReconciliationMigration).toContain('NOT v_payment.fiuu_vt_review_required');
  expect(terminalReconciliationMigration).toContain("'reason', 'QUARANTINED_STATUS_RECONCILIATION'");
  expect(terminalReconciliationMigration).toContain("op_type IN ('STATUS', 'VOID')");
  expect(terminalReconciliationMigration).toContain('FOR UPDATE');
  expect(terminalReconciliationMigration).toContain('FROM PUBLIC, anon, authenticated');
  expect(terminalReconciliationMigration).toContain('TO service_role');
  expect(terminalReconciliationMigration).toContain("reconciliation_purpose = 'NATIVE_RELEASE'");
  expect(terminalReconciliationMigration).toContain('IF v_release_attempts >= 3 THEN');
  expect(terminalReconciliationMigration).toContain("'outcome', 'RETRY_LIMIT'");
  expect(terminalReconciliationMigration).toContain("'NATIVE_RELEASE'");
  expect(terminalReconciliationMigration).toContain("state <> 'ABANDONED'");
  expect(terminalReconciliationMigration).toContain("v_active.state = 'RECEIVED'");
  expect(terminalReconciliationMigration).toMatch(/GREATEST\(\r?\n\s+1000,/);
  expect(attemptRoute).toContain("mode: 'FIUU_VT_RELEASE_RETRY_LIMIT'");
  expect(attemptRoute).toContain('getOpenPosBranchShiftId');
  expect(attemptRoute).toContain('nativeReleaseMutation');
 });

 it('rate-limits native release in a rolling window instead of permanently locking a tablet', () => {
  expect(nativeReleaseLivenessMigration).toContain("created_at > v_now - interval '60 seconds'");
  expect(nativeReleaseLivenessMigration).toContain('v_oldest_release_attempt_at');
  expect(nativeReleaseLivenessMigration).toContain("'reason', 'NATIVE_RELEASE_RATE_LIMIT'");
  expect(nativeReleaseLivenessMigration).toContain("'retry_after_ms', v_retry_after_ms");
  expect(nativeReleaseLivenessMigration).not.toContain("'reason', 'NATIVE_RELEASE_RETRY_LIMIT'");
  expect(attemptRoute).toContain('retry_after_ms: decision.retryAfterMs');
  expect(attemptRoute).toContain("'Retry-After'");
 });

 it('expires the old lease before inserting a retry with a fresh callback identity', () => {
  expect(rotationMigration).toContain("SET state = 'EXPIRED'");
  expect(rotationMigration).toContain('expires_at = LEAST(expires_at, v_now)');
  expect(rotationMigration).toContain("state IN ('PREPARED', 'LAUNCHED')");
  expect(rotationMigration).toContain('launch_lease_expires_at <= v_now');
  expect(rotationMigration).toContain('claim_pos_fiuu_vt_launch_lease_reused_identity(');
  expect(rotationMigration).toContain("'reused', false");
  expect(rotationMigration).not.toContain('launch_lease_generation = launch_lease_generation + 1');
 });

 it('keeps superseded callback identities processable and preserves lifecycle states', () => {
  expect(rotationMigration).not.toContain('DELETE FROM public.pos_fiuu_vt_attempts');
  expect(rotationMigration).not.toContain('SUPERSEDED');
  expect(rotationMigration).toContain("SET state = 'EXPIRED'");
  expect(resultRoute).toContain("['PREPARED', 'LAUNCHED', 'EXPIRED']");
  expect(attemptRoute).toContain("action: 'MARK_LAUNCHED' | 'ABANDON_UNLAUNCHED'");
  expect(attemptRoute).toContain(".eq('state', 'PREPARED')");
  expect(attemptRoute).toContain("['LAUNCHED', 'RECEIVED', 'CONSUMED']");
 });
});

import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
 assertActivePosShiftMember: vi.fn(),
 assertCanAccessPosBranch: vi.fn(),
 assertOfficialPosDevice: vi.fn(),
 createAdminClient: vi.fn(),
 getOpenPosBranchShiftId: vi.fn(),
 getCurrentProfile: vi.fn(),
}));

vi.mock('@/lib/auth/session', () => ({
 getCurrentProfile: mocks.getCurrentProfile,
}));
vi.mock('@/lib/pos/access', async () => ({
 ...await import('../../../../../../lib/pos/access'),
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
vi.mock('@/lib/pos/fiuu-vt-server', () => ({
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

import { createHash } from 'node:crypto';
import { PosMissingOpenShiftError } from '@/lib/pos/access';
import { buildFiuuVtCallbackHost } from '../../../../../../lib/pos/fiuu-vt';
import { POST } from './route';

const PAYMENT_ID = '0122709a-a1f6-4c94-a8c7-dda63262a474';
const ORDER_ID = 'RKJ_0122709AA1F64C94A8C7DDA63262A474';
const TRANSACTION_ID = 'TX-FIUU-1';
const ATTEMPT_ID = '123e4567-e89b-42d3-a456-426614174000';
const CALLBACK_HOST = buildFiuuVtCallbackHost(ATTEMPT_ID);
const PROFILE = {
 id: 'user-1',
 organization_id: 'org-1',
};

type Row = Record<string, unknown>;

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
  },
  provider_order_id: ORDER_ID,
  provider_transaction_id: null,
  provider_result: null,
  provider_sale_reported_at: new Date().toISOString(),
  provider_status_checked_at: null,
  expires_at: new Date(Date.now() + 60_000).toISOString(),
  fiuu_vt_provider_error_code: null,
  fiuu_vt_provider_error_count: 0,
  fiuu_vt_provider_error_at: null,
  fiuu_vt_review_required: false,
  fiuu_vt_reconciliation_state: null,
  fiuu_vt_cashier_released_at: null,
  ...overrides,
 };
}

function attempt(overrides: Row = {}): Row {
 return {
  id: ATTEMPT_ID,
  payment_id: PAYMENT_ID,
  provider_order_id: ORDER_ID,
  op_type: 'STATUS',
  callback_host: CALLBACK_HOST,
  state: 'PREPARED',
  result_fingerprint: null,
  result_json: null,
  processing_lease_token: null,
  processing_lease_expires_at: null,
  processing_lease_generation: 0,
  expires_at: new Date(Date.now() + 60_000).toISOString(),
  ...overrides,
 };
}

function callback(
 opType: 'SALE' | 'STATUS' | 'VOID',
 status: string,
 overrides: Row = {},
): Row {
 return {
  callbackAttemptId: ATTEMPT_ID,
  callbackHost: CALLBACK_HOST,
  callbackValidation: 'MATCHED',
  opType,
  orderId: ORDER_ID,
  tranID: TRANSACTION_ID,
  status,
  amount: '2.50',
  currency: 'MYR',
  channel: 'RPP_DuitNowQR-Offline',
  payDate: status === '00' ? '2026-11-12 09:00:00' : null,
  ...overrides,
 };
}

function callbackFingerprint(result: Row): string {
 const safeResult = {
  callbackAttemptId: result.callbackAttemptId,
  callbackHost: result.callbackHost,
  opType: result.opType,
  orderId: result.orderId,
  transactionId: result.tranID,
  status: result.status,
  amountRm: Number(result.amount),
  currency: result.currency,
  channel: result.channel,
  payDate: result.payDate,
 };
 return createHash('sha256').update(JSON.stringify(safeResult), 'utf8').digest('hex');
}

function makeAdmin(
 initialPayment: Row = payment(),
 initialAttempt: Row | null = attempt(),
 options: {
  beforeFirstPaymentUpdate?: (row: Row) => void;
  beforeCallbackClaim?: (paymentRow: Row, attemptRow: Row) => void;
  inClosedShiftSnapshot?: boolean;
 } = {},
) {
 const state = {
  payment: { ...initialPayment } as Row | null,
  attempt: initialAttempt ? { ...initialAttempt } as Row : null,
  paymentUpdates: [] as Row[],
  attemptUpdates: [] as Row[],
  rpcCalls: [] as Array<{ name: string; args: Row }>,
 };
 let paymentUpdateHookUsed = false;
 let callbackClaimHookUsed = false;

 function query(table: 'pos_online_payments' | 'pos_fiuu_vt_attempts') {
  let updateValue: Row | null = null;
  let executed = false;
  const filters: Array<(row: Row) => boolean> = [];

  const api = {
   select: vi.fn(() => api),
   update: vi.fn((value: Row) => {
    updateValue = value;
    return api;
   }),
   eq: vi.fn((field: string, value: unknown) => {
    filters.push((row) => row[field] === value);
    return api;
   }),
   in: vi.fn((field: string, values: unknown[]) => {
    filters.push((row) => values.includes(row[field]));
    return api;
   }),
   maybeSingle: vi.fn(() => execute()),
   then: (
    onFulfilled: (value: { data: Row | null; error: null }) => unknown,
    onRejected?: (reason: unknown) => unknown,
   ) => execute().then(onFulfilled, onRejected),
  };

  async function execute(): Promise<{ data: Row | null; error: null }> {
   if (executed) throw new Error('Supabase query executed twice');
   executed = true;
   const key = table === 'pos_online_payments' ? 'payment' : 'attempt';
   const row = state[key];
   if (row
    && updateValue
    && table === 'pos_online_payments'
    && !paymentUpdateHookUsed
    && options.beforeFirstPaymentUpdate) {
    paymentUpdateHookUsed = true;
    options.beforeFirstPaymentUpdate(row);
   }
   if (!row || !filters.every((filter) => filter(row))) {
    return { data: null, error: null };
   }
   if (updateValue) {
    Object.assign(row, updateValue);
    (table === 'pos_online_payments'
     ? state.paymentUpdates
     : state.attemptUpdates).push({ ...updateValue });
   }
   return { data: { ...row }, error: null };
  }

  return api;
 }

 const admin = {
  from: vi.fn((table: 'pos_online_payments' | 'pos_fiuu_vt_attempts') => query(table)),
  rpc: vi.fn(async (name: string, args: Row) => {
   state.rpcCalls.push({ name, args: { ...args } });
   if (name === 'is_pos_fiuu_vt_closed_review') {
    return { data: options.inClosedShiftSnapshot === true, error: null };
   }
   if (name === 'claim_pos_fiuu_vt_callback_processing') {
    const current = state.attempt;
    if (!current
     || current.id !== args.p_attempt_id
     || current.payment_id !== args.p_payment_id) {
     return { data: { outcome: 'NOT_FOUND' }, error: null };
    }
    if (state.payment && !callbackClaimHookUsed && options.beforeCallbackClaim) {
     callbackClaimHookUsed = true;
     options.beforeCallbackClaim(state.payment, current);
    }
    const paymentSnapshot = {
     payment_status: state.payment?.status,
     cashier_released_at: state.payment?.fiuu_vt_cashier_released_at ?? null,
    };
    if (current.state === 'CONSUMED') {
     return {
      data: current.result_fingerprint === args.p_result_fingerprint
       ? { outcome: 'CONSUMED', ...paymentSnapshot }
       : { outcome: 'CONFLICT', existing_result: current.result_json, ...paymentSnapshot },
      error: null,
     };
    }
    if (current.state === 'RECEIVED') {
     if (current.result_fingerprint !== args.p_result_fingerprint) {
      return {
       data: { outcome: 'CONFLICT', existing_result: current.result_json, ...paymentSnapshot },
       error: null,
      };
     }
     const leaseExpiresAt = typeof current.processing_lease_expires_at === 'string'
      ? Date.parse(current.processing_lease_expires_at)
      : Number.NaN;
     if (current.processing_lease_token && leaseExpiresAt > Date.now()) {
      return {
       data: {
        outcome: 'ACTIVE',
        retry_after_ms: Math.max(0, leaseExpiresAt - Date.now()),
       ...paymentSnapshot,
       },
       error: null,
      };
     }
     const resumedUpdate = {
      processing_lease_token: args.p_processing_token,
      processing_lease_expires_at: new Date(Date.now() + 30_000).toISOString(),
      processing_lease_generation: Number(current.processing_lease_generation ?? 0) + 1,
     };
     Object.assign(current, resumedUpdate);
     state.attemptUpdates.push(resumedUpdate);
     return { data: { outcome: 'CLAIMED', resumed: true, ...paymentSnapshot }, error: null };
    }
    const claimable = current.state === 'PREPARED'
     || current.state === 'LAUNCHED'
     || (current.state === 'EXPIRED' && args.p_allow_expired === true);
    if (!claimable) {
     return { data: { outcome: 'INELIGIBLE', ...paymentSnapshot }, error: null };
    }
    const claimedUpdate = {
     state: 'RECEIVED',
     result_fingerprint: args.p_result_fingerprint,
     result_json: args.p_result_json,
     received_at: new Date().toISOString(),
     processing_lease_token: args.p_processing_token,
     processing_lease_expires_at: new Date(Date.now() + 30_000).toISOString(),
     processing_lease_generation: Number(current.processing_lease_generation ?? 0) + 1,
    };
    Object.assign(current, claimedUpdate);
    state.attemptUpdates.push(claimedUpdate);
    return { data: { outcome: 'CLAIMED', resumed: false, ...paymentSnapshot }, error: null };
   }
   if (name === 'complete_pos_fiuu_vt_callback_processing') {
    const current = state.attempt;
    if (!current
     || current.id !== args.p_attempt_id
     || current.payment_id !== args.p_payment_id) {
     return { data: { outcome: 'NOT_FOUND' }, error: null };
    }
    if (current.state === 'CONSUMED'
     && current.result_fingerprint === args.p_result_fingerprint) {
     return { data: { outcome: 'COMPLETED', already_completed: true }, error: null };
    }
    if (current.state !== 'RECEIVED'
     || current.result_fingerprint !== args.p_result_fingerprint
     || current.processing_lease_token !== args.p_processing_token) {
     return { data: { outcome: 'LOST_LEASE' }, error: null };
    }
    const completedUpdate = {
     state: 'CONSUMED',
     consumed_at: new Date().toISOString(),
     processing_lease_token: null,
     processing_lease_expires_at: null,
    };
    Object.assign(current, completedUpdate);
    state.attemptUpdates.push(completedUpdate);
    return { data: { outcome: 'COMPLETED', already_completed: false }, error: null };
   }
   if (name === 'record_pos_fiuu_vt_provider_error'
    && state.payment
    && state.payment.id === args.p_payment_id) {
    const previousCode = state.payment.fiuu_vt_provider_error_code;
    const previousResult = state.payment.provider_result;
    const previousAttemptId = previousResult
     && typeof previousResult === 'object'
     && !Array.isArray(previousResult)
     ? (previousResult as Row).callbackAttemptId
     : null;
    const nextResult = args.p_provider_result;
    const nextAttemptId = nextResult
     && typeof nextResult === 'object'
     && !Array.isArray(nextResult)
     ? (nextResult as Row).callbackAttemptId
     : null;
    const nextCount = previousAttemptId === nextAttemptId && previousCode === args.p_error_code
     ? Number(state.payment.fiuu_vt_provider_error_count ?? 0)
     : previousCode === args.p_error_code
      ? Number(state.payment.fiuu_vt_provider_error_count ?? 0) + 1
      : 1;
    const errorUpdate = {
     provider_result: args.p_provider_result,
     provider_status_checked_at: args.p_observed_at,
     fiuu_vt_provider_error_code: args.p_error_code,
     fiuu_vt_provider_error_count: nextCount,
     fiuu_vt_provider_error_at: args.p_observed_at,
    };
    Object.assign(state.payment, errorUpdate);
    state.paymentUpdates.push(errorUpdate);
    const expiresAt = typeof state.payment.expires_at === 'string'
     ? Date.parse(state.payment.expires_at)
     : Number.POSITIVE_INFINITY;
    return {
     data: {
      error_count: nextCount,
      park_available: nextCount >= 3
       && expiresAt <= Date.parse(String(args.p_observed_at))
       && state.payment.provider_transaction_id == null
       && state.payment.provider_sale_reported_at == null
       && state.payment.transaction_id == null
       && state.payment.paid_at == null,
     },
     error: null,
    };
   }
   if (name === 'quarantine_pos_fiuu_vt_callback_review'
    && state.payment
    && state.payment.id === args.p_payment_id
    && state.attempt
    && state.attempt.id === args.p_attempt_id
    && state.attempt.payment_id === args.p_payment_id) {
    const attemptUpdate = {
     state: 'QUARANTINED',
     result_fingerprint: args.p_result_fingerprint,
     result_json: args.p_result_json,
     quarantined_at: new Date().toISOString(),
     processing_lease_token: null,
     processing_lease_expires_at: null,
    };
    Object.assign(state.attempt, attemptUpdate);
    state.attemptUpdates.push(attemptUpdate);

    const currentStatus = state.payment.status;
    const reviewStatus = currentStatus === 'PENDING' || currentStatus === 'REPORTED'
     ? 'QUARANTINED'
     : currentStatus;
    const reviewUpdate: Row = {
     status: reviewStatus,
     fiuu_vt_review_required: true,
     fiuu_vt_reconciliation_state: args.p_state,
     fiuu_vt_reconciliation_evidence: args.p_evidence,
    };
    if (args.p_provider_result) {
     reviewUpdate.provider_transaction_id = args.p_provider_transaction_id;
     reviewUpdate.provider_result = args.p_provider_result;
     if (args.p_provider_sale_reported_at) {
      reviewUpdate.provider_sale_reported_at = args.p_provider_sale_reported_at;
     }
     if (args.p_provider_status_checked_at) {
      reviewUpdate.provider_status_checked_at = args.p_provider_status_checked_at;
     }
    }
    Object.assign(state.payment, reviewUpdate);
    state.paymentUpdates.push(reviewUpdate);
    return {
     data: {
      outcome: 'QUARANTINED_FOR_REVIEW',
      payment_id: state.payment.id,
      payment_status: reviewStatus,
      attempt_id: state.attempt.id,
     },
     error: null,
    };
   }
   if (name !== 'mark_pos_fiuu_vt_review_status_aware'
    || !state.payment
    || state.payment.id !== args.p_payment_id) {
    return { data: null, error: { message: 'RPC not found' } };
   }
   const currentStatus = state.payment.status;
   const reviewStatus = currentStatus === 'PENDING' || currentStatus === 'REPORTED'
    ? 'QUARANTINED'
    : currentStatus;
   const reviewUpdate = {
    status: reviewStatus,
    fiuu_vt_review_required: true,
    fiuu_vt_reconciliation_state: args.p_state,
    fiuu_vt_reconciliation_evidence: args.p_evidence,
   };
   Object.assign(state.payment, reviewUpdate);
   state.paymentUpdates.push(reviewUpdate);
   return {
    data: {
     source_payment_id: state.payment.id,
     source_state: args.p_state,
     payment_status: reviewStatus,
    },
    error: null,
   };
  }),
 };
 return { admin, state };
}

function request(result: Row) {
 return new Request('http://localhost/vt-result', {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ result }),
 });
}

async function invoke(result: Row) {
 return POST(request(result), {
  params: Promise.resolve({ paymentId: PAYMENT_ID }),
 });
}

describe('Fiuu VT one-time callback reconciliation', () => {
 beforeEach(() => {
  vi.clearAllMocks();
  mocks.getCurrentProfile.mockResolvedValue(PROFILE);
  mocks.assertOfficialPosDevice.mockResolvedValue({
   id: 'device-1',
   deviceCode: 'POS-BR001-TEST',
   branchCode: 'BR001',
   enrollmentGeneration: 1,
  });
  mocks.assertCanAccessPosBranch.mockResolvedValue(undefined);
  mocks.assertActivePosShiftMember.mockResolvedValue(undefined);
  mocks.getOpenPosBranchShiftId.mockResolvedValue('shift-1');
 });

 it('releases an expired QR immediately from authoritative STATUS=55', async () => {
  const { admin, state } = makeAdmin();
  mocks.createAdminClient.mockReturnValue(admin);

  const response = await invoke(callback('STATUS', '55'));

  expect(response.status).toBe(200);
  expect(await response.json()).toMatchObject({
   payment: { id: PAYMENT_ID, status: 'EXPIRED' },
   next_action: 'COMPLETE',
  });
  expect(state.payment).toMatchObject({ status: 'EXPIRED' });
  expect(state.attempt).toMatchObject({ state: 'CONSUMED' });
 });

 it('never treats VOID=00 as payment success', async () => {
  const { admin, state } = makeAdmin(payment(), attempt({ op_type: 'VOID' }));
  mocks.createAdminClient.mockReturnValue(admin);

  const response = await invoke(callback('VOID', '00'));

  expect(await response.json()).toMatchObject({
   payment: { status: 'PENDING' },
   next_action: 'CHECK_STATUS',
  });
  expect(state.payment).toMatchObject({ status: 'PENDING' });
  expect(state.paymentUpdates[0]).not.toHaveProperty('status');
 });

 it('accepts an authentic SALE callback from a prior shift on the same official tablet', async () => {
  const { admin, state } = makeAdmin(
   payment({
    created_by: 'previous-cashier',
    shift_id: 'closed-shift-1',
   }),
   attempt({ op_type: 'SALE' }),
  );
  mocks.createAdminClient.mockReturnValue(admin);

  const response = await invoke(callback('SALE', '00'));

  expect(response.status).toBe(200);
  expect(await response.json()).toMatchObject({
   payment: { status: 'PENDING' },
   next_action: 'CHECK_STATUS',
  });
  expect(mocks.assertActivePosShiftMember).toHaveBeenCalledWith(
   admin,
   PROFILE,
   'shift-1',
   'branch-1',
  );
  expect(state.payment).toMatchObject({
   status: 'PENDING',
   provider_transaction_id: TRANSACTION_ID,
   provider_sale_reported_at: expect.any(String),
  });
  expect(state.attempt).toMatchObject({ state: 'CONSUMED' });
 });

 it('accepts an authentic VOID callback from a prior shift on the same official tablet', async () => {
  const { admin, state } = makeAdmin(
   payment({
    created_by: 'previous-cashier',
    shift_id: 'closed-shift-1',
   }),
   attempt({ op_type: 'VOID' }),
  );
  mocks.createAdminClient.mockReturnValue(admin);

  const response = await invoke(callback('VOID', '00'));

  expect(response.status).toBe(200);
  expect(await response.json()).toMatchObject({
   payment: { status: 'PENDING' },
   next_action: 'CHECK_STATUS',
  });
  expect(mocks.assertActivePosShiftMember).toHaveBeenCalledWith(
   admin,
   PROFILE,
   'shift-1',
   'branch-1',
  );
  expect(state.payment).toMatchObject({
   status: 'PENDING',
   provider_status_checked_at: expect.any(String),
  });
  expect(state.attempt).toMatchObject({ state: 'CONSUMED' });
 });

 it('rejects a prior-shift SALE whose one-time attempt identity does not match', async () => {
  const { admin } = makeAdmin(
   payment({
    created_by: 'previous-cashier',
    shift_id: 'closed-shift-1',
   }),
   attempt({
    op_type: 'SALE',
    provider_order_id: 'RKJ_DIFFERENT_ORDER',
   }),
  );
  mocks.createAdminClient.mockReturnValue(admin);

  const response = await invoke(callback('SALE', '00'));

  expect(response.status).toBe(403);
 });

 it('rejects a prior-shift SALE without native MATCHED validation', async () => {
  const { admin } = makeAdmin(
   payment({
    created_by: 'previous-cashier',
    shift_id: 'closed-shift-1',
   }),
   attempt({ op_type: 'SALE' }),
  );
  mocks.createAdminClient.mockReturnValue(admin);

  const response = await invoke(callback('SALE', '00', {
   callbackValidation: undefined,
  }));

  expect(response.status).toBe(403);
 });

 it('rejects an exact SALE owned by another cashier in the same open shift', async () => {
  const { admin } = makeAdmin(
   payment({ created_by: 'other-current-cashier' }),
   attempt({ op_type: 'SALE' }),
  );
  mocks.createAdminClient.mockReturnValue(admin);

  const response = await invoke(callback('SALE', '00'));

  expect(response.status).toBe(403);
 });

 it('stores STATUS=00 as durable REPORTED evidence', async () => {
  const { admin, state } = makeAdmin();
  mocks.createAdminClient.mockReturnValue(admin);

  const response = await invoke(callback('STATUS', '00'));

  expect(mocks.assertOfficialPosDevice).toHaveBeenCalledWith(expect.anything(), expect.any(String), { recordSeen: false });

  expect(await response.json()).toMatchObject({
   payment: { status: 'REPORTED' },
   next_action: 'AUTO_CONFIRMATION',
  });
  expect(state.payment).toMatchObject({
   status: 'REPORTED',
   provider_transaction_id: TRANSACTION_ID,
   provider_result: expect.objectContaining({
    callbackAttemptId: ATTEMPT_ID,
    callbackHost: CALLBACK_HOST,
    opType: 'STATUS',
    status: '00',
   }),
  });
  expect(state.attempt).toMatchObject({ state: 'CONSUMED' });
 });

 it('keeps an ordinary current-shift STATUS callback bound to its original cashier', async () => {
  const { admin } = makeAdmin();
  mocks.createAdminClient.mockReturnValue(admin);

  const response = await invoke(callback('STATUS', '22'));

  expect(response.status).toBe(200);
  expect(mocks.assertActivePosShiftMember).toHaveBeenCalledWith(
   admin,
   PROFILE,
   'shift-1',
   'branch-1',
  );
  expect(mocks.getOpenPosBranchShiftId).toHaveBeenCalled();
 });

 it('accepts an authentic matching STATUS=00 just after attempt expiry', async () => {
  const { admin, state } = makeAdmin(
   payment(),
   attempt({
    state: 'EXPIRED',
    expires_at: new Date(Date.now() - 10_000).toISOString(),
   }),
  );
  mocks.createAdminClient.mockReturnValue(admin);

  const response = await invoke(callback('STATUS', '00'));

  expect(await response.json()).toMatchObject({
   payment: { id: PAYMENT_ID, status: 'REPORTED' },
   next_action: 'AUTO_CONFIRMATION',
  });
  expect(state.payment).toMatchObject({
   status: 'REPORTED',
   provider_transaction_id: TRANSACTION_ID,
   fiuu_vt_review_required: false,
  });
  expect(state.attempt).toMatchObject({
   state: 'CONSUMED',
   result_fingerprint: expect.any(String),
  });
  expect(state.rpcCalls.filter((call) => (
   call.name === 'mark_pos_fiuu_vt_review_status_aware'
  ))).toHaveLength(0);
 });

 it('quarantines STATUS=00 beyond the bounded late-callback grace', async () => {
  const { admin, state } = makeAdmin(
   payment(),
   attempt({
    state: 'EXPIRED',
    expires_at: new Date(Date.now() - (2 * 60 * 1000 + 1_000)).toISOString(),
   }),
  );
  mocks.createAdminClient.mockReturnValue(admin);

  const response = await invoke(callback('STATUS', '00'));

  expect(await response.json()).toMatchObject({
   payment: { status: 'QUARANTINED' },
   next_action: 'ACK_AND_QUARANTINE',
  });
  expect(state.payment).toMatchObject({
   status: 'QUARANTINED',
   fiuu_vt_review_required: true,
   fiuu_vt_reconciliation_state: 'LATE_SUCCESS_REVIEW',
  });
  expect(state.attempt).toMatchObject({ state: 'QUARANTINED' });
 });

 it('requires native MATCHED validation for late STATUS=00 recovery', async () => {
  const { admin, state } = makeAdmin(
   payment(),
   attempt({
    state: 'EXPIRED',
    expires_at: new Date(Date.now() - 10_000).toISOString(),
   }),
  );
  mocks.createAdminClient.mockReturnValue(admin);

  const response = await invoke(callback('STATUS', '00', {
   callbackValidation: undefined,
  }));

  expect((await response.json()).next_action).toBe('ACK_AND_QUARANTINE');
  expect(state.payment).toMatchObject({
   status: 'QUARANTINED',
   fiuu_vt_review_required: true,
  });
  expect(state.attempt).toMatchObject({ state: 'QUARANTINED' });
 });

 it('quarantines a late STATUS=00 whose amount does not match', async () => {
  const { admin, state } = makeAdmin(
   payment(),
   attempt({
    state: 'EXPIRED',
    expires_at: new Date(Date.now() - 10_000).toISOString(),
   }),
  );
  mocks.createAdminClient.mockReturnValue(admin);

  const response = await invoke(callback('STATUS', '00', { amount: '2.51' }));

  expect((await response.json()).next_action).toBe('ACK_AND_QUARANTINE');
  expect(state.payment).toMatchObject({
   status: 'QUARANTINED',
   fiuu_vt_review_required: true,
   fiuu_vt_reconciliation_state: 'FOREIGN_CALLBACK_REVIEW',
  });
  expect(state.attempt).toMatchObject({ state: 'QUARANTINED' });
 });

 it('quarantines a late callback whose order identity does not match', async () => {
  const { admin, state } = makeAdmin(
   payment(),
   attempt({
    state: 'EXPIRED',
    expires_at: new Date(Date.now() - 10_000).toISOString(),
   }),
  );
  mocks.createAdminClient.mockReturnValue(admin);

  const response = await invoke(callback('STATUS', '00', {
   orderId: 'RKJ_FOREIGN_ORDER_0001',
  }));

  expect((await response.json()).next_action).toBe('ACK_AND_QUARANTINE');
  expect(state.payment).toMatchObject({
   status: 'QUARANTINED',
   fiuu_vt_review_required: true,
   fiuu_vt_reconciliation_state: 'FOREIGN_CALLBACK_REVIEW',
  });
  expect(state.attempt).toMatchObject({ state: 'QUARANTINED' });
 });

 it('quarantines a stale non-success callback without changing payment status', async () => {
  const { admin, state } = makeAdmin(
   payment(),
   attempt({
    state: 'EXPIRED',
    expires_at: new Date(Date.now() - 10_000).toISOString(),
   }),
  );
  mocks.createAdminClient.mockReturnValue(admin);

  const response = await invoke(callback('STATUS', '44'));

  expect(await response.json()).toMatchObject({
   payment: { status: 'PENDING' },
   next_action: 'CHECK_STATUS',
  });
  expect(state.payment).toMatchObject({
   status: 'PENDING',
   fiuu_vt_review_required: false,
  });
  expect(state.attempt).toMatchObject({ state: 'QUARANTINED' });
  expect(state.rpcCalls).toHaveLength(0);
 });

 it('does not process an exact replay while the first request owns RECEIVED', async () => {
  const result = callback('STATUS', '00');
  const { admin, state } = makeAdmin(
   payment(),
   attempt({
    state: 'RECEIVED',
    result_fingerprint: callbackFingerprint(result),
    result_json: result,
    processing_lease_token: '123e4567-e89b-42d3-a456-426614174111',
    processing_lease_expires_at: new Date(Date.now() + 30_000).toISOString(),
    processing_lease_generation: 1,
   }),
  );
  mocks.createAdminClient.mockReturnValue(admin);

  const response = await invoke(result);

  expect(response.status).toBe(409);
  const body = await response.json();
  expect(body).toMatchObject({
   mode: 'FIUU_VT_CALLBACK_ACTIVE',
  });
  expect(body.retry_after_ms).toBeGreaterThan(0);
  expect(state.payment).toMatchObject({ status: 'PENDING' });
  expect(state.paymentUpdates).toHaveLength(0);
  expect(state.attempt).toMatchObject({ state: 'RECEIVED' });
 });

 it('resumes an exact RECEIVED callback after its processing lease expires', async () => {
  const result = callback('STATUS', '00');
  const { admin, state } = makeAdmin(
   payment(),
   attempt({
    state: 'RECEIVED',
    result_fingerprint: callbackFingerprint(result),
    result_json: result,
    processing_lease_token: '123e4567-e89b-42d3-a456-426614174222',
    processing_lease_expires_at: new Date(Date.now() - 1_000).toISOString(),
    processing_lease_generation: 1,
   }),
  );
  mocks.createAdminClient.mockReturnValue(admin);

  const response = await invoke(result);

  expect(response.status).toBe(200);
  expect(await response.json()).toMatchObject({
   payment: { status: 'REPORTED' },
   next_action: 'AUTO_CONFIRMATION',
  });
  expect(state.payment).toMatchObject({ status: 'REPORTED' });
  expect(state.attempt).toMatchObject({
   state: 'CONSUMED',
   processing_lease_generation: 2,
   processing_lease_token: null,
  });
  expect(state.rpcCalls.map((call) => call.name)).toEqual([
   'claim_pos_fiuu_vt_callback_processing',
   'complete_pos_fiuu_vt_callback_processing',
  ]);
 });

 it('finishes a stale RECEIVED attempt after payment evidence was already persisted', async () => {
  const result = callback('STATUS', '00');
  const { admin, state } = makeAdmin(
   payment({ status: 'REPORTED', provider_transaction_id: TRANSACTION_ID }),
   attempt({
    state: 'RECEIVED',
    result_fingerprint: callbackFingerprint(result),
    result_json: result,
    processing_lease_token: '123e4567-e89b-42d3-a456-426614174333',
    processing_lease_expires_at: new Date(Date.now() - 1_000).toISOString(),
    processing_lease_generation: 1,
   }),
  );
  mocks.createAdminClient.mockReturnValue(admin);

  const response = await invoke(result);

  expect(await response.json()).toMatchObject({
   payment: { status: 'REPORTED' },
   next_action: 'ACK_ONLY',
  });
  expect(state.paymentUpdates).toHaveLength(0);
  expect(state.attempt).toMatchObject({
   state: 'CONSUMED',
   processing_lease_generation: 2,
  });
 });

 it('acknowledges an exact replay without mutating payment twice', async () => {
  const result = callback('STATUS', '22');
  const { admin, state } = makeAdmin();
  mocks.createAdminClient.mockReturnValue(admin);

  const firstResponse = await invoke(result);
  expect((await firstResponse.json()).next_action).toBe('CHECK_STATUS_LATER');
  const paymentMutationCount = state.paymentUpdates.length;

  const secondResponse = await invoke(result);
  expect(await secondResponse.json()).toMatchObject({
   payment: { status: 'PENDING' },
   next_action: 'ACK_ONLY',
  });
  expect(state.paymentUpdates).toHaveLength(paymentMutationCount);
 });

 it('quarantines a conflicting replay and preserves prior success', async () => {
  const first = callback('STATUS', '00');
  const { admin, state } = makeAdmin(
   payment({ status: 'REPORTED', provider_transaction_id: TRANSACTION_ID }),
   attempt({
    state: 'CONSUMED',
    result_fingerprint: callbackFingerprint(first),
    result_json: first,
   }),
  );
  mocks.createAdminClient.mockReturnValue(admin);

  const response = await invoke(callback('STATUS', '44'));

  expect(await response.json()).toMatchObject({
   payment: { status: 'QUARANTINED' },
   next_action: 'ACK_AND_QUARANTINE',
  });
  expect(state.payment).toMatchObject({
   status: 'QUARANTINED',
   fiuu_vt_review_required: true,
   fiuu_vt_reconciliation_state: 'FOREIGN_CALLBACK_REVIEW',
  });
  expect(state.attempt).toMatchObject({ state: 'QUARANTINED' });
 });

 it('quarantines a callback whose server attempt is unknown', async () => {
  const { admin, state } = makeAdmin(payment(), null);
  mocks.createAdminClient.mockReturnValue(admin);

  const response = await invoke(callback('STATUS', '22'));

  expect(await response.json()).toMatchObject({
   payment: { status: 'QUARANTINED' },
   next_action: 'ACK_AND_QUARANTINE',
  });
  expect(state.payment).toMatchObject({
   status: 'QUARANTINED',
   fiuu_vt_review_required: true,
   fiuu_vt_reconciliation_state: 'FOREIGN_CALLBACK_REVIEW',
  });
 });

 it('quarantines a native callback-host mismatch', async () => {
  const { admin, state } = makeAdmin();
  mocks.createAdminClient.mockReturnValue(admin);

  const response = await invoke(callback('STATUS', '22', {
   callbackValidation: 'MISMATCH',
  }));

  expect((await response.json()).next_action).toBe('ACK_AND_QUARANTINE');
  expect(state.payment).toMatchObject({
   fiuu_vt_review_required: true,
   fiuu_vt_reconciliation_state: 'FOREIGN_CALLBACK_REVIEW',
  });
  expect(state.attempt).toMatchObject({ state: 'QUARANTINED' });
 });

 it('records a bridge error and leaves recovery on STATUS', async () => {
  const errorResult = {
   callbackAttemptId: ATTEMPT_ID,
   callbackHost: CALLBACK_HOST,
   callbackValidation: 'MATCHED',
   kind: 'ERROR',
   opType: 'STATUS',
   orderId: ORDER_ID,
   errorCode: 'FIUU_TIMEOUT',
   errorMessage: 'No callback received',
  };
  const { admin, state } = makeAdmin();
  mocks.createAdminClient.mockReturnValue(admin);

  const response = await invoke(errorResult);

  expect(await response.json()).toMatchObject({
   payment: { status: 'PENDING' },
   next_action: 'CHECK_STATUS_LATER',
  });
  expect(state.payment).toMatchObject({ status: 'PENDING' });
  expect(state.payment).toMatchObject({
   fiuu_vt_provider_error_code: 'FIUU_TIMEOUT',
   fiuu_vt_provider_error_count: 1,
  });
  expect(state.attempt).toMatchObject({ state: 'CONSUMED' });
 });

 it('offers safe quarantine after the third expired STATUS error with no payment evidence', async () => {
  const errorResult = {
   callbackAttemptId: ATTEMPT_ID,
   callbackHost: CALLBACK_HOST,
   callbackValidation: 'MATCHED',
   kind: 'ERROR',
   opType: 'STATUS',
   orderId: ORDER_ID,
   errorCode: '5000',
   errorMessage: 'Provider STATUS unavailable',
  };
  const { admin, state } = makeAdmin(payment({
   expires_at: new Date(Date.now() - 1_000).toISOString(),
   provider_sale_reported_at: null,
   provider_transaction_id: null,
   transaction_id: null,
   paid_at: null,
   fiuu_vt_provider_error_code: '5000',
   fiuu_vt_provider_error_count: 2,
   fiuu_vt_provider_error_at: new Date().toISOString(),
  }));
  mocks.createAdminClient.mockReturnValue(admin);

  const response = await invoke(errorResult);

  expect(await response.json()).toMatchObject({
   payment: { status: 'PENDING' },
   next_action: 'PARK_AVAILABLE',
  });
  expect(state.payment).toMatchObject({
   status: 'PENDING',
   fiuu_vt_provider_error_code: '5000',
   fiuu_vt_provider_error_count: 3,
  });
  expect(state.attempt).toMatchObject({ state: 'CONSUMED' });
 });

 it('keeps checkout locked when repeated STATUS errors coexist with SALE evidence', async () => {
  const errorResult = {
   callbackAttemptId: ATTEMPT_ID,
   callbackHost: CALLBACK_HOST,
   callbackValidation: 'MATCHED',
   kind: 'ERROR',
   opType: 'STATUS',
   orderId: ORDER_ID,
   errorCode: '5000',
   errorMessage: 'Provider STATUS unavailable',
  };
  const { admin, state } = makeAdmin(payment({
   expires_at: new Date(Date.now() - 1_000).toISOString(),
   provider_sale_reported_at: new Date().toISOString(),
   fiuu_vt_provider_error_code: '5000',
   fiuu_vt_provider_error_count: 2,
   fiuu_vt_provider_error_at: new Date().toISOString(),
  }));
  mocks.createAdminClient.mockReturnValue(admin);

  const response = await invoke(errorResult);

  expect(await response.json()).toMatchObject({
   payment: { status: 'PENDING' },
   next_action: 'CHECK_STATUS_LATER',
  });
  expect(state.payment).toMatchObject({
   status: 'PENDING',
   fiuu_vt_provider_error_count: 3,
  });
  expect(state.attempt).toMatchObject({ state: 'CONSUMED' });
 });

 it('upgrades a late success after provider-error quarantine to late-success review', async () => {
  const { admin, state } = makeAdmin(payment({
   status: 'QUARANTINED',
   fiuu_vt_review_required: true,
   fiuu_vt_reconciliation_state: 'PROVIDER_ERROR_REVIEW',
  }));
  mocks.createAdminClient.mockReturnValue(admin);

  const response = await invoke(callback('STATUS', '00'));

  expect(await response.json()).toMatchObject({
   payment: { status: 'QUARANTINED' },
   next_action: 'ACK_AND_QUARANTINE',
  });
  expect(state.payment).toMatchObject({
   fiuu_vt_review_required: true,
   fiuu_vt_reconciliation_state: 'LATE_SUCCESS_REVIEW',
  });
  expect(state.attempt).toMatchObject({ state: 'QUARANTINED' });
 });

 it('accepts a quarantined STATUS callback from a later cashier on the same tablet', async () => {
  const { admin } = makeAdmin(payment({
   created_by: 'previous-cashier',
   shift_id: 'closed-shift-1',
   status: 'QUARANTINED',
   fiuu_vt_review_required: true,
   fiuu_vt_reconciliation_state: 'PROVIDER_ERROR_REVIEW',
  }));
  mocks.createAdminClient.mockReturnValue(admin);

  const response = await invoke(callback('STATUS', '55'));

  expect(response.status).toBe(200);
  expect(await response.json()).toMatchObject({
   payment: { status: 'QUARANTINED' },
   next_action: 'ACK_AND_QUARANTINE',
  });
  expect(mocks.assertActivePosShiftMember).toHaveBeenCalledWith(
   admin,
   PROFILE,
   'shift-1',
   'branch-1',
  );
  expect(mocks.getOpenPosBranchShiftId).toHaveBeenCalled();
 });

 it.each([true, false])('requires an exact closed review snapshot between shifts (%s)', async (inClosedShiftSnapshot) => {
  const { admin } = makeAdmin(payment({
   shift_id: 'closed-shift-1',
   status: 'QUARANTINED',
   fiuu_vt_review_required: true,
   fiuu_vt_reconciliation_state: 'PROVIDER_ERROR_REVIEW',
  }), attempt(), { inClosedShiftSnapshot });
  mocks.createAdminClient.mockReturnValue(admin);
  mocks.getOpenPosBranchShiftId.mockRejectedValue(new PosMissingOpenShiftError());

  const response = await invoke(callback('STATUS', '55'));

  expect(response.status).toBe(inClosedShiftSnapshot ? 200 : 403);
  expect(admin.rpc).toHaveBeenCalledWith('is_pos_fiuu_vt_closed_review', {
   p_payment_id: PAYMENT_ID, p_actor_id: PROFILE.id,
  });
  expect(mocks.assertActivePosShiftMember).not.toHaveBeenCalled();
 });

 it('quarantines a successful STATUS from a prior shift instead of fulfilling closed-shift stock', async () => {
  const { admin, state } = makeAdmin(payment({
   created_by: 'previous-cashier',
   shift_id: 'closed-shift-1',
   status: 'PENDING',
  }));
  mocks.createAdminClient.mockReturnValue(admin);

  const response = await invoke(callback('STATUS', '00'));

  expect(await response.json()).toMatchObject({
   payment: { status: 'QUARANTINED' },
   next_action: 'ACK_AND_QUARANTINE',
  });
  expect(state.payment).toMatchObject({
   status: 'QUARANTINED',
   provider_transaction_id: TRANSACTION_ID,
   fiuu_vt_review_required: true,
   fiuu_vt_reconciliation_state: 'LATE_SUCCESS_REVIEW',
  });
  expect(state.attempt).toMatchObject({ state: 'QUARANTINED' });
  expect(state.rpcCalls.some((call) => (
   call.name === 'complete_pos_fiuu_vt_callback_processing'
  ))).toBe(false);
 });

 it('quarantines a success that loses the conditional update race to a terminal close', async () => {
  const firstEvidence = { source: 'durable-callback', status: '00' };
  const result = callback('STATUS', '00');
  const { admin, state } = makeAdmin(
   payment(),
   attempt({
    state: 'RECEIVED',
    result_fingerprint: callbackFingerprint(result),
    result_json: firstEvidence,
    processing_lease_token: '123e4567-e89b-42d3-a456-426614174555',
    processing_lease_expires_at: new Date(Date.now() - 1_000).toISOString(),
    processing_lease_generation: 1,
   }),
   {
    beforeFirstPaymentUpdate: (row) => {
     row.status = 'EXPIRED';
    },
   },
  );
  mocks.createAdminClient.mockReturnValue(admin);

  const response = await invoke(result);

  expect(await response.json()).toMatchObject({
   payment: { status: 'EXPIRED' },
   next_action: 'ACK_AND_QUARANTINE',
  });
  expect(state.payment).toMatchObject({
   status: 'EXPIRED',
   fiuu_vt_review_required: true,
   fiuu_vt_reconciliation_state: 'LATE_SUCCESS_REVIEW',
  });
  expect(state.attempt).toMatchObject({
   state: 'QUARANTINED',
   result_json: {
    first: firstEvidence,
    replay: expect.objectContaining({ status: '00', opType: 'STATUS' }),
    quarantinedAt: expect.any(String),
   },
  });
  expect(state.rpcCalls.some((call) => (
   call.name === 'complete_pos_fiuu_vt_callback_processing'
  ))).toBe(false);
 });

 it('rejects a turnover callback from a different official tablet enrollment', async () => {
  const { admin } = makeAdmin(payment({
   created_by: 'previous-cashier',
   shift_id: 'closed-shift-1',
   status: 'QUARANTINED',
   fiuu_vt_review_required: true,
  }));
  mocks.createAdminClient.mockReturnValue(admin);
  mocks.assertOfficialPosDevice.mockResolvedValue({
   id: 'device-2',
   deviceCode: 'POS-BR001-OTHER',
   branchCode: 'BR001',
   enrollmentGeneration: 2,
  });

  const response = await invoke(callback('STATUS', '55'));

  expect(response.status).toBe(403);
 });

 it('preserves PAID and flags a later VOID for reversal review', async () => {
  const { admin, state } = makeAdmin(
   payment({ status: 'PAID', provider_transaction_id: TRANSACTION_ID }),
   attempt({ op_type: 'VOID' }),
  );
  mocks.createAdminClient.mockReturnValue(admin);

  const response = await invoke(callback('VOID', '44'));

  expect(await response.json()).toMatchObject({
   payment: { status: 'PAID' },
   next_action: 'ACK_AND_QUARANTINE',
  });
  expect(state.payment).toMatchObject({
   status: 'PAID',
   fiuu_vt_review_required: true,
   fiuu_vt_reconciliation_state: 'REVERSAL_REVIEW',
  });
 });

 it('flags even a just-expired success when the payment was already closed', async () => {
  const { admin, state } = makeAdmin(
   payment({ status: 'EXPIRED' }),
   attempt({
    state: 'EXPIRED',
    expires_at: new Date(Date.now() - 10_000).toISOString(),
   }),
  );
  mocks.createAdminClient.mockReturnValue(admin);

  const response = await invoke(callback('STATUS', '00'));

  expect(await response.json()).toMatchObject({
   payment: { status: 'EXPIRED' },
   next_action: 'ACK_AND_QUARANTINE',
  });
  expect(state.payment).toMatchObject({
   status: 'EXPIRED',
   fiuu_vt_review_required: true,
   fiuu_vt_reconciliation_state: 'LATE_SUCCESS_REVIEW',
  });
 });

 it('acknowledges duplicate success on REPORTED without triggering fulfilment again', async () => {
  const { admin, state } = makeAdmin(
   payment({ status: 'REPORTED', provider_transaction_id: TRANSACTION_ID }),
   attempt(),
  );
  mocks.createAdminClient.mockReturnValue(admin);

  const response = await invoke(callback('STATUS', '00'));

  expect(await response.json()).toMatchObject({
   payment: { status: 'REPORTED' },
   next_action: 'ACK_ONLY',
  });
  expect(state.paymentUpdates).toHaveLength(0);
  expect(state.attempt).toMatchObject({ state: 'CONSUMED' });
 });

 it('keeps a late SALE success on the released original order without reviewing the next checkout', async () => {
  const releasedAt = new Date(Date.now() - 5_000).toISOString();
  const { admin, state } = makeAdmin(
   payment({ fiuu_vt_cashier_released_at: releasedAt }),
   attempt({ op_type: 'SALE', state: 'LAUNCHED' }),
  );
  mocks.createAdminClient.mockReturnValue(admin);

  const response = await invoke(callback('SALE', '00'));

  expect(await response.json()).toMatchObject({
   payment: { id: PAYMENT_ID, status: 'QUARANTINED' },
   next_action: 'ACK_AND_QUARANTINE',
  });
  expect(state.payment).toMatchObject({
   status: 'QUARANTINED',
   provider_transaction_id: TRANSACTION_ID,
   provider_result: expect.objectContaining({ opType: 'SALE', status: '00' }),
   fiuu_vt_review_required: true,
   fiuu_vt_reconciliation_state: 'LATE_SUCCESS_REVIEW',
  });
  expect(state.attempt).toMatchObject({ state: 'QUARANTINED' });
  expect(state.rpcCalls).toContainEqual(expect.objectContaining({
   name: 'quarantine_pos_fiuu_vt_callback_review',
   args: expect.objectContaining({
    p_payment_id: PAYMENT_ID,
    p_attempt_id: ATTEMPT_ID,
    p_provider_transaction_id: TRANSACTION_ID,
   }),
  }));
  expect(state.rpcCalls.some((call) => call.name === 'mark_pos_fiuu_vt_review')).toBe(false);
 });

 it('uses the row-locked release snapshot when cashier release commits after the route read', async () => {
  const releasedAt = new Date().toISOString();
  const { admin, state } = makeAdmin(
   payment({ fiuu_vt_cashier_released_at: null }),
   attempt({ op_type: 'SALE', state: 'LAUNCHED' }),
   {
    beforeCallbackClaim: (paymentRow) => {
     paymentRow.fiuu_vt_cashier_released_at = releasedAt;
    },
   },
  );
  mocks.createAdminClient.mockReturnValue(admin);

  const response = await invoke(callback('SALE', '00'));

  expect(await response.json()).toMatchObject({
   payment: { id: PAYMENT_ID, status: 'QUARANTINED' },
   next_action: 'ACK_AND_QUARANTINE',
  });
  expect(state.payment).toMatchObject({
   status: 'QUARANTINED',
   fiuu_vt_cashier_released_at: releasedAt,
   provider_transaction_id: TRANSACTION_ID,
   fiuu_vt_reconciliation_state: 'LATE_SUCCESS_REVIEW',
  });
 });

 it('acknowledges an exact replay of a quarantined callback without duplicating review evidence', async () => {
  const result = callback('SALE', '00');
  const fingerprint = callbackFingerprint(result);
  const { admin, state } = makeAdmin(
   payment({
    status: 'QUARANTINED',
    fiuu_vt_review_required: true,
    fiuu_vt_reconciliation_state: 'LATE_SUCCESS_REVIEW',
    fiuu_vt_cashier_released_at: new Date().toISOString(),
   }),
   attempt({
    op_type: 'SALE',
    state: 'QUARANTINED',
    result_fingerprint: fingerprint,
    result_json: { status: '00', opType: 'SALE' },
   }),
  );
  mocks.createAdminClient.mockReturnValue(admin);

  const response = await invoke(result);

  expect(await response.json()).toMatchObject({
   payment: { id: PAYMENT_ID, status: 'QUARANTINED' },
   next_action: 'ACK_ONLY',
  });
  expect(state.attemptUpdates).toHaveLength(0);
  expect(state.paymentUpdates).toHaveLength(0);
  expect(state.rpcCalls.some((call) => (
   call.name === 'mark_pos_fiuu_vt_review_status_aware'
  ))).toBe(false);
 });
});

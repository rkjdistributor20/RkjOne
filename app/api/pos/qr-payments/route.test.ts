import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
 assertActivePosShiftMember: vi.fn(),
 assertAreaManagerScheduledForPos: vi.fn(),
 assertCanAccessPosBranch: vi.fn(),
 assertOfficialPosDevice: vi.fn(),
 createFiuuDynamicQr: vi.fn(),
 createAdminClient: vi.fn(),
 createClient: vi.fn(),
 enforceRateLimit: vi.fn(),
 getCurrentProfile: vi.fn(),
 getFiuuVtFreshSaleReadinessError: vi.fn(),
 getOpenPosBranchShiftId: vi.fn(),
 getFiuuOpaConfig: vi.fn(),
 getFiuuOpaConfigurationFingerprint: vi.fn(),
 getPosQrPaymentMode: vi.fn(),
 inventoryRpc: vi.fn(),
 isFiuuOpaEnabledForBranch: vi.fn(),
 isFiuuOpaRolloutActive: vi.fn(),
 isFiuuVtEnabledForBranch: vi.fn(),
 isFiuuVtNewSaleEnabledForBranch: vi.fn(),
 posAccessErrorStatus: vi.fn(),
}));

vi.mock('@/lib/auth/session', () => ({
 getCurrentProfile: mocks.getCurrentProfile,
}));
vi.mock('@/lib/security/rate-limit', () => ({
 enforceRateLimit: mocks.enforceRateLimit,
}));
vi.mock('@/lib/pos/access', () => ({
 assertActivePosShiftMember: mocks.assertActivePosShiftMember,
 assertAreaManagerScheduledForPos: mocks.assertAreaManagerScheduledForPos,
 assertCanAccessPosBranch: mocks.assertCanAccessPosBranch,
 getOpenPosBranchShiftId: mocks.getOpenPosBranchShiftId,
 posAccessErrorStatus: mocks.posAccessErrorStatus,
}));
vi.mock('@/lib/pos/device-auth', () => ({
 assertOfficialPosDevice: mocks.assertOfficialPosDevice,
}));
vi.mock('@/lib/pos/fiuu-vt-sale-readiness', () => ({ getFiuuVtFreshSaleReadinessError: mocks.getFiuuVtFreshSaleReadinessError }));
vi.mock('@/lib/supabase/inventory-rpc', () => ({
 inventoryRpc: mocks.inventoryRpc,
}));
vi.mock('@/lib/supabase/server', () => ({
 createClient: mocks.createClient,
}));
vi.mock('@/lib/supabase/admin', () => ({
 createAdminClient: mocks.createAdminClient,
}));
vi.mock('@/lib/pos/fiuu', () => ({
 FIUU_CALLBACK_GRACE_MS: 20 * 60 * 1000,
 createFiuuDynamicQr: mocks.createFiuuDynamicQr,
 getFiuuEnvironment: vi.fn(() => 'sandbox'),
 getFiuuOpaConfig: mocks.getFiuuOpaConfig,
 getFiuuOpaConfigurationFingerprint: mocks.getFiuuOpaConfigurationFingerprint,
 getPosQrPaymentMode: mocks.getPosQrPaymentMode,
 isFiuuOpaApplicationUnavailable: vi.fn(() => false),
 isFiuuOpaDefinitiveRejection: vi.fn(() => false),
 isFiuuReconciliationExpired: vi.fn(() => false),
 malaysiaBusinessDate: vi.fn(() => '2026-11-03'),
}));
vi.mock('@/lib/pos/fiuu-opa-server', () => ({
 isFiuuOpaEnabledForBranch: mocks.isFiuuOpaEnabledForBranch,
 isFiuuOpaRolloutActive: mocks.isFiuuOpaRolloutActive,
}));
vi.mock('@/lib/pos/fiuu-cloudecr', () => ({
 buildFiuuCloudEcrReferenceId: vi.fn(),
 getFiuuCloudEcrConfig: vi.fn(),
}));
vi.mock('@/lib/pos/fiuu-cloudecr-runtime', () => ({
 sendFiuuCloudEcrSale: vi.fn(),
}));
vi.mock('@/lib/pos/fiuu-cloudecr-server', () => ({
 getFiuuCloudEcrValiditySeconds: vi.fn(),
 isFiuuCloudEcrEnabledForBranch: vi.fn(() => false),
}));
vi.mock('@/lib/pos/fiuu-vt', () => ({
 buildFiuuVtOrderId: vi.fn((id: string) => `RKJ_${id.replaceAll('-', '').toUpperCase()}`),
}));
vi.mock('@/lib/pos/fiuu-vt-reliability', () => ({
 FIUU_VT_RECONCILIATION_QUARANTINE_MS: 30_000,
}));
vi.mock('@/lib/pos/fiuu-vt-server', () => ({
 getFiuuVtValiditySeconds: vi.fn(() => 900),
 isFiuuVtEnabledForBranch: mocks.isFiuuVtEnabledForBranch,
 isFiuuVtNewSaleEnabledForBranch: mocks.isFiuuVtNewSaleEnabledForBranch,
}));
import { GET, POST } from './route';
import { createPosQrPayment, findOriginalFiuuVtPayment, PosQrPaymentError } from '../../../../lib/pos/api';
import { shouldKeepPosQrAttemptKey } from '../../../../lib/pos/payment-idempotency';
vi.mock('@/lib/pos/payment-idempotency', async () => import('../../../../lib/pos/payment-idempotency'));

const ORGANIZATION_ID = '66666666-6666-4666-8666-666666666666';
const BRANCH_ID = '33333333-3333-4333-8333-333333333333';
const SHIFT_ID = '44444444-4444-4444-8444-444444444444';
const PRODUCT_ID = '88888888-8888-4888-8888-888888888888';
const SCOPE = {
 organizationId: ORGANIZATION_ID,
 branchId: BRANCH_ID,
 branchCode: 'BR001',
};
const OPA_CONFIG = {
 applicationCode: 'APP001',
 secretKey: 'secret-001',
 storeId: 'STORE001',
 terminalId: 'TERM001',
 credentialVersion: 'cred-v1',
 channelId: '24' as const,
 environment: 'sandbox' as const,
 precreateUrl: 'https://sandbox-payment.fiuu.com/RMS/API/MOLOPA/precreate.php',
 inquiryUrl: 'https://sandbox-api.fiuu.com/RMS/API/MOLOPA/inquiry.php',
 reversalUrl: 'https://sandbox-api.fiuu.com/RMS/API/MOLOPA/reversal.php',
 validitySeconds: 180,
};

function arrangeReadyPaymentPath() {
 const inventoryLocationQuery = {
  select: vi.fn(),
  eq: vi.fn(),
  maybeSingle: vi.fn().mockResolvedValue({
   data: { id: '77777777-7777-4777-8777-777777777777' },
   error: null,
  }),
 };
 inventoryLocationQuery.select.mockReturnValue(inventoryLocationQuery);
 inventoryLocationQuery.eq.mockReturnValue(inventoryLocationQuery);

 const productsQuery = {
  select: vi.fn(),
  eq: vi.fn(),
  in: vi.fn().mockResolvedValue({
   data: [{ id: PRODUCT_ID, price: 2.5 }],
   error: null,
  }),
 };
 productsQuery.select.mockReturnValue(productsQuery);
 productsQuery.eq.mockReturnValue(productsQuery);

 const supabase = {
  from: vi.fn((table: string) => (
   table === 'inventory_locations' ? inventoryLocationQuery : productsQuery
  )),
  rpc: vi.fn().mockResolvedValue({ data: null, error: null }),
 };
 mocks.createClient.mockResolvedValue(supabase);
 mocks.inventoryRpc.mockResolvedValue({ data: null, error: null });

 const adminQuery = {
  update: vi.fn(),
  select: vi.fn(),
  insert: vi.fn(),
  eq: vi.fn(),
  in: vi.fn(),
  is: vi.fn(),
  lte: vi.fn().mockResolvedValue({ data: null, error: null }),
  contains: vi.fn(),
  limit: vi.fn(),
  maybeSingle: vi.fn().mockResolvedValue({ data: null, error: null }),
  single: vi.fn().mockResolvedValue({ data: { id: 'payment-id' }, error: null }),
 };
 adminQuery.update.mockReturnValue(adminQuery);
 adminQuery.select.mockReturnValue(adminQuery);
 adminQuery.insert.mockReturnValue(adminQuery);
 adminQuery.eq.mockReturnValue(adminQuery);
 adminQuery.in.mockReturnValue(adminQuery);
 adminQuery.is.mockReturnValue(adminQuery);
 adminQuery.contains.mockReturnValue(adminQuery);
 adminQuery.limit.mockReturnValue(adminQuery);
 const admin = { from: vi.fn().mockReturnValue(adminQuery) };
 mocks.createAdminClient.mockReturnValue(admin);

 return { admin, adminQuery };
}

function paymentRequest(cartSessionId?: string) {
 return new Request('http://localhost/api/pos/qr-payments', {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({
   idempotency_key: 'fiuu-opa-br001-attempt-0001',
   branchId: BRANCH_ID,
   shiftId: SHIFT_ID,
   ...(cartSessionId ? { cart_session_id: cartSessionId } : {}),
   payment_method: 'QR',
   cash_amount: 0,
   qr_amount: 2.5,
   items: [{ product_id: PRODUCT_ID, quantity: 1 }],
  }),
 });
}

beforeEach(() => {
 vi.clearAllMocks();
 mocks.enforceRateLimit.mockReturnValue(null);
 mocks.getCurrentProfile.mockResolvedValue({
  id: '55555555-5555-4555-8555-555555555555',
  organization_id: ORGANIZATION_ID,
  role: 'STAFF',
 });
 mocks.getPosQrPaymentMode.mockReturnValue('fiuu');
 mocks.getFiuuVtFreshSaleReadinessError.mockReturnValue(null);
 mocks.getOpenPosBranchShiftId.mockResolvedValue(SHIFT_ID);
 mocks.createClient.mockResolvedValue({});
 mocks.assertCanAccessPosBranch.mockResolvedValue(undefined);
 mocks.assertAreaManagerScheduledForPos.mockResolvedValue(undefined);
 mocks.assertOfficialPosDevice.mockResolvedValue({
  id: '77777777-7777-4777-8777-777777777777',
  branchCode: 'BR001',
  deviceCode: 'POS-BR001-TEST',
  enrollmentGeneration: 1,
 });
 mocks.assertActivePosShiftMember.mockResolvedValue(undefined);
 mocks.posAccessErrorStatus.mockReturnValue(403);
 mocks.isFiuuOpaEnabledForBranch.mockReturnValue(false);
 mocks.isFiuuVtEnabledForBranch.mockReturnValue(false);
 mocks.isFiuuVtNewSaleEnabledForBranch.mockReturnValue(false);
 mocks.getFiuuOpaConfig.mockReturnValue(OPA_CONFIG);
 mocks.getFiuuOpaConfigurationFingerprint.mockReturnValue('a'.repeat(64));
 mocks.isFiuuOpaRolloutActive.mockResolvedValue(false);
});

afterEach(() => {
 vi.restoreAllMocks();
 vi.unstubAllGlobals();
});

describe('Fiuu VT conflict: recover the old order without a second SALE', () => {
 const paymentId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
 const orderId = `RKJ_${paymentId.replaceAll('-', '').toUpperCase()}`;
 function arrangeConflict(difference: Record<string, unknown> = {}, overrides: Record<string, unknown> = {}, lookup = false) {
  mocks.getPosQrPaymentMode.mockReturnValue('fiuu_vt');
  mocks.isFiuuVtEnabledForBranch.mockReturnValue(true);
  mocks.isFiuuVtNewSaleEnabledForBranch.mockReturnValue(true);
  const { adminQuery } = arrangeReadyPaymentPath();
  if (!lookup) adminQuery.maybeSingle.mockResolvedValueOnce({ data: null, error: null }) // Idempotency key
   .mockResolvedValueOnce({ data: null, error: null }); // Paid-cart check
  adminQuery.maybeSingle.mockResolvedValueOnce({
    data: {
     id: paymentId, status: 'PENDING', amount_rm: 10, branch_id: BRANCH_ID, shift_id: SHIFT_ID,
     created_by: '55555555-5555-4555-8555-555555555555',
     provider: 'fiuu_vt', provider_order_id: orderId, expires_at: '2026-11-30T11:37:54Z',
     fiuu_vt_cashier_released_at: null,
     sale_payload: {
      branchId: BRANCH_ID, shiftId: SHIFT_ID, cart_session_id: 'previous-cart-001',
      payment_method: 'QR', cash_amount: 0, qr_amount: 10,
      items: [{ product_id: PRODUCT_ID, quantity: 4 }],
      fiuu_branch_code: 'BR001', fiuu_device_id: '77777777-7777-4777-8777-777777777777',
      fiuu_device_code: 'POS-BR001-TEST', fiuu_enrollment_generation: 1, ...difference,
     }, ...overrides,
    },
    error: null,
   });
  return adminQuery;
 }

 function originalQrRequest() {
  return new Request(`http://localhost/api/pos/qr-payments?branch_id=${BRANCH_ID}&shift_id=${SHIFT_ID}&cart_session_id=new-cart-002`);
 }

 it('finds the original on the official tablet without a checkout POST or provider call', async () => {
  const query = arrangeConflict({}, {}, true);
  mocks.isFiuuVtNewSaleEnabledForBranch.mockReturnValue(false);
  const res = await GET(originalQrRequest());
  expect(res.status).toBe(200);
  expect(res.headers.get('cache-control')).toBe('private, no-store');
  expect(await res.json()).toMatchObject({
   blocked: true, blocking_vt_payment: { id: paymentId, amountRm: 10, newCartSessionId: 'new-cart-002' },
  });
  expect(query.eq).toHaveBeenCalledWith('organization_id', ORGANIZATION_ID);
  expect(query.eq).toHaveBeenCalledWith('branch_id', BRANCH_ID);
  expect(query.eq).toHaveBeenCalledWith('shift_id', SHIFT_ID);
  expect(query.contains).toHaveBeenCalledWith('sale_payload', expect.objectContaining({ fiuu_enrollment_generation: 1 }));
  expect(mocks.assertActivePosShiftMember).toHaveBeenCalled();
  expect(mocks.assertOfficialPosDevice).toHaveBeenCalledWith(expect.anything(), BRANCH_ID, { recordSeen: false });
  expect(query.insert).not.toHaveBeenCalled();
  expect(query.update).not.toHaveBeenCalled();
  expect(mocks.createFiuuDynamicQr).not.toHaveBeenCalled();
 });

 it('returns no active blocker without writing when the tablet lane is clear', async () => {
  arrangeConflict({}, {}, true).maybeSingle.mockReset().mockResolvedValue({ data: null, error: null });
  const res = await GET(originalQrRequest());
  expect(await res.json()).toEqual({ blocked: false, blocking_vt_payment: null });
 });

 it.each([
  [{}, { created_by: 'other-cashier' }],
  [{ cart_session_id: 'new-cart-002' }, {}],
  [{ payment_method: 'MIXED', cash_amount: 2 }, {}],
  [{ fiuu_enrollment_generation: 2 }, {}],
  [{}, { fiuu_vt_cashier_released_at: '2026-11-30T11:42:00.000Z' }],
 ])('does not expose recovery identities outside the permitted checkout scope %#', async (sale, row) => {
  const query = arrangeConflict(sale, row, true);
  const res = await GET(originalQrRequest());
  expect(res.status).toBe(200);
  expect(await res.json()).toEqual({ blocked: true, blocking_vt_payment: null });
  expect(query.insert).not.toHaveBeenCalled();
  expect(query.update).not.toHaveBeenCalled();
 });

 it('rejects a stale shift or unauthorized official device before looking up any payment', async () => {
  arrangeConflict({}, {}, true);
  mocks.getOpenPosBranchShiftId.mockResolvedValueOnce('previous-shift');
  expect((await GET(originalQrRequest())).status).toBe(409);
  mocks.assertOfficialPosDevice.mockRejectedValueOnce(new Error('Unauthorised tablet'));
  expect((await GET(originalQrRequest())).status).toBe(403);
  expect(mocks.createAdminClient).not.toHaveBeenCalled();
 });

 it('requests the original via GET independently of starting a sale', async () => {
  arrangeConflict({}, {}, true);
  const fetch = vi.fn(async (url: string, init: RequestInit) => GET(new Request(new URL(url, 'http://localhost'), init)));
  vi.stubGlobal('fetch', fetch);
  expect(await findOriginalFiuuVtPayment(BRANCH_ID, SHIFT_ID, 'new-cart-002')).toMatchObject({
   blocked: true, payment: { id: paymentId, orderId },
  });
  expect(fetch.mock.calls[0]?.[1].method ?? 'GET').toBe('GET');
 });

 it('allows an authorized cashier to select the original full QR, not the new cart', async () => {
  const query = arrangeConflict();
  const res = await POST(paymentRequest('new-cart-002'));
  expect(res.status).toBe(409);
  const data = await res.json();
  expect(data).toMatchObject({
   mode: 'FIUU_ACTIVE_ATTEMPT_EXISTS',
   blocking_vt_payment: { id: paymentId, orderId, status: 'PENDING', amountRm: 10, newCartSessionId: 'new-cart-002' },
  });
  expect(JSON.parse(data.blocking_vt_payment.cartFingerprint).cartSessionId).toBe('previous-cart-001');
  expect(data.blocking_vt_payment).not.toHaveProperty('sale_payload');
  expect(query.insert).not.toHaveBeenCalled();
  expect(mocks.createFiuuDynamicQr).not.toHaveBeenCalled();
 });

 it.each([
  [{ payment_method: 'MIXED', cash_amount: 2 }, {}],
  [{ fiuu_enrollment_generation: 2 }, {}],
  [{ fiuu_device_code: 'POS-OTHER' }, {}],
  [{ fiuu_branch_code: 'BR004' }, {}],
  [{ cart_session_id: 'new-cart-002' }, {}],
  [{ cart_session_id: undefined }, {}],
  [{}, { created_by: 'other-cashier' }],
  [{}, { shift_id: 'other-shift' }],
  [{}, { provider_order_id: 'wrong-fiuu-order' }],
 ])('keeps the guard and suppresses recovery metadata for unsafe scope %#', async (sale, row) => {
  const query = arrangeConflict(sale, row);
  const res = await POST(paymentRequest('new-cart-002'));
  expect(res.status).toBe(409);
  expect(await res.json()).not.toHaveProperty('blocking_vt_payment');
  expect(query.insert).not.toHaveBeenCalled();
 });

 it('preserves validated conflict information in the client error without treating it as payment success', async () => {
  arrangeConflict();
  vi.stubGlobal('fetch', vi.fn(async () => POST(paymentRequest('new-cart-002'))));
  await expect(createPosQrPayment({
   branchId: BRANCH_ID, shiftId: SHIFT_ID, cart_session_id: 'new-cart-002',
   payment_method: 'QR', cash_amount: 0, qr_amount: 2.5, items: [{ product_id: PRODUCT_ID, quantity: 1 }],
  }, 'fiuu-vt-client-attempt-0002')).rejects.toMatchObject({
   name: 'PosQrPaymentError', status: 409,
   blockingVtPayment: { id: paymentId, amountRm: 10, status: 'PENDING' },
  });
 });
});

describe('Fiuu VT create with a lost server response', () => {
 it.each(['offline', 'gateway 502'])('reuses the committed attempt after %s', async (fault) => {
  mocks.getPosQrPaymentMode.mockReturnValue('fiuu_vt');
  mocks.isFiuuVtEnabledForBranch.mockReturnValue(true);
  mocks.isFiuuVtNewSaleEnabledForBranch.mockReturnValue(true);
  const { adminQuery } = arrangeReadyPaymentPath();
  const payload = {
   branchId: BRANCH_ID,
   shiftId: SHIFT_ID,
   cart_session_id: 'cart-vt-network-test',
   payment_method: 'QR' as const,
   cash_amount: 0,
   qr_amount: 2.5,
   items: [{ product_id: PRODUCT_ID, quantity: 1 }],
  };
  const originalKey = 'fiuu-vt-br001-attempt-0001';
  let firstResponse: unknown;
  vi.stubGlobal('fetch', vi.fn(async (url, init) => {
   const response = await POST(new Request(new URL(url, 'http://localhost'), init));
   if (!firstResponse) {
    expect(response.status).toBeLessThan(300);
    firstResponse = await response.json();
    const [saved] = adminQuery.insert.mock.calls[0];
    adminQuery.maybeSingle.mockResolvedValueOnce({ data: saved, error: null });
    // Turning off fresh sales must not hide the original payment on retry.
    mocks.isFiuuVtNewSaleEnabledForBranch.mockReturnValue(false);
    if (fault === 'offline') throw new TypeError('Network connection lost');
    return new Response('Bad Gateway', { status: 502 });
   }
   return response;
  }));
  let retainedKey = originalKey;
  await expect(createPosQrPayment(payload, retainedKey).catch((error: unknown) => {
   if (!shouldKeepPosQrAttemptKey(error instanceof PosQrPaymentError ? error : null)) {
    retainedKey = 'fiuu-vt-br001-should-not-replace';
   }
   throw error;
  })).rejects.toBeInstanceOf(fault === 'offline' ? TypeError : PosQrPaymentError);

  const retry = await createPosQrPayment(payload, retainedKey);
  const [saved] = adminQuery.insert.mock.calls[0];
  expect(retainedKey).toBe(originalKey);
  expect(retry).toMatchObject({ reused_reason: 'IDEMPOTENCY_KEY_REUSED',
   payment: { id: saved.id, provider_order_id: saved.provider_order_id, status: 'PENDING', reused: true } });
  expect(adminQuery.insert).toHaveBeenCalledTimes(1);
  expect(adminQuery.update.mock.calls.every(([row]) => row.status !== 'PAID'
   && row.status !== 'CANCELLED')).toBe(true);
  expect(mocks.createFiuuDynamicQr).not.toHaveBeenCalled();
 });
});

describe('Fiuu VT new-sale branch gate', () => {
 it('rejects a fresh VT payment on a recovery-only branch without inserting it', async () => {
  mocks.getPosQrPaymentMode.mockReturnValue('fiuu_vt');
  mocks.isFiuuVtEnabledForBranch.mockReturnValue(true);
  const { adminQuery } = arrangeReadyPaymentPath();

  const response = await POST(paymentRequest());

  expect(response.status).toBe(409);
  await expect(response.json()).resolves.toMatchObject({ mode: 'FIUU_VT_BRANCH_NOT_ENABLED' });
  expect(adminQuery.maybeSingle).toHaveBeenCalledTimes(3);
  expect(adminQuery.insert).not.toHaveBeenCalled();
 });
});

describe('authenticated QR replay before current-sale validation', () => {
 const cart = 'cart-1797246000000-original';
 function original(change: Record<string, unknown> = {}) {
  return {
   id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', amount_rm: 2.5,
   branch_id: BRANCH_ID, shift_id: SHIFT_ID, created_by: '55555555-5555-4555-8555-555555555555',
   provider: 'fiuu_vt', status: 'PAID', gateway_ref: '9000000001', checkout_url: null,
   expires_at: '2026-01-01T00:00:00Z', provider_order_id: 'RKJ_AAAAAAAAAAAA4AAA8AAAAAAAAAAAAAAA',
   fiuu_vt_cashier_released_at: '2026-01-01T00:00:01Z',
   sale_payload: {
    branchId: BRANCH_ID, shiftId: SHIFT_ID, cart_session_id: cart, payment_method: 'QR',
    cash_amount: 0, qr_amount: 2.5, discount: 0, items: [{ product_id: PRODUCT_ID, quantity: 1 }],
    pricing_snapshot: [{ product_id: PRODUCT_ID, quantity: 1, unit_price: 2.5, line_total: 2.5 }],
    fiuu_environment: 'production', fiuu_device_id: '77777777-7777-4777-8777-777777777777',
    fiuu_device_code: 'POS-BR001-TEST', fiuu_enrollment_generation: 1,
   }, ...change,
  };
 }
 it('returns committed PAID original before released/stock/price/SOP/shift/config/protocol gates', async () => {
  const { adminQuery } = arrangeReadyPaymentPath();
  adminQuery.maybeSingle.mockResolvedValueOnce({ data: original(), error: null });
  mocks.getPosQrPaymentMode.mockReturnValue('manual');
  mocks.inventoryRpc.mockRejectedValue(new Error('SOP changed'));
  mocks.assertActivePosShiftMember.mockRejectedValue(new Error('shift closed'));
  mocks.assertAreaManagerScheduledForPos.mockRejectedValue(new Error('schedule changed'));
  mocks.getFiuuVtFreshSaleReadinessError.mockReturnValue('update required');
  const response = await POST(paymentRequest(cart));
  expect(response.status).toBe(200);
  expect(await response.json()).toMatchObject({ payment: { status: 'PAID', environment: 'production', gateway_ref: '9000000001', reused: true } });
  expect(mocks.inventoryRpc).not.toHaveBeenCalled();
  expect(mocks.assertActivePosShiftMember).not.toHaveBeenCalled();
  expect(mocks.assertAreaManagerScheduledForPos).not.toHaveBeenCalled();
  expect(mocks.getFiuuVtFreshSaleReadinessError).not.toHaveBeenCalled();
  expect(adminQuery.insert).not.toHaveBeenCalled();expect(adminQuery.update).not.toHaveBeenCalled();
  expect(mocks.createFiuuDynamicQr).not.toHaveBeenCalled();
 });
 it.each([
  { created_by: 'different-actor' }, { branch_id: 'other-branch' }, { shift_id: 'other-shift' }, { amount_rm: 3 },
 ])('rejects a conflicting scope or amount before returning original %o', async change => {
  const { adminQuery } = arrangeReadyPaymentPath();adminQuery.maybeSingle.mockResolvedValueOnce({ data: original(change), error: null });
  const response = await POST(paymentRequest(cart));expect(response.status).toBe(409);expect(adminQuery.insert).not.toHaveBeenCalled();
 });
 it.each([
  { fiuu_device_id: 'other-device' }, { fiuu_enrollment_generation: 2 }, { cart_session_id: 'different-cart' },
  { items: [{ product_id: PRODUCT_ID, quantity: 2 }] }, { payment_method: 'MIXED', cash_amount: 1 },
 ])('rejects a conflicting bound request or device %o', async change => {
  const { adminQuery } = arrangeReadyPaymentPath();const p=original();
  adminQuery.maybeSingle.mockResolvedValueOnce({ data: { ...p, sale_payload: { ...p.sale_payload, ...change } }, error: null });
  expect((await POST(paymentRequest(cart))).status).toBe(409);expect(adminQuery.insert).not.toHaveBeenCalled();
 });
 it('fails closed on unavailable original-key lookup instead of creating a second payment', async () => {
  const { adminQuery } = arrangeReadyPaymentPath();adminQuery.maybeSingle.mockResolvedValueOnce({ data: null, error: { message: 'unavailable' } });
  expect((await POST(paymentRequest(cart))).status).toBe(503);expect(adminQuery.insert).not.toHaveBeenCalled();
 });
 it('blocks a committed CASH cart from opening a fresh QR after response loss', async () => {
  const { admin, adminQuery } = arrangeReadyPaymentPath();
  adminQuery.maybeSingle.mockResolvedValueOnce({data:null,error:null}).mockResolvedValueOnce({data:{id:'committed-cash'},error:null});
  const response=await POST(paymentRequest(cart));expect(response.status).toBe(409);
  expect(await response.json()).toMatchObject({mode:'POS_CART_ALREADY_PAID'});
  expect(admin.from).toHaveBeenCalledWith('pos_transactions');expect(adminQuery.eq).toHaveBeenCalledWith('offline_id',`cash-cart:${SHIFT_ID}:${cart}`);
  expect(mocks.inventoryRpc).not.toHaveBeenCalled();expect(adminQuery.insert).not.toHaveBeenCalled();
 });
 it('keeps a released unresolved original held and does not instruct same-customer recharging', async () => {
  const { adminQuery }=arrangeReadyPaymentPath();adminQuery.maybeSingle.mockResolvedValueOnce({data:original({status:'QUARANTINED'}),error:null});
  const response=await POST(paymentRequest(cart));expect(response.status).toBe(409);
  expect(await response.json()).toMatchObject({mode:'FIUU_ATTEMPT_CASHIER_RELEASED',error:expect.stringContaining('jangan caj semula pelanggan yang sama')});expect(adminQuery.insert).not.toHaveBeenCalled();
 });
 it('enforces the fresh VT protocol gate only when no original or active payment exists', async () => {
  mocks.getPosQrPaymentMode.mockReturnValue('fiuu_vt');mocks.isFiuuVtEnabledForBranch.mockReturnValue(true);mocks.isFiuuVtNewSaleEnabledForBranch.mockReturnValue(true);
  mocks.getFiuuVtFreshSaleReadinessError.mockReturnValue('update required');const {adminQuery}=arrangeReadyPaymentPath();
  const response=await POST(paymentRequest(cart));expect(response.status).toBe(409);expect(await response.json()).toMatchObject({mode:'FIUU_VT_SALE_UPDATE_REQUIRED'});
  expect(mocks.getFiuuVtFreshSaleReadinessError).toHaveBeenCalledOnce();expect(adminQuery.insert).not.toHaveBeenCalled();
 });
});

describe('Fiuu OPA payment rollout gate', () => {
 it('fails closed when the organization and branch tuple is not configured', async () => {
  const { adminQuery } = arrangeReadyPaymentPath();
  const response = await POST(paymentRequest());

  expect(response.status).toBe(409);
  await expect(response.json()).resolves.toMatchObject({
   mode: 'FIUU_OPA_BRANCH_NOT_ENABLED',
  });
  expect(mocks.isFiuuOpaEnabledForBranch).toHaveBeenCalledWith(SCOPE);
  expect(mocks.inventoryRpc).not.toHaveBeenCalled();
  expect(adminQuery.insert).not.toHaveBeenCalled();
  expect(adminQuery.update).not.toHaveBeenCalled();
 });

 it('fails closed before stock or payment writes when rollout mapping is partial', async () => {
  const { adminQuery } = arrangeReadyPaymentPath();
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
  mocks.isFiuuOpaEnabledForBranch.mockImplementation(() => {
   throw new Error('Konfigurasi Fiuu OPA BR001 tidak lengkap');
  });

  const response = await POST(paymentRequest());

  expect(response.status).toBe(503);
  await expect(response.json()).resolves.toEqual({
   error: 'Konfigurasi pilot Fiuu OPA tidak sah. Hubungi HQ.',
  });
  expect(mocks.isFiuuOpaEnabledForBranch).toHaveBeenCalledWith(SCOPE);
  expect(mocks.inventoryRpc).not.toHaveBeenCalled();
  expect(adminQuery.insert).not.toHaveBeenCalled();
  expect(adminQuery.update).not.toHaveBeenCalled();
 });

 it('fails closed before insert or provider pre-create when the full rollout is not ACTIVE', async () => {
  mocks.isFiuuOpaEnabledForBranch.mockReturnValue(true);
  const { admin, adminQuery } = arrangeReadyPaymentPath();

  const response = await POST(paymentRequest());

  expect(response.status).toBe(409);
  await expect(response.json()).resolves.toMatchObject({
   mode: 'FIUU_OPA_ROLLOUT_NOT_ACTIVE',
  });
  expect(mocks.isFiuuOpaRolloutActive).toHaveBeenCalledWith(
   admin,
   SCOPE,
   OPA_CONFIG,
  );
  expect(adminQuery.insert).not.toHaveBeenCalled();
  expect(mocks.createFiuuDynamicQr).not.toHaveBeenCalled();
 });
});

describe('paid cart protection', () => {
 it.each([
  { lookup: { data: { id: 'paid-payment' }, error: null }, status: 409 },
  { lookup: { data: null, error: { message: 'lookup unavailable' } }, status: 503 },
 ])('does not start Fiuu SALE if a cart is paid or cannot be checked ($status)', async ({ lookup, status }) => {
  mocks.isFiuuOpaEnabledForBranch.mockReturnValue(true);
  mocks.isFiuuOpaRolloutActive.mockResolvedValue(true);
  const { adminQuery } = arrangeReadyPaymentPath();
  adminQuery.maybeSingle
   .mockResolvedValueOnce({ data: null, error: null }) // idempotency lookup
   .mockResolvedValueOnce(lookup);
  const response = await POST(paymentRequest('paid-cart'));
  expect(response.status).toBe(status);
  expect(adminQuery.eq).toHaveBeenCalledWith('sale_payload->>cart_session_id', 'paid-cart');
  expect(adminQuery.eq).toHaveBeenCalledWith('status', 'PAID');
  expect(adminQuery.insert).not.toHaveBeenCalled();
  expect(mocks.createFiuuDynamicQr).not.toHaveBeenCalled();
  if (status === 409) await expect(response.json()).resolves.toMatchObject({ mode: 'POS_CART_ALREADY_PAID' });
 });
});

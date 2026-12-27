import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
 getCurrentProfile: vi.fn(),
 createAdminClient: vi.fn(),
 assertCanAccessPosBranch: vi.fn(),
 posAccessErrorStatus: vi.fn(),
 isFiuuReconciliationExpired: vi.fn(),
 recoverReportedFiuuVtPayment: vi.fn(),
}));

vi.mock('@/lib/auth/session', () => ({
 getCurrentProfile: mocks.getCurrentProfile,
}));
vi.mock('@/lib/supabase/admin', () => ({
 createAdminClient: mocks.createAdminClient,
}));
vi.mock('@/lib/pos/access', () => ({
 assertCanAccessPosBranch: mocks.assertCanAccessPosBranch,
 posAccessErrorStatus: mocks.posAccessErrorStatus,
}));
vi.mock('@/lib/pos/fiuu', () => ({
 isFiuuReconciliationExpired: mocks.isFiuuReconciliationExpired,
}));
vi.mock('@/lib/pos/fiuu-vt-reliability', () => ({
 recoverReportedFiuuVtPayment: mocks.recoverReportedFiuuVtPayment,
}));
vi.mock('@/lib/pos/fiuu-cloudecr', () => ({
 buildFiuuCloudEcrReferenceId: vi.fn(),
}));
vi.mock('@/lib/pos/fiuu-cloudecr-runtime', () => ({
 reconcileFiuuCloudEcrLast: vi.fn(),
}));
vi.mock('@/lib/pos/payment-fingerprint', () => ({
 posPaymentFingerprintFromSalePayload: vi.fn(() => null),
}));

import { GET } from './route';

const PAYMENT_ID = '11111111-1111-4111-8111-111111111111';
const BRANCH_ID = '33333333-3333-4333-8333-333333333333';
const SHIFT_ID = '44444444-4444-4444-8444-444444444444';
const TRANSACTION_ID = '22222222-2222-4222-8222-222222222222';

function payment(
 status: 'PENDING' | 'REPORTED' | 'PAID' | 'FAILED' | 'EXPIRED' | 'CANCELLED' | 'QUARANTINED',
 provider: 'fiuu' | 'fiuu_vt' = 'fiuu',
) {
 return {
  id: PAYMENT_ID,
  branch_id: BRANCH_ID,
  shift_id: SHIFT_ID,
  amount_rm: 12.5,
  status,
  provider,
  gateway_ref: 'TXN001',
  paid_at: status === 'PAID' ? '2026-10-26T01:00:00.000Z' : null,
  transaction_id: status === 'PAID' ? TRANSACTION_ID : null,
  expires_at: '2026-10-26T01:03:00.000Z',
  created_by: '55555555-5555-4555-8555-555555555555',
  provider_result: status === 'PENDING' ? null : { statusCode: '00' },
  provider_order_id: provider === 'fiuu_vt' ? 'RKJ_ORDER_001' : null,
  provider_transaction_id: provider === 'fiuu_vt' ? 'TXN001' : null,
  provider_sale_reported_at: provider === 'fiuu_vt'
   ? '2026-10-26T00:59:50.000Z'
   : null,
  provider_status_checked_at: '2026-10-26T01:00:00.000Z',
  fiuu_vt_review_required: false,
  fiuu_vt_reconciliation_state: null,
  sale_payload: {},
 };
}

beforeEach(() => {
 vi.clearAllMocks();
 mocks.getCurrentProfile.mockResolvedValue({
  id: '55555555-5555-4555-8555-555555555555',
  organization_id: '66666666-6666-4666-8666-666666666666',
  role: 'STAFF',
 });
 mocks.assertCanAccessPosBranch.mockResolvedValue(undefined);
 mocks.posAccessErrorStatus.mockReturnValue(403);
 mocks.isFiuuReconciliationExpired.mockReturnValue(false);
 mocks.recoverReportedFiuuVtPayment.mockResolvedValue('invalid_evidence');
});

describe('Fiuu VT reachability probe', () => {
 it('checks branch access without triggering payment recovery or looking up a receipt', async () => {
  const query = { select: vi.fn(), eq: vi.fn(), maybeSingle: vi.fn() };
  query.select.mockReturnValue(query);
  query.eq.mockReturnValue(query);
  query.maybeSingle.mockResolvedValue({ data: payment('REPORTED', 'fiuu_vt'), error: null });
  const from = vi.fn(() => query);
  const rpc = vi.fn();
  mocks.createAdminClient.mockReturnValue({ from, rpc });
  const request = new Request(`http://localhost/api/pos/qr-payments/${PAYMENT_ID}?probe=1`);
  const params = { params: Promise.resolve({ paymentId: PAYMENT_ID }) };
  const response = await GET(request, params);
  expect(await response.json()).toEqual({ id: PAYMENT_ID, orderId: 'RKJ_ORDER_001' });
  expect(response.headers.get('cache-control')).toBe('no-store, private');
  expect(mocks.recoverReportedFiuuVtPayment).not.toHaveBeenCalled();
  expect(from).toHaveBeenCalledTimes(1);
  expect(rpc).not.toHaveBeenCalled();
  mocks.assertCanAccessPosBranch.mockRejectedValueOnce(new Error('Outside branch'));
  expect((await GET(request, params)).status).toBe(403);
 });
});

describe('Fiuu OPA reported recovery', () => {
 it('returns pending status without polling the provider from a customer GET', async () => {
  const query = {
   select: vi.fn(),
   eq: vi.fn(),
   maybeSingle: vi.fn().mockResolvedValue({ data: payment('PENDING'), error: null }),
  };
  query.select.mockReturnValue(query);
  query.eq.mockReturnValue(query);
  const rpc = vi.fn();
  mocks.createAdminClient.mockReturnValue({
   from: vi.fn().mockReturnValue(query),
   rpc,
  });

  const response = await GET(
   new Request(`http://localhost/api/pos/qr-payments/${PAYMENT_ID}`),
   { params: Promise.resolve({ paymentId: PAYMENT_ID }) },
  );

  expect(response.status).toBe(200);
  await expect(response.json()).resolves.toMatchObject({
   payment: { id: PAYMENT_ID, status: 'PENDING' },
  });
  expect(rpc).not.toHaveBeenCalled();
 });

 it('keeps an unconfirmed Fiuu VT attempt pending after the display grace', async () => {
  mocks.isFiuuReconciliationExpired.mockReturnValue(true);
  const query = {
   select: vi.fn(),
   eq: vi.fn(),
   maybeSingle: vi.fn().mockResolvedValue({ data: payment('PENDING', 'fiuu_vt'), error: null }),
  };
  query.select.mockReturnValue(query);
  query.eq.mockReturnValue(query);
  mocks.createAdminClient.mockReturnValue({
   from: vi.fn().mockReturnValue(query),
   rpc: vi.fn(),
  });

  const response = await GET(
   new Request(`http://localhost/api/pos/qr-payments/${PAYMENT_ID}`),
   { params: Promise.resolve({ paymentId: PAYMENT_ID }) },
  );

  expect(response.status).toBe(200);
  await expect(response.json()).resolves.toMatchObject({
   payment: {
    id: PAYMENT_ID,
    status: 'PENDING',
    reconciliation_expired: true,
   },
  });
 });

 it.each([
  ['STATUS offline', { fiuu_vt_provider_error_code: '-100' }, true],
  ['SALE offline', { provider_result: { kind: 'ERROR', opType: 'SALE', errorCode: '-100' } }, true],
  ['other STATUS error', { fiuu_vt_provider_error_code: '5000' }, false],
  ['VOID offline', { provider_result: { kind: 'ERROR', opType: 'VOID', errorCode: '-100' } }, false],
  ['cashier already released', { fiuu_vt_provider_error_code: '-100', fiuu_vt_cashier_released_at: '2026-12-05T08:00:00Z' }, false],
  ['HQ review', { fiuu_vt_provider_error_code: '-100', fiuu_vt_review_required: true }, false],
 ])('exposes only an actionable offline pause: %s', async (_reason, overrides, paused) => {
  const query = {
   select: vi.fn(),
   eq: vi.fn(),
   maybeSingle: vi.fn().mockResolvedValue({ data: { ...payment('PENDING', 'fiuu_vt'), ...overrides }, error: null }),
  };
  query.select.mockReturnValue(query);
  query.eq.mockReturnValue(query);
  const rpc = vi.fn();
  mocks.createAdminClient.mockReturnValue({ from: vi.fn().mockReturnValue(query), rpc });

  const response = await GET(new Request(`http://localhost/api/pos/qr-payments/${PAYMENT_ID}`),
   { params: Promise.resolve({ paymentId: PAYMENT_ID }) });
  const body = await response.json();
  expect(body.payment).toMatchObject({ status: 'PENDING', fiuu_vt_status_offline: paused });
  expect(body.payment).not.toHaveProperty('provider_result');
  expect(rpc).not.toHaveBeenCalled();
 });

 it('never fabricates REPORTED when a stored STATUS success cannot be recovered', async () => {
  const pending = {
   ...payment('PENDING', 'fiuu_vt'),
   provider_result: {
    opType: 'STATUS',
    status: '00',
    orderId: 'RKJ_ORDER_001',
    transactionId: 'TXN001',
   },
  };
  const query = {
   select: vi.fn(),
   eq: vi.fn(),
   maybeSingle: vi.fn().mockResolvedValue({ data: pending, error: null }),
  };
  query.select.mockReturnValue(query);
  query.eq.mockReturnValue(query);
  const service = { from: vi.fn().mockReturnValue(query), rpc: vi.fn() };
  mocks.createAdminClient.mockReturnValue(service);

  const response = await GET(
   new Request(`http://localhost/api/pos/qr-payments/${PAYMENT_ID}`),
   { params: Promise.resolve({ paymentId: PAYMENT_ID }) },
  );

  await expect(response.json()).resolves.toMatchObject({
   payment: { id: PAYMENT_ID, status: 'PENDING' },
  });
  expect(mocks.recoverReportedFiuuVtPayment).toHaveBeenCalledWith(service, pending);
 });

 it('refreshes a closed-shift STATUS success after atomic quarantine', async () => {
  mocks.recoverReportedFiuuVtPayment.mockResolvedValue('quarantined');
  const pending = {
   ...payment('PENDING', 'fiuu_vt'),
   provider_result: {
    opType: 'STATUS',
    status: '00',
    orderId: 'RKJ_ORDER_001',
    transactionId: 'TXN001',
   },
  };
  const quarantined = {
   ...pending,
   status: 'QUARANTINED' as const,
   fiuu_vt_review_required: true,
   fiuu_vt_reconciliation_state: 'LATE_SUCCESS_REVIEW',
  };
  const query = {
   select: vi.fn(),
   eq: vi.fn(),
   maybeSingle: vi.fn()
    .mockResolvedValueOnce({ data: pending, error: null })
    .mockResolvedValueOnce({ data: quarantined, error: null }),
  };
  query.select.mockReturnValue(query);
  query.eq.mockReturnValue(query);
  const service = { from: vi.fn().mockReturnValue(query), rpc: vi.fn() };
  mocks.createAdminClient.mockReturnValue(service);

  const response = await GET(
   new Request(`http://localhost/api/pos/qr-payments/${PAYMENT_ID}`),
   { params: Promise.resolve({ paymentId: PAYMENT_ID }) },
  );

  await expect(response.json()).resolves.toMatchObject({
   payment: {
    id: PAYMENT_ID,
    status: 'QUARANTINED',
    fiuu_vt_review_required: true,
    fiuu_vt_reconciliation_state: 'LATE_SUCCESS_REVIEW',
   },
  });
 });

 it('replays durable Fiuu VT REPORTED evidence idempotently and keeps invalid evidence observational', async () => {
  const reported = payment('REPORTED', 'fiuu_vt');
  const query = {
   select: vi.fn(),
   eq: vi.fn(),
   maybeSingle: vi.fn().mockResolvedValue({ data: reported, error: null }),
  };
  query.select.mockReturnValue(query);
  query.eq.mockReturnValue(query);
  const service = { from: vi.fn().mockReturnValue(query), rpc: vi.fn() };
  mocks.createAdminClient.mockReturnValue(service);

  const response = await GET(
   new Request(`http://localhost/api/pos/qr-payments/${PAYMENT_ID}`),
   { params: Promise.resolve({ paymentId: PAYMENT_ID }) },
  );

  expect(response.status).toBe(200);
  await expect(response.json()).resolves.toMatchObject({
   payment: { id: PAYMENT_ID, status: 'REPORTED', transaction_id: null },
   result: null,
  });
  expect(mocks.recoverReportedFiuuVtPayment).toHaveBeenCalledWith(
   service,
   expect.objectContaining({ id: PAYMENT_ID, status: 'REPORTED' }),
  );
  expect(service.rpc).not.toHaveBeenCalled();
  expect(response.headers.get('cache-control')).toBe('no-store, private');
 });

 it('refreshes the receipt after idempotent Fiuu VT recovery succeeds', async () => {
  mocks.recoverReportedFiuuVtPayment.mockResolvedValue('fulfilled');
  const reported = payment('REPORTED', 'fiuu_vt');
  const paid = payment('PAID', 'fiuu_vt');
  const paymentQuery = {
   select: vi.fn(),
   eq: vi.fn(),
   maybeSingle: vi.fn()
    .mockResolvedValueOnce({ data: reported, error: null })
    .mockResolvedValueOnce({ data: paid, error: null }),
  };
  paymentQuery.select.mockReturnValue(paymentQuery);
  paymentQuery.eq.mockReturnValue(paymentQuery);
  const receiptQuery = {
   select: vi.fn(),
   eq: vi.fn(),
   maybeSingle: vi.fn().mockResolvedValue({
    data: { receipt_data: { receipt_number: 'RC-VT-001' } },
    error: null,
   }),
  };
  receiptQuery.select.mockReturnValue(receiptQuery);
  receiptQuery.eq.mockReturnValue(receiptQuery);
  const service = {
   from: vi.fn((table: string) => table === 'pos_receipts' ? receiptQuery : paymentQuery),
   rpc: vi.fn(),
  };
  mocks.createAdminClient.mockReturnValue(service);

  const response = await GET(
   new Request(`http://localhost/api/pos/qr-payments/${PAYMENT_ID}`),
   { params: Promise.resolve({ paymentId: PAYMENT_ID }) },
  );

  expect(response.status).toBe(200);
  await expect(response.json()).resolves.toMatchObject({
   payment: { id: PAYMENT_ID, status: 'PAID', transaction_id: TRANSACTION_ID },
   result: { receipt_number: 'RC-VT-001' },
  });
  expect(response.headers.get('cache-control')).toBe('no-store, private');
 });

 it('retries idempotent fulfillment and returns the paid receipt', async () => {
  const query = {
   select: vi.fn(),
   eq: vi.fn(),
   maybeSingle: vi.fn()
    .mockResolvedValueOnce({ data: payment('REPORTED'), error: null })
    .mockResolvedValueOnce({ data: payment('PAID'), error: null })
    .mockResolvedValueOnce({ data: { receipt_data: { receipt_number: 'RC-001' } }, error: null }),
  };
  query.select.mockReturnValue(query);
  query.eq.mockReturnValue(query);
  const rpc = vi.fn().mockResolvedValue({
   data: { transaction_id: TRANSACTION_ID },
   error: null,
  });
  mocks.createAdminClient.mockReturnValue({
   from: vi.fn().mockReturnValue(query),
   rpc,
  });

  const response = await GET(
   new Request(`http://localhost/api/pos/qr-payments/${PAYMENT_ID}`),
   { params: Promise.resolve({ paymentId: PAYMENT_ID }) },
  );

  expect(response.status).toBe(200);
  await expect(response.json()).resolves.toMatchObject({
   payment: { id: PAYMENT_ID, status: 'PAID', transaction_id: TRANSACTION_ID },
   result: { receipt_number: 'RC-001' },
  });
  expect(rpc).toHaveBeenCalledWith('fulfill_pos_fiuu_payment', {
   p_payment_id: PAYMENT_ID,
   p_gateway_ref: 'TXN001',
   p_amount: 12.5,
   p_currency: 'MYR',
   p_channel_id: '24',
  });
 });
});

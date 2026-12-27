import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { POST } from './route';

const mocks = vi.hoisted(() => ({
 profile: vi.fn(),
 branchAccess: vi.fn(),
 device: vi.fn(),
 from: vi.fn(),
}));
vi.mock('@/lib/auth/session', () => ({ getCurrentProfile: mocks.profile }));
vi.mock('@/lib/pos/access', () => ({
 assertCanAccessPosBranch: mocks.branchAccess,
 posAccessErrorStatus: () => 403,
}));
vi.mock('@/lib/pos/device-auth', () => ({ assertOfficialPosDevice: mocks.device }));
vi.mock('@/lib/security/rate-limit', () => ({ enforceRateLimit: () => null }));
vi.mock('@/lib/supabase/admin', () => ({ createAdminClient: () => ({ from: mocks.from }) }));

const paymentId = 'ebab5bc1-24f3-4e32-9c38-41009bee40cd';
const attemptId = '91c54551-9c33-44ce-8db7-f8bb7708519b';
const payment = {
 id: paymentId,
 branch_id: 'branch-id',
 transaction_id: 'sale-id',
 status: 'PAID',
 fiuu_vt_review_required: false,
 provider_order_id: 'original-order',
 sale_payload: {
  fiuu_branch_code: 'BR034',
  fiuu_device_id: 'device-id',
  fiuu_device_code: 'device-code',
  fiuu_enrollment_generation: 3,
 },
};
const device = { branchCode: 'BR034', id: 'device-id', deviceCode: 'device-code', enrollmentGeneration: 3 };

function query(data: unknown) {
 const q = { select: vi.fn(), eq: vi.fn(), maybeSingle: vi.fn().mockResolvedValue({ data }) };
 q.select.mockReturnValue(q);
 q.eq.mockReturnValue(q);
 return q;
}

function send(body?: unknown) {
 const visibleAt = Date.now();
 return POST(new Request('https://pos.test', {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify(body ?? {
   handedOffAt: visibleAt - 50,
   visibleAt,
   status: { attemptId, nativeReceivedAt: visibleAt - 500, webReceivedAt: visibleAt - 350, resultAcceptedAt: visibleAt - 200 },
  }),
 }), { params: Promise.resolve({ paymentId }) });
}

describe('Fiuu VT receipt timing', () => {
 beforeEach(() => {
  vi.resetAllMocks();
  mocks.profile.mockResolvedValue({ id: 'cashier', organization_id: 'rkj' });
  mocks.device.mockResolvedValue(device);
  vi.spyOn(console, 'info').mockImplementation(() => undefined);
 });
 afterEach(() => vi.restoreAllMocks());

 it.each(['BR001', 'BR019', 'BR034', 'BR036'])('logs the exact payment, attempt and tablet in %s', async (branchCode) => {
  const paymentQuery = query({ ...payment, sale_payload: { ...payment.sale_payload, fiuu_branch_code: branchCode } });
  const attemptQuery = query({ launched_at: 'launch', received_at: 'received' });
  mocks.device.mockResolvedValue({ ...device, branchCode });
  mocks.from.mockReturnValueOnce(paymentQuery).mockReturnValueOnce(attemptQuery);
  expect((await send()).status).toBe(204);
  expect(paymentQuery.eq.mock.calls).toContainEqual(['organization_id', 'rkj']);
  expect(paymentQuery.eq.mock.calls).toContainEqual(['created_by', 'cashier']);
  expect(paymentQuery.eq.mock.calls).toContainEqual(['status', 'PAID']);
  expect(paymentQuery.eq.mock.calls).toContainEqual(['fiuu_vt_review_required', false]);
  expect(attemptQuery.eq.mock.calls).toContainEqual(['payment_id', paymentId]);
  expect(attemptQuery.eq.mock.calls).toContainEqual(['provider_order_id', 'original-order']);
  expect(attemptQuery.eq.mock.calls).toContainEqual(['result_json->>status', '00']);
  expect(mocks.device).toHaveBeenCalledWith(expect.anything(), 'branch-id', { recordSeen: false });
  expect(console.info).toHaveBeenCalledWith('[pos-fiuu-vt] tablet_receipt_timing',
   expect.objectContaining({ branchCode, paymentId, serverReceivedAt: 'received' }));
  expect(console.info).not.toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ orderId: expect.anything() }));
 });

 it.each(['different device', 'different enrollment', 'different branch', 'missing branch'])('declines %s', async (reason) => {
  mocks.from.mockReturnValue(query(payment));
  if (reason === 'different device') mocks.device.mockResolvedValue({ ...device, id: 'other-device' });
  if (reason === 'different enrollment') mocks.device.mockResolvedValue({ ...device, enrollmentGeneration: 4 });
  if (reason === 'different branch') mocks.device.mockResolvedValue({ ...device, branchCode: 'BR001' });
  if (reason === 'missing branch') mocks.device.mockResolvedValue({ ...device, branchCode: null });
  expect((await send()).status).toBe(403);
  expect(console.info).not.toHaveBeenCalled();
 });

 it('declines an unlinked STATUS and does not log it', async () => {
  mocks.from.mockReturnValueOnce(query(payment)).mockReturnValueOnce(query(null));
  expect((await send()).status).toBe(404);
  expect(console.info).not.toHaveBeenCalled();
 });

 it('allows painted receipts observed after recovery without fabricating callback timing', async () => {
  mocks.from.mockReturnValue(query(payment));
  const now = Date.now();
  expect((await send({ visibleAt: now, handedOffAt: now - 70, status: null })).status).toBe(204);
  expect(mocks.from).toHaveBeenCalledTimes(1);
  expect(console.info).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ status: null }));
 });

 it('rejects an anonymous session without querying payments', async () => {
  mocks.profile.mockResolvedValue(null);
  expect((await send()).status).toBe(401);
  expect(mocks.from).not.toHaveBeenCalled();
 });

 it('logs a HQ outcome only when the original order is in review', async () => {
  const observedAt = Date.now();
  const body = { outcome: 'hq', observedAt, recoveryStartedAt: observedAt - 500,
   recoverySource: 'reconnect', offlineAt: observedAt - 1500, transport: 'wifi' };
  mocks.from.mockReturnValueOnce(query(payment));
  expect((await send(body)).status).toBe(404);
  mocks.from.mockReturnValueOnce(query({ ...payment, status: 'QUARANTINED', fiuu_vt_review_required: true, transaction_id: null }));
  expect((await send(body)).status).toBe(204);
  expect(console.info).toHaveBeenCalledWith('[pos-fiuu-vt] tablet_recovery_outcome',
   expect.objectContaining({ outcome: 'hq', recovery: { source: 'reconnect', transport: 'wifi', elapsedMs: 500, offlineMs: 1000 } }));
 });
});

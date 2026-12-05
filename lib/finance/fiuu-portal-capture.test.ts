import { afterEach, describe, expect, it, vi } from 'vitest';
import { submitFiuuPortalCapture } from './fiuu-portal-capture';

const review = {
 id: '33333333-3333-4333-8333-333333333333',
 status: 'PENDING' as const,
 order_id: 'RKJ_33333333333343338333333333333333',
 provider_transaction_id: '4241000001',
 amount_rm: 10,
};
const input = {
 paidAtMyt: '2026-11-01 10:19:26+08:00',
 notes: 'Verified Captured on the original merchant portal.',
 confirmed: true,
};

afterEach(() => vi.unstubAllGlobals());

describe('Finance portal capture submission', () => {
 it('sends one explicit POST with the existing order, amount and exact Fiuu ID', async () => {
  const fetch = vi.fn(async () => Response.json({ result: { status: 'PAID', receipt_number: 'FIXTURE-RECEIPT' } }));
  vi.stubGlobal('fetch', fetch);
  expect(await submitFiuuPortalCapture(review, input)).toEqual({ receiptNumber: 'FIXTURE-RECEIPT' });
  expect(fetch).toHaveBeenCalledTimes(1);
  expect(fetch).toHaveBeenCalledWith(
   `/api/finance/fiuu-vt-reviews/${review.id}/resolve`,
   expect.objectContaining({
    method: 'POST',
    body: JSON.stringify({
     outcome: 'CONFIRMED_CHARGED', providerTransactionId: '4241000001', notes: input.notes,
     portalCapture: { orderId: review.order_id, amountRm: 10, paidAtMyt: '2026-11-01 10:19:26' },
    }),
   }),
  );
 });

 it.each([
  [{ paidAtMyt: '' }, /format/],
  [{ paidAtMyt: '2026-11-01 10:19:26+09:00' }, /format/],
  [{ paidAtMyt: '2026-11-31 10:19:26' }, /tidak sah/],
  [{ notes: '' }, /Catatan/],
  [{ confirmed: false }, /Tandakan/],
 ])('reports invalid evidence instead of silently stopping: %o', async (patch, message) => {
  const fetch = vi.fn();
  vi.stubGlobal('fetch', fetch);
  await expect(submitFiuuPortalCapture(review, { ...input, ...patch })).rejects.toThrow(message);
  expect(fetch).not.toHaveBeenCalled();
 });

 it('preserves a rejected server response without repeating the POST', async () => {
  const fetch = vi.fn(async () => Response.json({ error: 'Padanan tidak disimpan.' }, { status: 409 }));
  vi.stubGlobal('fetch', fetch);
  await expect(submitFiuuPortalCapture(review, input)).rejects.toThrow('Padanan tidak disimpan.');
  expect(fetch).toHaveBeenCalledTimes(1);
 });
});

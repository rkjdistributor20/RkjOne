import { resolveFiuuVtReview } from './api';
import type { FiuuVtProviderErrorReview } from './types';

type ReviewIdentity = Pick<
 FiuuVtProviderErrorReview, 'id' | 'status' | 'order_id' | 'provider_transaction_id' | 'amount_rm'
>;

export async function submitFiuuPortalCapture(
 review: ReviewIdentity,
 input: { paidAtMyt: string; notes: string; confirmed: boolean },
) {
 const orderId = review.order_id;
 const providerTransactionId = review.provider_transaction_id;
 const amountRm = Number(review.amount_rm);
 if (review.status !== 'PENDING' || !orderId || !/^RKJ_[A-F0-9]{32}$/.test(orderId)
  || !providerTransactionId || !/^[0-9]{6,30}$/.test(providerTransactionId)
  || !Number.isFinite(amountRm) || amountRm <= 0) {
  throw new Error('Butiran pesanan asal tidak lengkap. Muat semula senarai semakan HQ.');
 }

 // Accept the portal's Paid On text with or without its explicit MYT suffix.
 // Never silently reinterpret another timezone or a missing seconds field.
 const paidAtMyt = input.paidAtMyt.trim().replace(/\+08:00$/, '').replace('T', ' ');
 const format = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/;
 if (!format.test(paidAtMyt)) {
  throw new Error('Masukkan Paid On dalam format YYYY-MM-DD HH:mm:ss (MYT, +08:00).');
 }
 const paidAt = new Date(`${paidAtMyt.replace(' ', 'T')}+08:00`);
 if (!Number.isFinite(paidAt.getTime()) || paidAt.getTime() > Date.now()
  || new Date(paidAt.getTime() + 8 * 60 * 60 * 1000).toISOString().slice(0, 19).replace('T', ' ') !== paidAtMyt) {
  throw new Error('Tarikh atau masa Paid On tidak sah.');
 }
 const notes = input.notes.trim();
 if (notes.length < 10 || notes.length > 1000) {
  throw new Error('Catatan bukti perlu antara 10 hingga 1,000 aksara.');
 }
 if (!input.confirmed) {
  throw new Error('Tandakan pengesahan bahawa status Captured dan butiran portal sepadan.');
 }

 const { result } = await resolveFiuuVtReview(review.id, {
  outcome: 'CONFIRMED_CHARGED',
  providerTransactionId,
  notes,
  portalCapture: { orderId, amountRm, paidAtMyt },
 });
 if (!result || typeof result !== 'object' || !('status' in result) || result.status !== 'PAID') {
  throw new Error('Pelayan belum mengesahkan rekod jualan. Semak audit sebelum menghantar semula.');
 }
 return {
  receiptNumber: 'receipt_number' in result && typeof result.receipt_number === 'string'
   ? result.receipt_number : null,
 };
}

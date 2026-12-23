import type { CartItem, CreateSalePayload, SaleResult } from './types';
import { ClientJsonError } from '@/lib/client/fetch-json';

type CheckoutCart = {
 branchId: string | null;
 shift: { id: string } | null;
 cartSessionId: string;
 cart: Pick<CartItem, 'productId' | 'quantity' | 'price'>[];
};

/** Share in-flight work only. A later retry must read the authoritative state. */
export function runCheckoutSingleFlight<Result>(
 inFlight: Map<string, Promise<Result>>,
 paymentId: string,
 work: () => Promise<Result>,
): Promise<Result> {
 const current = inFlight.get(paymentId);
 if (current) return current;

 const pending = Promise.resolve().then(work).finally(() => {
  if (inFlight.get(paymentId) === pending) inFlight.delete(paymentId);
 });
 inFlight.set(paymentId, pending);
 return pending;
}

type ConfirmedQrResponse = {
 payment: { id: string; status: string };
 result?: SaleResult | null;
};

type StoredFiuuVtReceipt = ConfirmedQrResponse & {
 payment: ConfirmedQrResponse['payment'] & {
  provider: string;
  provider_order_id: string | null;
  transaction_id: string | null;
  fiuu_vt_review_required: boolean;
 };
};

/** An interrupted response can leave a committed sale. Read before retrying. */
export async function readConfirmedFiuuVtReceipt(
 paymentId: string,
 orderId: string,
 confirm: () => Promise<ConfirmedQrResponse>,
 read: () => Promise<StoredFiuuVtReceipt>,
): Promise<SaleResult> {
 let confirmationError: unknown;
 let response: ConfirmedQrResponse | undefined;
 try {
  response = await confirm();
 } catch (error) {
  if (error instanceof ClientJsonError && error.status >= 400 && error.status < 500 && error.status !== 408) throw error;
  confirmationError = error;
 }
 if (response?.payment.id === paymentId && response.payment.status === 'PAID' && response.result?.transaction_id) {
  return response.result;
 }

 try {
  const { payment, result } = await read();
  if (payment.id === paymentId && payment.provider === 'fiuu_vt' && payment.provider_order_id === orderId
   && payment.status === 'PAID' && !payment.fiuu_vt_review_required
   && payment.transaction_id && result?.transaction_id === payment.transaction_id) {
   return result;
  }
 } catch (error) {
  throw confirmationError ?? error;
 }
 throw confirmationError ?? new Error('Bayaran disahkan tetapi resit belum tersedia. Semak status semula.');
}

// A known active QR must not become an offline CASH sale after the create key
// has handed off to durable active-payment storage. Unknown legacy identity
// stays blocked; a provably different customer cart remains independent.
export function storedQrBlocksCheckoutCart(fingerprint: unknown, cart: Pick<CreateSalePayload, 'branchId' | 'shiftId' | 'cart_session_id'>): boolean {
 try {
  if (typeof fingerprint !== 'string') return true;
  const saved = JSON.parse(fingerprint);
  if (!saved || typeof saved !== 'object' || saved.branchId !== cart.branchId
   || saved.shiftId !== cart.shiftId || typeof saved.cartSessionId !== 'string'
   || !saved.cartSessionId || !cart.cart_session_id) return true;
  return saved.cartSessionId === cart.cart_session_id;
 } catch { return true; }
}

export function storedQrSlotsBlockCheckoutCart(
 storages: Pick<Storage, 'getItem'>[], key: string | null,
 cart: Pick<CreateSalePayload, 'branchId' | 'shiftId' | 'cart_session_id'>,
): boolean {
 if (!key) return false;
 for (const storage of storages) {
  try {
   const raw = storage.getItem(key);
   if (raw === null || raw === '') continue;
   const saved = JSON.parse(raw);
   if (storedQrBlocksCheckoutCart(saved?.payment?.cartFingerprint, cart)) return true;
  } catch { return true; }
 }
 return false;
}

export function checkoutCartSnapshot(current: CheckoutCart): string {
 return JSON.stringify({
  branchId: current.branchId,
  shiftId: current.shift?.id ?? null,
  cartSessionId: current.cartSessionId,
  items: current.cart.map((item) => [item.productId, item.quantity, item.price])
   .sort((a, b) => String(a[0]).localeCompare(String(b[0]))),
 });
}

// Legacy receipt RPCs may omit tender fields. Only fill missing fields from the
// submitted request; a replay's recorded amounts always take precedence.
export function checkoutReceipt(result: SaleResult, submitted: CreateSalePayload): SaleResult {
 return {
  ...result,
  payment_method: result.payment_method ?? submitted.payment_method,
  cash_amount: result.cash_amount ?? submitted.cash_amount,
  qr_amount: result.qr_amount ?? submitted.qr_amount,
 };
}

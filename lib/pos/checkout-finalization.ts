import type { CartItem, CreateSalePayload, SaleResult } from './types';

type CheckoutCart = {
 branchId: string | null;
 shift: { id: string } | null;
 cartSessionId: string;
 cart: Pick<CartItem, 'productId' | 'quantity' | 'price'>[];
};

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

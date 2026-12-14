import type { CreateSalePayload } from './types';

type AttemptStorage = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;
type CartIdentity = Pick<CreateSalePayload, 'branchId' | 'shiftId' | 'cart_session_id'>;
function key(cart: CartIdentity): string {
 if (!cart.cart_session_id) throw new Error('Identiti troli tunai belum tersedia. Muat semula POS.');
 return `rkj-pos-online-cash:${JSON.stringify([cart.branchId, cart.shiftId, cart.cart_session_id])}`;
}

export function hasUnresolvedOnlineCashAttempt(storage: AttemptStorage, cart: CartIdentity): boolean {
 return storage.getItem(key(cart)) !== null;
}

export function rememberOnlineCashAttempt(storage: AttemptStorage, cart: CartIdentity): void {
 // Persist BEFORE submission. Response loss and reload must not turn the same
 // cart into a random offline sale ID. No financial/customer payload is stored.
 storage.setItem(key(cart), '1');
 if (!hasUnresolvedOnlineCashAttempt(storage, cart)) throw new Error('Identiti cubaan tunai tidak dapat disimpan. Bayaran belum dihantar.');
}

export function forgetResolvedOnlineCashAttempt(storage: AttemptStorage, cart: CartIdentity): void {
 try { storage.removeItem(key(cart)); } catch {
  // The receipt is already committed. A stale marker may block offline use but
  // must not turn successful receipt delivery into a misleading payment failure.
 }
}

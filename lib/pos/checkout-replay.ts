import type { Json } from '@/types/database';
import { getManualQrSaleKey } from './manual-qr-sale-key';
export const POS_CHECKOUT_PROTOCOL_VERSION = 1;

/** Same checkout, not a similar basket or another customer's checkout. */
export function getCashCheckoutReplayKey(shiftId: string, cartSessionId: unknown): string | null {
 const manualKey = getManualQrSaleKey(shiftId, cartSessionId);
 return manualKey ? `cash-cart:${manualKey.slice('manual-qr:'.length)}` : null;
}

function cents(value: unknown): number | null {
 if (typeof value !== 'number' || !Number.isFinite(value) || value < 0 || value > 1_000_000) return null;
 const rounded = Math.round(value * 100);
 return Math.abs(value * 100 - rounded) < 0.000001 ? rounded : null;
}

/** Client intent only: current menu prices, stock and transport config are not replay identity. */
export function checkoutRequestIdentity(value: unknown): Json | null {
 if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
 const p = value as Record<string, unknown>;
 if (typeof p.branchId !== 'string' || !p.branchId || typeof p.shiftId !== 'string' || !p.shiftId
  || (p.cart_session_id !== undefined && (typeof p.cart_session_id !== 'string' || !p.cart_session_id || p.cart_session_id.length > 128))
  || !['CASH', 'QR', 'MIXED'].includes(String(p.payment_method)) || !Array.isArray(p.items) || !p.items.length) return null;
 const cash = cents(p.cash_amount), qr = cents(p.qr_amount), discount = cents(p.discount ?? 0);
 if (cash === null || qr === null || discount === null) return null;
 const items: Array<{ product_id: string; quantity: number }> = [];
 for (const raw of p.items) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const item = raw as Record<string, unknown>;
  if (typeof item.product_id !== 'string' || !item.product_id || typeof item.quantity !== 'number'
   || !Number.isInteger(item.quantity) || item.quantity < 1 || item.quantity > 1000) return null;
  items.push({ product_id: item.product_id, quantity: item.quantity });
 }
 if (new Set(items.map(i => i.product_id)).size !== items.length) return null;
 const optional: Record<string, string | null> = {};
 for (const key of ['offline_id', 'receipt_email', 'receipt_phone']) {
  if (p[key] !== undefined && p[key] !== null && typeof p[key] !== 'string') return null;
  optional[key] = typeof p[key] === 'string' && p[key] ? p[key] : null;
 }
 return {
  branchId: p.branchId, shiftId: p.shiftId, cart_session_id: p.cart_session_id ?? null,
  payment_method: p.payment_method as string, cash_cents: cash, qr_cents: qr, discount_cents: discount,
  items: items.sort((a, b) => a.product_id.localeCompare(b.product_id)), ...optional,
 };
}

export function sameCheckoutRequest(a: unknown, b: unknown): boolean {
 const left = checkoutRequestIdentity(a), right = checkoutRequestIdentity(b);
 return left !== null && right !== null && JSON.stringify(left) === JSON.stringify(right);
}

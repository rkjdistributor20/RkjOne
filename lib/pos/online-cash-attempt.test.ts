import { describe, expect, it } from 'vitest';
import { forgetResolvedOnlineCashAttempt, hasUnresolvedOnlineCashAttempt, rememberOnlineCashAttempt } from './online-cash-attempt';

describe('online CASH ambiguity across offline fallback and reload', () => {
 const cart = { branchId: 'branch', shiftId: 'shift', cart_session_id: 'customer-a' };
 function storage() {
  const data = new Map<string, string>();
  return { getItem: (key: string) => data.get(key) ?? null,
   setItem: (key: string, value: string) => { data.set(key, value); },
   removeItem: (key: string) => { data.delete(key); } };
 }
 it('retains ambiguous online submission after lost response and page reload', () => {
  const persisted = storage();
  rememberOnlineCashAttempt(persisted, cart);
  expect(hasUnresolvedOnlineCashAttempt(persisted, { ...cart })).toBe(true);
  expect(hasUnresolvedOnlineCashAttempt(persisted, { ...cart, cart_session_id: 'customer-b' })).toBe(false);
  forgetResolvedOnlineCashAttempt(persisted, cart);
  expect(hasUnresolvedOnlineCashAttempt(persisted, cart)).toBe(false);
 });
 it('fails before submission if the marker cannot be persisted', () => {
  const unavailable = { ...storage(), setItem: () => { throw new Error('storage unavailable'); } };
  expect(() => rememberOnlineCashAttempt(unavailable, cart)).toThrow('storage unavailable');
  expect(() => rememberOnlineCashAttempt({ ...storage(), setItem: () => {} }, cart)).toThrow('belum dihantar');
 });
 it('does not report a committed receipt as failed when cleanup fails', () => {
  expect(() => forgetResolvedOnlineCashAttempt({ ...storage(), removeItem: () => { throw new Error('unavailable'); } }, cart)).not.toThrow();
 });
});

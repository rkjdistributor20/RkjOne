import { describe, expect, it, vi } from 'vitest';
import { checkoutCartSnapshot, checkoutReceipt, runCheckoutSingleFlight } from './checkout-finalization';
import type { CreateSalePayload, SaleResult } from './types';

describe('delayed checkout completion', () => {
 const original = {
  branchId: 'branch-a', shift: { id: 'shift-a' }, cartSessionId: 'customer-a',
  cart: [{ productId: 'item-a', quantity: 1, price: 10 }],
 };
 it('preserves a replacement customer even with the identical basket', async () => {
  const submitted = checkoutCartSnapshot(original);
  const response = Promise.resolve('original-receipt');
  const live = { ...original, cartSessionId: 'customer-b' };
  await response;
  expect(checkoutCartSnapshot(live)).not.toBe(submitted);
  expect(checkoutCartSnapshot(original)).toBe(submitted);
 });
 it.each([
  { branchId: 'branch-b' }, { shift: { id: 'shift-b' } },
  { cart: [{ productId: 'item-a', quantity: 2, price: 10 }] },
  { cart: [{ productId: 'item-a', quantity: 1, price: 11 }] },
  { cart: [] },
 ])('does not clear changed context %#', (change) => {
  expect(checkoutCartSnapshot({ ...original, ...change })).not.toBe(checkoutCartSnapshot(original));
 });
 it('uses the original recorded tender rather than retry input', () => {
  const result = { transaction_id: 'original', total: 10, cash_amount: 10,
   qr_amount: 0, payment_method: 'CASH' } as SaleResult;
  const retry = { payment_method: 'MIXED', cash_amount: 5, qr_amount: 5 } as CreateSalePayload;
  expect(checkoutReceipt(result, retry)).toMatchObject(result);
  expect(checkoutReceipt({ ...result, cash_amount: undefined }, retry).cash_amount).toBe(5);
 });
});

describe('in-flight checkout work', () => {
 it('shares one result for overlapping callers without sharing between customers', async () => {
  const inFlight = new Map<string, Promise<string>>();
  let resolve!: (receipt: string) => void;
  const confirm = vi.fn(() => new Promise<string>(done => { resolve = done; }));
  const first = runCheckoutSingleFlight(inFlight, 'customer-a', confirm);
  expect(runCheckoutSingleFlight(inFlight, 'customer-a', confirm)).toBe(first);
  await expect(runCheckoutSingleFlight(inFlight, 'customer-b', async () => 'receipt-b')).resolves.toBe('receipt-b');
  expect(confirm).toHaveBeenCalledTimes(1);
  resolve('receipt-a');
  await expect(first).resolves.toBe('receipt-a');
  expect(inFlight.size).toBe(0);
 });

 it('permits a fresh attempt after a rejected read', async () => {
  const inFlight = new Map<string, Promise<string>>();
  await expect(runCheckoutSingleFlight(inFlight, 'payment', async () => {
   throw new Error('offline');
  })).rejects.toThrow('offline');
  await expect(runCheckoutSingleFlight(inFlight, 'payment', async () => 'paid')).resolves.toBe('paid');
 });
});

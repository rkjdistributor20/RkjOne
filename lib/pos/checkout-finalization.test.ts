import { describe, expect, it, vi } from 'vitest';
import { checkoutCartSnapshot, checkoutReceipt, readConfirmedFiuuVtReceipt, runCheckoutSingleFlight } from './checkout-finalization';
import { ClientJsonError } from '@/lib/client/fetch-json';
import type { CreateSalePayload, SaleResult } from './types';

describe('Fiuu VT receipt recovery after an uncertain confirmation response', () => {
 const receipt = { transaction_id: 'sale-a' } as SaleResult;
 const paid = {
  id: 'payment-a', status: 'PAID', provider: 'fiuu_vt',
  provider_order_id: 'order-a', transaction_id: 'sale-a', fiuu_vt_review_required: false,
 };

 it('uses a successful response without another network read', async () => {
  const read = vi.fn();
  await expect(readConfirmedFiuuVtReceipt('payment-a', 'order-a', async () => ({ payment: paid, result: receipt }), read))
   .resolves.toBe(receipt);
  expect(read).not.toHaveBeenCalled();
 });

 it('recovers the original receipt after a lost response without retrying confirmation', async () => {
  const confirm = vi.fn().mockRejectedValue(new Error('Request timed out'));
  const read = vi.fn().mockResolvedValue({ payment: paid, result: receipt });
  await expect(readConfirmedFiuuVtReceipt('payment-a', 'order-a', confirm, read)).resolves.toBe(receipt);
  expect(confirm).toHaveBeenCalledTimes(1);
  expect(read).toHaveBeenCalledTimes(1);
 });

 it.each([{ provider_order_id: 'order-b' }, { transaction_id: 'sale-b' }, { fiuu_vt_review_required: true }, { status: 'REPORTED' }])
  ('preserves the original error when the read is still unsafe %#', async change => {
   const ambiguous = new Error('Network disconnected');
   const confirm = vi.fn().mockRejectedValue(ambiguous);
   const read = vi.fn().mockResolvedValue({ payment: { ...paid, ...change }, result: receipt });
   await expect(readConfirmedFiuuVtReceipt('payment-a', 'order-a', confirm, read)).rejects.toBe(ambiguous);
  });

 it('does not add a read after an explicit rate-limit rejection', async () => {
  const denied = new ClientJsonError('Too many requests', 429);
  const read = vi.fn();
  await expect(readConfirmedFiuuVtReceipt('payment-a', 'order-a', vi.fn().mockRejectedValue(denied), read)).rejects.toBe(denied);
  expect(read).not.toHaveBeenCalled();
 });
});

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

import { describe, expect, it } from 'vitest';
import { compareInventoryCount } from './count-review';
import type { InventoryCountReviewBalance, PendingInventoryCount } from './types';

const capture = '2026-11-30T00:00:00Z';
const line = {
 stock_item_id: 'bread', stock_item: { name: 'Roti ujian' }, unit: 'PCS',
 system_quantity: 12, counted_quantity: 8, production_date: '2026-11-29',
};
const count: PendingInventoryCount = {
 id: 'count-fixture', count_number: 'CNT-FIXTURE', created_at: capture, captured_at: capture,
 notes: null, counter: { full_name: 'Staf ujian' }, items: [line],
};
function comparison(record = count, balance?: Partial<InventoryCountReviewBalance>) {
 const current = { stock_item_id: 'bread', quantity: 12, unit: 'PCS', last_movement_at: null, ...balance };
 return compareInventoryCount(record, balance ? new Map([['bread', current]]) : new Map())[0];
}

describe('AM count comparison', () => {
 it('sums staff batch lines and the recorded per-SKU baseline without attributing the baseline to each batch', () => {
  const extra = { ...line, production_date: '2026-11-30', counted_quantity: 3, system_quantity: 0 };
  const result = comparison({ ...count, items: [line, extra] }, {});
  expect(result).toMatchObject({
   baseline: 12, counted: [['PCS', 11]], variance: -1, current: { quantity: 12 },
   changedSinceCapture: false, datedLines: [line, extra],
  });
 });

 it('keeps the variance tied to the original balance despite movements after capture', () => {
  const result = comparison(count, { quantity: 7, last_movement_at: '2026-11-30T01:00:00Z' });
  expect(result).toMatchObject({ baseline: 12, variance: -4, current: { quantity: 7 }, changedSinceCapture: true });
  expect(comparison(count, { last_movement_at: '2026-11-30T01:00:00Z' }).changedSinceCapture).toBe(true);
 });

 it('never substitutes a value for a missing or unverified original balance', () => {
  expect(comparison({ ...count, captured_at: null }, { quantity: 6 })).toMatchObject({
   baseline: null, counted: [['PCS', 8]], variance: null, current: { quantity: 6 },
  });
  expect(comparison({ ...count, items: [line, { ...line, system_quantity: null }] })).toMatchObject({
   baseline: null, variance: null, current: null,
  });
 });

 it('displays a real zero distinctly from an absent live balance or missing batch date', () => {
  const zero = { ...count, items: [{ ...line, system_quantity: 0, counted_quantity: 0, production_date: null }] };
  expect(comparison(zero, { quantity: 0 })).toMatchObject({
   baseline: 0, counted: [['PCS', 0]], variance: 0, current: { quantity: 0 }, datedLines: [],
  });
  expect(comparison(zero).current).toBeNull();
 });

 it('does not add incompatible units or compute a misleading variance', () => {
  expect(comparison({ ...count, items: [line, { ...line, unit: 'BAG' }] }, { unit: 'GRAM' })).toMatchObject({
   baseline: null, counted: [['PCS', 8], ['BAG', 8]], variance: null, unitsMatch: false,
  });
  expect(comparison(count, { unit: 'GRAM' })).toMatchObject({ unitsMatch: false, variance: -4 });
 });
});

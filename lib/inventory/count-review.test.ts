import { describe, expect, it } from 'vitest';
import { compareInventoryCount, formatCountReviewQuantity } from './count-review';
import type { CountReviewStockItem, InventoryCountReviewBalance, PendingInventoryCount } from './types';

const capture = '2026-11-30T00:00:00Z';
const planta: CountReviewStockItem = {
 name: 'Roti Planta', item_code: 'ST-PLANTA', category: 'Roti', base_unit: 'PCS', pack_unit: 'BAG', pack_quantity: 20,
};
const kaya: CountReviewStockItem = {
 name: 'Kaya', item_code: 'ST-KAYA', category: 'Bahan', base_unit: 'GRAM', pack_unit: 'TONG', pack_quantity: 5000,
};
const line = {
 stock_item_id: 'bread', stock_item: planta, unit: 'PCS',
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

describe('AM count quantity display', () => {
 it('uses each bread item’s own configured bag size and keeps the PCS total', () => {
  const benggali = { ...planta, item_code: 'ST-BENGGALI', pack_quantity: 2 };
  expect(formatCountReviewQuantity(47, 'PCS', planta)).toEqual({ base: '47 PCS', pack: '2 beg + 7 keping' });
  expect(formatCountReviewQuantity(7, 'PCS', benggali)).toEqual({ base: '7 PCS', pack: '3 beg + 1 keping' });
  expect(formatCountReviewQuantity(0, 'PCS', planta)).toEqual({ base: '0 PCS', pack: '0 beg + 0 keping' });
 });

 it('shows only kg remaining outside the full containers for Kaya and Butter', () => {
  const butter = { ...kaya, item_code: 'ST-BUTTER', pack_quantity: 4800 };
  expect(formatCountReviewQuantity(6200, 'GRAM', kaya)).toEqual({ base: '6,200 gram', pack: '1 tong + 1.2 kg' });
  expect(formatCountReviewQuantity(6200, 'GRAM', butter)).toEqual({ base: '6,200 gram', pack: '1 tong + 1.4 kg' });
  expect(formatCountReviewQuantity(4800, 'GRAM', butter).pack).toBe('1 tong + 0 kg');
 });

 it('keeps the full sign on negative variances and handles decimal boundaries', () => {
  expect(formatCountReviewQuantity(-27, 'PCS', planta, true)).toEqual({ base: '-27 PCS', pack: '−(1 beg + 7 keping)' });
  expect(formatCountReviewQuantity(1, 'PCS', planta, true)).toEqual({ base: '+1 PCS', pack: '0 beg + 1 keping' });
  expect(formatCountReviewQuantity(5000 - Number.EPSILON * 4096, 'GRAM', kaya).pack).toBe('1 tong + 0 kg');
  expect(formatCountReviewQuantity(5000.25, 'GRAM', kaya).pack).toBe('1 tong + 0.00025 kg');
 });

 it('does not guess pack details for missing configuration, other items, or incompatible units', () => {
  expect(formatCountReviewQuantity(47, 'PCS', null)).toEqual({ base: '47 PCS', pack: null });
  expect(formatCountReviewQuantity(47, 'PCS', { ...planta, pack_quantity: 0 }).pack).toBeNull();
  expect(formatCountReviewQuantity(47, 'PCS', { ...planta, category: 'Packaging' }).pack).toBeNull();
  expect(formatCountReviewQuantity(1, 'BAG', planta)).toEqual({ base: '1 BAG', pack: null });
  expect(formatCountReviewQuantity(6200, 'GRAM', { ...kaya, base_unit: 'KG' }).pack).toBeNull();
 });
});

import { describe, expect, it } from 'vitest';
import { buildClosedShiftReport, staffTimeRows, type ClosedShift, type LedgerSale, type Movement, type ShiftMemberRecord } from './shift-report';

const local = (time: string) => `2026-11-${time}:00+08:00`;
const shift: ClosedShift = {
 id: 'shift', branch_id: 'branch', organization_id: 'org', shift_number: 'SH-1',
 opened_at: local('29T22:00'), closed_at: local('30T02:30'), closed_by: 'closer',
 actual_work_ended_at: local('30T02:20'), closing_cash: 122, expected_cash: 120, cash_variance: 2,
};
const member = (overrides: Partial<ShiftMemberRecord> = {}): ShiftMemberRecord => ({
 id: 'staff-1', profile_id: 'closer', full_name: 'Staf A', role_in_shift: 'PIC', status: 'ENDED',
 started_at: local('29T22:15'), ended_at: local('30T02:20'), ended_by: 'closer', ...overrides,
});
const sale = (overrides: Partial<LedgerSale> = {}): LedgerSale => ({
 id: 'sale', created_at: local('29T23:00'), status: 'COMPLETED', voided_at: null, refunded_at: null,
 total: 10, cash_amount: 20, change_amount: 10, qr_amount: 0, payment_method: 'CASH',
 pos_receipts: [{ created_at: local('29T23:00') }],
 pos_transaction_items: [{ product_id: 'menu', product_name: 'Set', sku: 'SET', quantity: 1 }], ...overrides,
});
const movement = (overrides: Partial<Movement> = {}): Movement => ({
 id: 'stock', reference_id: 'sale', reference_type: 'pos_transaction', movement_type: 'SALE_DEDUCT',
 stock_item_id: 'bread', stock_item: null, quantity: -2, unit: 'PCS', created_at: local('29T23:00'), ...overrides,
});

describe('POS staff time report', () => {
 it('uses actual sessions, preserves the frozen times, and does not invent hours', () => {
  expect(staffTimeRows([
   member({ started_at: local('29T22:00'), ended_at: local('30T02:00') }),
   member({ id: 'b', profile_id: 'b' }),
   member({ id: 'c', profile_id: 'c', ended_at: null, ended_by: null }),
   member({ id: 'pending', status: 'PENDING_APPROVAL' }),
   member({ id: 'later', started_at: local('30T03:00') }),
  ], shift, [{ member_id: 'staff-1', role: 'PIC', started_at: local('29T22:15'), ended_at: local('30T02:20') }]))
   .toMatchObject([
    { status: 'ENDED', minutes: 245, recordedOnClose: false },
    { status: 'ENDED', minutes: null, recordedOnClose: true },
    { status: 'INCOMPLETE', minutes: null, endedAt: null },
   ]);
 });
 it('distinguishes on duty, out temporarily and waiting for approval', () => {
  expect(staffTimeRows([
   member({ id: 'in', status: 'ACTIVE', ended_at: null }),
   member({ id: 'out', profile_id: 'other', status: 'ACTIVE', ended_at: null }),
   member({ id: 'waiting', status: 'PENDING_APPROVAL', ended_at: null }),
  ], undefined, undefined, new Set(['other'])).map((row) => [row.status, row.startedAt]))
   .toEqual([['ACTIVE', local('29T22:15')], ['OUT', local('29T22:15')], ['PENDING', null]]);
 });
});

describe('closed shift report', () => {
 it('preserves the close snapshot; attributes duplicate payment evidence and stock exactly once', () => {
  const result = buildClosedShiftReport({
   shift,
   snapshot: {
    closing_cash: 117, expected_cash: 116, cash_variance: 1, confirmed_cash_sales: 10,
    confirmed_sales_rm: 10, manual_qr_unconfirmed_at_close_rm: 7, manual_qr_review_count: 1,
    confirmed_qr_rm: 0, transaction_count: 2, qr_review_count: 2, qr_review_attempt_total_rm: 12,
   },
   reviewIds: ['vt', 'outstanding'], members: [],
   sales: [
    sale(),
    sale({ id: 'manual', total: 7, cash_amount: 0, change_amount: 0, qr_amount: 7, payment_method: 'QR' }),
    sale({ id: 'late', total: 5, cash_amount: 0, change_amount: 0, qr_amount: 5, payment_method: 'QR',
     pos_receipts: [{ created_at: local('30T02:45') }] }),
   ],
   payments: [
    { id: 'vt', transaction_id: 'late', status: 'PAID', amount_rm: 5, paid_at: local('30T02:40') },
    { id: 'duplicate', transaction_id: 'late', status: 'PAID', amount_rm: 5, paid_at: local('30T02:41') },
    { id: 'outstanding', transaction_id: null, status: 'QUARANTINED', amount_rm: 7, paid_at: null },
    { id: 'manual-confirmed', transaction_id: 'manual', status: 'PAID', amount_rm: 7, paid_at: local('30T03:00') },
    { id: 'wrong-amount', transaction_id: 'manual', status: 'PAID', amount_rm: 8, paid_at: local('29T23:00') },
   ],
   movements: [
    movement(), movement(),
    movement({ id: 'manual-deduction', reference_id: 'manual', quantity: -4 }),
    movement({ id: 'late-deduction', reference_id: 'late', created_at: local('30T02:45') }),
    movement({ id: 'other-shift', reference_id: 'not-in-shift', quantity: -99 }),
    movement({ id: 'manual-adjustment', reference_type: 'manual', quantity: 99 }),
   ],
  });
  expect(result).toMatchObject({
   recordedSales: 17, transactionCount: 2, closingCash: 117, expectedCash: 116,
   cashSales: 10, confirmedQr: 0, qrConfirmedAfter: 12, originalReviewStillOpen: 1,
   menu: [{ sku: 'SET', quantity: 2 }], stock: [{ itemId: 'bread', deducted: 6, deductedAfter: 2 }],
  });
 });
 it('uses the legacy cutoff, separates reversals, and leaves unknown review amounts unknown', () => {
  const result = buildClosedShiftReport({
   shift, snapshot: null, reviewIds: [], members: [], payments: [],
   sales: [
    sale({ status: 'VOIDED', voided_at: local('30T02:46') }),
    sale({ id: 'refund', status: 'REFUNDED', refunded_at: local('30T01:15') }),
   ],
   movements: [
    movement(), movement({ id: 'refunded-deduction', reference_id: 'refund' }),
    movement({ id: 'refunded', reference_id: 'refund', reference_type: 'refund_transaction', movement_type: 'ADJUSTMENT',
     quantity: 2, created_at: local('30T01:15') }),
    movement({ id: 'void', reference_type: 'void_transaction', movement_type: 'ADJUSTMENT',
     quantity: 2, created_at: local('30T02:46') }),
   ],
  });
  expect(result).toMatchObject({
   savedSnapshot: false, recordedSales: 10, transactionCount: 1, closingCash: 122, reversalsAfter: 1,
   reviewCount: null, manualReviewAmount: null, originalReviewStillOpen: null,
   menu: [{ quantity: 1 }], stock: [{ deducted: 4, returned: 2, returnedAfter: 2 }],
  });
 });
});

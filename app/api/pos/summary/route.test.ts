import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ from: vi.fn(), access: vi.fn(), profile: vi.fn() }));
vi.mock('@/lib/auth/session', () => ({ getCurrentProfile: mocks.profile }));
vi.mock('@/lib/supabase/server', () => ({ createClient: async () => ({ from: mocks.from }) }));
vi.mock('@/lib/pos/access', () => ({ assertCanAccessPosBranch: mocks.access, posAccessErrorStatus: () => 403 }));
vi.mock('@/lib/supabase/rpc', () => ({ callRpc: async () => ({ data: null, error: null }) }));

import { GET } from './route';

function query<T>(data: T) {
 const result = { data, error: null };
 return {
  select: vi.fn().mockReturnThis(), eq: vi.fn().mockReturnThis(), gte: vi.fn().mockReturnThis(),
  lt: vi.fn().mockReturnThis(), order: vi.fn().mockReturnThis(), range: vi.fn().mockReturnThis(),
  then: (resolve: (value: typeof result) => void) => Promise.resolve(result).then(resolve),
 };
}

const request = (params = '') => new Request(`http://localhost/api/pos/summary${params}`);

beforeEach(() => {
 vi.resetAllMocks();
 vi.useFakeTimers();
 vi.setSystemTime(new Date('2026-11-29T23:59:00Z'));
 mocks.profile.mockResolvedValue({ organization_id: 'org', branch_id: 'branch' });
});

afterEach(() => vi.useRealTimers());

describe('POS MYT daily summary', () => {
 it('uses one local day of scoped operational records, without reading the legacy cache', async () => {
  const sales = query([
   { status: 'COMPLETED', payment_method: 'QR', total: '3.50', cash_amount: 0, change_amount: 0, qr_amount: '3.50' },
   { status: 'COMPLETED', payment_method: 'CASH', total: '2.50', cash_amount: '2.50', change_amount: 0, qr_amount: 0 },
   { status: 'VOIDED', total: '2.50', cash_amount: 0, qr_amount: '2.50' },
  ]);
  const shifts = query([]);
  mocks.from.mockImplementation((table: string) => {
   if (table === 'pos_operational_transactions') return sales;
   if (table === 'pos_operational_shifts') return shifts;
   throw new Error(`Unexpected table: ${table}`);
  });
  const result = await GET(request());
  expect(result.status).toBe(200);
  expect(await result.json()).toMatchObject({
   summary: { summary_date: '2026-11-30', total_sales: 6, total_cash: 2.5, total_qr: 3.5, transaction_count: 2, void_count: 1 },
  });
  expect(sales.eq).toHaveBeenCalledWith('organization_id', 'org');
  expect(sales.eq).toHaveBeenCalledWith('branch_id', 'branch');
  expect(sales.gte).toHaveBeenCalledWith('created_at', '2026-11-29T16:00:00.000Z');
  expect(sales.lt).toHaveBeenCalledWith('created_at', '2026-11-30T16:00:00.000Z');
  expect(shifts.gte).toHaveBeenCalledWith('opened_at', '2026-11-29T16:00:00.000Z');
  expect(shifts.lt).toHaveBeenCalledWith('opened_at', '2026-11-30T16:00:00.000Z');
 });

 it('reports retained cash after change for CASH/MIXED and excludes reversed sales', async () => {
  const sales = query([
   { status: 'COMPLETED', payment_method: 'CASH', total: '10', cash_amount: '20', change_amount: '10', qr_amount: '0' },
   { status: 'COMPLETED', payment_method: 'MIXED', total: '10', cash_amount: '15', change_amount: '10', qr_amount: '5' },
   { status: 'COMPLETED', payment_method: 'QR', total: '7', cash_amount: '0', change_amount: '0', qr_amount: '7' },
   { status: 'VOIDED', payment_method: 'CASH', total: '100', cash_amount: '200', change_amount: '100', qr_amount: '0' },
   { status: 'REFUNDED', payment_method: 'CASH', total: '100', cash_amount: '200', change_amount: '100', qr_amount: '0' },
  ]);
  mocks.from.mockImplementation((table: string) => table === 'pos_operational_transactions' ? sales : query([]));
  const response = await GET(request());
  expect(await response.json()).toMatchObject({summary:{total_sales:27,total_cash:15,total_qr:12,transaction_count:3,void_count:1,refund_count:1}});
  expect(sales.select).toHaveBeenCalledWith('status,total,cash_amount,change_amount,qr_amount,payment_method');
  expect(mocks.from).not.toHaveBeenCalledWith('pos_transactions');
 });

 it('rejects a shifted or invalid date instead of querying a different day', async () => {
  expect((await GET(request('?date=2026-02-30'))).status).toBe(400);
  expect(mocks.from).not.toHaveBeenCalled();
 });

 it('retains the branch guard before any ledger reads', async () => {
  mocks.access.mockRejectedValue(new Error('Akses cawangan ditolak'));
  expect((await GET(request('?branch_id=outside'))).status).toBe(403);
  expect(mocks.from).not.toHaveBeenCalled();
 });
});

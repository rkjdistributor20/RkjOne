import type { CountReviewStockItem } from '@/lib/inventory/types';

export type ShiftReportTarget = { branchId: string; shiftId: string };
export type ShiftMemberRecord = {
 id: string; profile_id: string | null; full_name: string; role_in_shift: string; status: string;
 started_at: string | null; ended_at: string | null; ended_by: string | null;
};
export type StaffTimeRow = {
 id: string; name: string; role: string; status: 'ACTIVE' | 'ENDED' | 'OUT' | 'PENDING' | 'INCOMPLETE';
 startedAt: string | null; endedAt: string | null; recordedOnClose: boolean; minutes: number | null;
};
export type ClosedShift = {
 id: string; branch_id: string; organization_id: string; shift_number: string; opened_at: string;
 closed_at: string | null; closed_by: string | null; actual_work_ended_at: string | null;
 closing_cash: number | null; expected_cash: number | null; cash_variance: number | null;
};
export type BranchOverviewDetails = {
 checkedAt: string;
 stock: { rows: Array<{ itemId: string; item: CountReviewStockItem; quantity: number; unit: string; updatedAt: string }>;
  status: 'read' | 'no-kiosk' | 'unavailable' };
 openShift: { number: string; openedAt: string; staff: StaffTimeRow[] | null } | null;
 shiftsAvailable: boolean;
 lastClosed: ShiftReportTarget & { number: string } | null;
};
type SnapshotMember = { member_id: string; started_at: string | null; ended_at: string | null; role: string };
export type CloseSnapshot = {
 confirmed_cash_sales?: number | null; confirmed_qr_rm?: number | null; confirmed_sales_rm?: number | null;
 manual_qr_unconfirmed_at_close_rm?: number | null; manual_qr_review_count?: number | null;
 qr_review_count?: number | null; qr_review_attempt_total_rm?: number | null; transaction_count?: number | null;
 closing_cash?: number | null; expected_cash?: number | null; cash_variance?: number | null;
 staff?: SnapshotMember[];
};
export type LedgerSale = {
 id: string; created_at: string; status: string; voided_at: string | null; refunded_at: string | null;
 total: number; cash_amount: number; change_amount: number; qr_amount: number; payment_method: string;
 pos_receipts: { created_at: string }[];
 pos_transaction_items: { product_id: string; product_name: string; sku: string; quantity: number }[];
};
export type ShiftPayment = { id: string; transaction_id: string | null; status: string; paid_at: string | null; amount_rm: number };
export type Movement = {
 id: string; reference_id: string | null; reference_type: string | null; movement_type: string;
 stock_item_id: string; stock_item: CountReviewStockItem | null; quantity: number; unit: string; created_at: string;
};

function finite(value: number | null | undefined) {
 return value != null && Number.isFinite(Number(value)) ? Number(value) : null;
}

export function staffTimeRows(
 members: ShiftMemberRecord[], shift?: Pick<ClosedShift, 'closed_by' | 'actual_work_ended_at' | 'closed_at'>, captured?: SnapshotMember[],
 away: ReadonlySet<string> = new Set(),
): StaffTimeRow[] {
 const capturedById = new Map((captured ?? []).map((row) => [row.member_id, row]));
 const names = new Map(members.map((m) => [m.id, m]));
 const ids = new Set([...members.map((m) => m.id), ...capturedById.keys()]);
 return [...ids].flatMap((id) => {
  const member = names.get(id);
  const fixed = capturedById.get(id);
  // A requested/rejected membership is not evidence that the person worked.
  if (!fixed && (!member || member.status === 'REJECTED' || (shift && member.status === 'PENDING_APPROVAL'))) return [];
  const pending = !fixed && member?.status === 'PENDING_APPROVAL';
  const start = pending ? null : fixed ? fixed.started_at : member?.started_at ?? null;
  const end = pending ? null : fixed ? fixed.ended_at : member?.ended_at ?? null;
  const observedStart = start ? Date.parse(start) : NaN;
  const observedEnd = end ? Date.parse(end) : NaN;
  const closedAt = Date.parse(shift?.closed_at ?? '');
  if (!fixed && observedStart > closedAt) return [];
  const recordedOnClose = Boolean(shift?.closed_by && member && member.profile_id !== shift.closed_by
   && member.ended_by === shift.closed_by && end && observedEnd === Date.parse(shift.actual_work_ended_at ?? ''));
  const minutes = !recordedOnClose && Number.isFinite(observedStart) && Number.isFinite(observedEnd)
    && observedEnd >= observedStart ? Math.floor((observedEnd - observedStart) / 60_000) : null;
  const status = pending ? 'PENDING' : end ? 'ENDED' : !shift && member?.status === 'ACTIVE' && start
   ? member.profile_id && away.has(member.profile_id) ? 'OUT' : 'ACTIVE' : 'INCOMPLETE';
  return [{ id, name: member?.full_name ?? 'Nama staf belum tersedia', role: fixed?.role ?? member?.role_in_shift ?? '—',
   status, startedAt: start, endedAt: end, recordedOnClose, minutes }];
 });
}

function cents(rm: number | null) {
 return Math.round(Number(rm ?? 0) * 100);
}

function added<T extends object>(map: Map<string, T & { quantity: number }>, key: string, detail: T, quantity: number) {
 const row = map.get(key);
 if (row) row.quantity += quantity;
 else map.set(key, { ...detail, quantity });
}

export function buildClosedShiftReport(input: {
 shift: ClosedShift; snapshot: CloseSnapshot | null; reviewIds: string[]; members: ShiftMemberRecord[];
 sales: LedgerSale[]; payments: ShiftPayment[]; movements: Movement[];
}) {
 const { shift, snapshot, reviewIds, members, sales, payments, movements } = input;
 const cutoff = Date.parse(shift.closed_at ?? '');
 const paidBySale = new Map<string, ShiftPayment[]>();
 for (const pay of payments) {
  if (!pay.transaction_id || pay.status !== 'PAID' || !Number.isFinite(Date.parse(pay.paid_at ?? ''))) continue;
  const existing = paidBySale.get(pay.transaction_id) ?? [];
  existing.push(pay);
  paidBySale.set(pay.transaction_id, existing);
 }
 const menu = new Map<string, { name: string; sku: string; quantity: number }>();
 const ledgerIds = new Set(sales.map((sale) => sale.id));
 let recorded = 0, count = 0, cash = 0, qr = 0, qrAfter = 0, incomplete = 0, reversalsAfter = 0;
 for (const sale of sales) {
  const evidence = sale.pos_receipts.map((receipt) => Date.parse(receipt.created_at)).filter(Number.isFinite);
  // Later Fiuu posting preserves original order time in the transaction.
  // An actual persisted receipt tells us when the sale was posted.
  const posted = evidence.length ? Math.min(...evidence) : Date.parse(sale.created_at);
  const reversed = Date.parse((sale.voided_at ?? sale.refunded_at) ?? '');
  const reversedStatus = sale.status === 'VOIDED' || sale.status === 'REFUNDED';
  if (!Number.isFinite(posted) || (reversedStatus && !Number.isFinite(reversed))
   || !(sale.status === 'COMPLETED' || reversedStatus)) { incomplete++; continue; }
  if (reversedStatus && reversed > cutoff) reversalsAfter++;
  if (reversedStatus && reversed <= cutoff) continue;
  const total = cents(sale.total);
  const cashAmount = ['CASH','MIXED'].includes(sale.payment_method)
   ? Math.max(0, Math.min(total, cents(sale.cash_amount) - cents(sale.change_amount))) : 0;
  const expectedQr = cents(sale.qr_amount);
  const paidAt = expectedQr > 0 && ['QR','MIXED'].includes(sale.payment_method)
   ? Math.min(...(paidBySale.get(sale.id) ?? []).filter((p) => cents(p.amount_rm) === expectedQr)
     .map((p) => Date.parse(p.paid_at!))) : Infinity;
  if (!reversedStatus && Number.isFinite(paidAt) && Math.max(posted, paidAt) > cutoff) qrAfter += Math.max(0, Math.min(total - cashAmount, expectedQr));
  if (posted > cutoff || (!evidence.length && sale.payment_method === 'QR' && Number.isFinite(paidAt) && paidAt > cutoff)) continue;
  count++;
  recorded += total;
  cash += cashAmount;
  if (paidAt <= cutoff) qr += Math.max(0, Math.min(total - cashAmount, expectedQr));
  for (const line of sale.pos_transaction_items) {
   added(menu, `${line.product_id}:${line.sku}`, { name: line.product_name, sku: line.sku }, Number(line.quantity));
  }
 }
 const stock = new Map<string, { itemId: string; item: CountReviewStockItem | null; unit: string;
  deducted: number; returned: number; deductedAfter: number; returnedAfter: number }>();
 const seen = new Set<string>();
 for (const movement of movements) {
  if (seen.has(movement.id) || !movement.reference_id || !ledgerIds.has(movement.reference_id)) continue;
  seen.add(movement.id);
  const at = Date.parse(movement.created_at);
  const quantity = Number(movement.quantity);
  const deduct = movement.movement_type === 'SALE_DEDUCT' && movement.reference_type === 'pos_transaction' && quantity < 0;
  const restore = movement.movement_type === 'ADJUSTMENT' && ['void_transaction','refund_transaction'].includes(movement.reference_type ?? '') && quantity > 0;
  if (!Number.isFinite(at) || !Number.isFinite(quantity) || (!deduct && !restore)) continue;
  const key = `${movement.stock_item_id}:${movement.unit}`;
  const item = stock.get(key) ?? { itemId: movement.stock_item_id, item: movement.stock_item, unit: movement.unit,
   deducted: 0, returned: 0, deductedAfter: 0, returnedAfter: 0 };
  if (deduct) {
   if (at <= cutoff) item.deducted -= quantity;
   else item.deductedAfter -= quantity;
  } else if (at <= cutoff) item.returned += quantity;
  else item.returnedAfter += quantity;
  stock.set(key, item);
 }
 const savedSales = finite(snapshot?.confirmed_sales_rm);
 const savedManual = finite(snapshot?.manual_qr_unconfirmed_at_close_rm);
 const reviewing = new Set(reviewIds);
 return {
  shiftNumber: shift.shift_number, openedAt: shift.opened_at, closedAt: shift.closed_at,
  workEndedAt: shift.actual_work_ended_at, savedSnapshot: snapshot !== null,
  closingCash: finite(snapshot?.closing_cash) ?? finite(shift.closing_cash),
  expectedCash: finite(snapshot?.expected_cash) ?? finite(shift.expected_cash),
  variance: finite(snapshot?.cash_variance) ?? finite(shift.cash_variance),
  recordedSales: savedSales !== null && savedManual !== null ? (cents(savedSales) + cents(savedManual)) / 100 : recorded / 100,
  transactionCount: finite(snapshot?.transaction_count) ?? count,
  cashSales: finite(snapshot?.confirmed_cash_sales) ?? cash / 100,
  confirmedQr: finite(snapshot?.confirmed_qr_rm) ?? qr / 100,
  reviewCount: finite(snapshot?.qr_review_count),
  reviewAmount: finite(snapshot?.qr_review_attempt_total_rm),
  manualReviewCount: finite(snapshot?.manual_qr_review_count),
  manualReviewAmount: savedManual,
  originalReviewStillOpen: snapshot ? payments.filter((p) => reviewing.has(p.id) && ['PENDING','REPORTED','QUARANTINED'].includes(p.status)).length : null,
  qrConfirmedAfter: qrAfter / 100, reversalsAfter, incomplete,
  staff: staffTimeRows(members, shift, snapshot?.staff),
  menu: [...menu.values()].sort((a,b) => a.name.localeCompare(b.name)),
  stock: [...stock.values()].sort((a,b) => (a.item?.name ?? a.itemId).localeCompare(b.item?.name ?? b.itemId)),
 };
}

export type ClosedShiftReport = ReturnType<typeof buildClosedShiftReport>;

import type { InventoryCountReviewBalance, PendingInventoryCount } from './types';

type CountLine = PendingInventoryCount['items'][number];

export function compareInventoryCount(
 count: PendingInventoryCount,
 balancesByItem: ReadonlyMap<string, InventoryCountReviewBalance>,
) {
 const grouped = new Map<string, CountLine[]>();
 for (const line of count.items) {
  const rows = grouped.get(line.stock_item_id);
  if (rows) rows.push(line);
  else grouped.set(line.stock_item_id, [line]);
 }

 return [...grouped].map(([itemId, lines]) => {
  const totals = new Map<string, number>();
  for (const line of lines) {
   totals.set(line.unit, (totals.get(line.unit) ?? 0) + Number(line.counted_quantity));
  }
  const unit = totals.size === 1 ? lines[0].unit : null;
  const baseline = count.captured_at && unit && lines.every((line) => line.system_quantity != null)
   ? lines.reduce((sum, line) => sum + Number(line.system_quantity), 0)
   : null;
  const current = balancesByItem.get(itemId) ?? null;
  const unitsMatch = unit !== null && (!current || current.unit === unit);
  const variance = baseline !== null && unit ? (totals.get(unit) ?? 0) - baseline : null;
  const changedSinceCapture = Boolean(count.captured_at && current && (
   (current.last_movement_at && Date.parse(current.last_movement_at) > Date.parse(count.captured_at))
   || (baseline !== null && unitsMatch && Math.abs(current.quantity - baseline) >= 0.00005)
  ));
  return {
   itemId, name: lines[0].stock_item?.name ?? itemId, unit,
   counted: [...totals], baseline, variance, current, unitsMatch, changedSinceCapture,
   datedLines: lines.filter((line) => line.production_date),
  };
 });
}

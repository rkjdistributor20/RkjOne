import type { CountReviewStockItem, InventoryCountReviewBalance, PendingInventoryCount } from './types';

type CountLine = PendingInventoryCount['items'][number];
const baseQuantityFormat = new Intl.NumberFormat('ms-MY', { maximumFractionDigits: 4 });
const signedQuantityFormat = new Intl.NumberFormat('ms-MY', { maximumFractionDigits: 4, signDisplay: 'exceptZero' });
const kgFormat = new Intl.NumberFormat('ms-MY', { maximumFractionDigits: 7 });

/** Only a display conversion. Never round or replace the value used for the ledger. */
export function formatCountReviewQuantity(
 quantity: number,
 unit: string,
 stockItem: CountReviewStockItem | null,
 signed = false,
) {
 const total = Number(quantity);
 const base = `${(signed ? signedQuantityFormat : baseQuantityFormat).format(total)} ${unit === 'GRAM' ? 'gram' : unit}`;
 const isBread = stockItem?.category === 'Roti' && unit === 'PCS' && stockItem.pack_unit === 'BAG';
 const isSpread = (stockItem?.item_code === 'ST-KAYA' || stockItem?.item_code === 'ST-BUTTER') &&
  unit === 'GRAM' && stockItem.pack_unit === 'TONG';
 const packQuantity = Number(stockItem?.pack_quantity);
 // Work in the ledger's four decimal places so signed decimal differences
 // can't render a pack boundary as e.g. 1 full bag plus almost another bag.
 const scale = 10_000;
 const absolute = Math.round(Math.abs(total) * scale);
 const packSize = Math.round(packQuantity * scale);
 if ((!isBread && !isSpread) || stockItem?.base_unit !== unit ||
  (isBread && !Number.isInteger(packQuantity)) || packSize <= 0 || !Number.isSafeInteger(packSize) ||
  !Number.isSafeInteger(absolute)) return { base, pack: null };

 const packs = baseQuantityFormat.format(Math.floor(absolute / packSize));
 const remaining = (absolute % packSize) / scale;
 const converted = isBread
  ? `${packs} beg + ${baseQuantityFormat.format(remaining)} keping`
  : `${packs} tong + ${kgFormat.format(remaining / 1000)} kg`;
 const pack = absolute > 0 && total < 0 ? `−(${converted})` : converted;
 return { base, pack };
}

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
   itemId, stockItem: lines[0].stock_item, name: lines[0].stock_item?.name ?? itemId, unit,
   counted: [...totals], baseline, variance, current, unitsMatch, changedSinceCapture,
   datedLines: lines.filter((line) => line.production_date),
  };
 });
}

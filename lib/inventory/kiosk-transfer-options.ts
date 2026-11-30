import type { StockTransferRow, TransferKioskOption } from './types';

export type KioskTransferOptions = {
 origins: TransferKioskOption[];
 destinations: TransferKioskOption[];
};

export function countIncomingTransfers(
 transfers: readonly Pick<StockTransferRow, 'status' | 'to_location'>[],
 locationId: string,
): number {
 return transfers.filter((transfer) =>
  transfer.status === 'IN_TRANSIT' && transfer.to_location.id === locationId).length;
}

/** A destination in the server directory is not an additional source grant. */
export function kioskDestinationsForSource(
 source: Pick<TransferKioskOption, 'id' | 'branch_id' | 'location_type'>,
 { origins, destinations }: KioskTransferOptions,
): TransferKioskOption[] {
 if (source.location_type !== 'BRANCH_KIOSK' || !source.branch_id ||
  !origins.some((origin) => origin.id === source.id &&
   origin.branch_id === source.branch_id && origin.location_type === 'BRANCH_KIOSK')) return [];

 const seen = new Set<string>();
 return destinations.filter((destination) => {
  if (!destination.id || destination.id === source.id || destination.location_type !== 'BRANCH_KIOSK' ||
   !destination.branch_id || destination.branch_id === source.branch_id || seen.has(destination.id)) return false;
  seen.add(destination.id);
  return true;
 });
}

import type { PosDeviceManagementStatus } from './types';
import { FIUU_VT_SALE_PROTOCOL_VERSION } from './fiuu-vt-sale-protocol';
import {
 isFiuuVtCashierReleaseDeviceReady,
 isFiuuVtCashierReleaseRuntimeReady,
} from './fiuu-vt-server';

// Telemetry is a compatibility check. Official enrollment/authentication remains
// mandatory at each caller. Never apply this gate to original-order recovery.
export function getFiuuVtFreshSaleReadinessError(
 protocol: unknown,
 management: PosDeviceManagementStatus | null | undefined,
 nowMs = Date.now(),
): string | null {
 if (protocol !== FIUU_VT_SALE_PROTOCOL_VERSION) {
  return 'Muat semula POS sebelum bayaran QR baharu. Semakan transaksi asal masih tersedia.';
 }
 if (!isFiuuVtCashierReleaseRuntimeReady()) {
  return 'Pemulihan Fiuu belum tersedia. Hubungi HQ sebelum bayaran QR baharu.';
 }
 const reportedMs = Date.parse(management?.reportedAt ?? '');
 if (!isFiuuVtCashierReleaseDeviceReady(management)
  || !Number.isFinite(nowMs)
  || nowMs - reportedMs > 24 * 60 * 60 * 1000
  || reportedMs - nowMs > 5 * 60 * 1000) {
  return 'Kemas kini aplikasi tablet dan muat semula POS untuk mengesahkan kesiapsiagaan QR. Semak transaksi asal sebelum mencuba bayaran baharu.';
 }
 return null;
}

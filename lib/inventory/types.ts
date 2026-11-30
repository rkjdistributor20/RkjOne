import { HQ_DISTRIBUTOR_LABEL } from '@/lib/brand/legal-entities';
import { LOGISTIK_LABEL } from '@/lib/fleet/logistics-label';

export type LocationType =
 | 'FACTORY'
 | 'HQ_WAREHOUSE'
 | 'FLEET_VEHICLE'
 | 'BRANCH_KIOSK';

export interface InventoryLocation {
 id: string;
 organization_id: string;
 location_type: LocationType;
 name: string;
 branch_id: string | null;
 vehicle_id: string | null;
 is_active: boolean;
 branch?: { branch_code: string; branch_name: string; region_id?: string | null } | null;
 vehicle?: { vehicle_code: string; vehicle_type: string } | null;
}

export interface StockItemOption {
 id: string;
 item_code: string;
 name: string;
 category: string | null;
 base_unit: string;
 min_threshold: number | null;
 critical_threshold: number | null;
 pack_quantity?: number | null;
 pack_unit?: string | null;
 conversion_text?: string | null;
}

export interface InventoryBalanceRow {
 id: string;
 location_id: string;
 stock_item_id: string;
 quantity: number;
 unit: string;
 stock_item: StockItemOption;
 status: 'OK' | 'LOW' | 'CRITICAL';
}

export interface StockMovementRow {
 id: string;
 movement_type: string;
 quantity: number;
 unit: string;
 balance_before: number | null;
 balance_after: number | null;
 reference_type: string | null;
 reference_id?: string | null;
 notes: string | null;
 created_at: string;
 stock_item: { item_code: string; name: string };
 created_by_profile?: { full_name: string } | null;
}

export interface StockTransferRow {
 id: string;
 transfer_number: string;
 status: string;
 from_location: { id?: string; name: string; location_type: string; branch_id?: string | null };
 to_location: { id?: string; name: string; location_type: string; branch_id?: string | null };
 created_at: string;
 dispatched_at: string | null;
 delivered_at: string | null;
 cancelled_at: string | null;
 cancellation_reason: string | null;
 managed_delivery: boolean;
 can_dispatch: boolean;
 can_complete: boolean;
 can_cancel: boolean;
 stock_transfer_items?: Array<{
 quantity: number;
 unit: string;
 production_date?: string | null;
 stock_item: { item_code: string; name: string; category?: string | null };
 }>;
}

export interface KioskOverviewBranch {
 branch_id: string;
 branch_code: string;
 branch_name: string;
 location_id: string;
 location_name: string;
 has_location?: boolean;
 roti: Record<
 string,
 { item_code: string; name: string; display: string; status: 'OK' | 'LOW' | 'CRITICAL'; quantity: number }
 >;
 low_count: number;
 critical_count: number;
 worst_status: 'OK' | 'LOW' | 'CRITICAL';
 pending_transfers: number;
}

export interface KioskOverviewSummary {
 total: number;
 low: number;
 critical: number;
 pending: number;
 no_location?: number;
}

export interface InventoryOverviewNodeLocation {
 id: string;
 name: string;
 subtitle?: string;
 low_count: number;
 critical_count: number;
 total_items: number;
}

export interface InventoryOverviewNode {
 location_type: LocationType;
 label: string;
 location_count: number;
 item_lines: number;
 total_quantity_pcs: number;
 low_count: number;
 critical_count: number;
 in_transit_in: number;
 in_transit_out: number;
 locations: InventoryOverviewNodeLocation[];
}

export interface InventoryOverviewResponse {
 nodes: InventoryOverviewNode[];
 pipeline: { in_transit: number; pending_receive: number };
 network: { low: number; critical: number; kiosks: number };
 updated_at: string;
}

export interface LineItemInput {
 stock_item_id: string;
 quantity: number;
 unit?: string;
 /** Tarikh production roti (YYYY-MM-DD) - pembuat order sahaja */
 production_date?: string;
 note?: string;
}

export type TransferKioskOption = Pick<InventoryLocation, 'id' | 'name' | 'location_type' | 'branch_id' | 'branch'>;

export interface TransferCreateInput {
 from_location_id: string;
 to_location_id: string;
 items: LineItemInput[];
 driver_id?: string;
 vehicle_id?: string;
 notes?: string;
}

export interface AdjustmentItemInput {
 stock_item_id: string;
 quantity_after: number;
 unit?: string;
 expected_quantity?: number;
 production_date?: string;
}

export type CountReviewStockItem = Pick<StockItemOption,
 'name' | 'item_code' | 'category' | 'base_unit' | 'pack_unit' | 'pack_quantity'>;

export interface PendingInventoryCount {
 id: string;
 count_number: string;
 created_at: string;
 captured_at: string | null;
 notes: string | null;
 counter: { full_name: string } | null;
 items: Array<{
 stock_item_id: string;
 system_quantity: number | null;
 counted_quantity: number;
 unit: string;
 production_date: string | null;
 stock_item: CountReviewStockItem | null;
 }>;
}

export interface InventoryCountReviewBalance {
 stock_item_id: string;
 quantity: number;
 unit: string;
 last_movement_at: string | null;
}

export interface PendingInventoryCountReview {
 counts: PendingInventoryCount[];
 /** Null when the live balances could not be loaded. */
 balance_checked_at: string | null;
 current_balances: InventoryCountReviewBalance[];
}

export interface CountItemInput {
 stock_item_id: string;
 counted_quantity: number;
 unit?: string;
}

export const LOCATION_TYPE_LABELS: Record<LocationType, string> = {
 FACTORY: 'Kilang',
 HQ_WAREHOUSE: HQ_DISTRIBUTOR_LABEL,
 FLEET_VEHICLE: LOGISTIK_LABEL,
 BRANCH_KIOSK: 'Kiosk Cawangan',
};

'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import type {
 InventoryLocation,
 LineItemInput,
 StockItemOption,
 TransferKioskOption,
 StockTransferRow,
 TransferCreateInput,
} from '@/lib/inventory/types';
import { LOCATION_TYPE_LABELS } from '@/lib/inventory/types';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import {
 Select,
 SelectContent,
 SelectItem,
 SelectTrigger,
 SelectValue,
} from '@/components/ui/select';
import { labelFor, TRANSFER_STATUS_LABELS } from '@/lib/ui/labels';
import { boundSelectValue, displayLabel } from '@/lib/ui/select-utils';
import { StockLineForm } from '@/components/inventory/stock-line-form';
import { TransferCancelButton } from '@/components/inventory/transfer-cancel-button';
import { TransferReceiptActions } from '@/components/inventory/transfer-receipt-actions';
import { kioskDestinationsForSource, type KioskTransferOptions } from '@/lib/inventory/kiosk-transfer-options';

type KioskScopeState =
 | { status: 'loading' | 'error'; sourceId: string }
 | { status: 'ready'; sourceId: string; options: KioskTransferOptions };

interface TransferPanelProps {
 locations: InventoryLocation[];
 stockItems: StockItemOption[];
 transfers: StockTransferRow[] | null;
 currentLocationId: string;
 orderInPacks?: boolean;
 /** AM / kiosk - hanya pindahan antara cawangan, tiada pemandu/kenderaan HQ */
 kioskOnly?: boolean;
 /** Location-detail workflow: pin the source and use the existing server directory. */
 loadKioskTransferOptions?: () => Promise<KioskTransferOptions>;
 onCreate: (payload: TransferCreateInput, requestId: string) => Promise<boolean>;
 onDispatch: (id: string) => Promise<void>;
 onComplete: (id: string) => Promise<void>;
 onCancelled: () => void;
 loadDrivers: () => Promise<{ drivers: Array<{ id: string; full_name: string }> }>;
 loadVehicles: () => Promise<{ vehicles: Array<{ id: string; vehicle_type: string }> }>;
 canSetRotiProductionDate?: boolean;
}

const STATUS_ORDER: Record<string, number> = {
 IN_TRANSIT: 0,
 PENDING: 1,
 DELIVERED: 2,
 COMPLETED: 3,
};

export function TransferPanel({
 locations,
 stockItems,
 transfers,
 currentLocationId,
 orderInPacks = false,
 kioskOnly = false,
 loadKioskTransferOptions,
 onCreate,
 onDispatch,
 onComplete,
 onCancelled,
 loadDrivers,
 loadVehicles,
 canSetRotiProductionDate = false,
}: TransferPanelProps) {
 const [fromSelection, setFromId] = useState(currentLocationId);
 const fromId = loadKioskTransferOptions ? currentLocationId : fromSelection;
 const [toId, setToId] = useState('');
 const [driverId, setDriverId] = useState('');
 const [vehicleId, setVehicleId] = useState('');
 const [notes, setNotes] = useState('');
 const [drivers, setDrivers] = useState<Array<{ id: string; full_name: string }>>([]);
 const [vehicles, setVehicles] = useState<Array<{ id: string; vehicle_type: string }>>([]);
 const [showForm, setShowForm] = useState(false);
 const attempt = useRef<{ payload: TransferCreateInput; requestId: string } | null>(null);
 const posting = useRef(false);
 const [createState, setCreateState] = useState<'idle' | 'posting' | 'retry'>('idle');
 const [kioskScope, setKioskScope] = useState<KioskScopeState | null>(null);
 const [kioskScopeRetry, setKioskScopeRetry] = useState(0);

 async function saveTransfer(items?: LineItemInput[]) {
  if (posting.current) return;
  if (!attempt.current && items) {
   if (loadKioskTransferOptions && !toLocation) {
    throw new Error('Pilih destinasi kiosk yang dibenarkan sebelum hantar pindahan.');
   }
   attempt.current = {
    requestId: crypto.randomUUID(),
    payload: { from_location_id: fromId, to_location_id: toId, items,
     driver_id: driverId || undefined, vehicle_id: vehicleId || undefined, notes: notes || undefined },
   };
  }
  if (!attempt.current) return;
  posting.current = true;
  setCreateState('posting');
  try {
   if (await onCreate(attempt.current.payload, attempt.current.requestId)) {
    attempt.current = null;
    setShowForm(false);
    setToId('');
   }
  } finally {
   posting.current = false;
   setCreateState(attempt.current ? 'retry' : 'idle');
  }
 }

 useEffect(() => {
 setFromId(currentLocationId);
 }, [currentLocationId]);

 useEffect(() => {
 if (kioskOnly) return;
 loadDrivers().then(({ drivers: d }) => setDrivers(d)).catch(() => {});
 loadVehicles().then(({ vehicles: v }) => setVehicles(v)).catch(() => {});
 }, [kioskOnly, loadDrivers, loadVehicles]);

 useEffect(() => {
  if (!loadKioskTransferOptions || !currentLocationId) return;
  let current = true;
  const sourceId = currentLocationId;
  setKioskScope({ status: 'loading', sourceId });
  void loadKioskTransferOptions().then(
   (options) => { if (current) setKioskScope({ status: 'ready', sourceId, options }); },
   () => { if (current) setKioskScope({ status: 'error', sourceId }); },
  );
  return () => { current = false; };
 }, [loadKioskTransferOptions, currentLocationId, kioskScopeRetry]);

 const fromLocation = locations.find((l) => l.id === fromId);
 const currentKioskScope = kioskScope?.sourceId === fromId ? kioskScope : null;
 const otherLocations = useMemo(() => {
  if (!loadKioskTransferOptions) return locations.filter((l) => l.id !== fromId);
  return fromLocation && currentKioskScope?.status === 'ready'
   ? kioskDestinationsForSource(fromLocation, currentKioskScope.options)
   : [];
 }, [loadKioskTransferOptions, locations, fromId, fromLocation, currentKioskScope]);

 useEffect(() => {
 if (toId && !otherLocations.some((l) => l.id === toId)) {
 setToId('');
 }
 }, [toId, otherLocations]);
 const toLocation = otherLocations.find((l) => l.id === toId);
 const orderToKiosk = toLocation?.location_type === 'BRANCH_KIOSK';
 const requireRotiProductionDate = orderToKiosk && (canSetRotiProductionDate || fromLocation?.location_type === 'BRANCH_KIOSK');
 const usePacks = orderInPacks || fromLocation?.location_type === 'HQ_WAREHOUSE';

 const sortedTransfers = useMemo(
 () =>
 [...(transfers ?? [])].sort(
 (a, b) =>
 (STATUS_ORDER[a.status] ?? 99) - (STATUS_ORDER[b.status] ?? 99) ||
 new Date(b.created_at).getTime() - new Date(a.created_at).getTime()),
 [transfers]);

 function locationLabel(loc: TransferKioskOption) {
 if (loc.branch?.branch_code) {
 return `${loc.branch.branch_code} - ${loc.branch.branch_name}`;
 }
 return `${LOCATION_TYPE_LABELS[loc.location_type]} - ${loc.name}`;
 }

 const locationIds = locations.map((l) => l.id);
 const fromSelectValue = boundSelectValue(fromId, locationIds);
 const toSelectValue = boundSelectValue(toId, otherLocations.map((l) => l.id));
 const driverSelectValue = boundSelectValue(driverId, drivers.map((d) => d.id));
 const vehicleSelectValue = boundSelectValue(vehicleId, vehicles.map((v) => v.id));
 const selectedDriver = drivers.find((d) => d.id === driverId);
 const selectedVehicle = vehicles.find((v) => v.id === vehicleId);

 return (
 <div className="grid gap-6 lg:grid-cols-2">
 <div className="space-y-4">
 <div>
 <h3 className="font-semibold">Order / Pindahan Baharu</h3>
 <p className="mt-1 text-xs text-muted-foreground">
 {loadKioskTransferOptions
  ? 'Pilih kiosk destinasi. Penerimaan direkod pada dokumen pindahan oleh pihak destinasi yang dibenarkan.'
  : 'HQ: order dalam bag/tong - kiosk: terima melalui butang Terima di Kiosk'}
 </p>
 </div>
 <div className="space-y-2">
 <Label>Dari</Label>
 {(loadKioskTransferOptions || locations.length <= 1) && fromLocation ? (
 <div className="flex min-h-9 w-full max-w-md items-center rounded-md border bg-muted/30 px-3 text-sm">
 <span className="font-medium">{locationLabel(fromLocation)}</span>
 </div>) : (
 <Select value={fromSelectValue ?? ''} onValueChange={(v) => v && setFromId(v)}>
 <SelectTrigger>
 <SelectValue placeholder="Pilih lokasi asal">
 {fromLocation ? locationLabel(fromLocation) : undefined}
 </SelectValue>
 </SelectTrigger>
 <SelectContent>
 {locations.map((l) => (
 <SelectItem key={l.id} value={l.id}>{locationLabel(l)}</SelectItem>))}
 </SelectContent>
 </Select>)}
 </div>
 <div className="space-y-2">
 <Label>{kioskOnly ? 'Ke cawangan' : 'Ke (cawangan / kenderaan)'}</Label>
 <Select value={toSelectValue ?? ''} onValueChange={(v) => v && setToId(v)}
  disabled={Boolean(loadKioskTransferOptions && !otherLocations.length)}>
 <SelectTrigger>
 <SelectValue placeholder="Pilih destinasi">
 {toLocation ? locationLabel(toLocation) : undefined}
 </SelectValue>
 </SelectTrigger>
 <SelectContent>
 {otherLocations.map((l) => (
 <SelectItem key={l.id} value={l.id}>{locationLabel(l)}</SelectItem>))}
 </SelectContent>
 </Select>
 {loadKioskTransferOptions && currentKioskScope?.status === 'error' && (
  <div role="alert" className="text-sm text-destructive">
   Senarai destinasi tidak dapat dimuatkan.{' '}
   <button type="button" className="underline" onClick={() => setKioskScopeRetry((n) => n + 1)}>Cuba semula</button>
  </div>)}
 {loadKioskTransferOptions && (!currentKioskScope || currentKioskScope.status === 'loading') && (
  <p role="status" className="text-xs text-muted-foreground">Memuatkan destinasi yang dibenarkan…</p>)}
 {loadKioskTransferOptions && currentKioskScope?.status === 'ready' && !otherLocations.length && (
  <p className="text-xs text-muted-foreground">Tiada destinasi dibenarkan untuk kiosk asal ini.</p>)}
 </div>
 {!kioskOnly && (
 <div className="grid grid-cols-2 gap-2">
 <div className="space-y-1">
 <Label>Pemandu</Label>
 <Select value={driverSelectValue ?? ''} onValueChange={(v) => setDriverId(v ?? '')}>
 <SelectTrigger>
 <SelectValue placeholder="Pilihan">
 {selectedDriver?.full_name}
 </SelectValue>
 </SelectTrigger>
 <SelectContent>
 {drivers.map((d) => (
 <SelectItem key={d.id} value={d.id}>{d.full_name}</SelectItem>))}
 </SelectContent>
 </Select>
 </div>
 <div className="space-y-1">
 <Label>Kenderaan</Label>
 <Select value={vehicleSelectValue ?? ''} onValueChange={(v) => setVehicleId(v ?? '')}>
 <SelectTrigger>
 <SelectValue placeholder="Pilihan">
 {selectedVehicle?.vehicle_type}
 </SelectValue>
 </SelectTrigger>
 <SelectContent>
 {vehicles.map((v) => (
 <SelectItem key={v.id} value={v.id}>{v.vehicle_type}</SelectItem>))}
 </SelectContent>
 </Select>
 </div>
 </div>)}
 <div className="space-y-1">
 <Label>Nota</Label>
 <Textarea value={notes} onChange={(e) => setNotes(e.target.value)} rows={2} />
 </div>
 {createState === 'retry' ? (
 <div className="space-y-2">
 <p className="text-xs text-muted-foreground">Semak senarai pindahan sebelum membuat permintaan baharu.</p>
 <Button onClick={() => saveTransfer()}>Cuba semula permintaan yang sama</Button>
 <Button variant="ghost" onClick={() => {
  attempt.current = null;
  setCreateState('idle');
  setShowForm(false);
  onCancelled();
 }}>Tutup percubaan</Button>
 </div>
 ) : !showForm ? (
 <Button onClick={() => setShowForm(true)} disabled={!toLocation}>
 Tambah Item Stok
 </Button>) : (
 <StockLineForm
 mode="receive"
 stockItems={stockItems}
 orderInPacks={usePacks}
 requireRotiProductionDate={requireRotiProductionDate}
 onSubmit={saveTransfer}
 />)}
 </div>

 <div className="space-y-3">
 <h3 className="font-semibold">Senarai Pindahan</h3>
 {transfers === null ? (
 <button type="button" className="text-sm text-destructive underline" onClick={onCancelled}>
 Senarai pindahan gagal dimuatkan — cuba semula
 </button>) : sortedTransfers.length === 0 ? (
 <p className="text-sm text-muted-foreground">Tiada pindahan lagi</p>) : (
 sortedTransfers.map((t) => (
 <div
 key={t.id}
 className={`rounded-lg border p-3 text-sm ${
 t.status === 'IN_TRANSIT' ? 'border-violet-300 bg-violet-50/40' : ''
 }`}
 >
 <div className="flex items-start justify-between gap-2">
 <div>
 <p className="font-medium">{t.transfer_number}</p>
 <p className="text-xs text-muted-foreground">
 {displayLabel(t.from_location?.name, 'Lokasi asal')} ke {' '}
 {displayLabel(t.to_location?.name, 'Lokasi destinasi')}
 </p>
 </div>
 <Badge variant={t.status === 'IN_TRANSIT' ? 'default' : 'outline'}>
 {labelFor(TRANSFER_STATUS_LABELS, t.status)}
 </Badge>
 </div>
 <TransferReceiptActions transfer={t} onChanged={onCancelled} onLegacyComplete={onComplete} />
 <div className="mt-2 flex flex-wrap gap-2">
 {t.can_dispatch && (
 <Button size="sm" variant="outline" onClick={() => onDispatch(t.id)}>
 Hantar
 </Button>)}
 {t.can_cancel && <TransferCancelButton id={t.id} onCancelled={onCancelled} />}
 </div>
 {t.cancellation_reason && <p className="text-xs text-muted-foreground">Sebab batal: {t.cancellation_reason}</p>}
 </div>)))}
 </div>
 </div>);
}

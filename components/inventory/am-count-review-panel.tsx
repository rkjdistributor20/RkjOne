'use client';

import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Textarea } from '@/components/ui/textarea';
import { fetchPendingInventoryCounts, reviewInventoryCount } from '@/lib/inventory/api';
import { compareInventoryCount, formatCountReviewQuantity } from '@/lib/inventory/count-review';
import type { CountReviewStockItem, PendingInventoryCountReview } from '@/lib/inventory/types';

const reviewTime = new Intl.DateTimeFormat('ms-MY', {
 dateStyle: 'medium', timeStyle: 'medium', timeZone: 'Asia/Kuala_Lumpur',
});

function ReviewMetric({ label, children }: { label: string; children: ReactNode }) {
 return <div className="min-w-0 rounded-md bg-muted/50 p-2.5">
  <dt className="text-xs font-medium text-muted-foreground">{label}</dt>
  <dd className="mt-1 break-words font-semibold tabular-nums">{children}</dd>
 </div>;
}

function ReviewQuantity({ quantity, unit, stockItem, signed }: {
 quantity: number; unit: string; stockItem: CountReviewStockItem | null; signed?: boolean;
}) {
 const { base, pack } = formatCountReviewQuantity(quantity, unit, stockItem, signed);
 return <span className="block">
  {base}
  {pack && <span className="block text-xs font-medium text-muted-foreground">{pack}</span>}
 </span>;
}

export function AmCountReviewPanel({ locationId, locationLabel, onReviewed }: {
 locationId: string; locationLabel: string; onReviewed: () => void;
}) {
 const [review, setReview] = useState<PendingInventoryCountReview | null>(null);
 const [loading, setLoading] = useState(true);
 const loadVersion = useRef(0);
 const [loadError, setLoadError] = useState('');
 const [decisionError, setDecisionError] = useState('');
 const [selection, setSelection] = useState<{ id: string; action: 'APPROVE' | 'REJECT' } | null>(null);
 const [reason, setReason] = useState('');
 const [saving, setSaving] = useState(false);

 const load = useCallback(async () => {
  const version = ++loadVersion.current;
  setLoading(true);
  try {
   const response = await fetchPendingInventoryCounts(locationId);
   if (version !== loadVersion.current) return;
   setReview(response);
   setLoadError('');
  } catch (err) {
   if (version === loadVersion.current) {
    setLoadError(err instanceof Error ? err.message : 'Gagal memuatkan kiraan stok');
   }
  } finally {
   if (version === loadVersion.current) setLoading(false);
  }
 }, [locationId]);

 useEffect(() => { void load(); }, [load]);

 async function decide() {
  if (!selection || saving || loading ||
   (selection.action === 'APPROVE' ? !review?.balance_checked_at : !reason.trim())) return;
  setSaving(true);
  setDecisionError('');
  try {
   await reviewInventoryCount(selection.id, selection.action, reason.trim());
   toast.success(selection.action === 'APPROVE' ? 'Kiraan stok diluluskan' : 'Kiraan stok ditolak; notifikasi dihantar');
   onReviewed();
   setSelection(null);
   await load();
  } catch (err) {
   setDecisionError(err instanceof Error ? err.message : 'Gagal memutuskan kiraan stok');
   await load();
  } finally {
   setSaving(false);
  }
 }

 if (loadError) return <div role="alert" className="space-y-2">
  <p>{loadError}</p><Button variant="outline" disabled={loading} onClick={() => void load()}>Cuba semula</Button>
 </div>;
 if (!review) return <p role="status">Memuatkan kiraan stok…</p>;
 const { counts, balance_checked_at: checkedAt, current_balances: balances } = review;
 const byItem = new Map(balances.map((balance) => [balance.stock_item_id, balance]));

 return <div className="space-y-3">
  <p className="text-sm text-muted-foreground">
   Perbezaan = kiraan fizikal staf − baki sistem ketika kiraan. Baki semasa ialah rujukan berasingan;
   kelulusan tidak menimpa pergerakan stok selepas kiraan.
  </p>
  <Button variant="outline" size="sm" disabled={saving || loading} onClick={() => void load()}>
   {loading ? 'Memuatkan…' : 'Muat semula'}
  </Button>
  {decisionError && <p role="alert" className="text-sm text-destructive">{decisionError}</p>}
  {!counts.length && <p className="text-sm">Tiada kiraan stok menunggu semakan di kiosk ini.</p>}
  {counts.length > 0 && (checkedAt
   ? <p className="text-sm text-muted-foreground">Baki semasa disemak {reviewTime.format(new Date(checkedAt))} MYT</p>
   : <p role="alert" className="text-sm text-destructive">Baki semasa gagal dimuatkan. Muat semula sebelum meluluskan.</p>)}
  {counts.map((count) => <Card key={count.id}>
   <CardHeader className="pb-2">
    <CardTitle className="text-base">{count.count_number}</CardTitle>
    <p className="text-sm font-medium">{locationLabel}</p>
    <p className="text-sm text-muted-foreground">
     {count.counter?.full_name ?? 'Nama staf tidak tersedia'} · Dihantar {reviewTime.format(new Date(count.created_at))} MYT
    </p>
    {count.captured_at && <p className="text-sm text-muted-foreground">
     Masa rekod rujukan: {reviewTime.format(new Date(count.captured_at))} MYT
    </p>}
   </CardHeader>
   <CardContent className="space-y-3 text-sm">
    {count.notes && <p>{count.notes}</p>}
    {compareInventoryCount(count, byItem).map((item) => <div key={item.itemId} className="space-y-2 rounded-lg border p-3">
     <p className="font-semibold">{item.name}</p>
     <dl className="grid grid-cols-2 gap-2 xl:grid-cols-4">
      <ReviewMetric label="Baki sistem ketika kiraan">
       {item.baseline === null || !item.unit ? 'Tidak tersedia'
        : <ReviewQuantity quantity={item.baseline} unit={item.unit} stockItem={item.stockItem} />}
      </ReviewMetric>
      <ReviewMetric label="Kiraan fizikal staf">
       {item.counted.map(([unit, quantity]) => <ReviewQuantity key={unit} quantity={quantity} unit={unit} stockItem={item.stockItem} />)}
      </ReviewMetric>
      <ReviewMetric label="Perbezaan ketika kiraan">
       {item.variance === null || !item.unit ? 'Tidak dapat dikira'
        : <ReviewQuantity quantity={item.variance} unit={item.unit} stockItem={item.stockItem} signed />}
      </ReviewMetric>
      <ReviewMetric label="Baki sistem semasa">
       {item.current ? <ReviewQuantity quantity={item.current.quantity} unit={item.current.unit} stockItem={item.stockItem} /> : 'Tidak tersedia'}
      </ReviewMetric>
     </dl>
     {!item.unitsMatch && <p className="text-sm text-destructive">Unit stok tidak sepadan. Semak unit sebelum membuat keputusan.</p>}
     {item.changedSinceCapture && <p className="text-sm font-medium">
      Stok bergerak selepas masa kiraan. Semak baki semasa; jika versi kiraan lapuk, minta staf kira semula.
     </p>}
     {item.datedLines.length > 0 && <ul className="space-y-1 text-xs text-muted-foreground" aria-label="Kiraan staf mengikut tarikh pengeluaran">
      {item.datedLines.map((line, index) => <li key={index}>
       Tarikh pengeluaran {line.production_date}:
       <ReviewQuantity quantity={line.counted_quantity} unit={line.unit} stockItem={line.stock_item} />
      </li>)}
     </ul>}
    </div>)}
    <div className="flex flex-wrap gap-2">
     <Button size="sm" variant="outline" disabled={saving || loading || !checkedAt || !count.items.length}
      onClick={() => { setSelection({ id: count.id, action: 'APPROVE' }); setReason(''); setDecisionError(''); }}>
      Luluskan
     </Button>
     <Button size="sm" variant="outline" disabled={saving || loading}
      onClick={() => { setSelection({ id: count.id, action: 'REJECT' }); setReason(''); setDecisionError(''); }}>
      Tolak
     </Button>
    </div>
    {selection?.id === count.id && <div className="space-y-2 rounded-md border p-3">
     {selection.action === 'REJECT'
      ? <label className="block space-y-1"><span>Sebab penolakan (wajib)</span>
       <Textarea rows={2} value={reason} onChange={(e) => setReason(e.target.value)} maxLength={1000} disabled={saving} />
      </label>
      : <p>Sahkan kelulusan kiraan {count.count_number}?</p>}
     <div className="flex flex-wrap gap-2">
      <Button size="sm" disabled={saving || loading || (selection.action === 'APPROVE' ? !checkedAt : !reason.trim())}
       onClick={() => void decide()}>{selection.action === 'REJECT' ? 'Sahkan tolak' : 'Sahkan lulus'}</Button>
      <Button size="sm" variant="outline" disabled={saving} onClick={() => setSelection(null)}>Batal</Button>
     </div>
    </div>}
   </CardContent>
  </Card>)}
 </div>;
}

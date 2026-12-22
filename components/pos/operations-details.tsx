'use client';

import { useEffect, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { fetchJson } from '@/lib/client/fetch-json';
import { formatCountReviewQuantity } from '@/lib/inventory/count-review';
import { mytDateTime } from '@/lib/myt';
import type { BranchOverviewDetails, ClosedShiftReport, ShiftReportTarget, StaffTimeRow } from '@/lib/pos/shift-report';
import { formatRM } from '@/lib/pos/utils';

function useScopedRead<T>(url: string | null) {
 const [revision, setRevision] = useState(0);
 const [result, setResult] = useState<{ key: string; data: T | null; error: string | null }>();
 const key = url && `${url}:${revision}`;
 useEffect(() => {
  if (!url || !key) return;
  const controller = new AbortController();
  void fetchJson<T>(url, { cache: 'no-store', signal: controller.signal }, { dedupe: false })
   .then((data) => { if (!controller.signal.aborted) setResult({ key, data, error: null }); })
   .catch((error) => {
    if (!controller.signal.aborted) setResult({ key, data: null, error: error instanceof Error ? error.message : 'Data tidak tersedia' });
   });
  return () => controller.abort();
 }, [url, key]);
 return { data: key && result?.key === key ? result.data : null,
  error: key && result?.key === key ? result.error : null,
  refresh: () => setRevision((r) => r + 1) };
}

function stamp(value: string | null | undefined) {
 return value && Number.isFinite(Date.parse(value)) ? `${mytDateTime(value)} MYT` : 'Belum direkod';
}

const qty = new Intl.NumberFormat('ms-MY', { maximumFractionDigits: 4 });
const labels = {
 ACTIVE: 'Sedang bertugas', OUT: 'Di luar kiosk (direkod)', ENDED: 'Tugas tamat',
 PENDING: 'Menunggu kelulusan', INCOMPLETE: 'Rekod keluar belum lengkap',
};

function StaffTimes({ rows }: { rows: StaffTimeRow[] | null }) {
 if (!rows) return <p className="text-sm text-muted-foreground">Rekod staf tidak dapat dimuatkan.</p>;
 if (!rows.length) return <p className="text-sm text-muted-foreground">Tiada rekod staf untuk syif ini.</p>;
 return <ul className="space-y-2">
  {rows.map((row) => <li key={row.id} className="rounded-md border p-2.5 text-sm">
   <p className="font-medium">{row.name} · {row.role}</p>
   <p className="text-muted-foreground">{labels[row.status]}</p>
   {row.status !== 'PENDING' && <dl className="mt-1 grid gap-x-4 gap-y-1 sm:grid-cols-2">
    <div><dt className="text-xs text-muted-foreground">Masuk tugas POS</dt><dd>{stamp(row.startedAt)}</dd></div>
    <div><dt className="text-xs text-muted-foreground">Keluar tugas POS</dt><dd>{stamp(row.endedAt)}</dd></div>
    {row.minutes !== null && <div><dt className="text-xs text-muted-foreground">Tempoh sesi POS</dt>
     <dd>{Math.floor(row.minutes / 60)} jam {row.minutes % 60} minit</dd></div>}
   </dl>}
   {row.recordedOnClose && <p className="mt-1 text-xs text-muted-foreground">Waktu keluar direkod oleh penutup syif. Bukan pengesahan individu.</p>}
  </li>)}
 </ul>;
}

type StockMeta = BranchOverviewDetails['stock']['rows'][number]['item'];
function StockQty({ value, unit, item }: { value: number; unit: string; item: StockMeta | null }) {
 const { base, pack } = formatCountReviewQuantity(value, unit, item);
 return <span className="tabular-nums">{base}{pack && <span className="block text-xs text-muted-foreground">{pack}</span>}</span>;
}

function LoadState({ error, refresh }: { error: string | null; refresh: () => void }) {
 return error ? <div role="alert" className="space-y-2"><p>{error}</p>
  <Button variant="outline" onClick={refresh}>Cuba semula</Button></div>
  : <p role="status">Memuatkan rekod…</p>;
}

export function BranchPosDetails({ branchId, branchName }: { branchId: string; branchName: string }) {
 const [open, setOpen] = useState(false);
 const [closed, setClosed] = useState<ShiftReportTarget | null>(null);
 const url = open ? '/api/pos/branch-overview?' + new URLSearchParams({ branch_id: branchId }) : null;
 const { data, error, refresh } = useScopedRead<BranchOverviewDetails>(url);
 return <>
  <Button variant="outline" size="sm" className="mt-1.5 min-h-9 whitespace-normal" onClick={() => { refresh(); setOpen(true); }}
   aria-label={`Lihat butiran ${branchName}`}>Lihat Butiran</Button>
  <Dialog open={open} onOpenChange={setOpen}>
   <DialogContent className="max-h-[88dvh] overflow-y-auto sm:max-w-2xl">
    <DialogHeader>
     <DialogTitle>{branchName}</DialogTitle>
     <DialogDescription>Stok semasa dan waktu staf bertugas (MYT)</DialogDescription>
    </DialogHeader>
    {!data ? <LoadState error={error} refresh={refresh} /> : <div className="space-y-4">
     <div className="flex flex-wrap items-center justify-between gap-2">
      <p className="text-xs text-muted-foreground">Disemak {stamp(data.checkedAt)}</p>
      <Button variant="outline" size="sm" onClick={refresh}>Muat semula</Button>
     </div>
     <section className="space-y-2">
      <h3 className="font-semibold">Syif terbuka dan staf bertugas</h3>
      {data.openShift ? <>
       <p className="text-sm">{data.openShift.number} · Kaunter dibuka {stamp(data.openShift.openedAt)}</p>
       <StaffTimes rows={data.openShift.staff} />
      </> : <p className="text-sm">{data.shiftsAvailable ? 'Tiada syif operasi terbuka.' : 'Status syif tidak dapat disahkan.'}</p>}
      {data.lastClosed && <Button variant="outline" size="sm" onClick={() => {
       setClosed(data.lastClosed); setOpen(false);
      }}>Lihat Penutupan {data.lastClosed.number}</Button>}
     </section>
     <section className="space-y-2">
      <h3 className="font-semibold">Stok semasa</h3>
      <p className="text-xs text-muted-foreground">Baki yang sudah disegerakkan ke pelayan. Kiraan staf belum diluluskan tidak termasuk.</p>
      {data.stock.status === 'no-kiosk' ? <p>Lokasi stok kiosk belum tersedia.</p>
       : data.stock.status !== 'read' ? <p>Baki stok tidak dapat disahkan.</p>
       : !data.stock.rows.length ? <p>Belum ada rekod baki stok.</p>
       : <ul className="divide-y rounded-md border">{data.stock.rows.map((row) => <li key={row.itemId}
          className="flex flex-wrap justify-between gap-x-3 gap-y-1 p-2.5 text-sm">
         <div><p className="font-medium">{row.item.name}</p><p className="text-xs text-muted-foreground">Dikemas kini {stamp(row.updatedAt)}</p></div>
         <StockQty value={row.quantity} unit={row.unit} item={row.item} />
       </li>)}</ul>}
     </section>
    </div>}
   </DialogContent>
  </Dialog>
  <ShiftReportDialog target={closed} onClose={() => setClosed(null)} />
 </>;
}

export function ClosedShiftDetailsButton({ branchId, shiftId, number }: ShiftReportTarget & { number: string }) {
 const [show, setShow] = useState(false);
 return <>
  <Button type="button" variant="link" size="sm" className="min-h-9 justify-start px-0 text-xs text-amber-800 dark:text-amber-300"
   aria-label={`Lihat penutupan ${number}`} onClick={() => setShow(true)}>Lihat penutupan</Button>
  <ShiftReportDialog target={show ? { branchId, shiftId } : null} onClose={() => setShow(false)} />
 </>;
}

function money(value: number | null) {
 return value === null ? 'Belum direkod' : formatRM(value);
}

function CloseSummary({ report }: { report: ClosedShiftReport }) {
 const r = report;
 const figures = [
  ['Jualan direkod ketika tutup', money(r.recordedSales)],
  ['Transaksi ketika tutup', qty.format(r.transactionCount)],
  ['Jualan tunai', money(r.cashSales)],
  ['Tunai fizikal dikira', money(r.closingCash)],
  ['Tunai dijangka', money(r.expectedCash)],
  ['Beza tunai', money(r.variance)],
  ['QR disahkan ketika tutup', money(r.confirmedQr)],
  ['Semua QR dalam semakan ketika tutup', r.reviewCount === null ? 'Belum direkod' : `${r.reviewCount} cubaan · ${money(r.reviewAmount)}`],
  ['Daripadanya: QR manual belum disahkan', r.manualReviewCount === null ? 'Belum direkod' : `${r.manualReviewCount} rekod · ${money(r.manualReviewAmount)}`],
 ] as const;
 return <div className="space-y-4">
  <p className="font-medium">{r.shiftNumber}</p>
  <dl className="grid gap-2 text-sm sm:grid-cols-2">
   <div><dt className="text-muted-foreground">Kaunter dibuka</dt><dd>{stamp(r.openedAt)}</dd></div>
   <div><dt className="text-muted-foreground">Kaunter ditutup</dt><dd>{stamp(r.closedAt)}</dd></div>
   <div><dt className="text-muted-foreground">Tamat kerja direkod untuk penutupan</dt><dd>{stamp(r.workEndedAt)}</dd></div>
  </dl>
  {!r.savedSnapshot && <p className="rounded-md border p-2 text-sm">Syif ini tiada snapshot. Angka ditunjukkan berdasarkan rekod asal hingga waktu tutup; semakan QR ketika tutup tidak diandaikan.</p>}
  {r.incomplete > 0 && <p role="status" className="text-sm">{r.incomplete} transaksi tidak mempunyai bukti masa lengkap. Kuantiti menu mungkin tidak lengkap.</p>}
  <section className="space-y-2">
   <h3 className="font-semibold">Jualan dan kutipan</h3>
   <dl className="grid grid-cols-2 gap-2 text-sm sm:grid-cols-3">
    {figures.map(([label,value]) => <div className="rounded-md bg-muted/50 p-2.5" key={label}>
     <dt className="text-xs text-muted-foreground">{label}</dt><dd className="font-medium tabular-nums">{value}</dd></div>)}
   </dl>
   <p className="text-xs text-muted-foreground">QR dalam semakan bukan kutipan diterima. Tunai fizikal dan angka ketika tutup tidak ditulis semula.</p>
   <div className="rounded-md border p-2.5 text-sm">
    <p className="font-medium">Pelarasan selepas tutup — syif asal</p>
    <p>QR disahkan kemudian: {money(r.qrConfirmedAfter)} · Batal / pulangan kemudian: {r.reversalsAfter}</p>
    {r.originalReviewStillOpen !== null && <p>Cubaan daripada semakan asal yang masih terbuka: {r.originalReviewStillOpen}</p>}
   </div>
  </section>
  <section className="space-y-2">
   <h3 className="font-semibold">Rekod masuk dan keluar staf</h3>
   <StaffTimes rows={r.staff} />
   <p className="text-xs text-muted-foreground">Tempoh sesi ialah beza masa masuk dan keluar POS, bukan pengiraan gaji bersih.</p>
  </section>
  <section className="space-y-2">
   <h3 className="font-semibold">Unit menu terjual hingga waktu tutup</h3>
   {!r.menu.length ? <p className="text-sm text-muted-foreground">Tiada baris menu yang boleh dipadankan.</p>
    : <ul className="divide-y rounded-md border">{r.menu.map((item) => <li key={item.sku + item.name} className="flex justify-between gap-3 p-2.5 text-sm">
      <span>{item.name} <span className="text-xs text-muted-foreground">{item.sku}</span></span>
      <span>{qty.format(item.quantity)} unit</span></li>)}</ul>}
  </section>
  <section className="space-y-2">
   <h3 className="font-semibold">Stok inventori ditolak dan dipulangkan</h3>
   <p className="text-xs text-muted-foreground">Daripada pergerakan inventori sebenar. Unit menu, bilangan transaksi dan bahan yang ditolak tidak semestinya sama.</p>
   {!r.stock.length ? <p className="text-sm text-muted-foreground">Tiada pergerakan stok jualan yang boleh dipadankan.</p>
    : <ul className="space-y-2">{r.stock.map((item) => <li key={item.itemId + item.unit} className="rounded-md border p-2.5 text-sm">
      <p className="font-medium">{item.item?.name ?? 'Item inventori tidak dikenal pasti'}</p>
      <dl className="mt-1 grid grid-cols-2 gap-2">
       <div><dt className="text-xs text-muted-foreground">Ditolak hingga tutup</dt><dd><StockQty value={item.deducted} unit={item.unit} item={item.item} /></dd></div>
       <div><dt className="text-xs text-muted-foreground">Dikembalikan hingga tutup</dt><dd><StockQty value={item.returned} unit={item.unit} item={item.item} /></dd></div>
       {item.deductedAfter > 0 && <div><dt className="text-xs text-muted-foreground">Ditolak selepas tutup</dt><dd><StockQty value={item.deductedAfter} unit={item.unit} item={item.item} /></dd></div>}
       {item.returnedAfter > 0 && <div><dt className="text-xs text-muted-foreground">Dikembalikan selepas tutup</dt><dd><StockQty value={item.returnedAfter} unit={item.unit} item={item.item} /></dd></div>}
      </dl></li>)}</ul>}
  </section>
 </div>;
}

export function ShiftReportDialog({ target, onClose }: { target: ShiftReportTarget | null; onClose: () => void }) {
 const url = target ? '/api/pos/shift-report?' + new URLSearchParams({ branch_id: target.branchId, shift_id: target.shiftId }) : null;
 const { data, error, refresh } = useScopedRead<{ branchId: string; shiftId: string; report: ClosedShiftReport }>(url);
 return <Dialog open={!!target} onOpenChange={(open) => { if (!open) { onClose(); refresh(); } }}>
  <DialogContent className="max-h-[88dvh] overflow-y-auto sm:max-w-3xl">
   <DialogHeader>
    <DialogTitle>Ringkasan Tutup Syif</DialogTitle>
    <DialogDescription>Rekod syif asal · Paparan baca sahaja</DialogDescription>
   </DialogHeader>
   {target && data?.branchId === target.branchId && data.shiftId === target.shiftId
    ? <CloseSummary report={data.report} /> : <LoadState error={error} refresh={refresh} />}
  </DialogContent>
 </Dialog>;
}

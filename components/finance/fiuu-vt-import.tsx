'use client';

import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { mytDateTime } from '@/lib/myt';
import { FIUU_VT_STATUS_CSV_HEADER } from '@/lib/pos/fiuu-vt-import';

const reasons: Record<string, string> = {
 OUTSIDE_OPEN_QUEUE: 'Tiada kes terbuka dalam skop',
 BRANCH_MISMATCH: 'Pedagang dan cawangan bercanggah',
 AMOUNT_MISMATCH: 'Amaun bercanggah',
 TIME_MISMATCH: 'Masa transaksi bercanggah',
 REFERENCE_CONFLICT: 'Rujukan penyedia bercanggah',
 WAIT_PROVIDER: 'Tunggu status muktamad Fiuu',
 VERIFY_FINAL_PROVIDER_OUTCOME: 'Sahkan keputusan akhir di Fiuu',
 VERIFY_LINKED_SALE: 'Semak jualan dan resit yang terpaut',
 CHECK_REPLACEMENT_SALE: 'Semak kemungkinan jualan pengganti',
 REVIEW_ORIGINAL_SHIFT: 'Finance semak syif asal',
 VERIFY_CURRENT_STATUS_AND_SALE: 'Semak status terkini serta jualan asal',
};
const exceptions = new Set(['OUTSIDE_OPEN_QUEUE', 'BRANCH_MISMATCH', 'AMOUNT_MISMATCH', 'TIME_MISMATCH', 'REFERENCE_CONFLICT']);
type Result = {
 rows: { order: string; branch: string; status: string; reason: string; saved: boolean }[];
 sha: string;
 source: 'FIUU_SETTLEMENT_UPLOAD' | 'FIUU_STATUS_UPLOAD';
 skipped: number;
 checkedAt: string;
};

export function FiuuVtEvidenceImport() {
 const [file, setFile] = useState<File | null>(null);
 const [result, setResult] = useState<Result | null>(null);
 const [pending, setPending] = useState(false);
 const [saved, setSaved] = useState(false);
 const [error, setError] = useState<string | null>(null);

 async function run(mode: 'preview' | 'record') {
  if (!file) return;
  setPending(true);
  setError(null);
  try {
   const response = await fetch(`/api/finance/fiuu-vt-reviews/import?mode=${mode}`, {
    method: 'POST',
    headers: { 'Content-Type': 'text/csv', ...(mode === 'record' && result ? { 'X-Fiuu-Preview-Sha': result.sha } : {}) },
    body: file,
   });
   const data = await response.json().catch(() => null);
   if (!response.ok || !Array.isArray(data?.rows)) throw new Error(data?.error ?? 'Padanan tidak dapat dijalankan.');
   setResult(data);
   setSaved(mode === 'record');
  } catch (cause) {
   setError(cause instanceof Error ? cause.message : 'Fail tidak dapat disemak.');
  } finally {
   setPending(false);
  }
 }

 const matched = result?.rows.filter((row) => !exceptions.has(row.reason)) ?? [];
 return <details className="rounded-lg border p-3">
  <summary className="cursor-pointer font-semibold">Padankan eksport Fiuu</summary>
  <p className="my-2 text-muted-foreground">Gunakan CSV settlement daripada Fiuu atau salin lajur daripada eksport status ke templat. Had 750 baris setiap fail.</p>
  <a className="text-sm underline" download="templat-status-fiuu.csv"
   href={`data:text/csv;charset=utf-8,${encodeURIComponent(FIUU_VT_STATUS_CSV_HEADER + '\n')}`}>Muat turun templat status</a>
  <p className="mb-3 text-xs text-muted-foreground">Isi amaun dalam sen, mata wang MYR dan masa dalam format YYYY-MM-DD HH:mm:ss MYT. Status disokong ialah Captured, Settled, Failed, Refunded, Voided dan Pending.</p>
  <div className="flex flex-wrap items-center gap-2">
   <Input type="file" accept=".csv,text/csv" aria-label="Fail eksport Fiuu" className="sm:max-w-sm" disabled={pending}
    onChange={(event) => { setFile(event.target.files?.[0] ?? null); setError(null); setResult(null); setSaved(false); }} />
   <Button variant="outline" disabled={!file || pending} onClick={() => void run('preview')}>Semak padanan</Button>
   {result && matched.length > 0 && !saved && <Button disabled={pending} onClick={() => void run('record')}>Simpan bukti untuk Finance</Button>}
  </div>
  {pending && <p role="status" className="mt-2">Menyemak rekod asal…</p>}
  {error && <p role="alert" className="mt-2 text-red-700">{error}</p>}
  {result && <div className="mt-3 space-y-2">
   <p role="status">{matched.length} padanan daripada {result.rows.length} pesanan. {result.skipped} baris settlement di luar skop.
    {saved && <> {result.rows.filter((row) => row.saved).length} bukti baharu disimpan.</>}</p>
   <p className="text-xs text-muted-foreground">{result.source === 'FIUU_SETTLEMENT_UPLOAD' ? 'Laporan settlement' : 'Templat status'} · {mytDateTime(new Date(result.checkedAt))} MYT. Bukti ini untuk semakan. Tiada jualan, stok atau keputusan kewangan diubah.</p>
   <div className="max-h-64 overflow-auto rounded border">
    <table className="w-full min-w-[34rem] text-left text-xs">
     <thead><tr><th className="p-2">Cawangan</th><th>Pesanan</th><th>Status laporan</th><th>Tindakan seterusnya</th></tr></thead>
     <tbody>{result.rows.map((row) => <tr className="border-t" key={row.order}>
      <td className="p-2">{row.branch}</td>
      <td>{row.reason !== 'OUTSIDE_OPEN_QUEUE' ? <a className="font-mono underline" href={`/finance?orderId=${encodeURIComponent(row.order)}`}>{row.order}</a> : row.order}</td>
      <td>{row.status}</td><td>{reasons[row.reason] ?? 'Semak dengan Finance'}</td>
     </tr>)}</tbody>
    </table>
   </div>
  </div>}
 </details>;
}

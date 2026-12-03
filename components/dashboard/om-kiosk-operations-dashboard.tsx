import Link from 'next/link';
import { BarChart3 } from 'lucide-react';
import { ModuleHeader, ModuleLayout, formatRM } from '@/components/shared/module-ui';
import { formatCountReviewQuantity } from '@/lib/inventory/count-review';
import { formatBagPcsLabel } from '@/lib/stock/catalog';
import { mytDate, mytDateTime } from '@/lib/myt';
import type { OmKioskBranch, OmKioskDashboardData, OmKioskStock } from '@/lib/dashboard/om-kiosk-dashboard';

const money = (value: number | null) => value === null ? 'Belum tersedia' : formatRM(value);
const time = (value: string | null) => value ? mytDateTime(value) : 'Belum direkod';

function stockQuantity(item: OmKioskStock) {
 if (item.quantity === null) return item.reported_unit ? 'Unit stok tidak sepadan' : 'Baki belum tersedia';
 const unit = item.base_unit ?? '';
 const { base, pack } = formatCountReviewQuantity(item.quantity, unit, item);
 if (pack) return `${pack} (${base})`;
 const bagSize = Number(item.pack_quantity);
 if (item.category === 'Packaging' && unit === 'PCS' && item.pack_unit === 'BAG'
  && Number.isSafeInteger(bagSize) && bagSize > 0 && Number.isSafeInteger(item.quantity) && item.quantity >= 0) {
  return `${formatBagPcsLabel(item.quantity, bagSize)} (${base})`;
 }
 return base;
}

function stockWarning(item: OmKioskStock) {
 if (item.quantity === null) return '—';
 if (item.quantity <= 0) return 'Habis';
 if (item.critical_threshold !== null && item.quantity <= item.critical_threshold) return 'Kritikal';
 if (item.min_threshold !== null && item.quantity <= item.min_threshold) return 'Rendah';
 return 'Memadai';
}

function BranchDetails({ row }: { row: OmKioskBranch }) {
 return (
  <details className="rounded-lg border bg-card p-4">
   <summary className="cursor-pointer font-medium">
    {row.code} — {row.name}
    <span className="ml-2 text-sm text-muted-foreground">
     {money(row.recorded_sales)} · {row.shift?.status === 'OPEN' ? 'Syif terbuka' : row.shift ? 'Syif ditutup' : 'Tiada syif dilapor'}
    </span>
   </summary>
   <p className="mt-2 text-sm text-muted-foreground">AM: {row.managers.join(', ') || '—'}</p>
   <dl className="mt-3 grid grid-cols-2 gap-3 text-sm md:grid-cols-4">
    <div><dt>Transaksi direkod</dt><dd>{row.transactions ?? '—'}</dd></div>
    <div><dt>Tunai</dt><dd>{money(row.cash)}</dd></div>
    <div><dt>QR disahkan</dt><dd>{money(row.confirmed_qr)}</dd></div>
    <div><dt>Percubaan QR dalam semakan</dt><dd>{row.qr_review_attempts}</dd></div>
   </dl>
   <h3 className="mt-4 font-medium">Stok semasa</h3>
   {!row.has_kiosk ? <p className="text-sm">Tiada lokasi stok kiosk aktif.</p> : (
    <>
     <p className="text-sm text-muted-foreground">
      {row.inbound_transfers ?? '—'} pindahan dalam perjalanan (belum masuk baki) · {row.pending_counts ?? '—'} kiraan menunggu semakan
     </p>
     <div className="overflow-x-auto">
      <table className="mt-2 w-full text-left text-sm">
       <thead><tr><th>Item / SKU</th><th>Baki</th><th>Status</th><th>Kemas kini (MYT)</th></tr></thead>
       <tbody>{row.stock.map(item => (
        <tr className="border-t" key={item.item_code}>
         <td className="py-1.5">{item.name} ({item.item_code})</td>
         <td>{stockQuantity(item)}</td><td>{stockWarning(item)}</td><td>{time(item.updated_at)}</td>
        </tr>
       ))}</tbody>
      </table>
     </div>
    </>
   )}
   {row.shift && (
    <div className="mt-4 space-y-1 text-sm">
     <h3 className="font-medium">Syif {row.shift.number} (MYT)</h3>
     <p>Dibuka {time(row.shift.opened_at)}{row.shift.status === 'CLOSED' ? ` · Tamat sebenar: ${time(row.shift.actual_ended_at)}` : ''}</p>
     {row.shift.members.length ? <ul className="list-inside list-disc">
      {row.shift.members.map((member, i) => (
       <li key={i}>{member.name} · Masuk {time(member.started_at)} · {member.active ? 'Sedang bertugas' : `Keluar: ${time(member.ended_at)}`}</li>
      ))}
     </ul> : <p>Tiada rekod staf dalam syif ini.</p>}
    </div>
   )}
  </details>
 );
}

export function OmKioskOperationsDashboard({
 data, selectedManager, selectedBranch,
}: {
 data: OmKioskDashboardData;
 selectedManager: string | null;
 selectedBranch: string | null;
}) {
 const today = mytDate();
 const sum = (field: 'recorded_sales' | 'cash' | 'confirmed_qr' | 'transactions') =>
  data.rows.some(row => row[field] === null) ? null : data.rows.reduce((n, row) => n + (row[field] ?? 0), 0);
 return (
  <ModuleLayout>
   <ModuleHeader title="Operasi Kiosk OM" description="Jualan, stok dan syif cawangan di bawah AM yang ditugaskan." icon={BarChart3} />
   <form action="/dashboard" method="get" className="grid gap-3 rounded-lg border bg-card p-4 sm:grid-cols-2 lg:grid-cols-4">
    <label className="grid gap-1 text-sm">AM
     <select name="om_am" className="rounded border bg-background p-2" defaultValue={selectedManager ?? ''}>
      <option value="">Semua AM ditugaskan</option>
      {data.managers.map(manager => <option key={manager.id} value={manager.id}>{manager.name}</option>)}
     </select>
    </label>
    <label className="grid gap-1 text-sm">Cawangan (pilih Semua sebelum menukar AM)
     <select name="om_branch" className="rounded border bg-background p-2" defaultValue={selectedBranch ?? ''}>
      <option value="">Semua dalam skop AM</option>
      {data.branches.map(branch => <option key={branch.id} value={branch.id}>{branch.code} — {branch.name}</option>)}
     </select>
    </label>
    <label className="grid gap-1 text-sm">Dari (MYT)
     <input required name="om_from" type="date" max={today} defaultValue={data.from} className="rounded border bg-background p-2" />
    </label>
    <label className="grid gap-1 text-sm">Hingga (MYT)
     <input required name="om_to" type="date" max={today} defaultValue={data.to} className="rounded border bg-background p-2" />
    </label>
    <div className="flex items-center gap-3">
     <button type="submit" className="rounded border bg-primary px-3 py-2 text-sm text-primary-foreground">Tapis</button>
     <Link className="text-sm underline" href="/dashboard">Tetapkan semula</Link>
    </div>
   </form>
   <section className="space-y-3">
    <h2 className="font-semibold">Ringkasan jualan — {data.from} hingga {data.to} (MYT)</h2>
    <dl className="grid grid-cols-2 gap-3 rounded-lg border bg-card p-4 text-sm md:grid-cols-4">
     <div><dt>Jualan direkod</dt><dd className="font-semibold">{money(sum('recorded_sales'))}</dd></div>
     <div><dt>Transaksi direkod</dt><dd className="font-semibold">{sum('transactions') ?? '—'}</dd></div>
     <div><dt>Tunai</dt><dd className="font-semibold">{money(sum('cash'))}</dd></div>
     <div><dt>QR disahkan</dt><dd className="font-semibold">{money(sum('confirmed_qr'))}</dd></div>
    </dl>
    <p className="text-sm text-muted-foreground">
     {data.rows.reduce((n, row) => n + row.qr_review_attempts, 0)} percubaan QR dalam semakan, tidak dikira sebagai kutipan.
     Jualan direkod tidak semestinya sudah dikutip. Stok dan syif ialah keadaan semasa pada {time(data.generated_at)} MYT.
    </p>
    {data.rows.length ? data.rows.map(row => <BranchDetails key={row.id} row={row} />) : (
     <p className="text-sm">Tiada cawangan aktif dalam pilihan ini.</p>
    )}
   </section>
  </ModuleLayout>
 );
}

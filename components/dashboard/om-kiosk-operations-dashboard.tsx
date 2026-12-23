import Link from 'next/link';
import { LiveOperations } from '@/components/dashboard/live-operations';
import { randomUUID } from 'node:crypto';
import { BarChart3 } from 'lucide-react';
import { ModuleHeader, ModuleLayout, SectionCard, formatRM } from '@/components/shared/module-ui';
import { formatCountReviewQuantity } from '@/lib/inventory/count-review';
import { formatBagPcsLabel } from '@/lib/stock/catalog';
import { mytDate, mytDateTime } from '@/lib/myt';
import type { OmKioskBranch, OmKioskDashboardData, OmKioskStock } from '@/lib/dashboard/om-kiosk-dashboard';
import type { OmAssignment, OmBranchDetail, readOmActions } from '@/lib/dashboard/om-am-supervision';
import { OmAmFilters } from './om-am-filters';
import { OmAssignmentForm, OmQueueAction } from './om-am-action-form';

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

function BranchDetails({ row, selected }: { row: OmKioskBranch; selected: boolean }) {
 return (
  <details open={selected || undefined} className="rounded-lg border bg-card p-4">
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
 data, selectedManager, selectedBranch, selectedRegion, roster, assignments, actionQueue, actorId, distributor, branchDetail,
}: {
 data: OmKioskDashboardData;
 selectedManager: string | null;
 selectedBranch: string | null;
 selectedRegion?: string;
 roster?: OmAssignment[];
 assignments?: OmAssignment[];
 actionQueue?: Awaited<ReturnType<typeof readOmActions>>;
 actorId?: string;
 distributor?: boolean;
 branchDetail?: OmBranchDetail | null;
}) {
 const today = mytDate();
 const rows = Array.from(new Map(data.rows.map(row => [row.id, row])).values());
 const managers = new Map(assignments?.map(row => [row.managerId, row.managerName]));
 const branches = new Map(assignments?.map(row => [row.branchId, row.branchCode]));
 const names = new Map(roster?.map(row => [row.managerId, row.managerName]));
 const regions = new Map(assignments?.map(row => [row.regionId, row.regionName]));
 const branchHref = (id: string) => `/dashboard?${new URLSearchParams({
  om_branch: id, om_region: selectedRegion ?? '', om_am: selectedManager ?? '', om_from: data.from, om_to: data.to,
 })}#prestasi-cawangan`;
 const sum = (field: 'recorded_sales' | 'cash' | 'confirmed_qr' | 'transactions', scope = rows) =>
  scope.some(row => row[field] === null) ? null : scope.reduce((n, row) => n + (row[field] ?? 0), 0);
 return (
  <ModuleLayout>
   <ModuleHeader title="Pemantauan AM" description="Prestasi cawangan, tugasan dan kelulusan operasi." icon={BarChart3}
    actions={distributor && <Link className="rounded-md border bg-background px-3 py-2 text-sm font-medium" href="/dashboard?om_view=distributor">Pusat Kawalan Distributor</Link>} />
   {roster ? <>
    <nav aria-label="Bahagian Pemantauan AM" className="flex flex-wrap gap-x-5 gap-y-2 text-sm font-medium">
     <a href="#tindakan-am" className="underline underline-offset-4">Perlu tindakan</a>
     <a href="#senarai-am" className="underline underline-offset-4">AM dan cawangan</a>
     <a href="#prestasi-cawangan" className="underline underline-offset-4">Prestasi cawangan</a>
    </nav>
    <OmAmFilters key={`${selectedRegion}/${selectedManager}/${selectedBranch}/${data.from}/${data.to}`} roster={roster}
     values={{ region: selectedRegion ?? '', manager: selectedManager ?? '', branch: selectedBranch ?? '', from: data.from, to: data.to }} today={today} />
   </> : <form action="/dashboard" method="get" className="grid gap-3 rounded-lg border bg-card p-4 sm:grid-cols-2 lg:grid-cols-4">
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
   </form>}
   <LiveOperations role="OM" branchIds={data.rows.map(row=>row.id)}/>
   {actionQueue && <section id="tindakan-am" className="scroll-mt-24 space-y-3">
    <h2 className="font-semibold">Perlu tindakan</h2>
    {actionQueue.unavailable && <p role="status" className="text-sm text-amber-700">Sebahagian rekod tindakan gagal dimuatkan.</p>}
    <div className="grid min-w-0 gap-3 xl:grid-cols-3">
     <SectionCard title="Kelulusan menunggu">
      <ul className="space-y-3 text-sm">
       {actionQueue.approvals.map(row => <li key={row.id} className="space-y-2 border-b pb-3 last:border-0">
        <p className="font-medium">{row.title}</p>
        <p className="text-muted-foreground">{branches.get(row.branch_id)} · {time(row.created_at)}</p>
        <OmQueueAction id={row.id} approval />
       </li>)}
       {!actionQueue.approvals.length && <li>Tiada kelulusan operasi menunggu dalam pilihan ini.</li>}
      </ul>
     </SectionCard>
     <SectionCard title="Tugasan AM">
      <ul className="space-y-3 text-sm">
       {actionQueue.tasks.map(row => {
        const open = row.status === 'PENDING' || row.status === 'CONFIRMED';
        const overdue = open && row.scheduled_date < today;
        const status = ({ PENDING: 'Menunggu', CONFIRMED: 'Disahkan', COMPLETED: 'Selesai', CANCELLED: 'Dibatalkan', NO_SHOW: 'Tidak hadir' } as Record<string, string>)[row.status] ?? row.status;
        return <li key={row.id} className="space-y-2 border-b pb-3 last:border-0">
         <Link className="font-medium underline" href={`/bookings/${row.id}`}>{row.title}</Link>
         <p className="text-muted-foreground">{branches.get(row.branch_id)} · {names.get(row.assigned_to)} · {row.scheduled_date}</p>
         <p className={overdue ? 'font-semibold text-destructive' : 'text-muted-foreground'}>{overdue ? 'Lewat · ' : ''}{status} · {time(row.updated_at)}</p>
         {open && row.created_by === actorId && <OmQueueAction id={row.id} />}
        </li>;
       })}
       {!actionQueue.tasks.length && <li>Tiada tugasan dalam pilihan ini.</li>}
      </ul>
     </SectionCard>
     <SectionCard title="Isu cawangan belum selesai">
      <ul className="space-y-3 text-sm">
       {rows.filter(row => row.qr_review_attempts > 0).map(row => <li key={row.id} className="border-b pb-3">
        <Link href={branchHref(row.id)} className="font-medium underline">{row.code} · {row.qr_review_attempts} percubaan QR dalam semakan</Link>
       </li>)}
       {actionQueue.issues.map(row => {
        const assignee = Array.isArray(row.assignee) ? row.assignee[0] : row.assignee;
        return <li key={row.id} className="space-y-1 border-b pb-3 last:border-0">
         <Link href={branchHref(row.branch_id)} className="font-medium underline">{branches.get(row.branch_id)} · {row.title}</Link>
         <p className="text-muted-foreground">{row.report_number} · {row.priority} · {row.status}</p>
         <p className="text-muted-foreground">{assignee?.full_name ?? names.get(row.assigned_to) ?? 'Belum ditugaskan'} · {time(row.updated_at)}</p>
        </li>;
       })}
       {!actionQueue.issues.length && rows.every(row => row.qr_review_attempts === 0) && <li>Tiada isu dalam pilihan ini.</li>}
      </ul>
     </SectionCard>
    </div>
    {assignments?.length ? <SectionCard title="Tugaskan kerja kepada AM">
     <OmAssignmentForm assignments={assignments} today={today} id={randomUUID()} />
    </SectionCard> : null}
   </section>}
   {assignments && <section id="senarai-am" className="scroll-mt-24 space-y-3">
    <h2 className="font-semibold">AM dan cawangan</h2>
    <p className="text-sm text-muted-foreground">{managers.size} AM · {branches.size} cawangan unik</p>
    <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
     {[...regions].map(([id, name]) => {
      const regional = assignments.filter(row => row.regionId === id);
      const owners = new Map(regional.map(row => [row.managerId, row.managerName]));
      const branchIds = new Set(regional.map(row => row.branchId));
      const regionalRows = rows.filter(row => branchIds.has(row.id));
      return <SectionCard key={id} title={name}
       description={`${branchIds.size} cawangan · Jualan ${money(sum('recorded_sales', regionalRows))}`}>
       {[...owners].map(([managerId, managerName]) => <details key={managerId} className="border-b py-2 text-sm last:border-0">
        <summary className="cursor-pointer font-medium">{managerName}</summary>
        <ul className="mt-2 space-y-1">
         {regional.filter(row => row.managerId === managerId).map(row => (
          <li key={row.branchId}><Link className="underline" href={branchHref(row.branchId)}>{row.branchCode} — {row.branchName}</Link></li>
         ))}
        </ul>
       </details>)}
      </SectionCard>;
     })}
    </div>
   </section>}
   <section id="prestasi-cawangan" className="scroll-mt-24 space-y-3">
    <h2 className="font-semibold">Ringkasan jualan — {data.from} hingga {data.to} (MYT)</h2>
    <dl className="grid grid-cols-2 gap-3 rounded-lg border bg-card p-4 text-sm md:grid-cols-4">
     <div><dt>Jualan direkod</dt><dd className="font-semibold">{money(sum('recorded_sales'))}</dd></div>
     <div><dt>Transaksi direkod</dt><dd className="font-semibold">{sum('transactions') ?? '—'}</dd></div>
     <div><dt>Tunai</dt><dd className="font-semibold">{money(sum('cash'))}</dd></div>
     <div><dt>QR disahkan</dt><dd className="font-semibold">{money(sum('confirmed_qr'))}</dd></div>
    </dl>
    <p className="text-sm text-muted-foreground">
     {rows.reduce((n, row) => n + row.qr_review_attempts, 0)} percubaan QR dalam semakan, tidak dikira sebagai kutipan.
     Jualan direkod tidak semestinya sudah dikutip. Stok dan syif ialah keadaan semasa pada {time(data.generated_at)} MYT.
    </p>
    {rows.length ? rows.map(row => <BranchDetails key={row.id} row={row} selected={selectedBranch === row.id} />) : (
     <p className="text-sm">Tiada cawangan aktif dalam pilihan ini.</p>
    )}
    {selectedBranch && branchDetail === null && <p role="status" className="text-sm text-amber-700">Butiran jualan harian dan QR belum dapat dimuatkan.</p>}
    {branchDetail && <div className="grid gap-3 xl:grid-cols-2">
     <SectionCard title="Jualan harian">
      <div className="overflow-x-auto">
       <table className="w-full text-left text-sm">
        <thead><tr><th>Tarikh MYT</th><th>Jualan</th><th>Tunai</th><th>QR</th><th>Transaksi</th></tr></thead>
        <tbody>{branchDetail.sales.map(row => <tr key={row.summary_date} className="border-t">
         <td className="py-2">{row.summary_date}</td><td>{money(row.total_sales)}</td>
         <td>{money(row.total_cash)}</td><td>{money(row.total_qr)}</td><td>{row.transaction_count}</td>
        </tr>)}</tbody>
       </table>
      </div>
      {!branchDetail.sales.length && <p className="text-sm">Tiada rekod dalam tempoh ini.</p>}
     </SectionCard>
     <SectionCard title="Butiran semakan QR">
      <ul className="space-y-2 text-sm">
       {branchDetail.qr.map(row => <li key={row.id} className="border-b pb-2 last:border-0">
        <p className="font-medium">{money(row.amount_rm)} · {row.status}</p>
        <p className="text-muted-foreground">{time(row.created_at)} · {row.review_status ?? row.provider}</p>
       </li>)}
       {!branchDetail.qr.length && <li>Tiada percubaan dalam semakan bagi tempoh ini.</li>}
      </ul>
     </SectionCard>
    </div>}
   </section>
  </ModuleLayout>
 );
}

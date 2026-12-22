import Link from 'next/link';
import { ArrowUpRight } from 'lucide-react';
import { SectionCard, formatRM } from '@/components/shared/module-ui';
import { amDashboardLink } from '@/lib/dashboard/am-command-data';
import type { AmBranchOption, readAmCommand, amReportPeriod } from '@/lib/dashboard/am-command-data';
import type { BranchMetricsRow } from '@/lib/dashboard/am-branch-metrics';
import type { KioskBranchOverviewRow } from '@/lib/inventory/kiosk-overview-data';
import type { RosterBranchStatus } from '@/lib/roster/types';
import { mytDateTime } from '@/lib/myt';
import { computeBalanceStatus } from '@/lib/inventory/balance-utils';
import { BranchPosDetails } from '@/components/pos/operations-details';

type Props = {
 data: Awaited<ReturnType<typeof readAmCommand>>;
 options: AmBranchOption[];
 selected: string;
 range: ReturnType<typeof amReportPeriod>;
 kiosk: KioskBranchOverviewRow[];
 metrics: BranchMetricsRow[];
 rosters: RosterBranchStatus[] | null;
 manager: string;
};

const day = (value: string | null) => value ? mytDateTime(value) + ' MYT' : 'Belum direkod';
const field = 'min-w-0 rounded-md border bg-background px-3 py-2 text-sm';
const statusLabel: Record<string,string> = {
 NEW:'Baharu', REVIEWING:'Dalam semakan', ASSIGNED:'Ditugaskan', IN_PROGRESS:'Sedang dibuat',
 WAITING_PARTS:'Menunggu alat ganti', PENDING:'Menunggu', CONFIRMED:'Disahkan',
 PUBLISHED:'Diterbitkan', DRAFT:'Draf', MISSING:'Belum disediakan',
};

type QueueItem = { id: string; rank: number; title: string; meta: string; action: string; href: string };

export function AmCommandCenter({ data, options, selected, range, kiosk, metrics, rosters, manager }: Props) {
 const branches = new Map(data.branches.map(row => [row.id,row]));
 const stock = new Map(kiosk.map(row => [row.branch_id,row]));
 const staffing = new Map(metrics.map(row => [row.branch_id,row]));
 const roster = new Map(rosters?.map(row => [row.branch_id,row]));
 const qrs = new Map(data.qr?.map(row => [row.branch_id,row]));
 const location = (id: string) => branches.get(id)?.branch_code ?? 'Cawangan';
 const branchLink = (id: string) => amDashboardLink(id,range.period);
 const queue: QueueItem[] = [];
 for (const branch of branches.values()) {
  const qr = qrs.get(branch.id);
  const inventory = stock.get(branch.id);
  const schedule = roster.get(branch.id);
  if (qr?.blocked) queue.push({id:`qr-${branch.id}`,rank:0,title:`${branch.branch_code} · ${qr.blocked} bayaran QR menyekat penutupan`,
   meta:'Semak pesanan asal pada terminal. Rujuk HQ jika tiada bayaran aktif. Elakkan caj semula.',href:branchLink(branch.id),action:'Semak POS / QR'});
  if (inventory?.verified?.critical) queue.push({id:`stock-${branch.id}`,rank:1,title:`${branch.branch_code} · ${inventory.verified.critical} item stok kritikal`,
   meta:'Semak baki dan pindahan masuk bersama staf cawangan.',href:`/inventory?branch=${branch.id}`,action:'Semak inventori'});
  if (schedule?.is_overdue && schedule.status !== 'PUBLISHED' && schedule.staff_count > 0)
   queue.push({id:`roster-${branch.id}`,rank:2,title:`${branch.branch_code} · Jadual staf lewat`,meta:`Minggu ${schedule.week_start_date} · ${manager}`,
    href:`/shifts?tab=roster&branch=${branch.id}&week=${schedule.week_start_date}`,action:'Semak jadual'});
 }
 for (const r of data.issues ?? []) {
  const assignee = Array.isArray(r.assignee) ? r.assignee[0] : r.assignee;
  queue.push({id:r.id, rank:r.priority==='URGENT'?0:r.priority==='HIGH'?1:5,title:`${location(r.branch_id)} · ${r.title}`,
   meta:`${statusLabel[r.status] ?? r.status} · ${assignee?.full_name ?? 'Belum ditugaskan'}${r.preferred_visit_date ? ` · Lawatan ${r.preferred_visit_date}` : ''} · ${day(r.updated_at)}`,
   href:`/maintenance?branch=${r.branch_id}&report=${r.id}`,action:'Buka isu'});
 }
 for (const r of data.tasks ?? []) queue.push({id:r.id,rank:r.scheduled_date<range.to?2:5,title:`${location(r.branch_id)} · ${r.title}`,
  meta:`${statusLabel[r.status] ?? r.status} · ${manager} · Tarikh akhir ${r.scheduled_date} · ${day(r.updated_at)}`,
  href:`/bookings/${r.id}`,action:'Buka tugasan'});
 for (const r of data.approvals ?? []) queue.push({id:r.id,rank:3,title:`${location(r.branch_id)} · ${r.title}`,
  meta:`Menunggu kelulusan · ${r.owner ?? 'Pasukan kelulusan'} · ${day(r.created_at)}`,
  href:`/approvals?branch=${r.branch_id}&request=${r.id}`,action:'Semak kelulusan'});
 queue.sort((a,b) => a.rank-b.rank);
 const unavailable = [data.qr,data.tasks,data.approvals,data.issues,rosters].some(value=>value===null)
  || [...branches.keys()].some(id => !stock.has(id) || stock.get(id)?.verified===null);
 const salesByBranch = new Map<string,{sales:number; cash:number; qr:number; transactions:number}>();
 for (const row of data.rollups ?? []) {
  const value=salesByBranch.get(row.branch_id) ?? {sales:0,cash:0,qr:0,transactions:0};
  value.sales+=Number(row.total_sales);value.cash+=Number(row.total_cash);
  value.qr+=Number(row.total_qr);value.transactions+=Number(row.transaction_count);
  salesByBranch.set(row.branch_id,value);
 }
 const scopeSales = [...salesByBranch.values()].reduce((n,r)=>n+r.sales,0);
 const active = options.find(branch=>branch.id===selected);
 return <div className="space-y-5">
  <form action="/dashboard" method="get" className="grid gap-3 rounded-lg border bg-card p-4 sm:grid-cols-[minmax(0,2fr)_minmax(0,1fr)_auto] sm:items-end">
   <label className="grid min-w-0 gap-1 text-sm">Cawangan
    <select name="branch" defaultValue={selected} className={field}>
     <option value="">Semua cawangan dalam skop</option>
     {options.map(branch=><option key={branch.id} value={branch.id}>{branch.branch_code} · {branch.branch_name}</option>)}
    </select>
   </label>
   <label className="grid gap-1 text-sm">Tempoh jualan (MYT)
    <select name="period" defaultValue={range.period} className={field}>
     <option value="today">Hari ini</option><option value="week">Minggu ini</option><option value="month">Bulan ini</option>
    </select>
   </label>
   <button className="rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground">Tapis</button>
  </form>
  <SectionCard title="Perlu Tindakan" description={`Disemak ${day(data.checkedAt)}`}>
   {unavailable && <p role="status" className="mb-3 text-sm text-amber-700">Sebahagian sumber tindakan belum tersedia.</p>}
   {queue.length===0 && <p className="text-sm">{unavailable ? 'Tiada tindakan ditemui daripada sumber yang tersedia.' : 'Tiada tindakan tertunggak dalam pilihan ini.'}</p>}
   {queue.length>0 && <ol className="divide-y">{queue.map(item=><li className="flex flex-wrap items-start justify-between gap-x-4 gap-y-1 py-3" key={item.id}>
    <div className="min-w-0"><p className={item.rank===0?'font-semibold text-destructive':'font-medium'}>{item.title}</p>
     <p className="text-sm text-muted-foreground">{item.meta}</p></div>
    <Link href={item.href} className="inline-flex items-center gap-1 text-sm font-medium underline underline-offset-4">{item.action}<ArrowUpRight className="h-3.5 w-3.5" /></Link>
   </li>)}</ol>}
  </SectionCard>
  <section className="scroll-mt-24 space-y-3" id="butiran-cawangan">
   <h2 className="text-lg font-semibold">{active ? `${active.branch_code} · ${active.branch_name}` : 'Ringkasan cawangan'}</h2>
   <p className="text-sm text-muted-foreground">{branches.size} cawangan · {range.from} – {range.to} MYT · Jualan direkod {data.rollups===null?'belum tersedia':formatRM(scopeSales)}</p>
   {branches.size===0 && <p className="text-sm">Tiada cawangan aktif dalam pilihan ini.</p>}
   <div className={selected?'grid gap-3':'grid gap-3 md:grid-cols-2 2xl:grid-cols-3'}>
   {[...branches.values()].map(branch=>{
    const totals=salesByBranch.get(branch.id);
    const qr=qrs.get(branch.id);
    const shift=data.shifts?.get(branch.id);
    const inventory=stock.get(branch.id);
    const staff=staffing.get(branch.id);
    const schedule=roster.get(branch.id);
    const reportQuery=new URLSearchParams({branch_id:branch.id,from:range.from,to:range.to});
    return <SectionCard key={branch.id} title={selected?'Jualan, POS dan syif':`${branch.branch_code} · ${branch.branch_name}`}>
     <dl className="grid min-w-0 grid-cols-2 gap-3 text-sm">
      <div><dt>Jualan direkod</dt><dd className="font-semibold">{data.rollups===null?'Belum tersedia':formatRM(totals?.sales ?? 0)}</dd></div>
      <div><dt>Transaksi</dt><dd>{data.rollups===null?'Belum tersedia':totals?.transactions ?? 0}</dd></div>
      <div><dt>Tunai bersih POS</dt><dd>{data.rollups===null?'Belum tersedia':formatRM(totals?.cash ?? 0)}</dd></div>
      <div><dt>QR disahkan</dt><dd>{data.rollups===null?'Belum tersedia':formatRM(totals?.qr ?? 0)}</dd></div>
     </dl>
     {data.rollups!==null && !totals && <p className="mt-2 text-xs text-muted-foreground">Tiada rekod jualan dalam tempoh ini.</p>}
     <div className="mt-3 space-y-1 border-t pt-3 text-sm">
      <p>{data.shifts===null?'Status syif belum tersedia':shift?`Syif ${shift.status==='OPEN'?'terbuka':'ditutup'} · ${shift.shift_number}`:'Tiada rekod syif hari ini'}</p>
      {selected && shift && <p>{shift.status==='OPEN'?'Dibuka':'Ditutup'} {day(shift.status==='OPEN'?shift.opened_at:shift.closed_at)}</p>}
      <p>{staff?.attendance_available?`${staff.staff_clocked_in_today}/${staff.staff_count} sudah daftar hadir hari ini`:'Kehadiran belum tersedia'}</p>
      <p>Jadual minggu depan · {schedule ? statusLabel[schedule.status] : 'Belum tersedia'}</p>
      <p>{inventory?.verified?`${inventory.verified.critical} item kritikal · ${inventory.verified.low} rendah · ${inventory.verified.pending ?? '—'} pindahan masuk${inventory.verified.missing ? ` · ${inventory.verified.missing} item tanpa rekod baki` : ''}`:inventory && inventory.verified!==null?'Tiada lokasi stok direkod':'Stok belum tersedia'}</p>
      <p className={qr?.blocked?'font-semibold text-destructive':''}>{qr?`QR · ${qr.active} aktif · ${qr.blocked} menyekat · ${qr.hq} untuk HQ`:'Status QR belum tersedia'}</p>
      {selected && <p className="text-muted-foreground">Bayaran aktif disemak pada terminal. Jika bayaran menyekat syif tanpa transaksi aktif, rujuk HQ dengan nombor pesanan. Bayaran dalam semakan HQ kekal menunggu padanan. Elakkan caj semula.</p>}
     </div>
     <div className="mt-3 flex flex-wrap gap-x-4 gap-y-2 text-sm font-medium underline underline-offset-4">
      {!selected && <Link href={branchLink(branch.id)}>Buka butiran</Link>}
      <Link href={`/reports?${reportQuery}`}>Laporan jualan</Link>
      <Link href={`/shifts?tab=roster&branch=${branch.id}`}>Jadual staf</Link>
      <Link href={`/inventory?branch=${branch.id}`}>Inventori</Link>
      <Link href={`/maintenance?branch=${branch.id}`}>Maintenance</Link>
     </div>
     {selected && <BranchPosDetails branchId={branch.id} branchName={branch.branch_name} />}
    </SectionCard>;
   })}
   </div>
   {active && <div className="grid gap-3 lg:grid-cols-2">
    <SectionCard title="Stok semasa">
     <p className="mb-2 text-sm text-muted-foreground">Kiraan menunggu {data.details.pendingCounts ?? '—'} · Pindahan dalam perjalanan {data.details.inbound ?? '—'}</p>
     <ul className="divide-y text-sm">{data.details.balances?.map((row,index)=>{
      const item=Array.isArray(row.item)?row.item[0]:row.item;
      const quantity=Number(row.quantity);
      const known=row.quantity!==null && row.unit===item?.base_unit;
      const grade=known?computeBalanceStatus(quantity,item?.min_threshold,item?.critical_threshold):null;
      return <li key={`${row.location_id}-${item?.item_code ?? index}`} className="flex flex-wrap justify-between gap-2 py-2">
       <span>{item?.name ?? item?.item_code ?? 'Item stok'}</span>
       <span>{row.quantity ?? '—'} {row.unit} · {grade===null?'Unit perlu disemak':quantity<=0?'Habis':grade==='CRITICAL'?'Kritikal':grade==='LOW'?'Rendah':'Memadai'} · {day(row.updated_at)}</span>
      </li>;
     })}</ul>
     {data.details.balances?.length===0 && <p className="text-sm">{data.details.hasKiosk===null?'Lokasi stok belum tersedia':data.details.hasKiosk?'Tiada baki stok direkod':'Tiada lokasi kiosk aktif'}</p>}
     {data.details.balances===null && <p className="text-sm">Baki stok belum tersedia.</p>}
    </SectionCard>
    <SectionCard title="Staf dalam syif">
     {data.details.members===null ? <p className="text-sm">Rekod staf belum tersedia.</p> :
      data.details.members.length===0 ? <p className="text-sm">Tiada rekod staf bagi syif ini.</p> :
      <ul className="divide-y text-sm">{data.details.members.map((row,i)=><li className="py-2" key={`${row.started_at}-${i}`}>
       {row.full_name} · {row.status==='ACTIVE'?'Sedang bertugas':`Tamat ${day(row.ended_at)}`}
      </li>)}</ul>}
    </SectionCard>
   </div>}
  </section>
 </div>;
}

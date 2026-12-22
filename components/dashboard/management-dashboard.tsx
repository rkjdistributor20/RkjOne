import Link from 'next/link';
import { ArrowUpRight, Bell, CheckSquare, CircleAlert, ClipboardList, Package, ReceiptText, Wrench } from 'lucide-react';
import type { ReactNode } from 'react';
import { ModuleLayout, SectionCard, SecondarySection, formatRM } from '@/components/shared/module-ui';
import { LegalEntityLogo } from '@/components/brand/legal-entity-logo';
import { mytDateTime } from '@/lib/myt';
import type { readManagementDashboard } from '@/lib/dashboard/management-data';
import { ManagementFilters } from '@/components/dashboard/management-filters';

type Data = Awaited<ReturnType<typeof readManagementDashboard>>;
const actionIcons = {approval:CheckSquare,task:ClipboardList,issue:Wrench,qr:CircleAlert,stock:Package};
const link = 'inline-flex min-h-10 items-center gap-1 rounded-md px-1 text-sm font-semibold underline-offset-4 hover:underline focus-visible:outline';
const stamp = (value:string) => `${mytDateTime(value)} MYT`;

export function ManagementDashboard({ mode, name, data, navigation, operations }: {
 mode:'owner'|'admin'; name:string; data:Data; navigation:{href:string;label:string}[]; operations?:ReactNode;
}) {
 const owner = mode==='owner';
 const byBranch = new Map(data.branches.map(row=>[row.id,row]));
 const stock = new Map(data.stock.map(row=>[row.branch_id,row]));
 const qr = new Map(data.qr?.map(row=>[row.branch_id,row]));
 const nav = new Map(navigation.map(row=>[row.href,row.label]));
 const allowed = (href:string) => nav.has(href.split('?')[0]) || href.startsWith('/bookings/') && nav.has('/bookings');
 const totals = new Map<string,{sales:number;confirmed:number;transactions:number}>();
 for(const row of data.sales??[]) {
  const sum = totals.get(row.branch_id) ?? {sales:0,confirmed:0,transactions:0};
  sum.sales += Number(row.total_sales);
  sum.confirmed += Number(row.total_cash)+Number(row.total_qr);
  sum.transactions += Number(row.transaction_count);
  totals.set(row.branch_id,sum);
 }
 const total = [...totals.values()].reduce((sum,row)=>({sales:sum.sales+row.sales,confirmed:sum.confirmed+row.confirmed}),{sales:0,confirmed:0});
 const qrTotal = data.qr?.reduce((sum,row)=>sum+Number(row.hq),0);
 const criticalKnown = data.branches.every(row=>stock.has(row.id) && stock.get(row.id)?.verified!==null);
 const stockTotal = data.stock.reduce((sum,row)=>sum+(row.verified?.critical??0),0);
 const tasks = data.queue.filter(item=>allowed(item.href));
 const notices = data.notices?.filter(row => !row.link || /^\/(?![/\\])/.test(row.link));
 const approvalParams = new URLSearchParams({return_to:data.dashboardUrl});
 if(data.selected) approvalParams.set('branch',data.selected);
 const summaries = [
  {label:'Jualan direkod',value:data.sales===null?'Belum tersedia':totals.size?formatRM(total.sales):'Tiada rekod'},
  {label:'Kutipan disahkan',value:data.sales===null?'Belum tersedia':totals.size?formatRM(total.confirmed):'Tiada rekod',note:'Tunai bersih POS dan QR disahkan'},
  {label:'Bayaran dalam semakan',value:qrTotal===undefined?'Belum tersedia':String(qrTotal),note:'Bilangan bayaran untuk semakan HQ'},
  {label:'Stok kritikal',value:criticalKnown?String(stockTotal):'Belum lengkap',note:'Item dengan baki direkod'},
 ];
 const notifications = <SectionCard title="Notifikasi anda" description="Notifikasi belum dibaca untuk akaun ini">
  {notices===undefined ? <p className="text-sm">Notifikasi belum tersedia. <a className={link} href={data.dashboardUrl}>Cuba lagi</a></p> :
   notices.length===0 ? <p className="text-sm text-muted-foreground">Tiada notifikasi belum dibaca.</p> :
   <ul className="divide-y">{notices.map(item=><li key={item.id} className="flex flex-wrap items-center gap-x-2 py-2 text-sm">
    <Bell className="h-4 w-4" aria-hidden />{item.link && allowed(item.link)?<Link className={link} href={item.link}>{item.title}</Link>:<span>{item.title}</span>}
    <span className="text-xs text-muted-foreground">{stamp(item.created_at)}</span>
   </li>)}</ul>}
 </SectionCard>;
 return <ModuleLayout className="min-w-0">
  <header className="flex min-w-0 flex-wrap items-center justify-between gap-3 rounded-xl border border-[#e5a812]/50 bg-[#201b10] px-4 py-3 text-white sm:px-6">
   <div className="flex min-w-0 items-center gap-3">
    <LegalEntityLogo size={40} />
    <div className="min-w-0">
     <p className="text-xs font-semibold text-[#f5d578]">{owner?'Pemilik Kumpulan':'Admin Utama'}</p>
     <h1 className="text-xl font-semibold tracking-tight text-white">Pusat Kawalan</h1>
     <p className="break-words text-xs text-stone-300">{name}</p>
    </div>
   </div>
   <nav aria-label="Pintasan pengurusan" className="flex flex-wrap items-center gap-2">
    {allowed('/reports') && <Link className="inline-flex min-h-10 items-center gap-2 rounded-md bg-[#e5a812] px-3 text-sm font-semibold text-black" href={data.reportLink(data.selected||undefined)}>
     <ReceiptText className="h-4 w-4" /> {data.region&&!data.selected?'Laporan semua cawangan':'Laporan'}
    </Link>}
    {allowed('/approvals') && <Link className="inline-flex min-h-10 items-center gap-2 rounded-md border border-white/30 px-3 text-sm font-medium" href={`/approvals?${approvalParams}`}>
     <CheckSquare className="h-4 w-4" /> Kelulusan
    </Link>}
   </nav>
  </header>
  <ManagementFilters key={data.dashboardUrl} data={{region:data.region,selected:data.selected,regions:data.regions,options:data.options,range:data.range}} />
  {data.invalid && <p role="alert" className="rounded-md border p-3 text-sm">Pilihan kawasan atau cawangan di luar skop. <Link href="/dashboard" className="underline">Tetapkan semula</Link></p>}
  {data.failures.length>0 && <div role="status" className="flex flex-wrap items-center gap-x-3 rounded-md border border-amber-400/50 px-3 text-sm">
   <span>Belum dimuatkan: {data.failures.join(', ')}.</span><a className={link} href={data.dashboardUrl}>Cuba lagi</a>
  </div>}
  {!data.invalid && <>
   <SectionCard title={owner?'Perlu Keputusan':'Perlu Tindakan'} description={`Status semasa · Semakan ${stamp(data.checkedAt)}`}>
    {tasks.length===0 && <p className="text-sm text-muted-foreground">{data.failures.length?'Tiada tindakan daripada sumber yang tersedia.':'Tiada tindakan menunggu dalam pilihan ini.'}</p>}
    {tasks.length>0 && <ul className="divide-y">{tasks.slice(0,8).map(item=>{
     const Icon=actionIcons[item.kind];
     const branch=item.branchId?byBranch.get(item.branchId):null;
     return <li key={item.id} className="grid gap-1 py-2 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-center">
      <div className="flex min-w-0 gap-2">
       <Icon className={`mt-1 h-4 w-4 shrink-0 ${item.rank===0?'text-destructive':'text-amber-700'}`} aria-hidden />
       <div className="min-w-0">
        <p className="break-words text-sm font-semibold">{item.title}</p>
        <p className="break-words text-xs text-muted-foreground">{branch?`${branch.branch_code} · ${branch.branch_name}`:item.branchId?'Cawangan':'HQ'} · {item.status} · {item.owner}</p>
        <p className="mt-0.5 text-xs text-muted-foreground">{item.due && <>Tarikh akhir {item.due.includes('T')?stamp(item.due):item.due+' MYT'} · </>}Dikemas kini {stamp(item.updated)}</p>
       </div>
      </div>
      <Link className={link} href={item.href}>Buka rekod <ArrowUpRight className="h-4 w-4" /></Link>
     </li>;
    })}</ul>}
    <div className="flex flex-wrap gap-x-3 border-t pt-1">
     {allowed('/approvals') && <Link className={link} href={`/approvals?${approvalParams}`}>Lihat semua kelulusan</Link>}
     {allowed('/bookings') && <Link className={link} href="/bookings">Jadual operasi</Link>}
     {allowed('/maintenance') && <Link className={link} href={data.selected?`/maintenance?branch=${data.selected}`:'/maintenance'}>Isu cawangan</Link>}
    </div>
   </SectionCard>
   {!owner && notifications}
   <SectionCard title={owner?'Prestasi kiosk kumpulan':'Prestasi cawangan'} description={`${data.range.from} – ${data.range.to} MYT · ${data.branches.length} cawangan aktif`}>
    <div className="grid grid-cols-2 gap-2 xl:grid-cols-4">{summaries.map(item=><dl key={item.label} className="min-w-0 rounded-lg border bg-muted/25 p-3">
     <dt className="text-xs font-medium text-muted-foreground">{item.label}</dt><dd className="break-words text-lg font-semibold tabular-nums sm:text-xl">{item.value}</dd>
     {item.note && <dd className="text-xs text-muted-foreground">{item.note}</dd>}
    </dl>)}</div>
    <div className="mt-3 max-w-full overflow-x-auto">
     <table className="w-full min-w-[35rem] text-left text-sm">
      <thead className="bg-muted/70"><tr>{['Cawangan','Jualan direkod','Kutipan disahkan','QR sekat syif','Stok kritikal'].map(label=><th key={label} scope="col" className="p-2 font-medium">{label}</th>)}</tr></thead>
      <tbody className="divide-y">{data.branches.map(row=>{
       const m=totals.get(row.id), q=qr.get(row.id), s=stock.get(row.id);
       return <tr key={row.id}>
        <th scope="row" className="p-2 font-medium">{allowed('/reports')?<Link href={data.reportLink(row.id)} className="underline underline-offset-2">{row.branch_code} · {row.branch_name}</Link>:`${row.branch_code} · ${row.branch_name}`}</th>
        <td className="p-2">{m?formatRM(m.sales):data.sales===null?'Belum tersedia':'Tiada rekod'}</td>
        <td className="p-2">{m?formatRM(m.confirmed):data.sales===null?'Belum tersedia':'Tiada rekod'}</td>
        <td className={`p-2 ${q?.blocked?'font-semibold text-destructive':''}`}>{q?.blocked??'—'}</td>
        <td className="p-2">{s?.verified?.critical??(s && !s.has_location && s.verified!==null?'Tiada lokasi':'—')}</td>
       </tr>;
      })}</tbody>
     </table>
     {data.branches.length===0 && <p className="p-2 text-sm">Tiada cawangan aktif dalam pilihan ini.</p>}
    </div>
   </SectionCard>
  </>}
  {(owner || data.invalid) && notifications}
  <SecondarySection title="Modul operasi dan pengurusan">
   <nav aria-label="Modul pengurusan" className="grid gap-2 sm:grid-cols-2 xl:grid-cols-3">
    {navigation.filter(row=>!['/dashboard','/reports','/approvals'].includes(row.href)).map(row=><Link key={row.href} href={row.href} className="flex min-h-10 items-center justify-between rounded-md border bg-card px-3 text-sm hover:bg-muted">{row.label}<ArrowUpRight className="h-4 w-4" /></Link>)}
   </nav>
  </SecondarySection>
  {operations && <SecondarySection title="POS, logistik dan HR">{operations}</SecondarySection>}
 </ModuleLayout>;
}

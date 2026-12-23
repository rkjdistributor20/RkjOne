import Link from 'next/link';
import { ArrowRight, ArrowUpRight, Banknote, BarChart3, Bell, CheckSquare, CircleAlert, ClipboardList, Clock3, MapPin, Package, ReceiptText, ShoppingBag, Wrench } from 'lucide-react';
import type { ReactNode } from 'react';
import { ModuleLayout, SecondarySection, formatRM } from '@/components/shared/module-ui';
import { LegalEntityLogo } from '@/components/brand/legal-entity-logo';
import { mytDateTime } from '@/lib/myt';
import { rankManagementBranches } from '@/lib/dashboard/management-branch-performance';
import type { readManagementDashboard } from '@/lib/dashboard/management-data';
import { ManagementFilters } from '@/components/dashboard/management-filters';
import { LiveOperations } from '@/components/dashboard/live-operations';
import { BranchPosDetails, ClosedShiftDetailsButton } from '@/components/pos/operations-details';
import styles from './management-dashboard.module.css';

type Data = Awaited<ReturnType<typeof readManagementDashboard>>;
const actionIcons = {approval:CheckSquare,task:ClipboardList,issue:Wrench,qr:CircleAlert,stock:Package};
const link = 'inline-flex min-h-10 items-center gap-1.5 rounded-lg px-2.5 text-sm font-semibold underline-offset-4 hover:underline focus-visible:outline';
const stamp = (value:string) => `${mytDateTime(value)} MYT`;
const panel = 'min-w-0 overflow-hidden rounded-2xl border border-stone-200/80 bg-card shadow-[0_3px_16px_rgba(39,31,15,0.04)] dark:border-border';

export function ManagementDashboard({ mode, name, data, navigation, operations }: {
 mode:'owner'|'admin'; name:string; data:Data; navigation:{href:string;label:string}[]; operations?:ReactNode;
}) {
 const owner = mode==='owner';
 const byBranch = new Map(data.branches.map(row=>[row.id,row]));
 const stock = new Map(data.stock.map(row=>[row.branch_id,row]));
 const qr = new Map(data.qr?.map(row=>[row.branch_id,row]));
 const shifts = new Map(data.shifts?.map(row=>[row.id,row]));
 const nav = new Map(navigation.map(row=>[row.href,row.label]));
 const allowed = (href:string) => nav.has(href.split('?')[0]) || href.startsWith('/bookings/') && nav.has('/bookings');
 const { ranked, groups, overall } = rankManagementBranches(data.branches, data.regions, data.sales, data.managers);
 const salesState = data.sales===null?'Belum tersedia':'Tiada rekod';
 const salesValue = (value:number|null) => value === null ? salesState : formatRM(value);
 const qrTotal = data.qr?.reduce((sum,row)=>sum+Number(row.hq),0);
 const criticalKnown = data.branches.every(row=>stock.has(row.id) && stock.get(row.id)?.verified!==null);
 const stockTotal = data.stock.reduce((sum,row)=>sum+(row.verified?.critical??0),0);
 const tasks = data.queue.filter(item=>allowed(item.href));
 const urgentCount = tasks.filter(item=>item.rank===0).length;
 const notices = data.notices?.filter(row => !row.link || /^\/(?![/\\])/.test(row.link));
 const approvalParams = new URLSearchParams({return_to:data.dashboardUrl});
 if(data.selected) approvalParams.set('branch',data.selected);
 const summaries = [
  {label:'Jualan direkod',value:salesValue(overall?.sales ?? null),icon:ShoppingBag,tone:'gold'},
  {label:'Kutipan disahkan',value:salesValue(overall?.confirmed ?? null),note:'Tunai bersih POS dan QR disahkan',icon:Banknote,tone:'green'},
  {label:'Bayaran dalam semakan',value:qrTotal===undefined?'Belum tersedia':String(qrTotal),note:'Semakan HQ',icon:ReceiptText,tone:'amber'},
  {label:'Stok kritikal',value:criticalKnown?String(stockTotal):'Belum lengkap',note:'Item dengan baki direkod',icon:Package,tone:'rose'},
 ];
 const leadingBranches = ranked.filter(row=>row.sales!==null && row.sales>0).slice(0,4);
 const topSales = leadingBranches[0]?.sales ?? 0;
 const selectedBranch = data.selected ? byBranch.get(data.selected) : null;
 const selectedRegion = data.regions.find(row=>row.id===data.region);
 const scopeLabel = selectedBranch?.branch_code ?? selectedRegion?.name ?? 'Semua cawangan';
 const actionTitle = owner?'Perlu Keputusan':'Perlu Tindakan';
 const notifications = <section className={panel} aria-labelledby="management-notices">
  <header className="flex items-center justify-between gap-3 border-b border-border/70 px-5 py-4">
   <h2 id="management-notices" className="flex items-center gap-2 text-base font-semibold"><Bell className="size-4 text-amber-700 dark:text-amber-300" aria-hidden /> Notifikasi anda</h2>
  </header>
  <div className="px-5 py-3">
   {notices===undefined ? <p className="text-sm">Notifikasi belum tersedia. <a className={link} href={data.dashboardUrl}>Cuba lagi</a></p> :
    notices.length===0 ? <p className="py-2 text-sm text-muted-foreground">Tiada notifikasi belum dibaca.</p> :
    <ul className="divide-y divide-border/70">{notices.map(item=><li key={item.id} className="py-2.5 text-sm">
     {item.link && allowed(item.link)?<Link className="inline-flex min-h-7 items-center gap-1 font-semibold hover:underline" href={item.link}>{item.title}<ArrowUpRight className="size-3.5 shrink-0" aria-hidden /></Link>:<span className="font-medium">{item.title}</span>}
     <p className="mt-0.5 text-xs text-muted-foreground">{stamp(item.created_at)}</p>
    </li>)}</ul>}
  </div>
 </section>;
 const branchRanking = <section className={panel} aria-labelledby="management-ranking">
  <header className="flex items-center justify-between gap-2 border-b border-border/70 px-5 py-4">
   <div>
    <h2 id="management-ranking" className="flex items-center gap-2 text-base font-semibold"><BarChart3 className="size-4 text-amber-700 dark:text-amber-300" aria-hidden /> Jualan tertinggi</h2>
    <p className="mt-0.5 text-xs text-muted-foreground">{data.range.from} – {data.range.to} MYT</p>
   </div>
   <a className="inline-flex min-h-10 shrink-0 items-center text-sm font-semibold text-amber-900 hover:underline dark:text-amber-200" href="#prestasi-cawangan">Semua cawangan</a>
  </header>
  <div className="space-y-3.5 px-5 py-4">
   {leadingBranches.length===0 && <p className="text-sm text-muted-foreground">{data.sales===null?'Jualan belum tersedia.':'Tiada jualan positif dalam pilihan ini.'}</p>}
   {leadingBranches.map(({branch,sales})=>{
    return <div key={branch.id} className="space-y-1.5">
     <div className="flex flex-wrap justify-between gap-x-2 text-xs">
      {allowed('/reports') ? <Link href={data.reportLink(branch.id)} className="max-w-full truncate font-semibold hover:underline" title={branch.branch_name}>{branch.branch_code} · {branch.branch_name}</Link> : <span className="font-semibold">{branch.branch_code} · {branch.branch_name}</span>}
      <span className="whitespace-nowrap font-semibold tabular-nums">{salesValue(sales)}</span>
     </div>
     <div className="h-1.5 overflow-hidden rounded-full bg-stone-100 dark:bg-muted" aria-hidden>
      <div className="h-full rounded-full bg-linear-to-r from-[#b67a13] to-[#e7b94e]" style={{width:`${(sales??0)/topSales*100}%`}} />
     </div>
    </div>;
   })}
  </div>
 </section>;
 return <ModuleLayout className={`min-w-0 ${styles.dashboard}`}>
  <header className={styles.hero}>
   <div className={styles.heroSeal} aria-hidden="true">
    <LegalEntityLogo size={144} />
   </div>
   <div className={styles.heroContent}>
    <div className="flex items-center gap-2.5 text-xs font-semibold tracking-[0.16em] text-[#f4ce7a] uppercase">
     <LegalEntityLogo size={35} className={styles.compactSeal} /> {owner?'Pemilik Kumpulan':'Admin Utama'}
    </div>
    <h1 className="mt-3 text-[clamp(1.875rem,5vw,3.25rem)] leading-[1.03] font-semibold text-white">Pusat Kawalan</h1>
    <p className="mt-2 break-words text-sm text-[#e0d5bf]">{name}</p>
    <div className="mt-4 flex flex-wrap items-center gap-x-4 gap-y-1.5 text-xs text-[#f2e8d2]">
     <span className="inline-flex items-center gap-1.5"><MapPin className="size-3.5 text-[#e4b953]" aria-hidden /> {scopeLabel} · {data.branches.length} aktif</span>
     <span className="inline-flex items-center gap-1.5"><Clock3 className="size-3.5 text-[#e4b953]" aria-hidden /> {stamp(data.checkedAt)}</span>
     {urgentCount>0 && <a href="#tindakan-pengurusan" className="inline-flex min-h-7 items-center gap-1.5 rounded-md bg-red-950/75 px-2 font-semibold text-[#fff1e8] hover:underline focus-visible:outline">
      <CircleAlert className="size-3.5" aria-hidden /> {urgentCount} mendesak
     </a>}
    </div>
    <nav aria-label="Pintasan pengurusan" className="mt-5 flex flex-wrap items-center gap-2">
     {allowed('/reports') && <Link className="inline-flex min-h-11 items-center gap-2 rounded-xl bg-[#f2c86b] px-3.5 text-sm font-semibold text-[#21180a] shadow-sm transition-colors hover:bg-[#ffda89] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white" href={data.reportLink(data.selected||undefined)}>
      <ReceiptText className="size-4" aria-hidden /> {data.region&&!data.selected?'Laporan semua cawangan':'Laporan operasi'} <ArrowUpRight className="size-3.5" aria-hidden />
     </Link>}
     {allowed('/approvals') && <Link className="inline-flex min-h-11 items-center gap-2 rounded-xl border border-[#f8ddb0]/35 bg-black/20 px-3.5 text-sm font-medium text-white transition-colors hover:bg-white/15 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white" href={`/approvals?${approvalParams}`}>
      <CheckSquare className="size-4" aria-hidden /> Kelulusan
     </Link>}
    </nav>
    </div>
  </header>
  <ManagementFilters key={data.dashboardUrl} data={{region:data.region,selected:data.selected,regions:data.regions,options:data.options,range:data.range}} />
  {data.invalid && <p role="alert" className="rounded-md border p-3 text-sm">Pilihan kawasan atau cawangan di luar skop. <Link href="/dashboard" className="underline">Tetapkan semula</Link></p>}
  {data.failures.length>0 && <div role="status" className="flex flex-wrap items-center gap-x-3 rounded-md border border-amber-400/50 px-3 text-sm">
   <span>Belum dimuatkan: {data.failures.join(', ')}.</span><a className={link} href={data.dashboardUrl}>Cuba lagi</a>
  </div>}
  {!data.invalid && <>
   <LiveOperations role={owner?'Owner':'Admin Utama'} branchIds={data.branches.map(row=>row.id)}/>
   <dl className={styles.metricGrid} aria-label="Ringkasan prestasi">
    {summaries.map(item=><div key={item.label} className={styles.metric} data-tone={item.tone}>
     <span className={styles.metricIcon}><item.icon className="size-4" aria-hidden /></span>
     <dt className="text-sm font-medium text-muted-foreground">{item.label}</dt>
     <dd className={styles.metricValue}>{item.value}</dd>
     {item.note && <dd className="mt-1 text-xs leading-4 text-muted-foreground">{item.note}</dd>}
    </div>)}
   </dl>
   <div className={styles.workspace}>
    <section id="tindakan-pengurusan" className={`scroll-mt-24 ${panel}`} aria-labelledby="management-action-title">
     <header className="flex flex-wrap items-center justify-between gap-3 border-b border-border/70 px-4 py-4 sm:px-5">
      <div className="flex min-w-0 items-center gap-3">
       <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-amber-100/75 text-amber-900 dark:bg-amber-400/20 dark:text-amber-100"><ClipboardList className="size-5" aria-hidden /></span>
       <div><h2 id="management-action-title" className="text-lg font-semibold">{actionTitle}</h2>
        <p className="text-xs text-muted-foreground">{tasks.length>0?`${Math.min(tasks.length,8)} tindakan ditunjukkan`:'Status semasa'}</p></div>
      </div>
     </header>
     {tasks.length===0 && <p className="px-5 py-6 text-sm text-muted-foreground">{data.failures.length?'Tiada tindakan daripada sumber yang tersedia.':'Tiada tindakan menunggu dalam pilihan ini.'}</p>}
     {tasks.length>0 && <ul className="divide-y divide-border/65">{tasks.slice(0,8).map(item=>{
     const Icon=actionIcons[item.kind];
     const branch=item.branchId?byBranch.get(item.branchId):null;
     return <li key={item.id} className={styles.task} data-urgent={item.rank===0||undefined}>
       <span className={styles.taskIcon}><Icon className="size-4" aria-hidden /></span>
       <div className="min-w-0 space-y-1">
        <p className="break-words text-sm font-semibold">{item.title}</p>
        <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground"><span className={styles.taskStatus}>{item.status}</span>
         <span>{branch?`${branch.branch_code} · ${branch.branch_name}`:item.branchId?'Cawangan':'HQ'} · {item.owner}</span></p>
        <p className="text-xs leading-relaxed text-muted-foreground">{item.due && <>Tarikh akhir {item.due.includes('T')?stamp(item.due):item.due+' MYT'} · </>}Dikemas kini {stamp(item.updated)}</p>
       </div>
       <Link className={styles.taskLink} aria-label={`Buka rekod: ${item.title}`} href={item.href}><span>Buka rekod</span><ArrowRight className="size-4" aria-hidden /></Link>
     </li>;
    })}</ul>}
    <div className="flex flex-wrap gap-x-1 border-t border-border/70 bg-muted/30 px-3 py-1 sm:px-4">
     {allowed('/approvals') && <Link className={link} href={`/approvals?${approvalParams}`}>Lihat semua kelulusan</Link>}
     {allowed('/bookings') && <Link className={link} href="/bookings">Jadual operasi</Link>}
     {allowed('/maintenance') && <Link className={link} href={data.selected?`/maintenance?branch=${data.selected}`:'/maintenance'}>Isu cawangan</Link>}
    </div>
    </section>
    <aside className="min-w-0 space-y-4" aria-label="Ringkasan operasi">
     {owner ? <>{branchRanking}{notifications}</> : <>{notifications}{branchRanking}</>}
    </aside>
   </div>
   <section id="prestasi-cawangan" className={`scroll-mt-24 ${panel}`} aria-labelledby="management-branches">
    <header className="border-b border-border/70 px-4 py-4 sm:px-5">
     <h2 id="management-branches" className="text-lg font-semibold">{owner?'Prestasi kiosk kumpulan':'Prestasi cawangan'}</h2>
     <p className="mt-0.5 text-xs text-muted-foreground">{data.range.from} – {data.range.to} MYT · {ranked.length} cawangan aktif</p>
     <p className="mt-1 text-xs text-muted-foreground">Mengikut kawasan AM · Jualan tertinggi dahulu · Status syif semasa</p>
    </header>
    <div className="max-w-full overflow-x-auto" tabIndex={0} role="region" aria-labelledby="management-branches">
     <table className="w-full min-w-[49rem] text-left text-sm">
      <thead className="bg-[#f6f1e6] text-[#54452e] dark:bg-muted dark:text-foreground"><tr>{['Kedudukan','Cawangan','Syif POS','Jualan direkod','Kutipan disahkan','QR sekat syif','Stok kritikal'].map(label=><th key={label} scope="col" aria-sort={label==='Jualan direkod'?'descending':undefined} className="px-3 py-3 text-xs font-semibold whitespace-nowrap md:px-4">{label}</th>)}</tr></thead>
      {groups.map(group=><tbody key={group.id??'unassigned'} className="divide-y divide-border/70">
       <tr className="border-t border-b border-amber-200/70 bg-amber-50/70 dark:border-border dark:bg-muted/55">
        <th scope="rowgroup" colSpan={7} className="px-3 py-3 md:px-4">
         <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
          <span className="font-semibold text-foreground">{group.name}</span>
          <span className="text-xs font-medium text-muted-foreground">{group.rows.length} cawangan</span>
          <span className="text-xs font-semibold text-amber-950 dark:text-amber-200">Jumlah jualan · {salesValue(group.sales)}</span>
         </div>
         <div className="mt-1 text-xs font-normal text-muted-foreground">AM: {group.managers===null?'Belum tersedia':group.managers.join(' · ') || 'Belum ditetapkan'}</div>
        </th>
       </tr>
       {group.rows.map(({branch,sales,confirmed},index)=>{
        const q=qr.get(branch.id), s=stock.get(branch.id);
        const status = shifts.get(branch.id), open = status?.opened[0], closed = status?.closed[0];
        return <tr key={branch.id} className="hover:bg-amber-50/50 dark:hover:bg-muted/45">
         <td className="px-3 py-3 text-center text-muted-foreground tabular-nums md:px-4">{sales===null?'—':index+1}</td>
         <th scope="row" className="px-3 py-3.5 font-semibold md:px-4">{allowed('/reports')?<Link href={data.reportLink(branch.id)} className="hover:text-amber-800 hover:underline dark:hover:text-amber-300">{branch.branch_code} · {branch.branch_name}</Link>:`${branch.branch_code} · ${branch.branch_name}`}
          <div><BranchPosDetails branchId={branch.id} branchName={`${branch.branch_code} · ${branch.branch_name}`} /></div>
         </th>
         <td className="min-w-36 px-3 py-3 text-xs md:px-4">
          {open ? <p className="font-semibold text-emerald-800 dark:text-emerald-300">Syif terbuka <span className="block font-normal text-muted-foreground">{open.shift_number}</span></p> :
           closed ? <p className="font-semibold">Syif ditutup</p> :
            <p className="text-muted-foreground">{status?'Tiada rekod syif':'Status belum tersedia'}</p>}
          {closed?.closed_at && <>
           <p className="text-muted-foreground">{open?'Tutup terakhir · ':''}{stamp(closed.closed_at)}</p>
           <ClosedShiftDetailsButton branchId={branch.id} shiftId={closed.id} number={closed.shift_number} />
          </>}
         </td>
         <td className="px-3 py-3 font-medium tabular-nums whitespace-nowrap md:px-4">{salesValue(sales)}</td>
         <td className="px-3 py-3 tabular-nums whitespace-nowrap md:px-4">{salesValue(confirmed)}</td>
         <td className={`px-3 py-3 tabular-nums md:px-4 ${q?.blocked?'font-semibold text-destructive':''}`}>{q?.blocked??'—'}</td>
         <td className="px-3 py-3 tabular-nums whitespace-nowrap md:px-4">{s?.verified?.critical??(s && !s.has_location && s.verified!==null?'Tiada lokasi':'—')}</td>
        </tr>;
       })}
      </tbody>)}
     </table>
     {data.branches.length===0 && <p className="p-2 text-sm">Tiada cawangan aktif dalam pilihan ini.</p>}
    </div>
   </section>
  </>}
  {data.invalid && notifications}
  <SecondarySection title="Modul operasi dan pengurusan">
   <nav aria-label="Modul pengurusan" className="grid gap-2 sm:grid-cols-2 xl:grid-cols-3">
    {navigation.filter(row=>!['/dashboard','/reports','/approvals'].includes(row.href)).map(row=><Link key={row.href} href={row.href} className="flex min-h-10 items-center justify-between rounded-md border bg-card px-3 text-sm hover:bg-muted">{row.label}<ArrowUpRight className="h-4 w-4" /></Link>)}
   </nav>
  </SecondarySection>
  {operations && <SecondarySection title="POS, logistik dan HR">{operations}</SecondarySection>}
 </ModuleLayout>;
}

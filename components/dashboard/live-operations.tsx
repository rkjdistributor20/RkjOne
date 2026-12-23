'use client';

import Link from 'next/link';
import { Activity, AlertCircle, ArrowUpRight, Clock3, Radio, RefreshCw, Store, UserRound } from 'lucide-react';
import { useCallback, useEffect, useId, useState } from 'react';
import { BranchPosDetails, ClosedShiftDetailsButton } from '@/components/pos/operations-details';
import type { LiveBranch, LiveOperations as Snapshot } from '@/lib/dashboard/live-operations';
import { formatRM } from '@/components/shared/module-ui';
import { mytDateTime } from '@/lib/myt';
import { fetchApprovals } from '@/lib/approvals/api';
import type { ApprovalRequest } from '@/lib/approvals/types';
import { deriveApprovalGovernance } from '@/lib/workflow/exception-governance';

const reasons: Record<string,string> = {REST:'Rehat',MEAL:'Makan',PRAYER:'Solat',TOILET:'Tandas',STOCK_PICKUP:'Ambil stok',OTHER:'Urusan lain'};
const time = (value: string) => `${mytDateTime(value)} MYT`;
const requiresCover = (row: LiveBranch) => Boolean(row.shift && row.counter && !row.counter.some(staff=>!staff.awaySince));
const variance = (row: LiveBranch) => row.lastClose?.counted != null && row.lastClose.expected != null
 ? Math.round((row.lastClose.counted-row.lastClose.expected)*100)/100 : null;
const hasRisk = (row: LiveBranch) => Boolean(row.blockedQr || variance(row));
const panel = 'rounded-xl border border-amber-900/15 bg-card';
const picker = 'min-h-11 w-full min-w-0 rounded-lg border bg-card px-2 text-sm';

export function LiveOperations({ branchIds, role }: {branchIds?:string[];role:string}) {
 const listAnchor = useId();
 const [snapshot,setSnapshot] = useState<Snapshot|null>(null);
 const [outage,setOutage] = useState(false);
 const [filter,setFilter] = useState('all');
 const [area,setArea] = useState('');
 const [branch,setBranch] = useState('');
 const [revision,revise] = useState(0);
 const [queue,setQueue]=useState<ApprovalRequest[]|null>(null);
 const reload = useCallback(()=>revise(v=>v+1),[]);
 useEffect(()=>{
  const restore=()=>{
   const url=new URL(window.location.href);
   setArea(url.searchParams.get('store_area')??'');
   setBranch(url.searchParams.get('store_branch')??'');
   setFilter(url.searchParams.get('store_status')??'all');
  };
  const initial=window.setTimeout(restore,0);
  window.addEventListener('popstate',restore);
  return ()=>{window.clearTimeout(initial);window.removeEventListener('popstate',restore);};
 },[]);
 const applyFilters=(nextArea:string,nextBranch:string,nextFilter:string)=>{
  setArea(nextArea);setBranch(nextBranch);setFilter(nextFilter);
  const url=new URL(window.location.href);
  for (const [key,value] of [['store_area',nextArea],['store_branch',nextBranch],['store_status',nextFilter==='all'?'':nextFilter]]) {
   if(value)url.searchParams.set(key,value);else url.searchParams.delete(key);
  }
  window.history.replaceState(null,'',url);
 };
 useEffect(()=>{
  let current: AbortController | undefined;
  const refresh = async () => {
   if (current || document.visibilityState === 'hidden') return;
   const controller = new AbortController();
   current = controller;
   const timeout = window.setTimeout(()=>controller.abort('timeout'), 10_000);
   try {
    const res = await fetch('/api/operations/live',{cache:'no-store',signal:controller.signal});
    if (res.status===401 || res.status===403) setSnapshot(null);
    if (!res.ok) throw new Error('read failed');
    const next: Snapshot = await res.json();
    if (!controller.signal.aborted) {setSnapshot(next);setOutage(false);}
   } catch {
    if (!controller.signal.aborted || controller.signal.reason==='timeout') setOutage(true);
   } finally {
    window.clearTimeout(timeout);
    if (current===controller) current=undefined;
   }
  };
  const queued = window.setTimeout(()=>void refresh(),0);
  const timer = window.setInterval(()=>void refresh(),15_000);
  const disconnected = ()=>setOutage(true);
  document.addEventListener('visibilitychange',refresh);
  window.addEventListener('online',refresh);
  window.addEventListener('offline',disconnected);
  return ()=>{
   window.clearTimeout(queued);window.clearInterval(timer);current?.abort();
   document.removeEventListener('visibilitychange',refresh);
   window.removeEventListener('online',refresh);window.removeEventListener('offline',disconnected);
  };
 },[revision]);
 useEffect(()=>{
  let active=true;
  let running=false;
  const refresh=async()=>{
   if (running || document.visibilityState==='hidden') return;
   running=true;
   try {const data=await fetchApprovals('PENDING');if(active)setQueue(data.approvals);}
   catch {if(active)setQueue(null);}
   finally {running=false;}
  };
  const kickoff=window.setTimeout(()=>void refresh(),0);
  const recurring=window.setInterval(()=>void refresh(),30_000);
  return ()=>{active=false;window.clearTimeout(kickoff);window.clearInterval(recurring);};
 },[revision]);

 const scoped = (snapshot?.branches ?? []).filter(row=>!branchIds || branchIds.includes(row.id));
 const areas = new Set(scoped.map(row=>row.region));
 const selected = scoped.filter(row=>(!area || row.region===area) && (!branch || row.id===branch));
 const selectedIds = new Set(selected.map(row=>row.id));
 const lateTasks = snapshot?.lateTasks?.filter(task=>selectedIds.has(task.branchId))??[];
 const pending = queue?.filter(row=>row.mine && (row.branch_id ? selectedIds.has(row.branch_id) : !area&&!branch)) ?? [];
 const reviewActions = pending.filter(row=>row.evidence?.some(e=>e.expected!==e.actual)||deriveApprovalGovernance(row).overdue);
 const approvalsLink = (options:Record<string,string> = {}) => {
  const params=new URLSearchParams(options);
  if (branch) params.set('branch',branch);
  if (area) params.set('area',area);
  const returning=new URLSearchParams();
  if (branch) returning.set('store_branch',branch);
  if (area) returning.set('store_area',area);
  if (filter!=='all') returning.set('store_status',filter);
  params.set('return_to',`/dashboard${returning.size?`?${returning}`:''}`);
  return `/approvals${params.size?`?${params}`:''}`;
 };
 const actions = selected.filter(row=>requiresCover(row) || hasRisk(row)).sort((a,b)=>Number(requiresCover(b))-Number(requiresCover(a)));
 const visible = selected.filter(row=>filter==='all' || filter==='open'&&row.shift || filter==='cover'&&requiresCover(row) || filter==='risk'&&hasRisk(row));
 const ordered = visible.slice().sort((a,b)=>Number(requiresCover(b))-Number(requiresCover(a)) || Number(hasRisk(b))-Number(hasRisk(a)) || a.code.localeCompare(b.code));
 const grouped = new Map<string,LiveBranch[]>();
 for (const row of ordered) {
  const group = grouped.get(row.region) ?? [];
  group.push(row);
  grouped.set(row.region,group);
 }
 const titles = [{key:'open',label:'Syif terbuka',count:selected.filter(r=>r.shift).length,icon:Store},
  {key:'cover',label:'Perlu penjaga kaunter',count:selected.filter(requiresCover).length,icon:UserRound},
  {key:'risk',label:'Perbezaan tunai / sekatan QR',count:selected.filter(hasRisk).length,icon:AlertCircle}];
 const detail = (row: LiveBranch) => `${listAnchor}-${row.id}`;

 return <div className="space-y-4 rounded-2xl border border-amber-900/15 bg-[#fbf6eb] p-3.5 text-[#221911] dark:bg-card dark:text-foreground sm:p-5">
  <header className="flex flex-wrap items-center justify-between gap-3">
   <div><p className="flex items-center gap-1.5 text-xs font-semibold text-amber-800 dark:text-amber-300"><Radio className="size-4" aria-hidden /> {role} · {snapshot ? `${scoped.length} cawangan dalam skop` : 'Skop operasi'}</p>
    <h2 className="mt-1 text-xl font-semibold">Status Kedai LIVE</h2>
    <p className="text-xs text-muted-foreground">{snapshot ? `Disemak ${time(snapshot.checkedAt)}` : 'Semakan POS dan penjaga kaunter'}</p></div>
   <button type="button" onClick={reload} className="inline-flex min-h-11 items-center gap-2 rounded-lg border border-amber-800/20 bg-card px-3 text-sm font-medium"><RefreshCw className="size-4" aria-hidden />Muat semula</button>
  </header>
  {outage && <p role="status" className="rounded-lg border border-amber-500 bg-amber-50 p-3 text-sm text-amber-950">{snapshot?'Data mungkin tidak terkini. Memaparkan semakan terakhir.':'Data operasi gagal dimuatkan.'}</p>}
  {!snapshot&&!outage && <p role="status" className="text-sm">Memuatkan status operasi…</p>}
  {snapshot && <>
   <div className="grid gap-2 sm:grid-cols-3">
    <label className="grid min-w-0 gap-1 text-xs font-medium">Kawasan<select aria-label="Kawasan" value={area} onChange={e=>applyFilters(e.target.value,'',filter)} className={picker}><option value="">Semua kawasan</option>{[...areas].sort().map(name=><option key={name}>{name}</option>)}</select></label>
    <label className="grid min-w-0 gap-1 text-xs font-medium">Cawangan<select aria-label="Cawangan" value={branch} onChange={e=>applyFilters(area,e.target.value,filter)} className={picker}><option value="">Semua cawangan</option>{scoped.filter(row=>!area||row.region===area).map(row=><option key={row.id} value={row.id}>{row.code} · {row.name}</option>)}</select></label>
    <label className="grid min-w-0 gap-1 text-xs font-medium">Status<select aria-label="Status" value={filter} onChange={e=>applyFilters(area,branch,e.target.value)} className={picker}><option value="all">Semua status</option>{titles.map(item=><option value={item.key} key={item.key}>{item.label}</option>)}</select></label>
   </div>
   <section className={`${panel} p-4`}>
    <h3 className="mb-2 flex gap-2 font-semibold"><AlertCircle className="size-5 text-amber-800 dark:text-amber-300" aria-hidden />Perlu Tindakan Sekarang</h3>
    {outage ? <p className="text-sm">Semak semula data terkini sebelum bertindak.</p> : actions.length===0&&reviewActions.length===0&&lateTasks.length===0 ? <p className="text-sm text-muted-foreground">Tiada tindakan dikesan daripada rekod yang tersedia.</p> :
     <ul className="divide-y">{actions.slice(0,6).map(row=><li key={row.id} className="flex flex-wrap items-center justify-between gap-x-2 py-2 text-sm">
      <span><strong>{row.code} · {row.name}</strong> <span className="text-muted-foreground">· {requiresCover(row)?'Tiada penjaga kaunter direkodkan':row.blockedQr?'QR menyekat penutupan':'Perbezaan tunai direkodkan'}</span></span>
      <a href={`#${detail(row)}`} onClick={()=>{applyFilters(area,branch,'all');requestAnimationFrame(()=>{
       const target = document.getElementById(detail(row));
       if (target instanceof HTMLDetailsElement) {target.open=true;target.scrollIntoView({block:'start'});}
      });}} className="inline-flex min-h-10 items-center gap-1 font-semibold underline underline-offset-4">Semak cawangan <ArrowUpRight className="size-4" aria-hidden /></a>
     </li>)}
     {reviewActions.slice(0,3).map(row=><li key={row.id} className="flex flex-wrap items-center justify-between gap-x-2 py-2 text-sm">
      <span><strong>{row.title}</strong><span className="text-muted-foreground"> · {deriveApprovalGovernance(row).overdue?'Kelulusan lewat':'Kelulusan dengan perbezaan direkodkan'}</span></span>
      <Link className="inline-flex min-h-10 items-center gap-1 font-semibold underline underline-offset-4" href={approvalsLink({request:row.id})}>Semak permohonan <ArrowUpRight className="size-4" aria-hidden /></Link>
     </li>)}
     {lateTasks.slice(0,3).map(row=><li key={row.id} className="flex flex-wrap items-center justify-between gap-x-2 py-2 text-sm">
      <span><strong>{row.title}</strong><span className="text-muted-foreground"> · Tugasan lewat · {row.due} MYT</span></span>
      <Link className="inline-flex min-h-10 items-center gap-1 font-semibold underline underline-offset-4" href={`/bookings?booking=${row.id}`}>Semak tugasan <ArrowUpRight className="size-4" aria-hidden /></Link>
     </li>)}
     </ul>}
   </section>
   <div className="grid grid-cols-2 gap-2 lg:grid-cols-4">
    {titles.map(({key,label,count,icon:Icon})=><a key={key} href={`#${listAnchor}`} onClick={()=>applyFilters(area,branch,key)} className={`${panel} block p-3 text-sm hover:border-amber-700`}><Icon className="mb-1 size-4 text-amber-800 dark:text-amber-300" aria-hidden/><strong className="block text-2xl tabular-nums">{count}</strong>{label}</a>)}
    <Link href={approvalsLink()} className={`${panel} block p-3 text-sm hover:border-amber-700`}><ArrowUpRight className="mb-1 size-4 text-amber-800 dark:text-amber-300" aria-hidden /><strong className="block text-2xl tabular-nums">{queue===null?'—':pending.length}</strong>Kelulusan perlu tindakan</Link>
   </div>
   <div id={listAnchor} className="grid scroll-mt-20 gap-3 xl:grid-cols-2">
    {grouped.size===0&&<p className="text-sm">Tiada cawangan sepadan dengan penapis.</p>}
    {[...grouped].map(([region,rows])=><section className={panel} key={region}>
     <h3 className="border-b bg-stone-900 px-4 py-2 text-sm font-semibold text-amber-100">{region} · {rows.length} cawangan</h3>
     {rows.map(row=><details key={row.id} id={detail(row)} className="scroll-mt-20 border-b px-4 last:border-b-0">
      <summary className="cursor-pointer py-3 text-sm font-semibold">
       {row.code} · {row.name} <span className="font-normal text-muted-foreground">· {row.shift?'Syif terbuka':row.lastClose?'Syif terakhir ditutup':'Tiada rekod syif'}</span>
       {requiresCover(row)&&<span className="ml-2 rounded bg-red-100 px-2 py-1 text-xs text-red-900">Perlu penjaga</span>}
      </summary>
      <div className="space-y-2 pb-4 text-sm">
       {row.shift && <p className="flex gap-1"><Clock3 className="size-4" aria-hidden/>{row.shift.number} · {time(row.shift.openedAt)}</p>}
       {row.shift && (row.counter===null?<p>Rekod penjaga belum tersedia.</p>:row.counter.length===0?<p>Tiada anggota syif aktif direkodkan.</p>:
        <ul>{row.counter.map((staff,index)=><li key={index}><span data-rkj-i18n-skip>{staff.name}</span> · {staff.awaySince?`Keluar sementara sejak ${time(staff.awaySince)}${staff.reason&&reasons[staff.reason]?` · ${reasons[staff.reason]}`:''}`:staff.shiftRole==='GANTI'?'Pengganti aktif dalam syif POS':'Bertugas dalam rekod POS'}</li>)}</ul>)}
       {row.lastClose&&<p>Tutup terakhir · {time(row.lastClose.at)}</p>}
       {row.lastClose && variance(row)!==null && <p>Jangkaan {formatRM(row.lastClose.expected!)} · Kiraan {formatRM(row.lastClose.counted!)} · Beza {formatRM(variance(row)!)}</p>}
       {row.blockedQr===null?<p>Semakan kedudukan QR tidak tersedia.</p>:<p>QR aktif {row.activeQr??'—'} · Sekatan lama {row.blockedQr} · Dalam semakan HQ {row.hqQr??'—'} · <Link className="underline" href={`/reports?branch_id=${row.id}&tab=actions`}>Laporan POS</Link></p>}
       {Boolean(row.activeQr)&&<p className="text-muted-foreground">Bayaran aktif · Semak status transaksi asal sebelum mengenakan caj semula.</p>}
       {Boolean(row.blockedQr)&&<p className="text-muted-foreground">Sekatan lama · Jika tiada bayaran aktif di kaunter, rujuk HQ dengan nombor pesanan sebelum menutup syif.</p>}
       {Boolean(row.hqQr)&&<p className="text-muted-foreground">Dalam semakan HQ · Semak bukti penyedia melalui aliran penyelarasan QR.</p>}
       <div className="flex flex-wrap items-center gap-2"><BranchPosDetails branchId={row.id} branchName={`${row.code} · ${row.name}`}/>
        {row.lastClose&&<ClosedShiftDetailsButton branchId={row.id} shiftId={row.lastClose.id} number={row.lastClose.number}/>}
        <Link href={approvalsLink({branch:row.id})} className="inline-flex min-h-10 items-center gap-1 underline"><Activity className="size-4" aria-hidden/>Kelulusan cawangan</Link></div>
      </div>
     </details>)}
    </section>)}
   </div>
  </>}
 </div>;
}

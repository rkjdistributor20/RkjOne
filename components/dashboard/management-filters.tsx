'use client';

import { useState } from 'react';
import type { readManagementDashboard } from '@/lib/dashboard/management-data';

type Data = Awaited<ReturnType<typeof readManagementDashboard>>;
const field = 'h-11 min-w-0 w-full rounded-lg border border-stone-200/90 bg-background px-2.5 text-sm dark:border-border';

export function ManagementFilters({ data }: { data:Pick<Data,'region'|'selected'|'regions'|'options'|'range'> }) {
 const [region,setRegion]=useState(data.region);
 const [branch,setBranch]=useState(data.selected);
 const options=data.options.filter(row=>!region || row.region_id===region);
 return <form action="/dashboard" method="get" className="grid min-w-0 grid-cols-2 gap-x-3 gap-y-2 rounded-2xl border border-stone-200/80 bg-card p-3.5 sm:grid-cols-[minmax(0,1fr)_minmax(0,1.45fr)_minmax(0,1fr)_auto] sm:items-end dark:border-border">
  <div className="min-w-0 space-y-1 text-sm"><label htmlFor="hq-region" className="block">Kawasan</label>
   <select id="hq-region" name="hq_region" className={field} value={region} onChange={event=>{
    const next=event.target.value;
    setRegion(next);
    if(next && !data.options.some(row=>row.id===branch && row.region_id===next)) setBranch('');
   }}>
    <option value="">Semua kawasan</option>
    {data.regions.map(row=><option key={row.id} value={row.id}>{row.name}</option>)}
   </select>
  </div>
  <div className="min-w-0 space-y-1 text-sm"><label htmlFor="hq-branch" className="block">Cawangan</label>
   <select id="hq-branch" name="hq_branch" className={field} value={branch} onChange={event=>setBranch(event.target.value)}>
    <option value="">Semua</option>
    {options.map(row=><option key={row.id} value={row.id}>{row.branch_code} · {row.branch_name}</option>)}
   </select>
  </div>
  <div className="min-w-0 space-y-1 text-sm"><label htmlFor="hq-period" className="block">Tempoh jualan (MYT)</label>
   <select id="hq-period" name="hq_period" className={field} defaultValue={data.range.period}>
    <option value="today">Hari ini</option><option value="week">Minggu ini</option><option value="month">Bulan ini</option>
   </select>
  </div>
  <button className="h-11 self-end rounded-lg border border-[#d9b77c] bg-[#fbf2df] px-4 text-sm font-semibold text-[#463015] transition-colors hover:bg-[#f5e3bc]">Tapis</button>
 </form>;
}

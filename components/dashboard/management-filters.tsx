'use client';

import { useState } from 'react';
import type { readManagementDashboard } from '@/lib/dashboard/management-data';

type Data = Awaited<ReturnType<typeof readManagementDashboard>>;
const field = 'h-10 min-w-0 w-full rounded-md border bg-background px-2 text-sm';

export function ManagementFilters({ data }: { data:Pick<Data,'region'|'selected'|'regions'|'options'|'range'> }) {
 const [region,setRegion]=useState(data.region);
 const [branch,setBranch]=useState(data.selected);
 const options=data.options.filter(row=>!region || row.region_id===region);
 return <form action="/dashboard" method="get" className="grid min-w-0 gap-3 rounded-lg border bg-card p-3 sm:grid-cols-[minmax(0,1fr)_minmax(0,1.45fr)_minmax(0,1fr)_auto] sm:items-end">
  <label className="min-w-0 space-y-1 text-sm"><span>Kawasan</span>
   <select name="hq_region" className={field} value={region} onChange={event=>{
    const next=event.target.value;
    setRegion(next);
    if(next && !data.options.some(row=>row.id===branch && row.region_id===next)) setBranch('');
   }}>
    <option value="">Semua kawasan</option>
    {data.regions.map(row=><option key={row.id} value={row.id}>{row.name}</option>)}
   </select>
  </label>
  <label className="min-w-0 space-y-1 text-sm"><span>Cawangan</span>
   <select name="hq_branch" className={field} value={branch} onChange={event=>setBranch(event.target.value)}>
    <option value="">Semua dalam skop</option>
    {options.map(row=><option key={row.id} value={row.id}>{row.branch_code} · {row.branch_name}</option>)}
   </select>
  </label>
  <label className="min-w-0 space-y-1 text-sm"><span>Tempoh jualan (MYT)</span>
   <select name="hq_period" className={field} defaultValue={data.range.period}>
    <option value="today">Hari ini</option><option value="week">Minggu ini</option><option value="month">Bulan ini</option>
   </select>
  </label>
  <button className="h-10 rounded-md bg-primary px-4 text-sm font-medium text-primary-foreground">Tapis</button>
 </form>;
}

'use client';

import { useState } from 'react';
import Link from 'next/link';
import { Button } from '@/components/ui/button';
import type { OmAssignment } from '@/lib/dashboard/om-am-supervision';

const control = 'min-w-0 rounded-md border bg-background px-2.5 py-2 text-sm';

export function OmAmFilters({ roster, values, today }: {
 roster: OmAssignment[];
 values: { region: string; manager: string; branch: string; from: string; to: string };
 today: string;
}) {
 const [region, setRegion] = useState(values.region);
 const [manager, setManager] = useState(values.manager);
 const [branch, setBranch] = useState(values.branch);
 const regions = new Map(roster.map(row => [row.regionId, row.regionName]));
 const regional = roster.filter(row => !region || row.regionId === region);
 const managers = new Map(regional.map(row => [row.managerId, row.managerName]));
 const branches = new Map(regional.filter(row => !manager || row.managerId === manager)
  .map(row => [row.branchId, `${row.branchCode} — ${row.branchName}`]));
 return (
  <form action="/dashboard" method="get" className="grid gap-3 rounded-lg border bg-card p-4 sm:grid-cols-2 xl:grid-cols-5">
   <label className="grid min-w-0 gap-1 text-sm">Kawasan
    <select className={control} name="om_region" value={region} onChange={event => {
     setRegion(event.target.value); setManager(''); setBranch('');
    }}>
     <option value="">Semua kawasan</option>
     {[...regions].map(([id, name]) => <option key={id} value={id}>{name}</option>)}
    </select>
   </label>
   <label className="grid min-w-0 gap-1 text-sm">Pengurus Kawasan
    <select className={control} name="om_am" value={manager} onChange={event => {
     setManager(event.target.value); setBranch('');
    }}>
     <option value="">Semua AM</option>
     {[...managers].map(([id, name]) => <option key={id} value={id}>{name}</option>)}
    </select>
   </label>
   <label className="grid min-w-0 gap-1 text-sm">Cawangan
    <select className={control} name="om_branch" value={branch} onChange={event => setBranch(event.target.value)}>
     <option value="">Semua cawangan</option>
     {[...branches].map(([id, name]) => <option key={id} value={id}>{name}</option>)}
    </select>
   </label>
   <label className="grid gap-1 text-sm">Dari (MYT)
    <input required className={control} name="om_from" type="date" max={today} defaultValue={values.from} />
   </label>
   <label className="grid gap-1 text-sm">Hingga (MYT)
    <input required className={control} name="om_to" type="date" max={today} defaultValue={values.to} />
   </label>
   <div className="flex items-center gap-3 sm:col-span-2">
    <Button type="submit">Tapis</Button>
    <Link className="text-sm underline" href="/dashboard">Tetapkan semula</Link>
   </div>
  </form>
 );
}

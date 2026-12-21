'use client';

import { useActionState } from 'react';
import { Button } from '@/components/ui/button';
import { submitOmAction } from '@/app/(dashboard)/dashboard/om-actions';
import type { OmAssignment } from '@/lib/dashboard/om-am-supervision';

const input = 'min-w-0 rounded-md border bg-background px-2.5 py-2 text-sm';

export function OmAssignmentForm({ assignments, id, today }: {
 assignments: OmAssignment[];
 id: string;
 today: string;
}) {
 const [state, action, pending] = useActionState(submitOmAction, null);
 return (
  <form action={action} className="grid gap-3 sm:grid-cols-2">
   <input type="hidden" name="id" value={id} />
   <input type="hidden" name="action" value="ASSIGN" />
   <label className="grid min-w-0 gap-1 text-sm">AM dan cawangan
    <select required name="assignment" className={input} defaultValue="">
     <option value="" disabled>Pilih AM dan cawangan</option>
     {assignments.map(row => (
      <option key={`${row.managerId}/${row.branchId}`} value={`${row.managerId}/${row.branchId}`}>
       {row.branchCode} · {row.managerName}
      </option>
     ))}
    </select>
   </label>
   <label className="grid gap-1 text-sm">Tarikh perlu selesai
    <input required type="date" name="due" min={today} defaultValue={today} className={input} />
   </label>
   <label className="grid gap-1 text-sm sm:col-span-2">Tajuk
    <input required name="title" maxLength={180} className={input} />
   </label>
   <label className="grid gap-1 text-sm sm:col-span-2">Arahan
    <textarea name="note" maxLength={2000} rows={2} className={input} />
   </label>
   <div className="flex flex-wrap items-center gap-3 sm:col-span-2">
    <Button type="submit" disabled={pending}>{pending ? 'Menyimpan…' : 'Tugaskan kepada AM'}</Button>
    {state && <p role="status" className={state.ok ? 'text-sm' : 'text-sm text-destructive'}>{state.message}</p>}
   </div>
  </form>
 );
}

export function OmQueueAction({ id, approval }: { id: string; approval?: boolean }) {
 const [state, action, pending] = useActionState(submitOmAction, null);
 return (
  <div className="flex flex-wrap items-start gap-2">
   <form action={action} className="flex flex-wrap items-center gap-2">
    <input type="hidden" name="id" value={id} />
    <Button size="sm" variant="outline" type="submit" disabled={pending} name="action" value={approval ? 'APPROVE' : 'REMIND'}
     onClick={event => {
      if (approval && !window.confirm('Luluskan permohonan operasi ini?')) event.preventDefault();
     }}>
     {approval ? 'Luluskan' : 'Minta kemas kini'}
    </Button>
   </form>
   {approval && <details className="text-sm">
    <summary className="cursor-pointer px-2 py-1.5">Tolak</summary>
    <form action={action} className="flex flex-wrap items-end gap-2">
     <input type="hidden" name="id" value={id} />
     <input type="hidden" name="action" value="REJECT" />
     <label className="grid gap-1">Sebab penolakan<input required name="reason" maxLength={500} className={input} /></label>
     <Button size="sm" type="submit" variant="destructive" disabled={pending}>Sahkan penolakan</Button>
    </form>
   </details>}
   {state && <p role="status" className={state.ok ? 'text-sm' : 'text-sm text-destructive'}>{state.message}</p>}
  </div>
 );
}

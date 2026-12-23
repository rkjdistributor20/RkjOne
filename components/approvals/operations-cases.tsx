'use client';

import Link from 'next/link';
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { useRouter } from 'next/navigation';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { mytDate, mytDateTime, parseMytLocalDateTime } from '@/lib/myt';
import { ReceiptDialog } from '@/components/reports/operations/receipt';

const labels = {
 DETECTED:'Perbezaan dikesan', INVESTIGATING:'Dalam siasatan', WAITING_EVIDENCE:'Menunggu bukti',
 NO_LOSS:'Selesai tanpa ketirisan', CONFIRMED_LOSS:'Ketirisan disahkan',
};
const actionLabels={REVIEW:'Mulakan siasatan',REQUEST_INFO:'Minta bukti',REPLY:'Serah jawapan',ESCALATE:'Eskalasi ke HQ',NO_LOSS:'Selesai tanpa ketirisan',CONFIRMED_LOSS:'Sahkan ketirisan'};
const qrLabels:Record<string,string>={
 CONFLICT:'Dalam semakan · bukti bercanggah',HQ_REVIEW:'Dalam semakan HQ',REVERSED:'Dipulangkan oleh penyedia',
 POS_REFUND_RECORDED:'Pulangan direkod dalam POS · bukti penyedia diperlukan',
 VERIFIED:'Disahkan dan dipadankan',ACTIVE:'Bayaran aktif',UNMATCHED:'Dalam semakan · belum dipadankan',
};
const kinds={QR:'Bayaran QR',CASH:'Tunai',STOCK:'Stok'};
type Kind=keyof typeof kinds;
type Action=keyof typeof actionLabels;
type Status=keyof typeof labels;
type Evidence={expected:number|null;actual:number|null;difference:number|null;unit:string;reference?:string;source:string;sourceStatus:string;updatedAt?:string;providerAt?:string;providerReference?:string;provider?:string;transactionId?:string;transactionAt?:string;transactionNumber?:string;item?:string;decisionReady:boolean};
type Source=Evidence & {sourceId:string;branchId:string;branchName:string};
type Case={id:string;kind:Kind;branchId:string;branchName:string;owner:string;status:Status;revision:number;updatedAt:string;dueAt:string|null;requestedFrom?:string;mine:boolean;openedByMe:boolean;openedBy:string;openedByName:string;replyMine:boolean;canClose:boolean;canConfirmLoss:boolean;evidence:Evidence|null;
 events:{id:string;action:Action|'OPEN';beforeStatus:Status|null;afterStatus:Status;actor:string;recipient?:string;note:string;at:string;evidence:Evidence|null}[]};
type Person={id:string;full_name:string};

const field='min-h-10 rounded-md border bg-background px-2 text-sm';
const time=(value?:string|null)=>value?`${mytDateTime(value)} MYT`:'Belum tersedia';
const money=(value:number|null,unit:string)=>value==null?'Belum disahkan':`${new Intl.NumberFormat('ms-MY',{maximumFractionDigits:4,minimumFractionDigits:unit==='RM'?2:0}).format(value)} ${unit}`;

async function load<T>(params:Record<string,string>,body?:Record<string,unknown>):Promise<T> {
 const response=await fetch(`/api/operations/cases?${new URLSearchParams(params)}`,{
  cache:'no-store',...(body?{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)}:{}),
 });
 const json=await response.json();
 if(!response.ok)throw new Error(json.error);
 return json;
}

function EvidenceCard({evidence,kind,branch}:{evidence:Evidence;kind:Kind;branch:string}) {
 const [receipt,setReceipt]=useState(false);
 const day=evidence.transactionAt?mytDate(evidence.transactionAt):mytDate();
 return <div className="space-y-3 rounded-lg border bg-background p-4">
  <h2 className="font-semibold">Bukti sumber</h2>
  <p className="text-sm">{evidence.source} · {qrLabels[evidence.sourceStatus]??evidence.sourceStatus}</p>
  <dl className="grid grid-cols-2 gap-2 text-sm tabular-nums sm:grid-cols-3">
   <div><dt>Dijangka</dt><dd className="font-semibold">{money(evidence.expected,evidence.unit)}</dd></div>
   <div><dt>{kind==='QR'?'Amaun menurut penyedia':'Sebenar'}</dt><dd className="font-semibold">{money(evidence.actual,evidence.unit)}</dd></div>
   <div><dt>Perbezaan</dt><dd className="font-semibold">{money(evidence.difference,evidence.unit)}</dd></div>
  </dl>
  <dl className="grid gap-2 text-sm sm:grid-cols-2">
   <div><dt className="text-muted-foreground">Rujukan asal</dt><dd className="break-all" data-rkj-i18n-skip>{evidence.reference??'Belum tersedia'}{evidence.item?` · ${evidence.item}`:''}</dd></div>
   {kind==='QR'&&<><div><dt className="text-muted-foreground">Rujukan penyedia</dt><dd className="break-all" data-rkj-i18n-skip>{evidence.providerReference??'Belum tersedia'}</dd></div>
    <div><dt className="text-muted-foreground">Transaksi POS</dt><dd>{evidence.transactionNumber??'Belum dipadankan'}</dd></div>
    <div><dt className="text-muted-foreground">Masa bukti penyedia</dt><dd>{time(evidence.providerAt)}</dd></div></>}
   <div><dt className="text-muted-foreground">Kemas kini sumber</dt><dd>{time(evidence.updatedAt)}</dd></div>
  </dl>
  {kind==='QR'&&!['VERIFIED','REVERSED'].includes(evidence.sourceStatus)&&<p className="text-sm text-amber-800 dark:text-amber-200">Semak ID pesanan, amaun, rujukan penyedia dan padanan transaksi asal melalui aliran semakan QR.</p>}
  <div className="flex flex-wrap items-center gap-3">
   <Link className="inline-flex min-h-10 items-center underline underline-offset-4" href={kind==='STOCK'?'/inventory':`/reports?branch_id=${branch}&tab=actions`}>Buka modul rekod asal</Link>
   {evidence.transactionId&&<>
    <Button type="button" variant="outline" onClick={()=>setReceipt(true)}>Buka resit asal</Button>
    {receipt&&<ReceiptDialog transactionId={evidence.transactionId} filters={{from:day,to:day,branchId:branch,amId:'',staffId:'',shiftId:'',data:'operational'}} close={()=>setReceipt(false)}/>}
   </>}
  </div>
 </div>;
}

export function OperationsCases({caseId,branch,initialKind='QR',initialRef=''}:{caseId?:string;branch?:string;initialKind?:Kind;initialRef?:string}) {
 const router=useRouter();
 const [records,setRecords]=useState<Case[]|null>(null);
 const [people,setPeople]=useState<Person[]>([]);
 const [sources,setSources]=useState<Source[]|null>(null);
 const [selected,setSelected]=useState<Source|null>(null);
 const [kind,setKind]=useState<Kind>(initialKind);
 const [reference,setReference]=useState(initialRef);
 const [action,setAction]=useState<{value:Action;event:string}|null>(null);
 const [recipient,setRecipient]=useState('');
 const [due,setDue]=useState('');
 const [note,setNote]=useState('');
 const [busy,setBusy]=useState(false);
 const [error,setError]=useState('');
 const [next,setNext]=useState<string|null>(null);
 const active=caseId?records?.[0]:undefined;
 const refresh=useCallback(async(before?:string)=>{
  try {
   const params={...(caseId?{case:caseId}:{}),...(branch?{branch}:{}),...(before?{before}:{})};
   const result=await load<{cases:Case[];recipients:Person[]}>(params);
   setRecords(old=>before?[...(old??[]),...result.cases]:result.cases);
   setPeople(result.recipients);
   setNext(result.cases.length===50?result.cases.at(-1)?.updatedAt??null:null);
  } catch(e) {setError((e as Error).message);setRecords([]);}
 },[caseId,branch]);
 useEffect(()=>{const timer=setTimeout(()=>void refresh(),0);return()=>clearTimeout(timer);},[refresh]);

 async function find(event:FormEvent) {
  event.preventDefault();setBusy(true);setError('');setSelected(null);
  try {
   const result=await load<{sources:Source[]}>({kind,ref:reference.trim(),...(branch?{branch}:{})});
   setSources(result.sources);
  } catch(e) {setSources([]);setError((e as Error).message);}
  finally {setBusy(false);}
 }
 async function submit(event:FormEvent) {
  event.preventDefault();setBusy(true);setError('');
  try {
   if (selected) {
    const date=due?parseMytLocalDateTime(due):null;
    if (due&&!date) throw new Error('Tarikh akhir MYT tidak sah');
    const result=await load<{id:string}>({}, {action:'OPEN',kind,source:selected.sourceId,due:date?.toISOString(),note});
    router.push(`/approvals?case=${result.id}`);
   } else if (active&&action) {
    await load({}, {case:active.id,event:action.event,revision:active.revision,action:action.value,note,
     ...(['REQUEST_INFO','ESCALATE'].includes(action.value)?{recipient}:{})});
    setNote('');setAction(null);setRecipient('');await refresh();
   }
  } catch(e) {setError((e as Error).message);if(caseId) await refresh();}
  finally {setBusy(false);}
 }
 const actionOptions:Action[]=active&&!['NO_LOSS','CONFIRMED_LOSS'].includes(active.status)
  ? active.replyMine?['REPLY']:active.mine
   ? active.status==='WAITING_EVIDENCE'?['ESCALATE']:['REVIEW','REQUEST_INFO','ESCALATE',
    ...(active.canClose&&active.status==='INVESTIGATING'?['NO_LOSS' as const]:[]),
    ...(active.canConfirmLoss&&active.status==='INVESTIGATING'&&active.evidence?.decisionReady&&(active.evidence.difference??0)<0
     ?['CONFIRMED_LOSS' as const]:[])]
   :[]:[];
 const choices=active&&action?.value==='REQUEST_INFO'&&!active.openedByMe&&!people.some(p=>p.id===active.openedBy)
  ?[...people,{id:active.openedBy,full_name:active.openedByName}]:people;
 return <main className="mx-auto w-full max-w-5xl space-y-4 p-3 sm:p-5">
  <header className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-stone-900 p-4 text-amber-100">
   <h1 className="text-xl font-semibold">{caseId?'Butiran kes perbezaan':'Kes perbezaan'}</h1>
   <div className="flex flex-wrap gap-3 text-sm"><Link className="underline" href="/approvals">Kelulusan</Link>{caseId&&<Link className="underline" href="/approvals?view=cases">Semua kes</Link>}</div>
  </header>
  {error&&<p role="alert" className="rounded border border-red-500 p-3 text-sm">{error}</p>}
  {records===null&&<p role="status">Memuatkan rekod…</p>}
  {!caseId&&<>
   <section className="space-y-3 rounded-lg border bg-card p-4">
    <h2 className="font-semibold">Cari rekod sumber</h2>
    <form onSubmit={find} className="flex flex-wrap items-end gap-2">
     <label className="grid gap-1 text-sm">Jenis<select className={field} value={kind} onChange={event=>{setKind(event.target.value as Kind);setSources(null);setSelected(null);}}>
      {Object.entries(kinds).map(([id,label])=><option key={id} value={id}>{label}</option>)}</select></label>
     <label className="grid min-w-0 grow gap-1 text-sm">Nombor rekod atau ID<Input value={reference} onChange={event=>setReference(event.target.value)} required maxLength={120}/></label>
     <Button disabled={busy}>Cari</Button>
    </form>
    {sources?.length===0&&<p className="text-sm">Tiada rekod sepadan dalam skop anda.</p>}
    {sources?.map(source=><Button key={source.sourceId} className="mr-2 max-w-full whitespace-normal" variant="outline" onClick={()=>{setSelected(source);setNote('');}}>
     {source.branchName} · {source.reference??source.sourceId}{source.item?` · ${source.item}`:''}
    </Button>)}
    {selected&&<>
     <EvidenceCard kind={kind} evidence={selected} branch={selected.branchId}/>
     <form onSubmit={submit} className="grid gap-2">
      <label className="grid gap-1 text-sm">Tarikh akhir MYT (pilihan)<Input type="datetime-local" value={due} onChange={event=>setDue(event.target.value)}/></label>
      <label className="grid gap-1 text-sm">Sebab buka kes<Textarea required maxLength={1000} value={note} onChange={event=>setNote(event.target.value)}/></label>
      <Button disabled={busy||!note.trim()}>Buka atau lihat kes sedia ada</Button>
     </form>
    </>}
   </section>
   <section className="space-y-2 rounded-lg border bg-card p-4">
    <h2 className="font-semibold">Senarai kes dalam skop</h2>
    {records?.length===0&&<p className="text-sm">Tiada kes dalam paparan ini.</p>}
    {records?.map(record=><Link key={record.id} href={`/approvals?case=${record.id}`} className="block rounded border p-3 hover:bg-muted">
     <strong>{record.branchName} · {kinds[record.kind]}</strong>
     <p className="text-sm">{labels[record.status]} · {record.requestedFrom??record.owner} · {record.evidence?.reference??'Rujukan belum tersedia'}</p>
    </Link>)}
    {next&&<Button type="button" variant="outline" onClick={()=>void refresh(next)}>Lihat seterusnya</Button>}
   </section>
  </>}
  {active&&<>
   <section className="rounded-lg border bg-amber-50 p-4 text-sm text-stone-900">
    <h2 className="text-lg font-semibold">{active.branchName} · {kinds[active.kind]}</h2>
    <p>{labels[active.status]} · Pemilik semakan <span data-rkj-i18n-skip>{active.owner}</span></p>
    <p>{active.requestedFrom?`Tindakan seterusnya · Bukti daripada ${active.requestedFrom}`:
     active.status==='DETECTED'?'Tindakan seterusnya · Mulakan siasatan':
     active.status==='INVESTIGATING'?'Tindakan seterusnya · Semak bukti dan rekod keputusan':'Keputusan telah direkodkan'}</p>
    <p>Tarikh akhir {time(active.dueAt)} · Kemas kini {time(active.updatedAt)}</p>
   </section>
   {active.evidence?<EvidenceCard kind={active.kind} evidence={active.evidence} branch={active.branchId}/>:<p>Bukti sumber belum tersedia dalam skop kes.</p>}
   {actionOptions.length>0&&<section className="space-y-3 rounded-lg border bg-card p-4">
    <h2 className="font-semibold">Tindakan kes</h2>
    <div className="flex flex-wrap gap-2">{actionOptions.map(value=><Button type="button" variant="outline" key={value} onClick={()=>{setAction({value,event:crypto.randomUUID()});setRecipient('');setError('');}}>{actionLabels[value]}</Button>)}</div>
    {action&&<form onSubmit={submit} className="grid gap-2">
     <p className="text-sm font-semibold">{actionLabels[action.value]}</p>
     {['REQUEST_INFO','ESCALATE'].includes(action.value)&&<label className="grid gap-1 text-sm">Penerima<select required className={field} value={recipient} onChange={event=>setRecipient(event.target.value)}>
      <option value="">Pilih penerima</option>{choices.map(person=><option key={person.id} value={person.id}>{person.full_name}</option>)}
     </select></label>}
     <label className="grid gap-1 text-sm">Sebab dan rujukan bukti<Textarea required maxLength={1000} value={note} onChange={event=>setNote(event.target.value)}/></label>
     <Button disabled={busy||!note.trim()}>Rekod tindakan</Button>
    </form>}
   </section>}
   <section className="space-y-2 rounded-lg border bg-card p-4">
    <h2 className="font-semibold">Jejak keputusan</h2>
    {active.events.map(event=><article key={event.id} className="border-b py-2 text-sm">
     <p className="font-semibold">{event.action==='OPEN'?'Kes dibuka':actionLabels[event.action]} · <span data-rkj-i18n-skip>{event.actor}{event.recipient?` → ${event.recipient}`:''}</span></p>
     <p>{event.beforeStatus?`${labels[event.beforeStatus]} → `:''}{labels[event.afterStatus]} · {time(event.at)}</p>
     <p data-rkj-i18n-skip className="break-words">{event.note}</p>
     {event.evidence&&<p>Bukti ketika tindakan · {event.evidence.reference??event.evidence.source} · {money(event.evidence.difference,event.evidence.unit)}</p>}
    </article>)}
   </section>
  </>}
 </main>;
}

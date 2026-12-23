"use client";

import { MYT_ZONE } from '@/lib/myt';
import Link from 'next/link';
import { useCallback, useEffect, useState } from "react";
import {
  AlertTriangle,
  CheckCircle,
  CheckSquare,
  Clock,
  FileCheck2,
  RefreshCw,
  ShieldAlert,
  TimerReset,
  XCircle,
} from "lucide-react";
import { toast } from "sonner";
import {
  approveRequest,
  fetchApprovals,
  rejectRequest,
  reviewApproval,
} from "@/lib/approvals/api";
import type { ApprovalRequest, ApprovalReviewAction } from "@/lib/approvals/types";
import {
  deriveApprovalGovernance,
  summarizeApprovalGovernance,
  type GovernanceTone,
} from "@/lib/workflow/exception-governance";
import {
  APPROVAL_ENTITY_LABELS,
  APPROVAL_STATUS_LABELS,
  labelFor,
} from "@/lib/ui/labels";
import { useLanguage } from "@/components/i18n/language-provider";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
  EmptyState,
  KpiCard,
  KpiGrid,
  ModuleHeader,
  ModuleLayout,
  ModuleLoading,
  RecordRow,
  SectionCard,
  moduleTabsListClass,
  moduleTabsTriggerClass,
} from "@/components/shared/module-ui";
import { translateLegacyUiText } from "@/lib/i18n/legacy-ui-text";
import { cn } from "@/lib/utils";

const GOVERNANCE_TONE_CLASS: Record<GovernanceTone, string> = {
  default: "border-stone-200 bg-stone-50 text-stone-950",
  success: "border-emerald-200 bg-emerald-50 text-emerald-950",
  warning: "border-amber-300 bg-amber-50 text-amber-950",
  danger: "border-red-200 bg-red-50 text-red-950",
  info: "border-sky-200 bg-sky-50 text-sky-950",
};

const SECTION_ACCENT: Record<GovernanceTone, string> = {
  default: "border-l-stone-300",
  success: "border-l-emerald-400",
  warning: "border-l-amber-400",
  danger: "border-l-red-400",
  info: "border-l-sky-400",
};
const reviewLabel: Record<ApprovalReviewAction,string> = {
 REVIEW:'Dalam siasatan',REQUEST_INFO:'Maklumat diminta',REPLY:'Maklumat diterima',ESCALATE:'Dieskalasikan',
};

function ReviewTrail({request}: {request:ApprovalRequest}) {
 if (!request.review?.length) return null;
 return <details className="rounded-lg border p-3 text-sm" open={request.status==='PENDING'}>
  <summary className="cursor-pointer font-semibold">Jejak semakan · {reviewLabel[request.review[0].action]}</summary>
  <ol className="mt-2 divide-y">{request.review.map(event=><li key={event.id} className="py-2">
   <p className="font-medium">{reviewLabel[event.action]} · <span data-rkj-i18n-skip>{event.actor_name}</span></p>
   {event.recipient_name&&<p className="text-xs">Kepada <span data-rkj-i18n-skip>{event.recipient_name}</span></p>}
   <p data-rkj-i18n-skip className="break-words">{event.note}</p><time className="text-xs text-muted-foreground" dateTime={event.created_at}>{formatRequestDate(event.created_at)} MYT</time>
  </li>)}</ol>
 </details>;
}

function formatRequestDate(value: string) {
  return new Date(value).toLocaleString("ms-MY", {
 timeZone: MYT_ZONE,
    dateStyle: "medium",
    timeStyle: "short",
  });
}

export function ApprovalsDashboard({branch,area,requestId,initialView,returnTo}: {branch?:string;area?:string;requestId?:string;initialView?:string;returnTo?:string|null} = {}) {
  const [pending, setPending] = useState<ApprovalRequest[]>([]);
  const [resolved, setResolved] = useState<ApprovalRequest[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [rejectId, setRejectId] = useState<string | null>(null);
  const [rejectReason, setRejectReason] = useState("");
  const [tab, setTab] = useState(initialView==='risk'?'risk':'mine');
  const [filters,setFilters]=useState({area:area??'',branch:branch??'',type:'',from:'',to:''});
  const [recipients,setRecipients]=useState<{id:string;full_name:string}[]>([]);
  const [followUp,setFollowUp]=useState<{id:string;eventId:string;action:ApprovalReviewAction;note:string;recipient:string}|null>(null);
  const [decision, setDecision] = useState<string | null>(null);
  const { locale } = useLanguage();
  const ui = useCallback(
    (text: string) => translateLegacyUiText(text, locale),
    [locale],
  );
  const all = [...pending,...resolved];
  const scoped = (row:ApprovalRequest) => (!filters.area||row.branch?.region?.name===filters.area)
   && (!filters.branch||row.branch_id===filters.branch)
   && (!filters.type||row.entity_type===filters.type)
   && (!filters.from||Date.parse(row.created_at)>=Date.parse(`${filters.from}T00:00:00+08:00`))
   && (!filters.to||Date.parse(row.created_at)<=Date.parse(`${filters.to}T23:59:59.999+08:00`));
  const mine = pending.filter(row=>row.mine&&scoped(row));
  const others = pending.filter(row=>!row.mine&&scoped(row));
  const risk = pending.filter(row=>scoped(row)&&row.evidence?.some(item=>item.expected!==item.actual));
  const visible = (tab==="mine" ? mine : tab==="risk" ? risk : others).slice().sort((a,b)=>{
    const weight = (row: ApprovalRequest) => Number(Boolean(row.evidence?.some(item=>item.expected!==item.actual)))*2+Number(deriveApprovalGovernance(row).overdue);
    return weight(b)-weight(a) || a.created_at.localeCompare(b.created_at);
  });
  const summary = summarizeApprovalGovernance(mine);

  const loadData = useCallback(async (showInitialLoading = false) => {
    if (showInitialLoading) setLoading(true);
    else setRefreshing(true);
    setLoadError(null);
    const [pendingResult, approvedResult, rejectedResult] =
      await Promise.allSettled([
        fetchApprovals("PENDING",branch,requestId,area),
        fetchApprovals("APPROVED",branch,requestId,area),
        fetchApprovals("REJECTED",branch,requestId,area),
      ]);
    if (pendingResult.status === "fulfilled") {
      setPending(pendingResult.value.approvals);
      setRecipients(pendingResult.value.recipients??[]);
    } else {
      setPending([]);
      setLoadError(
        pendingResult.reason instanceof Error
          ? pendingResult.reason.message
          : ui("Gagal memuatkan kelulusan"),
      );
    }
    const approved =
      approvedResult.status === "fulfilled"
        ? approvedResult.value.approvals
        : [];
    const rejected =
      rejectedResult.status === "fulfilled"
        ? rejectedResult.value.approvals
        : [];
    if (requestId && showInitialLoading) {
      setTab(pendingResult.status==='fulfilled'&&pendingResult.value.approvals.length
       ? (pendingResult.value.approvals[0].mine?'mine':'others') : 'history');
    }
    setResolved(
      [...approved, ...rejected]
        .sort(
          (a, b) =>
            new Date(b.created_at).getTime() - new Date(a.created_at).getTime(),
        )
        .slice(0, 30),
    );
    if (
      approvedResult.status === "rejected" ||
      rejectedResult.status === "rejected"
    ) {
      toast.error(
        ui("Sejarah kelulusan tidak dapat dimuatkan sepenuhnya."),
      );
    }
    setLoading(false);
    setRefreshing(false);
  }, [ui,branch,area,requestId]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void loadData(true);
    }, 0);
    return () => window.clearTimeout(timer);
  }, [loadData]);

  useEffect(() => {
    const refreshWhenVisible = () => {
      if (document.visibilityState === "visible") void loadData();
    };
    const interval = window.setInterval(refreshWhenVisible, 30_000);
    document.addEventListener("visibilitychange", refreshWhenVisible);
    return () => {
      window.clearInterval(interval);
      document.removeEventListener("visibilitychange", refreshWhenVisible);
    };
  }, [loadData]);

  async function handleApprove(id: string) {
    if (decision) return;
    setDecision(id);
    try {
      await approveRequest(id);
      toast.success(ui("Diluluskan"));
      await loadData();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : ui("Gagal meluluskan"));
      await loadData();
    } finally {setDecision(null);}
  }

  async function handleReject(id: string) {
    if (decision || !rejectReason.trim()) return;
    setDecision(id);
    try {
      await rejectRequest(id, rejectReason || undefined);
      toast.success(ui("Ditolak"));
      setRejectId(null);
      setRejectReason("");
      await loadData();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : ui("Gagal menolak"));
      await loadData();
    } finally {setDecision(null);}
  }

  async function submitFollowUp() {
    if (!followUp || decision || !followUp.note.trim() || (followUp.action==='ESCALATE'&&!followUp.recipient)) return;
    setDecision(followUp.id);
    try {
      await reviewApproval(followUp.id,followUp.eventId,followUp.action,followUp.note,followUp.recipient);
      setFollowUp(null);
      if (followUp.action!=='REVIEW') setTab('others');
      toast.success(reviewLabel[followUp.action]);
      await loadData();
    } catch (err) {
      toast.error(err instanceof Error? err.message : 'Tindakan gagal direkodkan');
      await loadData();
    } finally {setDecision(null);}
  }

  const beginFollowUp=(id:string,action:ApprovalReviewAction)=>setFollowUp({id,action,eventId:crypto.randomUUID(),note:'',recipient:''});

  return (
    <ModuleLayout>
      <ModuleHeader
        title={ui("Kelulusan")}
        description={ui(
          "Semak permintaan mengikut SLA, bukti wajib dan pemilik tugas supaya operasi tidak tersekat.",
        )}
        icon={CheckSquare}
        actions={<div className="flex flex-wrap items-center gap-2">
          {returnTo && <Link href={returnTo} className="inline-flex min-h-10 items-center rounded-md border px-3 text-sm font-medium">Pusat Kawalan</Link>}
          <Button
            type="button"
            variant="outline"
            onClick={() => void loadData()}
            disabled={loading || refreshing}
          >
            <RefreshCw
              className={cn("mr-2 h-4 w-4", refreshing && "animate-spin")}
              aria-hidden="true"
            />
            {ui("Segar Semula")}
          </Button>
        </div>}
        badges={
          loadError ? (
            <Badge variant="destructive">{ui("Data tidak lengkap")}</Badge>
          ) : loading ? null : pending.length > 0 ? (
            <Badge variant="destructive">
              {pending.length} {ui("menunggu tindakan")}
            </Badge>
          ) : (
            <Badge variant="outline">{ui("Semua selesai")}</Badge>
          )
        }
      />
      {(branch || requestId) && <p className="text-sm text-muted-foreground">
        {requestId ? 'Paparan permintaan dipilih.' : 'Paparan cawangan dipilih.'}{' '}
        <Link className="font-medium underline" href={returnTo?`/approvals?${new URLSearchParams({return_to:returnTo})}`:'/approvals'}>Lihat semua kelulusan</Link>
      </p>}

      {loading ? (
        <ModuleLoading rows={1} />
      ) : (
        <Tabs value={tab} onValueChange={setTab} className="space-y-4">
          {loadError && (
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-red-200 bg-red-50 p-4 text-sm text-red-950">
              <span>{ui("Gagal memuatkan kelulusan")}: {loadError}</span>
              <Button onClick={() => void loadData()}>{ui("Cuba lagi")}</Button>
            </div>
          )}
          {!loadError && <KpiGrid cols={4}>
            <KpiCard
              title={ui("Menunggu")}
              value={summary.total}
              description={ui("Permintaan belum diputuskan")}
              icon={Clock}
              variant={summary.total > 0 ? "warning" : "success"}
            />
            <KpiCard
              title={ui("Lebih SLA")}
              value={summary.overdue}
              description={ui("Perlu tindakan segera")}
              icon={ShieldAlert}
              variant={summary.overdue > 0 ? "danger" : "success"}
            />
            <KpiCard
              title={ui("Hampir SLA")}
              value={summary.dueSoon}
              description={ui("Jangan biar jadi lewat")}
              icon={TimerReset}
              variant={summary.dueSoon > 0 ? "warning" : "success"}
            />
            <KpiCard
              title={ui("Risiko Stok/Tunai")}
              value={summary.stock + summary.cashRisk}
              description={ui("Semak bukti sebelum lulus")}
              icon={AlertTriangle}
              variant={
                summary.stock + summary.cashRisk > 0 ? "danger" : "success"
              }
            />
          </KpiGrid>}

          {!requestId && <div className="my-3 grid grid-cols-2 gap-2 rounded-xl border bg-card p-3 lg:grid-cols-5">
            <label className="grid gap-1 text-xs">Kawasan<select className="min-h-10 min-w-0 rounded border bg-background px-1.5" value={filters.area} onChange={e=>setFilters({...filters,area:e.target.value,branch:''})}><option value="">Semua dalam senarai</option>{[...new Set(all.flatMap(r=>r.branch?.region?.name?[r.branch.region.name]:[]))].sort().map(value=><option key={value}>{value}</option>)}</select></label>
            <label className="grid gap-1 text-xs">Cawangan<select className="min-h-10 min-w-0 rounded border bg-background px-1.5" value={filters.branch} onChange={e=>setFilters({...filters,branch:e.target.value})}><option value="">Semua dalam senarai</option>{[...new Map(all.filter(r=>r.branch_id&&r.branch&&(!filters.area||r.branch.region?.name===filters.area)).map(r=>[r.branch_id!,r.branch!.branch_name]))].map(([id,name])=><option value={id} key={id}>{name}</option>)}</select></label>
            <label className="grid gap-1 text-xs">Jenis permohonan<select className="min-h-10 min-w-0 rounded border bg-background px-1.5" value={filters.type} onChange={e=>setFilters({...filters,type:e.target.value})}><option value="">Semua jenis</option>{[...new Set(all.map(r=>r.entity_type))].sort().map(value=><option value={value} key={value}>{labelFor(APPROVAL_ENTITY_LABELS,value,value)}</option>)}</select></label>
            <label className="grid min-w-0 gap-1 text-xs">Dari (MYT)<input type="date" className="min-h-10 min-w-0 rounded border bg-background px-1.5" value={filters.from} onChange={e=>setFilters({...filters,from:e.target.value})}/></label>
            <label className="grid min-w-0 gap-1 text-xs">Hingga (MYT)<input type="date" className="min-h-10 min-w-0 rounded border bg-background px-1.5" value={filters.to} onChange={e=>setFilters({...filters,to:e.target.value})}/></label>
          </div>}
          <TabsList className={moduleTabsListClass}>
            <TabsTrigger value="mine" className={moduleTabsTriggerClass}>
              <Clock className="h-4 w-4" />
              Perlu tindakan saya{!loadError && ` (${mine.length})`}
            </TabsTrigger>
            <TabsTrigger value="others" className={moduleTabsTriggerClass}>Menunggu pihak lain ({others.length})</TabsTrigger>
            <TabsTrigger value="risk" className={moduleTabsTriggerClass}>Kes berisiko ({risk.length})</TabsTrigger>
            <TabsTrigger value="history" className={moduleTabsTriggerClass}>
              <CheckCircle className="h-4 w-4" /> {ui("Sejarah")}
            </TabsTrigger>
          </TabsList>

          {tab!=="history"&&<TabsContent value={tab} className="mt-2 space-y-3">
            {visible.length === 0 && !loadError ? (
              <EmptyState
                icon={CheckCircle}
                title={ui("Tiada rekod dalam paparan ini")}
                description={ui(
                  "Semua permintaan telah diproses. Rekod baharu akan muncul di sini.",
                )}
              />
            ) : (
              visible.map((req) => {
                const governance = deriveApprovalGovernance(req);
                return (
                  <SectionCard
                    key={req.id}
                    className={cn(
                      "border-l-4",
                      SECTION_ACCENT[governance.tone],
                    )}
                  >
                    <div className="space-y-4">
                      <div className="flex flex-wrap items-start justify-between gap-3">
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-2">
                            <p data-rkj-i18n-skip className="font-semibold">{req.title}</p>
                            <Badge
                              variant="outline"
                              className={cn(
                                "text-[11px]",
                                GOVERNANCE_TONE_CLASS[governance.tone],
                              )}
                            >
                              {ui(governance.category)}
                            </Badge>
                          </div>
                          <p className="mt-1 text-xs text-muted-foreground">
                            {ui(
                              labelFor(
                                APPROVAL_ENTITY_LABELS,
                                req.entity_type,
                                req.entity_type,
                              ),
                            )}
                            {req.branch && ` - ${req.branch.branch_name}`}
                            {req.requester && ` - ${req.requester.full_name}`}
                          </p>
                          {req.description && (
                            <p data-rkj-i18n-skip className="mt-2 text-sm text-muted-foreground">
                              {req.description}
                            </p>
                          )}
                          <p className="mt-1 text-xs text-muted-foreground">
                            Kemas kini {formatRequestDate(req.updated_at ?? req.created_at)} MYT
                          </p>
                        </div>
                        <div className="flex flex-wrap gap-2">
                          <Badge variant="secondary">
                            {ui(labelFor(APPROVAL_STATUS_LABELS, req.status))}
                          </Badge>
                          <Badge
                            variant="outline"
                            className={cn(
                              "bg-white text-[11px]",
                              governance.overdue &&
                                "border-red-300 text-red-700",
                              governance.dueSoon &&
                                !governance.overdue &&
                                "border-amber-300 text-amber-700",
                            )}
                          >
                            {ui("Umur")}: {ui(governance.ageLabel)}
                          </Badge>
                        </div>
                      </div>

                      <div className="grid gap-3 md:grid-cols-3">
                        <div className="rounded-lg border bg-stone-50 p-3">
                          <p className="text-xs font-semibold text-muted-foreground">
                            {ui("Pemilik tindakan")}
                          </p>
                          <p className="mt-1 text-sm font-semibold">
                            {req.review?.[0]?.action==='REQUEST_INFO' ? req.review[0].recipient_name ?? 'Pemohon'
                             : req.assignee?.full_name ?? (req.review?.[0]?.action==='ESCALATE' ? req.review[0].recipient_name : null) ?? ui(governance.owner)}
                          </p>
                        </div>
                        <div className="rounded-lg border bg-stone-50 p-3">
                          <p className="text-xs font-semibold text-muted-foreground">
                            {ui("SLA")}
                          </p>
                          <p className="mt-1 text-sm font-semibold">
                            {ui(governance.slaLabel)}
                          </p>
                        </div>
                        <div className="rounded-lg border bg-stone-50 p-3">
                          <p className="text-xs font-semibold text-muted-foreground">
                            {ui("Eskalasi")}
                          </p>
                          <p className="mt-1 text-xs leading-relaxed">
                            {ui(governance.escalation)}
                          </p>
                        </div>
                      </div>

                      <div className="rounded-lg border border-dashed bg-white p-3">
                        <p className="flex items-center gap-2 text-xs font-semibold">
                          <FileCheck2 className="h-4 w-4 text-emerald-700" />
                          {ui("Bukti wajib sebelum keputusan")}
                        </p>
                        <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
                          {ui(governance.evidence)}
                        </p>
                        {req.evidence?.length ? <dl className="mt-2 divide-y">
                          {req.evidence.map((item,index)=><div key={index} className="py-2 text-sm"><dt className="font-medium">{item.label}</dt>
                            <dd className="tabular-nums">Dijangka {item.expected} · Sebenar {item.actual} · Beza {Number((item.actual-item.expected).toFixed(4))} {item.unit}</dd></div>)}
                        </dl> : <p className="mt-2 text-xs text-muted-foreground">Bukti angka belum tersedia dalam paparan ini.</p>}
                      </div>

                      <ReviewTrail request={req} />
                      {['CASH_RECONCILIATION','STOCK_TRANSFER'].includes(req.entity_type)&&Boolean(req.evidence?.length)&&
                       <Link className="inline-flex min-h-10 items-center text-sm underline underline-offset-4"
                        href={`/approvals?${new URLSearchParams({view:'cases',kind:req.entity_type==='CASH_RECONCILIATION'?'CASH':'STOCK',ref:req.entity_id})}`}>Semak bukti atau buka kes perbezaan</Link>}
                      {(req.mine||req.canReply)&&<div className="flex flex-wrap gap-2">
                       {req.mine&&<>
                        <Button variant="outline" onClick={()=>beginFollowUp(req.id,'REVIEW')}>Hantar untuk semakan</Button>
                        <Button variant="outline" onClick={()=>beginFollowUp(req.id,'REQUEST_INFO')}>Minta maklumat lanjut</Button>
                        {recipients.length>0&&<Button variant="outline" onClick={()=>beginFollowUp(req.id,'ESCALATE')}>Eskalasi</Button>}
                       </>}
                       {req.canReply&&<Button variant="outline" onClick={()=>beginFollowUp(req.id,'REPLY')}>Balas permintaan maklumat</Button>}
                      </div>}
                      {followUp?.id===req.id&&<form className="grid gap-2 rounded-lg border border-amber-400 p-3" onSubmit={e=>{e.preventDefault();void submitFollowUp();}}>
                       <p className="text-sm">{followUp.action==='REQUEST_INFO'?`Permohonan ditahan sementara menunggu jawapan daripada ${req.requester?.full_name??'pemohon'}.`:
                        followUp.action==='ESCALATE'?'Tindakan seterusnya diserahkan kepada penerima yang dipilih.':
                        followUp.action==='REPLY'?'Maklumat dihantar kepada penyemak.':'Permohonan direkodkan dalam siasatan di bawah pemilik semakan.'}</p>
                       {followUp.action==='ESCALATE'&&<label className="grid gap-1 text-sm">Penerima<select required className="min-h-10 rounded border bg-background" value={followUp.recipient} onChange={e=>setFollowUp({...followUp,recipient:e.target.value})}><option value="">Pilih penerima</option>{recipients.map(person=><option key={person.id} value={person.id}>{person.full_name}</option>)}</select></label>}
                       <label className="grid gap-1 text-sm">Sebab atau maklumat<textarea required maxLength={1000} className="rounded border bg-background p-2" value={followUp.note} onChange={e=>setFollowUp({...followUp,note:e.target.value})}/></label>
                       <div className="flex gap-2"><Button disabled={Boolean(decision)}>Sahkan tindakan</Button><Button type="button" variant="ghost" onClick={()=>setFollowUp(null)}>Batal</Button></div>
                      </form>}
                      {req.mine && <div className="flex flex-wrap gap-2">
                        <Button
                          size="sm"
                          className="bg-green-600 hover:bg-green-700"
                          disabled={Boolean(decision)}
                          onClick={() => {if(window.confirm(`Luluskan “${req.title}” dan gunakan aliran keputusan asal untuk rekod ini?`)) void handleApprove(req.id);}}
                        >
                          <CheckCircle className="mr-1 h-4 w-4" /> {ui("Lulus")}
                        </Button>
                        {rejectId === req.id ? (
                          <>
                            <Input
                              className="h-8 w-56"
                              placeholder={ui("Sebab penolakan")}
                              value={rejectReason}
                              onChange={(e) => setRejectReason(e.target.value)}
                            />
                            <Button
                              size="sm"
                              variant="destructive"
                              disabled={Boolean(decision)||!rejectReason.trim()}
                              onClick={() => handleReject(req.id)}
                            >
                              {ui("Sahkan Tolak")}
                            </Button>
                            <Button
                              size="sm"
                              variant="ghost"
                              onClick={() => setRejectId(null)}
                            >
                              {ui("Batal")}
                            </Button>
                          </>
                        ) : (
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={() => setRejectId(req.id)}
                          >
                            <XCircle className="mr-1 h-4 w-4" /> {ui("Tolak")}
                          </Button>
                        )}
                      </div>}
                    </div>
                  </SectionCard>
                );
              })
            )}
          </TabsContent>}

          <TabsContent value="history" className="mt-2 space-y-2">
            {resolved.filter(scoped).length === 0 ? (
              <EmptyState
                icon={Clock}
                title={ui("Tiada sejarah")}
                description={ui(
                  "Kelulusan yang telah diproses akan dipaparkan di sini.",
                )}
              />
            ) : (
              resolved.filter(scoped).map((req) => {
                const governance = deriveApprovalGovernance(req);
                return (
                  <RecordRow key={req.id}>
                    <div className="min-w-0">
                      <p className="font-medium">{ui(req.title)}</p>
                      <p className="text-xs text-muted-foreground">
                        {ui(
                          labelFor(
                            APPROVAL_ENTITY_LABELS,
                            req.entity_type,
                            req.entity_type,
                          ),
                        )}{" "}
                        - {ui(governance.category)}
                      </p>
                      <ReviewTrail request={req} />
                    </div>
                    <div className="flex flex-wrap justify-end gap-2">
                      <Badge variant="outline">
                        {ui(labelFor(APPROVAL_STATUS_LABELS, req.status))}
                      </Badge>
                      <Badge variant="secondary" className="text-[11px]">
                        {formatRequestDate(req.created_at)}
                      </Badge>
                    </div>
                  </RecordRow>
                );
              })
            )}
          </TabsContent>
        </Tabs>
      )}
    </ModuleLayout>
  );
}

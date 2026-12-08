'use client';

import { useEffect, useState } from 'react';
import { Activity, BadgeCheck, CircleDollarSign, Inbox, MailCheck, RefreshCw, ShieldAlert } from 'lucide-react';
import { toast } from 'sonner';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { KpiCard, KpiGrid } from '@/components/shared/module-ui';
import { mytDateTime } from '@/lib/myt';

type Automation = {
 enabled: boolean;
 posting_enabled: boolean;
 stopped: boolean;
 last_success_at: string | null;
 scanned_through: string | null;
 next_scan: string | null;
 retry_after: string | null;
 scheduler_error: string | null;
 health: string;
};
type Breakdown = {
 branch_code: string; branch_name: string; business_date: string; shift_number: string; shift_status: string;
 quarantined: number; matched: number; recovered: number; outstanding_rm: number; recovered_rm: number;
};
type Evidence = {
 message_id: string; order_id: string; reference: string; merchant: string; amount_rm: number;
 paid_at: string; received_at: string; match_status: string; posting_error: string | null; posted_at: string | null;
 branch_name: string; branch_code: string; shift_number: string; shift_status: string;
};
type Dashboard = {
 quarantined: number; matched: number; recovered: number; unmatched: number; recovered_rm: number; outstanding_rm: number;
 branches: { code: string; name: string }[];
 breakdown: Breakdown[];
 evidence: Evidence[];
 history: { id: string; started_at: string; finished_at: string | null; status: string; messages: number; error_code: string | null }[];
 automation: Automation;
};

const ENDPOINT = '/api/finance/fiuu-gmail';
const money = new Intl.NumberFormat('ms-MY', { style: 'currency', currency: 'MYR' });
const selectStyle = 'h-9 rounded-md border bg-background px-2 text-sm';
const HEALTH: Record<string, string> = {
 HEALTHY: 'Beroperasi', SCANNING_HISTORY: 'Mengimbas sejarah', DISABLED: 'Dimatikan',
 SCHEDULER_OFFLINE: 'Penjadual tidak dapat dihubungi', STOPPED: 'Hentian kecemasan aktif', ERROR: 'Imbasan gagal',
};
const MATCH: Record<string, string> = {
 MATCHED: 'Sepadan', MERCHANT: 'Merchant berbeza', AMOUNT: 'Amaun berbeza', REFERENCE: 'Rujukan berbeza',
 TIME: 'Masa di luar julat', STATE: 'Keadaan bayaran perlu disemak', DUPLICATE: 'Kemungkinan pendua',
};

function time(value: string | null) {
 return value ? `${mytDateTime(value)} MYT` : '—';
}

export function FiuuGmailDashboard({ canManage, onPosted }: { canManage: boolean; onPosted: () => void }) {
 const [dashboard, setDashboard] = useState<Dashboard | null>(null);
 const [loading, setLoading] = useState(true);
 const [error, setError] = useState('');
 const [pending, setPending] = useState<string | null>(null);
 const [filters, setFilters] = useState({ branch: '', from: '', through: '', shift: '' });
 const [revision, setRevision] = useState(0);
 const { branch, from, through, shift } = filters;

 useEffect(() => {
  const abort = new AbortController();
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries({ branch, from, through, shift })) if (value) params.set(key, value);
  setLoading(true);
  setError('');
  fetch(`${ENDPOINT}?${params}`, { cache: 'no-store', signal: abort.signal })
   .then(async response => {
    if (!response.ok) throw new Error('Dashboard rekonsiliasi tidak tersedia.');
    return response.json() as Promise<Dashboard>;
   })
   .then(setDashboard)
   .catch(() => { if (!abort.signal.aborted) setError('Dashboard rekonsiliasi tidak tersedia.'); })
   .finally(() => { if (!abort.signal.aborted) setLoading(false); });
  return () => abort.abort();
 }, [branch, from, through, shift, revision]);

 async function act(action: string, messageId?: string) {
  if (action === 'enable_posting' && !window.confirm('Aktifkan pengeposan automatik untuk padanan Gmail yang layak?')) return;
  if (action === 'match' && !window.confirm('Pos padanan Gmail ini kepada jualan dan syif asal?')) return;
  setPending(messageId ?? action);
  try {
   const response = await fetch(ENDPOINT, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ action, messageId }),
   });
   const result = await response.json();
   if (!response.ok) throw new Error(result.status === 'SCAN_INCOMPLETE'
    ? 'Tunggu sehingga imbasan sejarah selesai.' : result.error ?? 'Tindakan gagal.');
   toast.success(action === 'scan' ? 'Imbasan penuh dijadualkan untuk kitaran seterusnya.'
    : action === 'match' ? 'Padanan dipos kepada syif asal.' : 'Tetapan automasi dikemas kini.');
   if (action === 'match') onPosted();
  } catch (failure) {
   toast.error(failure instanceof Error ? failure.message : 'Tindakan gagal.');
  } finally {
   setPending(null);
   setRevision(value => value + 1);
  }
 }

 if (!dashboard) return <Card><CardContent className="flex items-center justify-between gap-3 py-4 text-sm" aria-live="polite">
  <span>{error || 'Memuatkan rekonsiliasi Gmail…'}</span>
  {error && <Button variant="outline" onClick={() => setRevision(value => value + 1)}>Cuba lagi</Button>}
 </CardContent></Card>;

 const automation = dashboard.automation;
 return <section className="space-y-4" aria-label="Rekonsiliasi Gmail Fiuu VT">
  <Card className="overflow-hidden border-amber-200/75">
   <CardHeader className="gap-2 border-b bg-gradient-to-r from-amber-50 to-background py-4">
    <CardTitle className="flex flex-wrap items-center gap-2 text-lg">
     <Activity className="size-5 text-amber-700" /> Rekonsiliasi Gmail
     <Badge variant={automation.health === 'HEALTHY' ? 'secondary' : automation.stopped ? 'destructive' : 'outline'}>
      {HEALTH[automation.health] ?? automation.health}
     </Badge>
    </CardTitle>
    <p className="text-xs text-muted-foreground">{automation.posting_enabled ? 'Imbasan dan pengeposan automatik' : 'Imbasan Gmail dan semakan Finance HQ'} · Settlement bank disemak dalam rekod bank.</p>
   </CardHeader>
   <CardContent className="space-y-4 pt-4">
    <dl className="grid gap-3 text-sm sm:grid-cols-2 lg:grid-cols-4">
     <div><dt className="text-xs text-muted-foreground">Imbasan berjaya terakhir</dt><dd>{time(automation.last_success_at)}</dd></div>
     <div><dt className="text-xs text-muted-foreground">Imbasan seterusnya</dt><dd>{time(automation.next_scan)}</dd></div>
     <div><dt className="text-xs text-muted-foreground">Sejarah diimbas hingga</dt><dd>{time(automation.scanned_through)}</dd></div>
     <div><dt className="text-xs text-muted-foreground">Percubaan semula</dt><dd>{time(automation.retry_after)}</dd></div>
    </dl>
    {automation.scheduler_error && <p className="text-xs text-destructive">Penjadual · <span className="font-mono">{automation.scheduler_error}</span></p>}
    <div className="flex flex-wrap gap-2">
     <Button disabled={Boolean(pending) || automation.stopped} onClick={() => void act('scan')}><RefreshCw />Semak Semua Sekarang</Button>
     <Button variant="outline" disabled={loading} onClick={() => setRevision(value => value + 1)}>Muat semula</Button>
     {canManage && !automation.stopped && <>
      {!automation.enabled && <Button variant="outline" disabled={Boolean(pending)} onClick={() => void act('scan_only')}>Aktifkan imbasan automatik</Button>}
      {!automation.posting_enabled && <Button variant="outline" disabled={Boolean(pending)} onClick={() => void act('enable_posting')}>Aktifkan auto rekonsiliasi</Button>}
      {automation.enabled && <Button variant="outline" disabled={Boolean(pending)} onClick={() => void act('disable')}>Matikan automasi</Button>}
     </>}
     {!automation.stopped && <Button variant="destructive" disabled={pending === 'stop'} onClick={() => void act('stop')}><ShieldAlert />Henti Kecemasan</Button>}
     {canManage && automation.stopped && <Button variant="outline" disabled={Boolean(pending)} onClick={() => void act('reset_stop')}>Tetapkan semula hentian</Button>}
    </div>
   </CardContent>
  </Card>

  <div className="flex flex-wrap items-end gap-3" aria-label="Penapis rekonsiliasi">
   <label className="grid gap-1 text-xs font-medium">Cawangan
    <select className={`${selectStyle} max-w-full`} value={branch} onChange={event => setFilters({ ...filters, branch: event.target.value })}>
     <option value="">Semua cawangan</option>
     {dashboard.branches.map(item => <option key={item.code} value={item.code}>{item.code} · {item.name}</option>)}
    </select>
   </label>
   <label className="grid gap-1 text-xs font-medium">Dari<Input type="date" value={from} max={through || undefined} onChange={event => setFilters({ ...filters, from: event.target.value })} /></label>
   <label className="grid gap-1 text-xs font-medium">Hingga<Input type="date" value={through} min={from || undefined} onChange={event => setFilters({ ...filters, through: event.target.value })} /></label>
   <label className="grid gap-1 text-xs font-medium">Syif
    <select className={selectStyle} value={shift} onChange={event => setFilters({ ...filters, shift: event.target.value })}>
     <option value="">Semua syif</option><option value="OPEN">Terbuka</option><option value="CLOSED">Tertutup</option>
    </select>
   </label>
  </div>
  {error && <p role="alert" className="text-sm text-destructive">{error} Paparan di bawah menggunakan bacaan terakhir.</p>}
  <div aria-busy={loading} className="space-y-4">
   <KpiGrid cols={3}>
    <KpiCard title="Dalam kuarantin" value={dashboard.quarantined} icon={ShieldAlert} variant="warning" />
    <KpiCard title="Padanan Gmail" value={dashboard.matched} icon={MailCheck} />
    <KpiCard title="Sudah dipulihkan" value={dashboard.recovered} icon={BadgeCheck} variant="success" />
    <KpiCard title="Belum sepadan" value={dashboard.unmatched} icon={Inbox} />
    <KpiCard title="Nilai dipulihkan" value={money.format(dashboard.recovered_rm)} icon={CircleDollarSign} variant="success" />
    <KpiCard title="Nilai belum selesai" value={money.format(dashboard.outstanding_rm)} icon={CircleDollarSign} variant="warning" />
   </KpiGrid>

   <Card>
    <CardHeader><CardTitle>Bukti Gmail</CardTitle></CardHeader>
    <CardContent className="space-y-2 text-sm">
     {dashboard.evidence.length === 0 && <p className="text-muted-foreground">Tiada bukti Gmail dalam paparan ini.</p>}
     {dashboard.evidence.map(item => <details className="rounded-lg border p-3" key={item.message_id}>
      <summary className="cursor-pointer font-medium">
       {item.branch_code} · {money.format(item.amount_rm)} · {item.posted_at ? 'Dipulihkan' : MATCH[item.match_status] ?? item.match_status}
      </summary>
      <dl className="my-3 grid gap-2 break-all text-xs sm:grid-cols-2">
       <div><dt className="text-muted-foreground">Pesanan</dt><dd className="font-mono">{item.order_id}</dd></div>
       <div><dt className="text-muted-foreground">ID transaksi Fiuu</dt><dd className="font-mono">{item.reference}</dd></div>
       <div><dt className="text-muted-foreground">Merchant / cawangan</dt><dd>{item.merchant} / {item.branch_name}</dd></div>
       <div><dt className="text-muted-foreground">Syif asal</dt><dd>{item.shift_number} · {item.shift_status === 'CLOSED' ? 'Tertutup' : 'Terbuka'}</dd></div>
       <div><dt className="text-muted-foreground">Bayaran Fiuu</dt><dd>{time(item.paid_at)} · DuitNow QR Offline</dd></div>
       <div><dt className="text-muted-foreground">Diterima oleh Gmail</dt><dd>{time(item.received_at)}</dd></div>
       <div><dt className="text-muted-foreground">Pengesahan e-mel</dt><dd>DKIM, SPF dan DMARC lulus</dd></div>
       <div><dt className="text-muted-foreground">Settlement bank</dt><dd>Belum disahkan</dd></div>
       {item.posted_at && <div><dt className="text-muted-foreground">Dipulihkan</dt><dd>{time(item.posted_at)}</dd></div>}
       {item.posting_error && <div><dt className="text-muted-foreground">Ralat pengeposan</dt><dd>{item.posting_error}</dd></div>}
      </dl>
      {item.match_status === 'MATCHED' && !item.posted_at && <Button size="sm" variant="outline"
       disabled={Boolean(pending) || automation.stopped} onClick={() => void act('match', item.message_id)}>Padankan Secara Manual</Button>}
     </details>)}
    </CardContent>
   </Card>

   <Card>
    <CardHeader><CardTitle>Pecahan cawangan, tarikh dan syif</CardTitle></CardHeader>
    <CardContent className="overflow-auto">
     <table className="w-full min-w-[46rem] text-left text-xs">
      <thead><tr className="border-b text-muted-foreground"><th className="py-2">Cawangan</th><th>Tarikh MYT</th><th>Syif</th><th>Kuarantin</th><th>Padanan</th><th>Dipulihkan</th><th>Belum selesai</th></tr></thead>
      <tbody>{dashboard.breakdown.map(row => <tr className="border-b last:border-0" key={`${row.branch_code}/${row.business_date}/${row.shift_number}`}>
       <td className="py-2 pr-2">{row.branch_code} · {row.branch_name}</td><td>{row.business_date}</td>
       <td>{row.shift_number} · {row.shift_status === 'CLOSED' ? 'Tertutup' : 'Terbuka'}</td><td>{row.quarantined}</td>
       <td>{row.matched}</td><td>{row.recovered} · {money.format(row.recovered_rm)}</td><td>{money.format(row.outstanding_rm)}</td>
      </tr>)}</tbody>
     </table>
     {dashboard.breakdown.length === 0 && <p className="py-2 text-sm text-muted-foreground">Tiada transaksi untuk penapis ini.</p>}
     {dashboard.breakdown.length === 500 && <p className="py-2 text-xs text-muted-foreground">500 pecahan terkini. Gunakan penapis untuk paparan yang lebih khusus.</p>}
    </CardContent>
   </Card>

   <Card>
    <CardHeader><CardTitle>Sejarah imbasan dan ralat</CardTitle></CardHeader>
    <CardContent><ul className="divide-y text-xs">
     {dashboard.history.length === 0 && <li className="text-muted-foreground">Belum ada rekod imbasan.</li>}
     {dashboard.history.map(run => <li className="flex flex-wrap gap-x-4 gap-y-1 py-2" key={run.id}>
      <span>{time(run.started_at)}</span><Badge variant={run.error_code ? 'destructive' : 'outline'}>{run.status}</Badge>
      <span>{run.messages} e-mel diperiksa</span>{run.error_code && <span className="font-mono text-destructive">{run.error_code}</span>}
     </li>)}
    </ul></CardContent>
   </Card>
  </div>
 </section>;
}

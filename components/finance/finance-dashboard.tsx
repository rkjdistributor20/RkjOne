'use client';

import { FiuuVtEvidenceImport } from './fiuu-vt-import';

import { MYT_ZONE, mytDate, mytDateTime } from '@/lib/myt';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { toast } from 'sonner';
import {
 Banknote,
 Landmark,
 ClipboardList,
 BarChart3,
 Plus,
 QrCode,
 CheckCircle2,
 XCircle,
 AlertTriangle,
 ShieldAlert,
} from 'lucide-react';
import { fetchBranches } from '@/lib/pos/api';
import {
 fetchFinanceSummary,
 fetchCollections,
 fetchBranchSupplyRequests,
 fetchCollectionCashUsages,
 createCollection,
 markCollected,
 fetchBankIns,
 recordBankIn,
 fetchReconciliations,
 submitReconciliation,
 approveReconciliation,
 fetchDailyReports,
 generateDailyReport,
 fetchManualQrPayments,
 updateManualQrPayment,
 fetchFiuuVtReviews,
 resolveFiuuVtReview,
} from '@/lib/finance/api';
import type {
 BankInRecord,
 BranchSupplyRequest,
 CashReconciliation,
 CollectionCashUsage,
 CollectionType,
 DailyFinancialReport,
 FinanceCollection,
 FinanceSummary,
 FiuuVtProviderErrorReview,
 FiuuVtReviewResolutionOutcome,
 ManualQrPayment,
} from '@/lib/finance/types';
import { COLLECTION_TYPE_LABELS } from '@/lib/finance/types';
import { useAuthStore } from '@/stores/auth-store';
import { WorkflowSopPanel } from '@/components/dashboard/workflow-sop-panel';
import { getRoleWorkflow } from '@/lib/dashboard/role-workflows';
import { CashCollectionControl } from '@/components/finance/cash-collection-control';
import { FiuuPortalCaptureForm } from '@/components/finance/fiuu-portal-capture-form';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import {
 Select,
 SelectContent,
 SelectItem,
 SelectTrigger,
 SelectValue,
} from '@/components/ui/select';
import {
 ModuleLayout,
 ModuleHeader,
 ModuleLoading,
 KpiGrid,
 KpiCard,
 moduleTabsListClass,
 moduleTabsTriggerClass,
} from '@/components/shared/module-ui';
import { boundSelectValue } from '@/lib/ui/select-utils';

function fmt(n: number) {
 return `RM ${Number(n).toLocaleString('ms-MY', { minimumFractionDigits: 2 })}`;
}

type FinanceBranchOption = {
 id: string;
 branch_code: string;
 branch_name: string;
 area?: string | null;
 region_name?: string | null;
};

const NO_COLLECTION_VALUE = '__NO_COLLECTION__';
type FinanceTab = 'collections' | 'manualqr' | 'fiuuvt' | 'bankin' | 'recon' | 'reports';

function financeBranchLabel(branch: FinanceBranchOption) {
 return [branch.branch_code, branch.branch_name, branch.region_name ?? branch.area]
 .filter(Boolean)
 .join(' - ');
}

export function FinanceDashboard({ recoveryOrder }: { recoveryOrder?: string } = {}) {
 const profile = useAuthStore((s) => s.profile);
 const branchId = profile?.branch_id ?? '';
 const role = profile?.role ?? 'FINANCE';
 const canReviewFiuuVt = Boolean(
 profile && ['SUPER_ADMIN', 'ADMIN', 'FINANCE'].includes(role));
 const workflow = getRoleWorkflow({
 role,
 legalEntityCode: profile?.legal_entity?.code ?? null,
 dashboardLabel: role === 'AREA_MANAGER' ? 'Kewangan Kawasan AM' : undefined,
 });

 const [summary, setSummary] = useState<FinanceSummary | null>(null);
 const [collections, setCollections] = useState<FinanceCollection[]>([]);
 const [bankIns, setBankIns] = useState<BankInRecord[]>([]);
 const [cashUsages, setCashUsages] = useState<CollectionCashUsage[]>([]);
 const [supplyRequests, setSupplyRequests] = useState<BranchSupplyRequest[]>([]);
 const [reconciliations, setReconciliations] = useState<CashReconciliation[]>([]);
 const [reports, setReports] = useState<DailyFinancialReport[]>([]);
 const [manualQrPayments, setManualQrPayments] = useState<ManualQrPayment[]>([]);
 const [fiuuVtReviews, setFiuuVtReviews] = useState<FiuuVtProviderErrorReview[]>([]);
 const [fiuuVtOrderId, setFiuuVtOrderId] = useState('');
 const [fiuuVtExactReviews, setFiuuVtExactReviews] = useState<FiuuVtProviderErrorReview[] | null>(null);
 const [fiuuVtShowingArchive, setFiuuVtShowingArchive] = useState(false);
 const [fiuuVtSearching, setFiuuVtSearching] = useState(false);
 const [fiuuVtPendingCount, setFiuuVtPendingCount] = useState(0);
 const [resolvingReviewId, setResolvingReviewId] = useState<string | null>(null);
 const [portalCaptureReview, setPortalCaptureReview] = useState<FiuuVtProviderErrorReview | null>(null);
 const [branches, setBranches] = useState<FinanceBranchOption[]>([]);
 const [loading, setLoading] = useState(true);
 const [loadError, setLoadError] = useState<string | null>(null);
 const [activeTab, setActiveTab] = useState<FinanceTab>('collections');
 const [tabLoading, setTabLoading] = useState(false);
 const [loadedTabs, setLoadedTabs] = useState<Partial<Record<FinanceTab, boolean>>>({});

 useEffect(() => {
  if (!canReviewFiuuVt || !recoveryOrder) return;
  let active = true;
  setActiveTab('fiuuvt');
  setFiuuVtOrderId(recoveryOrder);
  setFiuuVtExactReviews([]);
  setFiuuVtSearching(true);
  void fetchFiuuVtReviews(1, recoveryOrder).then(({ reviews }) => {
   if (active) setFiuuVtExactReviews(reviews.filter((review) => review.order_id === recoveryOrder));
  }).catch(() => {
   if (active) toast.error('Carian pesanan belum berjaya. Cuba cari rujukan semula.');
  }).finally(() => {
   if (active) setFiuuVtSearching(false);
  });
  return () => { active = false; };
 }, [canReviewFiuuVt, recoveryOrder]);

 const [newCollection, setNewCollection] = useState({
 collection_type: 'CASH_KIOSK' as CollectionType,
 amount: '',
 branch_id: '',
 collected_from: '',
 });
 const [bankInForm, setBankInForm] = useState({
 amount: '',
 bank_name: '',
 reference_number: '',
 slip_url: '',
 collection_id: '',
 });
 const [reconForm, setReconForm] = useState({
 branch_id: '',
 reconciliation_date: mytDate(),
 expected_cash: '',
 actual_cash: '',
 });
 const [reportDate, setReportDate] = useState(mytDate());

 const loadCore = useCallback(async () => {
 setLoading(true);
 setLoadError(null);
 const results = await Promise.allSettled([
 fetchFinanceSummary(),
 fetchCollections(),
 fetchBankIns(),
 fetchCollectionCashUsages(),
 fetchBranchSupplyRequests(),
 fetchBranches(),
 fetchManualQrPayments('PENDING', 20),
 canReviewFiuuVt
 ? fetchFiuuVtReviews()
 : Promise.resolve({ reviews: [] as FiuuVtProviderErrorReview[], pending_count: 0 }),
 ]);
 const failures = results.filter(
 (result): result is PromiseRejectedResult => result.status === 'rejected');
 const [sum, col, bi, usage, req, br, pendingQr, pendingFiuuVt] = results;

 if (sum.status === 'fulfilled') setSummary(sum.value.summary);
 if (col.status === 'fulfilled') setCollections(col.value.collections);
 if (bi.status === 'fulfilled') setBankIns(bi.value.records);
 if (usage.status === 'fulfilled') setCashUsages(usage.value.usages);
 if (req.status === 'fulfilled') setSupplyRequests(req.value.requests);
 if (pendingQr.status === 'fulfilled') setManualQrPayments(pendingQr.value.payments);
 if (pendingFiuuVt.status === 'fulfilled') {
 setFiuuVtReviews(pendingFiuuVt.value.reviews);
 setFiuuVtPendingCount(pendingFiuuVt.value.pending_count);
 }

 const branchList = br.status === 'fulfilled' ? br.value.branches : [];
 if (br.status === 'fulfilled') setBranches(branchList);
 setLoadedTabs((current) => ({
 ...current,
 collections: true,
 bankin: true,
 fiuuvt: canReviewFiuuVt,
 }));
 if (branchList[0]) {
 setNewCollection((c) => ({...c, branch_id: branchId || branchList[0].id }));
 setReconForm((r) => ({...r, branch_id: branchId || branchList[0].id }));
 }
 if (failures.length) {
 const firstFailure = failures[0].reason;
 setLoadError(
 firstFailure instanceof Error
 ? firstFailure.message
 : 'Sebahagian data kewangan tidak dapat dimuatkan');
 toast.error(`${failures.length} sumber data kewangan perlu dimuat semula`);
 }
 setLoading(false);
 }, [branchId, canReviewFiuuVt]);

 const loadTabData = useCallback(async (tab: FinanceTab = activeTab, force = false) => {
 if (tab === 'collections') return;
 if (!force && loadedTabs[tab]) return;

 setTabLoading(true);
 try {
 if (tab === 'manualqr') {
 const qr = await fetchManualQrPayments(undefined, 50);
 setManualQrPayments(qr.payments);
 } else if (tab === 'fiuuvt') {
 const queue = await fetchFiuuVtReviews();
 setFiuuVtReviews(queue.reviews);
 setFiuuVtPendingCount(queue.pending_count);
 } else if (tab === 'bankin') {
 const bi = await fetchBankIns();
 setBankIns(bi.records);
 } else if (tab === 'recon') {
 const rec = await fetchReconciliations();
 setReconciliations(rec.reconciliations);
 } else if (tab === 'reports') {
 const rep = await fetchDailyReports();
 setReports(rep.reports);
 }
 setLoadedTabs((current) => ({...current, [tab]: true }));
 } catch (err) {
 toast.error(err instanceof Error ? err.message : 'Gagal memuatkan tab kewangan');
 } finally {
 setTabLoading(false);
 }
 }, [activeTab, loadedTabs]);

 const refreshCurrentView = useCallback(async () => {
 setLoadedTabs((current) => ({
 ...current,
 [activeTab]: activeTab === 'collections',
 manualqr: activeTab === 'manualqr' ? false : current.manualqr,
 fiuuvt: activeTab === 'fiuuvt' ? false : current.fiuuvt,
 bankin: activeTab === 'bankin' ? false : current.bankin,
 recon: activeTab === 'recon' ? false : current.recon,
 reports: activeTab === 'reports' ? false : current.reports,
 }));
 await loadCore();
 await loadTabData(activeTab, true);
 }, [activeTab, loadCore, loadTabData]);

 useEffect(() => {
 loadCore();
 }, [loadCore]);

 useEffect(() => {
 void loadTabData(activeTab);
 }, [activeTab, loadTabData]);

 async function handleCreateCollection() {
 try {
 await createCollection({
 collection_type: newCollection.collection_type,
 amount: Number(newCollection.amount),
 branch_id: newCollection.branch_id || undefined,
 collected_from: newCollection.collected_from || undefined,
 });
 toast.success('Collection created');
 setNewCollection((c) => ({...c, amount: '', collected_from: '' }));
 await refreshCurrentView();
 } catch (err) {
 toast.error(err instanceof Error ? err.message : 'Failed to create collection');
 }
 }

 async function handleBankIn() {
 try {
 if (!bankInForm.reference_number.trim() && !bankInForm.slip_url.trim()) {
 toast.error('Masukkan rujukan bank atau link bukti/slip bank-in');
 return;
 }
 await recordBankIn({
 amount: Number(bankInForm.amount),
 collection_id: bankInForm.collection_id || undefined,
 bank_name: bankInForm.bank_name || undefined,
 reference_number: bankInForm.reference_number || undefined,
 slip_url: bankInForm.slip_url || undefined,
 });
 toast.success('Bank-in recorded');
 setBankInForm({ amount: '', bank_name: '', reference_number: '', slip_url: '', collection_id: '' });
 await refreshCurrentView();
 } catch (err) {
 toast.error(err instanceof Error ? err.message : 'Bank-in failed');
 }
 }

 async function handleReconciliation() {
 try {
 await submitReconciliation({
 branch_id: reconForm.branch_id,
 reconciliation_date: reconForm.reconciliation_date,
 expected_cash: Number(reconForm.expected_cash),
 actual_cash: Number(reconForm.actual_cash),
 });
 toast.success('Reconciliation submitted');
 setReconForm((r) => ({...r, expected_cash: '', actual_cash: '' }));
 await refreshCurrentView();
 } catch (err) {
 toast.error(err instanceof Error ? err.message : 'Reconciliation failed');
 }
 }

 async function handleManualQrUpdate(paymentId: string, status: 'PAID' | 'FAILED' | 'CANCELLED') {
 const notes =
 status === 'PAID'
 ? 'Disahkan manual oleh kewangan'
 : window.prompt('Catatan sebab bayaran QR tidak diterima / dibatalkan') ?? '';

 try {
 await updateManualQrPayment({ payment_id: paymentId, status, notes });
 toast.success(status === 'PAID' ? 'QR manual disahkan' : 'Status QR manual dikemas kini');
 await refreshCurrentView();
 } catch (err) {
 toast.error(err instanceof Error ? err.message : 'Gagal kemas kini QR manual');
 }
 }

 async function lookupFiuuVtOrder() {
  if (fiuuVtSearching) return;
  setFiuuVtShowingArchive(false);
  const order = fiuuVtOrderId.trim().toUpperCase();
  setFiuuVtExactReviews([]);
  if (!/^RKJ_[0-9A-F]{32}$/.test(order)) {
   toast.error('Masukkan Order ID RKJ penuh.');
   return;
  }
  setFiuuVtSearching(true);
  try {
   const matched = await fetchFiuuVtReviews(1, order);
   setFiuuVtExactReviews(matched.reviews.filter((review) => review.order_id === order));
  } catch (err) {
   toast.error(err instanceof Error ? err.message : 'Carian rujukan asal gagal.');
  } finally {
   setFiuuVtSearching(false);
  }
 }

 async function showFiuuVtArchive() {
  if (fiuuVtSearching) return;
  setFiuuVtSearching(true);
  try {
   const archive = await fetchFiuuVtReviews(100, undefined, true);
   setFiuuVtExactReviews(archive.reviews);
   setFiuuVtOrderId('');
   setFiuuVtShowingArchive(true);
  } catch (err) {
   toast.error(err instanceof Error ? err.message : 'Arkib Fiuu VT gagal dimuatkan.');
  } finally {
   setFiuuVtSearching(false);
  }
 }

 async function handleFiuuVtResolution(
 review: FiuuVtProviderErrorReview,
 outcome: FiuuVtReviewResolutionOutcome) {
 if (review.status !== 'QUARANTINED') return;
 let providerTransactionId: string | undefined;
 if (outcome === 'CONFIRMED_CHARGED') {
 providerTransactionId = window.prompt(
 'Masukkan ID transaksi Fiuu yang telah disahkan. Jangan teruskan tanpa bukti penyedia.')?.trim();
 if (!providerTransactionId) return;
 }

 const notes = window.prompt(
 outcome === 'CONFIRMED_CHARGED'
 ? 'Masukkan catatan bukti semakan (contoh: portal Fiuu, masa dan pegawai yang menyemak).'
 : 'Masukkan catatan bukti bahawa pelanggan TIDAK dicaj.')?.trim();
 if (!notes) return;
 if (notes.length < 10) {
 toast.error('Catatan semakan mesti sekurang-kurangnya 10 aksara');
 return;
 }

 const confirmed = window.confirm(
 outcome === 'CONFIRMED_CHARGED'
 ? `Sahkan bayaran ${review.order_id ?? review.id} TELAH DICAJ? Tindakan ini akan merekodkan jualan berdasarkan bukti Fiuu.`
 : `Sahkan bayaran ${review.order_id ?? review.id} TIDAK DICAJ? Tindakan ini akan menutup kuarantin tanpa jualan.`);
 if (!confirmed) return;

 setResolvingReviewId(review.id);
 try {
 await resolveFiuuVtReview(review.id, {
 outcome,
 providerTransactionId,
 notes,
 });
 setFiuuVtExactReviews((current) => current?.filter((item) => item.id !== review.id) ?? null);
 const queue = await fetchFiuuVtReviews();
 setFiuuVtReviews(queue.reviews);
 setFiuuVtPendingCount(queue.pending_count);
 setLoadedTabs((current) => ({...current, fiuuvt: true }));
 toast.success(
 outcome === 'CONFIRMED_CHARGED'
 ? 'Bayaran Fiuu VT disahkan dan semakan diselesaikan'
 : 'Semakan ditutup sebagai pelanggan tidak dicaj');
 } catch (err) {
 toast.error(err instanceof Error ? err.message : 'Gagal menyelesaikan semakan Fiuu VT');
 } finally {
 setResolvingReviewId(null);
 }
 }

 const branchSelectValues = useMemo(() => branches.map((branch) => branch.id), [branches]);
 const safeNewCollectionBranchId =
 boundSelectValue(newCollection.branch_id, branchSelectValues) ?? '';
 const safeReconBranchId = boundSelectValue(reconForm.branch_id, branchSelectValues) ?? '';
 const selectedNewCollectionBranch =
 branches.find((branch) => branch.id === safeNewCollectionBranchId) ?? null;
 const selectedReconBranch = branches.find((branch) => branch.id === safeReconBranchId) ?? null;
 const pendingCollections = collections.filter((c) => c.status === 'PENDING');
 const bankInCollectionValues = useMemo(
 () => [NO_COLLECTION_VALUE,...pendingCollections.map((collection) => collection.id)],
 [pendingCollections]);
 const safeBankInCollectionValue =
 boundSelectValue(bankInForm.collection_id || NO_COLLECTION_VALUE, bankInCollectionValues) ??
 NO_COLLECTION_VALUE;
 const selectedBankInCollection =
 pendingCollections.find((collection) => collection.id === safeBankInCollectionValue) ?? null;
 const pendingManualQr = manualQrPayments.filter((p) => p.status === 'PENDING');
 const pendingFiuuVt = fiuuVtPendingCount;

 return (
 <ModuleLayout>
 <ModuleHeader
 title="Kewangan"
 description="Kutipan tunai kiosk, bank masuk, penyelarasan, dan laporan harian"
 icon={Banknote}
 badges={
 <>
 {pendingCollections.length > 0 && (
 <Badge variant="destructive">{pendingCollections.length} kutipan menunggu</Badge>)}
 {pendingManualQr.length > 0 && (
 <Badge className="bg-amber-100 text-amber-900 hover:bg-amber-100">
 {pendingManualQr.length} QR manual perlu sahkan
 </Badge>)}
 {canReviewFiuuVt && pendingFiuuVt > 0 && (
 <Badge variant="destructive">{pendingFiuuVt} semakan Fiuu VT</Badge>)}
 </>
 }
 />

 <WorkflowSopPanel workflow={workflow} />

 {loading ? (
 <ModuleLoading />) : (
 <>
 {loadError && (
 <Card className="border-amber-300 bg-amber-50">
 <CardContent className="flex flex-wrap items-center justify-between gap-3 pt-5 text-sm text-amber-950">
 <span className="flex items-center gap-2">
 <AlertTriangle className="h-4 w-4" />
 Data kewangan belum lengkap: {loadError}
 </span>
 <Button variant="outline" onClick={() => void refreshCurrentView()}>
 Cuba Lagi
 </Button>
 </CardContent>
 </Card>)}
 <KpiGrid cols={5}>
 <KpiCard title="Menunggu" value={summary?.pending_collections ?? 0} icon={ClipboardList} />
 <KpiCard title="Dikutip Hari Ini" value={fmt(summary?.collected_today ?? 0)} icon={Banknote} />
 <KpiCard title="Bank Masuk" value={fmt(summary?.banked_today ?? 0)} icon={Landmark} />
 <KpiCard title="Penyelarasan" value={summary?.pending_reconciliations ?? 0} icon={BarChart3} variant="warning" />
 <KpiCard title="Tertunggak" value={fmt(summary?.outstanding_cash ?? 0)} icon={Banknote} variant="warning" />
 </KpiGrid>

 <CashCollectionControl
 role={role}
 profileName={profile?.full_name}
 branches={branches}
 collections={collections}
 bankIns={bankIns}
 cashUsages={cashUsages}
 supplyRequests={supplyRequests}
 onRefresh={refreshCurrentView}
 />

 <Tabs value={activeTab} onValueChange={(value) => setActiveTab(value as FinanceTab)} className="space-y-4">
 <TabsList className={moduleTabsListClass}>
 <TabsTrigger value="collections" className={moduleTabsTriggerClass}>
 <Banknote className="h-4 w-4" /> Kutipan
 </TabsTrigger>
 <TabsTrigger value="manualqr" className={moduleTabsTriggerClass}>
 <QrCode className="h-4 w-4" /> QR Manual
 {pendingManualQr.length > 0 && (
 <Badge className="ml-1 bg-amber-500 px-1.5 py-0 text-[10px] text-white">
 {pendingManualQr.length}
 </Badge>)}
 </TabsTrigger>
 {canReviewFiuuVt && (
 <TabsTrigger value="fiuuvt" className={moduleTabsTriggerClass}>
 <ShieldAlert className="h-4 w-4" /> Semakan Fiuu VT
 {pendingFiuuVt > 0 && (
 <Badge variant="destructive" className="ml-1 px-1.5 py-0 text-[10px]">
 {pendingFiuuVt}
 </Badge>)}
 </TabsTrigger>)}
 <TabsTrigger value="bankin" className={moduleTabsTriggerClass}>
 <Landmark className="h-4 w-4" /> Bank Masuk
 </TabsTrigger>
 <TabsTrigger value="recon" className={moduleTabsTriggerClass}>
 <ClipboardList className="h-4 w-4" /> Penyelarasan
 </TabsTrigger>
 <TabsTrigger value="reports" className={moduleTabsTriggerClass}>
 <BarChart3 className="h-4 w-4" /> Laporan
 </TabsTrigger>
 </TabsList>

 <TabsContent value="collections" className="mt-4 space-y-4">
 <Card>
 <CardHeader className="pb-2">
 <CardTitle className="text-base flex items-center gap-2">
 <Plus className="h-4 w-4" /> New Collection
 </CardTitle>
 </CardHeader>
 <CardContent className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
 <div className="space-y-1">
 <Label>Type</Label>
 <Select
 value={newCollection.collection_type}
 onValueChange={(v) => v && setNewCollection({...newCollection, collection_type: v as CollectionType })}
 >
 <SelectTrigger><SelectValue /></SelectTrigger>
 <SelectContent>
 {(Object.keys(COLLECTION_TYPE_LABELS) as CollectionType[]).map((t) => (
 <SelectItem key={t} value={t}>{COLLECTION_TYPE_LABELS[t]}</SelectItem>))}
 </SelectContent>
 </Select>
 </div>
 <div className="space-y-1">
 <Label>Branch</Label>
 <Select
 value={safeNewCollectionBranchId}
 onValueChange={(v) => v && setNewCollection({...newCollection, branch_id: v })}
 >
 <SelectTrigger>
 <SelectValue placeholder="Pilih cawangan">
 {selectedNewCollectionBranch ? financeBranchLabel(selectedNewCollectionBranch) : undefined}
 </SelectValue>
 </SelectTrigger>
 <SelectContent>
 {branches.map((b) => (
 <SelectItem key={b.id} value={b.id}>{financeBranchLabel(b)}</SelectItem>))}
 </SelectContent>
 </Select>
 </div>
 <div className="space-y-1">
 <Label>Amount</Label>
 <Input
 type="number"
 value={newCollection.amount}
 onChange={(e) => setNewCollection({...newCollection, amount: e.target.value })}
 />
 </div>
 <div className="space-y-1">
 <Label>From</Label>
 <Input
 value={newCollection.collected_from}
 onChange={(e) => setNewCollection({...newCollection, collected_from: e.target.value })}
 placeholder="Staff / source"
 />
 </div>
 <Button className="bg-amber-500 hover:bg-amber-600 sm:col-span-2" onClick={handleCreateCollection}>
 Create Collection
 </Button>
 </CardContent>
 </Card>

 <div className="space-y-2">
 {collections.map((c) => (
 <div key={c.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border p-3 text-sm">
 <div>
 <p className="font-medium">{c.collection_number}</p>
 <p className="text-xs text-muted-foreground">
 {COLLECTION_TYPE_LABELS[c.collection_type]} - {c.branch?.branch_name ?? ' - '}
 </p>
 </div>
 <div className="flex items-center gap-2">
 <span className="font-medium">{fmt(c.amount)}</span>
 <Badge variant="outline">{c.status}</Badge>
 {c.status === 'PENDING' && (
 <Button size="sm" variant="outline" onClick={async () => {
 await markCollected(c.id, { collector_name: profile?.full_name ?? undefined });
 toast.success('Marked collected');
 await refreshCurrentView();
 }}>
 Collect
 </Button>)}
 </div>
 </div>))}
 </div>
 </TabsContent>

 <TabsContent value="manualqr" className="mt-4 space-y-4">
 {tabLoading && activeTab === 'manualqr' ? (
 <ModuleLoading />) : (
 <Card>
 <CardHeader className="pb-2">
 <CardTitle className="flex items-center gap-2 text-base">
 <QrCode className="h-4 w-4 text-amber-600" />
 Pengesahan QR Manual POS
 </CardTitle>
 </CardHeader>
 <CardContent className="space-y-3 text-sm">
 <div className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-amber-950">
 QR/online gateway belum diaktifkan. Transaksi QR dari POS direkod sebagai jualan, tetapi kewangan perlu
 sahkan manual berdasarkan bukti bayaran sebelum dianggap selesai.
 </div>

 {manualQrPayments.length === 0 ? (
 <p className="rounded-lg border border-dashed py-8 text-center text-muted-foreground">
 Tiada rekod QR manual.
 </p>) : (
 <div className="space-y-2">
 {manualQrPayments.map((payment) => {
 const isPending = payment.status === 'PENDING';
 const verifiedBy = payment.sale_payload?.manual_verified_by_name;
 return (
 <div key={payment.id} className="rounded-xl border p-3">
 <div className="flex flex-wrap items-start justify-between gap-3">
 <div className="space-y-1">
 <div className="flex flex-wrap items-center gap-2">
 <p className="font-semibold">
 {payment.branch?.branch_code} - {payment.branch?.branch_name}
 </p>
 <Badge variant={isPending ? 'default' : 'outline'} className={isPending ? 'bg-amber-500' : ''}>
 {payment.status}
 </Badge>
 </div>
 <p className="text-xs text-muted-foreground">
 {payment.transaction?.transaction_number ?? payment.gateway_ref ?? payment.id} -{' '}
 QR dijana {mytDateTime(payment.created_at)} MYT
 </p>
 {payment.paid_at && <p className="text-xs text-muted-foreground">Disahkan {mytDateTime(payment.paid_at)} MYT</p>}
 {typeof verifiedBy === 'string' && (
 <p className="text-xs text-muted-foreground">Disemak oleh {verifiedBy}</p>)}
 </div>
 <div className="text-right">
 <p className="text-lg font-bold tabular-nums">{fmt(Number(payment.amount_rm))}</p>
 <p className="text-xs text-muted-foreground">Provider: manual</p>
 </div>
 </div>
 {isPending && (
 <div className="mt-3 flex flex-wrap gap-2">
 <Button
 size="sm"
 className="bg-emerald-600 hover:bg-emerald-700"
 onClick={() => handleManualQrUpdate(payment.id, 'PAID')}
 >
 <CheckCircle2 className="mr-1.5 h-4 w-4" />
 Sahkan Bayaran
 </Button>
 <Button
 size="sm"
 variant="outline"
 className="text-red-600"
 onClick={() => handleManualQrUpdate(payment.id, 'FAILED')}
 >
 <XCircle className="mr-1.5 h-4 w-4" />
 Tolak
 </Button>
 </div>)}
 </div>);
 })}
 </div>)}
 </CardContent>
 </Card>)}
 </TabsContent>

 {canReviewFiuuVt && (
 <TabsContent value="fiuuvt" className="mt-4 space-y-4">
 {tabLoading && activeTab === 'fiuuvt' ? (
 <ModuleLoading />) : (
 <Card>
 <CardHeader className="pb-2">
 <CardTitle className="flex items-center gap-2 text-base">
 <ShieldAlert className="h-4 w-4 text-red-600" />
 Semakan Fiuu VT
 </CardTitle>
 </CardHeader>
 <CardContent className="space-y-3 text-sm">
 <div className="rounded-xl border border-red-300 bg-red-50 px-4 py-3 text-red-950">
 <p className="font-semibold">Jangan caj pelanggan ini semula.</p>
 <p className="mt-1 text-xs">
 Padankan rujukan pesanan, amaun dan akaun penerimaan dalam rekod Fiuu sebelum memilih keputusan.
 Tamat tempoh atau kod 5000 sahaja bukan bukti pelanggan tidak dicaj. Tindakan direkodkan untuk audit.
 </p>
 </div>

 <FiuuVtEvidenceImport />
 <form className="flex flex-wrap items-center gap-2" onSubmit={(event) => {
  event.preventDefault();
  void lookupFiuuVtOrder();
 }}>
 <Input aria-label="Order ID Fiuu penuh" placeholder="Order ID Fiuu penuh (RKJ_…)" className="w-full sm:max-w-sm"
  value={fiuuVtOrderId} onChange={(event) => setFiuuVtOrderId(event.target.value)} disabled={fiuuVtSearching} />
 <Button type="submit" variant="outline" disabled={fiuuVtSearching}>
  {fiuuVtSearching ? 'Mencari…' : 'Cari rujukan asal'}
 </Button>
 {!fiuuVtShowingArchive && <Button type="button" variant="outline" disabled={fiuuVtSearching}
  onClick={() => void showFiuuVtArchive()}>Lihat arkib</Button>}
 {fiuuVtExactReviews !== null && (
 <Button type="button" variant="ghost" disabled={fiuuVtSearching}
  onClick={() => { setFiuuVtExactReviews(null); setFiuuVtOrderId(''); setFiuuVtShowingArchive(false); }}>
  Kembali ke senarai aktif
 </Button>)}
 </form>
 {(fiuuVtExactReviews ?? fiuuVtReviews).length === 0 ? (
 <p className="rounded-lg border border-dashed py-8 text-center text-muted-foreground">
 {fiuuVtSearching ? 'Mencari rujukan asal…' : fiuuVtShowingArchive ? 'Arkib Fiuu VT kosong.' : fiuuVtExactReviews === null
  ? 'Tiada transaksi Fiuu VT menunggu semakan.'
  : 'Tiada rekod menunggu semakan untuk Order ID ini.'}
 </p>) : (
 <div className="space-y-3">
 {(fiuuVtExactReviews ?? fiuuVtReviews).map((review) => (
 <div key={review.id} className="rounded-xl border border-amber-200 p-4">
 <div className="flex flex-wrap items-start justify-between gap-3">
 <div className="space-y-1">
 <div className="flex flex-wrap items-center gap-2">
 <p className="font-semibold">
 {review.branch?.branch_code ?? 'Cawangan'} - {review.branch?.branch_name ?? 'Tidak diketahui'}
 </p>
 {review.archived_at ? <Badge variant="outline">DIARKIBKAN · {mytDateTime(review.archived_at)} MYT</Badge>
 : review.status === 'PAID'
 ? <Badge variant="outline">JUALAN DIREKOD · SEMAKAN MASIH TERBUKA</Badge>
 : review.status === 'QUARANTINED'
 ? <Badge variant="destructive">KUARANTIN</Badge>
 : review.operational_attention?.kind === 'RELEASED_PENDING'
 ? <Badge variant="outline">KAUNTER DILEPASKAN · KEPUTUSAN BELUM PASTI</Badge>
 : <Badge variant="outline">MENUNGGU FIUU</Badge>}
 </div>
 <p className="font-mono text-xs">Order: {review.order_id ?? review.id}</p>
 <p className="text-xs text-muted-foreground">
 Dibuat {mytDateTime(review.created_at)} MYT
 </p>
 </div>
 <p className="text-lg font-bold tabular-nums">{fmt(Number(review.amount_rm))}</p>
 </div>

 <div className="mt-3 grid gap-2 rounded-lg bg-muted/50 p-3 text-xs sm:grid-cols-2 lg:grid-cols-4">
 <div><span className="text-muted-foreground">Ralat terakhir</span><br />{review.error_code ?? '-'}</div>
 <div><span className="text-muted-foreground">Bilangan ralat</span><br />{review.error_count}</div>
 <div>
 <span className="text-muted-foreground">Masa ralat</span><br />
 {review.error_at ? `${mytDateTime(review.error_at)} MYT` : '-'}
 </div>
 <div><span className="text-muted-foreground">Keadaan semakan</span><br />{review.review_state ?? '-'}</div>
 {review.last_provider_evidence && (
 <div className="sm:col-span-2">
 <span className="text-muted-foreground">Respons terakhir yang diterima daripada terminal</span><br />
 {review.last_provider_evidence.operation}
 {review.last_provider_evidence.error_code ? ` · ralat ${review.last_provider_evidence.error_code}` : ''}
 {review.last_provider_evidence.status_code ? ` · status ${review.last_provider_evidence.status_code}` : ''}
 </div>)}
 {review.provider_transaction_id && (
 <div className="sm:col-span-2">
 <span className="text-muted-foreground">ID transaksi penyedia sedia ada</span><br />
 <span className="font-mono">{review.provider_transaction_id}</span>
 </div>)}
 </div>

 {review.automatic_status_matched && (
 <p className="mt-3 rounded-lg bg-emerald-50 p-3 text-xs text-emerald-900">
 STATUS Fiuu sepadan secara automatik. Semak sama ada pesanan ini sudah direkod melalui kaedah lain sebelum membuat pelarasan.
 </p>
 )}

 {review.review_evidence !== null && (
 <details className="mt-3 rounded-lg border px-3 py-2 text-xs">
 <summary className="cursor-pointer font-medium">Lihat bukti operasi</summary>
 <pre className="mt-2 max-h-56 overflow-auto whitespace-pre-wrap break-all text-[11px] text-muted-foreground">
 {JSON.stringify(review.review_evidence, null, 2)}
 </pre>
 </details>)}

 {!!review.imported_evidence?.length && <details className="mt-3 rounded-lg border px-3 py-2 text-xs">
  <summary className="cursor-pointer font-medium">Bukti eksport Fiuu yang dipadankan</summary>
  {review.imported_evidence.map((entry, index) => <div key={`${entry.at}-${index}`} className="mt-2">
   <p>{mytDateTime(entry.at)} MYT</p>
   <pre className="max-h-48 overflow-auto whitespace-pre-wrap break-all text-muted-foreground">{JSON.stringify(entry.evidence, null, 2)}</pre>
  </div>)}
 </details>}

 {review.archived_at ? (
 <p className="mt-3 text-xs text-muted-foreground">Kes diarkibkan daripada senarai aktif. Rekod bayaran dan bukti masih tersedia.</p>
 ) : review.status === 'PENDING' ? (
 <div className="mt-3 space-y-2 rounded-lg bg-amber-50 p-3 text-xs text-amber-950">
 {review.operational_attention?.kind === 'RELEASED_PENDING' ? (
 <p>
 Kaunter dilepaskan pada {mytDateTime(review.operational_attention.attention_since)} MYT.
 Bayaran asal masih belum mempunyai keputusan muktamad. Semak pesanan yang sama dalam rekod Fiuu.
 Jangan minta pelanggan bayar semula atau anggap bayaran gagal berdasarkan pelepasan kaunter.
 </p>
 ) : review.operational_attention?.kind === 'AGED_PENDING' ? (
 <p>
 Transaksi lama masih PENDING tanpa keputusan akhir dalam RKJ One. Semak pesanan asal dan tablet; callback mungkin belum sampai atau pemulihan belum selesai.
 Ini perhatian operasi, bukan bukti gagal atau tidak dicaj. Jangan minta pelanggan bayar semula berdasarkan timeout.
 </p>
 ) : review.last_provider_evidence?.operation === 'SALE'
  && review.last_provider_evidence.error_code
  && !review.provider_transaction_id ? (
 <p>
 QR telah tamat tanpa keputusan bayaran muktamad. Semak pesanan asal dalam sejarah Fiuu VT.
 Jika tiada pelanggan sedang mengimbas, gunakan “Semak &amp; lepaskan” pada tablet asal
 untuk pengasingan rasmi jika selamat. Jangan minta pelanggan bayar semula.
 </p>
 ) : (
 <p>
 POS menerima respons SALE tetapi semakan STATUS gagal. Semak rujukan asal dalam sejarah Fiuu VT.
 Gunakan padanan hanya jika portal menunjukkan Captured bagi rujukan yang sama. Tiada caj baharu dibuat.
 </p>
 )}
 {review.operational_attention?.kind !== 'RELEASED_PENDING' && review.order_id && review.provider_transaction_id && (
 <Button size="sm" variant="outline" disabled={resolvingReviewId === review.id}
  onClick={() => setPortalCaptureReview(review)}>
  Padankan Caj Captured
 </Button>
 )}
 </div>
 ) : review.status === 'PAID' ? (
 <p className="mt-3 rounded-lg bg-amber-50 p-3 text-xs text-amber-950">
  Semak pesanan, resit dan bukti callback bercanggah sebelum keputusan Finance. Transaksi asal sudah mempunyai rekod jualan.
 </p>
 ) : (
 <div className="mt-3 flex flex-wrap gap-2">
 <Button
 size="sm"
 variant="outline"
 className="border-emerald-600 text-emerald-700 hover:bg-emerald-50"
 disabled={resolvingReviewId === review.id}
 onClick={() => void handleFiuuVtResolution(review, 'CONFIRMED_NOT_CHARGED')}
 >
 <XCircle className="mr-1.5 h-4 w-4" />
 Sahkan Tidak Dicaj
 </Button>
 <Button
 size="sm"
 variant="destructive"
 disabled={resolvingReviewId === review.id}
 onClick={() => void handleFiuuVtResolution(review, 'CONFIRMED_CHARGED')}
 >
 <CheckCircle2 className="mr-1.5 h-4 w-4" />
 Sahkan Telah Dicaj
 </Button>
 </div>)}
 </div>))}
 </div>)}
 </CardContent>
 </Card>)}
 </TabsContent>)}

 <TabsContent value="bankin" className="mt-4 space-y-4">
 {tabLoading && activeTab === 'bankin' ? (
 <ModuleLoading />) : (
 <>
 <Card>
 <CardHeader className="pb-2">
 <CardTitle className="text-base">Record Bank In</CardTitle>
 </CardHeader>
 <CardContent className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
 <div className="space-y-1">
 <Label>Amount</Label>
 <Input
 type="number"
 value={bankInForm.amount}
 onChange={(e) => setBankInForm({...bankInForm, amount: e.target.value })}
 />
 </div>
 <div className="space-y-1">
 <Label>Bank</Label>
 <Input
 value={bankInForm.bank_name}
 onChange={(e) => setBankInForm({...bankInForm, bank_name: e.target.value })}
 />
 </div>
 <div className="space-y-1">
 <Label>Reference / No. slip</Label>
 <Input
 value={bankInForm.reference_number}
 onChange={(e) => setBankInForm({...bankInForm, reference_number: e.target.value })}
 />
 </div>
 <div className="space-y-1">
 <Label>Link bukti/slip</Label>
 <Input
 value={bankInForm.slip_url}
 onChange={(e) => setBankInForm({...bankInForm, slip_url: e.target.value })}
 placeholder="URL gambar/slip jika ada"
 />
 </div>
 <div className="space-y-1">
 <Label>Link Collection (optional)</Label>
 <Select
 value={safeBankInCollectionValue}
 onValueChange={(v) =>
 setBankInForm({ ...bankInForm, collection_id: v === NO_COLLECTION_VALUE ? '' : v ?? '' })
 }
 >
 <SelectTrigger>
 <SelectValue placeholder="Tiada">
 {selectedBankInCollection
 ? `${selectedBankInCollection.collection_number} - ${fmt(selectedBankInCollection.amount)}`
 : 'Tiada'}
 </SelectValue>
 </SelectTrigger>
 <SelectContent>
 <SelectItem value={NO_COLLECTION_VALUE}>Tiada</SelectItem>
 {pendingCollections.map((c) => (
 <SelectItem key={c.id} value={c.id}>
 {c.collection_number} - {fmt(c.amount)}
 </SelectItem>))}
 </SelectContent>
 </Select>
 </div>
 <Button className="bg-amber-500 hover:bg-amber-600" onClick={handleBankIn}>
 Record Bank In
 </Button>
 </CardContent>
 </Card>

 <div className="space-y-2">
 {bankIns.map((b) => (
 <div key={b.id} className="flex justify-between rounded-lg border p-3 text-sm">
 <div>
 <p className="font-medium">{b.bank_in_number}</p>
 <p className="text-xs text-muted-foreground">
 {b.bank_name} - {b.reference_number ?? ' - '}
 </p>
 {b.slip_url && (
 <p className="mt-1 text-[11px] text-emerald-700">Bukti slip disimpan</p>)}
 </div>
 <div className="text-right">
 <p className="font-medium">{fmt(b.amount)}</p>
 <p className="text-xs text-muted-foreground">
 {new Date(b.banked_at).toLocaleString('ms-MY', { timeZone: MYT_ZONE })}
 </p>
 </div>
 </div>))}
 </div>
 </>)}
 </TabsContent>

 <TabsContent value="recon" className="mt-4 space-y-4">
 {tabLoading && activeTab === 'recon' ? (
 <ModuleLoading />) : (
 <>
 <Card>
 <CardHeader className="pb-2">
 <CardTitle className="text-base">Cash Reconciliation</CardTitle>
 </CardHeader>
 <CardContent className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
 <div className="space-y-1">
 <Label>Branch</Label>
 <Select
 value={safeReconBranchId}
 onValueChange={(v) => v && setReconForm({...reconForm, branch_id: v })}
 >
 <SelectTrigger>
 <SelectValue placeholder="Pilih cawangan">
 {selectedReconBranch ? financeBranchLabel(selectedReconBranch) : undefined}
 </SelectValue>
 </SelectTrigger>
 <SelectContent>
 {branches.map((b) => (
 <SelectItem key={b.id} value={b.id}>{financeBranchLabel(b)}</SelectItem>))}
 </SelectContent>
 </Select>
 </div>
 <div className="space-y-1">
 <Label>Date</Label>
 <Input
 type="date"
 value={reconForm.reconciliation_date}
 onChange={(e) => setReconForm({...reconForm, reconciliation_date: e.target.value })}
 />
 </div>
 <div className="space-y-1">
 <Label>Expected Cash</Label>
 <Input
 type="number"
 value={reconForm.expected_cash}
 onChange={(e) => setReconForm({...reconForm, expected_cash: e.target.value })}
 />
 </div>
 <div className="space-y-1">
 <Label>Actual Cash</Label>
 <Input
 type="number"
 value={reconForm.actual_cash}
 onChange={(e) => setReconForm({...reconForm, actual_cash: e.target.value })}
 />
 </div>
 <Button className="bg-amber-500 hover:bg-amber-600" onClick={handleReconciliation}>
 Submit Reconciliation
 </Button>
 </CardContent>
 </Card>

 <div className="space-y-2">
 {reconciliations.map((r) => (
 <div key={r.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border p-3 text-sm">
 <div>
 <p className="font-medium">{r.reconciliation_number}</p>
 <p className="text-xs text-muted-foreground">
 {r.branch.branch_name} - {r.reconciliation_date}
 </p>
 </div>
 <div className="flex items-center gap-2">
 <span className={Number(r.variance) !== 0 ? 'text-orange-600' : 'text-green-600'}>
 Var: {fmt(Number(r.variance))}
 </span>
 <Badge variant="outline">{r.status}</Badge>
 {r.status === 'PENDING' && (
 <Button size="sm" variant="outline" onClick={async () => {
 await approveReconciliation(r.id);
 toast.success('Approved');
 await refreshCurrentView();
 }}>
 Approve
 </Button>)}
 </div>
 </div>))}
 </div>
 </>)}
 </TabsContent>

 <TabsContent value="reports" className="mt-4 space-y-4">
 {tabLoading && activeTab === 'reports' ? (
 <ModuleLoading />) : (
 <>
 <div className="flex flex-wrap items-end gap-3">
 <div className="space-y-1">
 <Label>Report Date</Label>
 <Input type="date" value={reportDate} onChange={(e) => setReportDate(e.target.value)} />
 </div>
 <Button
 className="bg-amber-500 hover:bg-amber-600"
 onClick={async () => {
 try {
 await generateDailyReport(reportDate);
 toast.success('Report generated');
 await refreshCurrentView();
 } catch (err) {
 toast.error(err instanceof Error ? err.message : 'Failed');
 }
 }}
 >
 Generate Report
 </Button>
 </div>

 <div className="space-y-2">
 {reports.map((r) => (
 <div key={r.id} className="rounded-lg border p-3 text-sm">
 <div className="flex justify-between">
 <span className="font-medium">{r.report_date} · {r.basis === 'MYT_LEDGER_V1' ? 'Lejar MYT' : 'Ringkasan lama'}</span>
 <span className="text-muted-foreground">{r.branch?.branch_name ?? 'Org-wide'}</span>
 </div>
 <div className="mt-2 grid grid-cols-2 gap-2 sm:grid-cols-4">
 <div>QR: {fmt(r.total_qr)}</div>
 <div>Cash: {fmt(r.total_cash_collected)}</div>
 <div>Banked: {fmt(r.total_banked)}</div>
 <div>Outstanding: {fmt(r.outstanding_cash)}</div>
 </div>
 </div>))}
 </div>
 </>)}
 </TabsContent>
 </Tabs>
 </>)}
 {portalCaptureReview && canReviewFiuuVt && (
 <FiuuPortalCaptureForm
  key={portalCaptureReview.id}
  review={portalCaptureReview}
  onClose={() => setPortalCaptureReview(null)}
  onResolved={() => {
   const id = portalCaptureReview.id;
   setFiuuVtReviews((current) => current.filter((review) => review.id !== id));
   setFiuuVtExactReviews((current) => current?.filter((review) => review.id !== id) ?? null);
   setFiuuVtPendingCount((count) => Math.max(0, count - 1));
   void fetchFiuuVtReviews().then((queue) => {
    setFiuuVtReviews(queue.reviews);
    setFiuuVtPendingCount(queue.pending_count);
   }).catch(() => { /* The committed result remains visible even if refresh fails. */ });
  }}
 />
 )}
 </ModuleLayout>);
}


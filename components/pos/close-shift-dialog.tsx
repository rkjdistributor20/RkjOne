'use client';

import { useEffect, useState } from 'react';
import { toast } from 'sonner';
import { ClientJsonError } from '@/lib/client/fetch-json';
import { closeShift, fetchShiftMembers } from '@/lib/pos/api';
import { formatRM } from '@/lib/pos/utils';
import { mytDateTime, parseMytLocalDateTime } from '@/lib/myt';
import type { PosShiftStaffMember } from '@/lib/pos/types';
import type { ShiftReportTarget } from '@/lib/pos/shift-report';
import { ShiftReportDialog } from '@/components/pos/operations-details';
import { usePosStore } from '@/stores/pos-store';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import {
 Dialog,
 DialogContent,
 DialogDescription,
 DialogFooter,
 DialogHeader,
 DialogTitle,
} from '@/components/ui/dialog';

interface CloseShiftDialogProps {
 open: boolean;
 onOpenChange: (open: boolean) => void;
 onSuccess: () => void;
 onRecoverQr?: () => void;
}

type PendingQr = { order: string | null; amount: number; reason: string };

function toDateTimeLocalValue() {
 return mytDateTime().slice(0, 16).replace(' ', 'T');
}

export function CloseShiftDialog({
 open,
 onOpenChange,
 onSuccess,
 onRecoverQr,
}: CloseShiftDialogProps) {
 const shift = usePosStore((s) => s.shift);
 const branchId = usePosStore((s) => s.branchId);
 const setShift = usePosStore((s) => s.setShift);
 const offlineCount = usePosStore((s) => s.offlineCount);
 const [closingCash, setClosingCash] = useState('');
 const [actualWorkEndedAt, setActualWorkEndedAt] = useState(
 () => toDateTimeLocalValue());
 const [notes, setNotes] = useState('');
 const [loading, setLoading] = useState(false);
 const [activeMembers, setActiveMembers] = useState<PosShiftStaffMember[]>([]);
 const [closedReport, setClosedReport] = useState<ShiftReportTarget | null>(null);
 const [pendingQr, setPendingQr] = useState<PendingQr[] | null>(null);

 const expectedCash = shift
 ? Number(shift.opening_cash) + Number(shift.total_cash)
 : 0;

 useEffect(() => {
 if (open) {
 setPendingQr(null);
 setActualWorkEndedAt(toDateTimeLocalValue());
 }
 }, [open]);

 useEffect(() => {
 if (!open || !branchId || !shift?.id) return;
 fetchShiftMembers(branchId, shift.id)
 .then((res) => {
 setActiveMembers((res.members ?? []).filter((member) => member.status === 'ACTIVE'));
 })
 .catch(() => setActiveMembers([]));
 }, [branchId, open, shift?.id]);

 async function handleClose() {
 if (!shift) return;
 if (offlineCount > 0) {
 toast.error('Selesaikan sync jualan luar talian dahulu sebelum tutup syif');
 return;
 }
 const cash = Number(closingCash);
 if (!closingCash.trim() || !Number.isFinite(cash) || cash < 0) {
 toast.error('Masukkan jumlah tunai sebenar yang sah');
 return;
 }
 if (!actualWorkEndedAt) {
 toast.error('Masukkan waktu tamat bekerja sebenar');
 return;
 }
 const actualEndDate = parseMytLocalDateTime(actualWorkEndedAt);
 if (!actualEndDate) {
 toast.error('Waktu tamat bekerja sebenar tidak sah');
 return;
 }
 const payrollStartAt =
 shift.payroll_started_at ?? shift.business_started_at ?? shift.opened_at;
 const payrollStartDate = new Date(payrollStartAt);
 if (
 !Number.isNaN(payrollStartDate.getTime()) &&
 actualEndDate.getTime() < payrollStartDate.getTime()
 ) {
 toast.error('Waktu tamat bekerja tidak boleh lebih awal daripada mula perniagaan');
 return;
 }
 const variance = cash - expectedCash;
 if (Math.abs(variance) >= 0.01 && notes.trim().length < 5) {
 toast.error('Sila isi nota sebab beza tunai sebelum tutup syif');
 return;
 }
 setLoading(true);
 setPendingQr(null);
 try {
 const { result } = await closeShift(
 shift.id,
 cash,
 notes || undefined,
 actualEndDate.toISOString());
 setShift(null);
 const reviewCount = Number(result.qr_review_count ?? 0);
 const varianceMessage = `Beza tunai: ${formatRM(Number(result.variance ?? 0))}.`;
 if (reviewCount > 0) {
 toast.success('Syif ditutup. Sebahagian transaksi QR masih dalam semakan.', {
 description: `${varianceMessage} QR disahkan: ${formatRM(Number(result.confirmed_qr_rm ?? 0))}. ${reviewCount} rekod QR dalam semakan (${formatRM(Number(result.qr_review_attempt_total_rm ?? 0))}) belum dikira sebagai wang diterima.`,
 duration: 10000,
 });
 } else {
 toast.success(`Syif ditutup. ${varianceMessage}`);
 }
 onOpenChange(false);
 onSuccess();
 if (branchId) setClosedReport({ branchId, shiftId: shift.id });
 } catch (err) {
 if (err instanceof ClientJsonError && err.status === 409 && err.data && typeof err.data === 'object'
  && 'code' in err.data && err.data.code === 'POS_SHIFT_QR_UNRESOLVED') {
  setPendingQr('pending_qr' in err.data && Array.isArray(err.data.pending_qr) ? err.data.pending_qr : []);
 }
 toast.error(err instanceof Error ? err.message : 'Gagal tutup syif');
 } finally {
 setLoading(false);
 }
 }

 return (
 <>
 <Dialog open={open} onOpenChange={onOpenChange}>
 <DialogContent>
 <DialogHeader>
 <DialogTitle>Tutup Syif</DialogTitle>
 <DialogDescription>
 Kira laci tunai dan tutup syif {shift?.shift_number}
 </DialogDescription>
 </DialogHeader>
 {pendingQr && <div className="space-y-2 rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-950" role="status">
  <p className="font-semibold">Syif belum boleh ditutup kerana ada bayaran QR belum muktamad.</p>
  {pendingQr.length > 0 && <ul className="max-h-32 space-y-1 overflow-auto">
   {pendingQr.map((row, index) => <li key={`${row.order}-${index}`}>
    <span className="break-all font-mono">{row.order ?? 'Rujukan belum tersedia'}</span>
    {' · '}{formatRM(Number(row.amount))}{' · '}{row.reason}
   </li>)}
  </ul>}
  <p>Semak pesanan asal di POS. Jika tiada tindakan tersedia, hubungi HQ dengan rujukan tersebut.</p>
  {onRecoverQr && <Button type="button" variant="outline" className="min-h-10" onClick={() => {
   onOpenChange(false);
   onRecoverQr();
  }}>Buka pemulihan QR</Button>}
 </div>}
 <div className="space-y-3 rounded-lg bg-muted/50 p-4 text-sm">
 <div className="flex justify-between">
 <span>Float permulaan</span>
 <span>{formatRM(Number(shift?.opening_cash ?? 0))}</span>
 </div>
 <div className="flex justify-between">
 <span>Jualan tunai</span>
 <span>{formatRM(Number(shift?.total_cash ?? 0))}</span>
 </div>
 <div className="flex justify-between font-semibold">
 <span>Tunai dijangka</span>
 <span>{formatRM(expectedCash)}</span>
 </div>
 <div className="flex justify-between">
 <span>QR yang telah direkod</span>
 <span>{formatRM(Number(shift?.total_qr ?? 0))}</span>
 </div>
 <div className="flex justify-between">
 <span>Jumlah jualan</span>
 <span>{formatRM(Number(shift?.total_sales ?? 0))}</span>
 </div>
 <div className="flex justify-between">
 <span>Transaksi</span>
 <span>{shift?.transaction_count ?? 0}</span>
 </div>
 </div>
 <div className="space-y-2">
 <Label htmlFor="closing-cash">Tunai sebenar dalam laci (RM)</Label>
 <Input
 id="closing-cash"
 type="number"
 min="0"
 step="0.01"
 className="h-12 text-lg"
 value={closingCash}
 onChange={(e) => setClosingCash(e.target.value)}
 placeholder={expectedCash.toFixed(2)}
 />
 </div>
 <div className="space-y-2">
 <Label htmlFor="actual-work-ended-at">Waktu tamat bekerja sebenar (MYT)</Label>
 <Input
 id="actual-work-ended-at"
 type="datetime-local"
 className="h-12 text-lg"
 value={actualWorkEndedAt}
 onChange={(e) => setActualWorkEndedAt(e.target.value)}
 />
 <p className="text-xs text-muted-foreground">
 Waktu ini menjadi rekod tamat kerja sebenar untuk kiraan gaji syif.
 </p>
 </div>
 {activeMembers.length > 1 && (
 <div className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-950">
 <p className="font-semibold">Ada {activeMembers.length} staf aktif dalam syif ini.</p>
 <p className="mt-1 text-xs">
 Tamatkan tugas setiap staf di tab Ringkasan dahulu, kemudian tutup syif. Ini memastikan masa gaji setiap staf tepat.
 </p>
 <div className="mt-2 flex flex-wrap gap-2">
 {activeMembers.map((member) => (
 <span key={member.id} className="rounded-full bg-white px-2 py-1 text-xs">
 {member.full_name}
 </span>))}
 </div>
 </div>)}
 <div className="space-y-2">
 <Label htmlFor="close-notes">Nota</Label>
 <Textarea
 id="close-notes"
 value={notes}
 onChange={(e) => setNotes(e.target.value)}
 rows={2}
 placeholder="Contoh: kurang RM2 sen"
 />
 {offlineCount > 0 && (
 <p className="text-xs font-medium text-red-600">
 Ada {offlineCount} jualan luar talian belum sync. Tutup syif akan dibenarkan selepas sync selesai.
 </p>)}
 </div>
 <DialogFooter>
 <Button variant="outline" onClick={() => onOpenChange(false)}>
 Batal
 </Button>
 <Button
 variant="destructive"
 onClick={handleClose}
 disabled={loading || !closingCash || !actualWorkEndedAt}
 >
 {loading ? 'Menutup...' : 'Tutup Syif'}
 </Button>
 </DialogFooter>
 </DialogContent>
 </Dialog>
 <ShiftReportDialog target={closedReport} onClose={() => setClosedReport(null)} />
 </>);
}

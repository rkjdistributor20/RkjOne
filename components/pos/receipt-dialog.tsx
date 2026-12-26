'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { Loader2, Printer, Share2 } from 'lucide-react';
import { toast } from 'sonner';
import { formatRM } from '@/lib/pos/utils';
import { receiptMytTime } from '@/lib/pos/receipt-format';
import { afterVisibleReceiptFrame, type FiuuVtReceiptTiming } from '@/lib/pos/fiuu-vt-receipt-timing';
import type { SaleResult } from '@/lib/pos/types';
import { openReceiptCashDrawer, printReceiptDirect, type ReceiptPrinterStatus } from '@/lib/pos/receipt-printer-client';
import { ReceiptPrinterSettings } from '@/components/pos/receipt-printer-settings';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Separator } from '@/components/ui/separator';

interface ReceiptDialogProps {
 open: boolean;
 onOpenChange: (open: boolean) => void;
 receipt: SaleResult | null;
 branchName?: string;
 timing?: FiuuVtReceiptTiming;
}

export function ReceiptDialog({ open, onOpenChange, receipt, branchName, timing }: ReceiptDialogProps) {
 const [printerStatus, setPrinterStatus] = useState<ReceiptPrinterStatus | null>(null);
 const [printing, setPrinting] = useState(false);
 const [printerSetupRequest, setPrinterSetupRequest] = useState(0);
 const [autoPrintState, setAutoPrintState] = useState<'idle' | 'printing' | 'printed' | 'failed'>('idle');
 const autoAttemptedKeyRef = useRef<string | null>(null);
 const drawerAttemptedKeyRef = useRef<string | null>(null);
 const receiptNumberRef = useRef<HTMLParagraphElement>(null);
 const measuredPaymentRef = useRef<string | null>(null);

 useEffect(() => {
  if (!open || !receipt || !timing || measuredPaymentRef.current === timing.paymentId) return;
  return afterVisibleReceiptFrame(() => {
   const number = receiptNumberRef.current;
   if (!number || document.visibilityState !== 'visible') return false;
   const box = number.getBoundingClientRect();
   return box.width > 0 && box.height > 0
    && number.contains(document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2));
  }, () => {
   measuredPaymentRef.current = timing.paymentId;
   const visibleAt = Date.now();
   window.setTimeout(() => {
    void fetch(`/api/pos/qr-payments/${encodeURIComponent(timing.paymentId)}/vt-receipt-timing`, {
     method: 'POST',
     headers: { 'Content-Type': 'application/json' },
     keepalive: true,
     body: JSON.stringify({
      handedOffAt: timing.handedOffAt,
      visibleAt,
      status: timing.status,
      recoveryStartedAt: timing.recoveryStartedAt,
     }),
    }).catch(() => undefined);
   }, 0);
  });
 }, [open, receipt, timing]);

 const receiptKey = useMemo(
  () => receipt ? `${receipt.transaction_number}:${receipt.receipt_number}` : null,
  [receipt],
 );

 const selectedIsPaired = Boolean(
  printerStatus?.selectedPrinter
  && printerStatus.pairedPrinters.some((printer) => printer.address === printerStatus.selectedPrinter?.address),
 );
 const directPrinterReady = Boolean(
  printerStatus?.nativeAndroid
  && printerStatus.permissionGranted
  && printerStatus.bluetoothEnabled
  && selectedIsPaired
  && printerStatus.testPrintPassed,
 );

 useEffect(() => {
  setAutoPrintState('idle');
 }, [receiptKey]);

 useEffect(() => {
  if (!open || !receipt || !receiptKey || !directPrinterReady) return;

  const shouldAutoPrint = Boolean(
   printerStatus?.autoPrintEnabled
   && autoAttemptedKeyRef.current !== receiptKey,
  );
  const shouldOpenDrawer = Boolean(
   printerStatus?.cashDrawerEnabled
   && receipt.cash_amount
   && receipt.cash_amount > 0
   && drawerAttemptedKeyRef.current !== receiptKey,
  );
  if (!shouldAutoPrint && !shouldOpenDrawer) return;

  if (shouldAutoPrint) {
   autoAttemptedKeyRef.current = receiptKey;
   setAutoPrintState('printing');
  }
  if (shouldOpenDrawer) drawerAttemptedKeyRef.current = receiptKey;

  void (async () => {
   if (shouldAutoPrint) {
    try {
     const result = await printReceiptDirect(receipt, branchName, { automatic: true });
     setAutoPrintState('printed');
     if (!result.skipped) toast.success(`Resit dicetak automatik melalui ${result.printerName}.`);
    } catch (error) {
     setAutoPrintState('failed');
     setPrinterSetupRequest((current) => current + 1);
     toast.error(error instanceof Error
      ? `Auto-cetak gagal: ${error.message}`
      : 'Auto-cetak gagal. Transaksi selamat; tekan Cetak terus untuk cuba semula.');
    }
   }

   if (shouldOpenDrawer) {
    try {
     const result = await openReceiptCashDrawer({ automatic: true, receiptKey });
     if (!result.skipped) toast.success('Cash drawer dibuka untuk bayaran tunai.');
    } catch (error) {
     toast.error(error instanceof Error
      ? `Cash drawer gagal dibuka: ${error.message}`
      : 'Cash drawer gagal dibuka. Transaksi dan resit kekal selamat.');
    }
   }
  })();
 }, [
  branchName,
  directPrinterReady,
  open,
  printerStatus?.autoPrintEnabled,
  printerStatus?.cashDrawerEnabled,
  receipt,
  receiptKey,
 ]);

 if (!receipt) return null;
 const soldAt = receiptMytTime(receipt);

 async function handlePrint() {
  if (!directPrinterReady) {
   if (printerStatus?.nativeAndroid) {
    setPrinterSetupRequest((current) => current + 1);
    toast.error('Pilih printer dan jalankan Cetak ujian dahulu.');
    return;
   }
   window.print();
   return;
  }

  setPrinting(true);
  try {
   const result = await printReceiptDirect(receipt!, branchName);
   toast.success(`Resit dihantar ke ${result.printerName}.`);
  } catch (error) {
   setPrinterSetupRequest((current) => current + 1);
   toast.error(error instanceof Error ? error.message : 'Cetakan Bluetooth gagal. Gunakan Cetak sistem.');
  } finally {
   setPrinting(false);
  }
 }

 async function handleShare() {
  const text = [
   'RKJ One - Roti Kaya Junus',
   branchName ?? '',
   `Receipt: ${receipt!.receipt_number}`,
   `TX: ${receipt!.transaction_number}`,
   soldAt ?? '',
   '---',
   ...receipt!.items.map((item) => `${item.quantity}x ${item.name} - ${formatRM(item.line_total)}`),
   '---',
   `Total: ${formatRM(receipt!.total)}`,
   receipt!.change_amount > 0 ? `Change: ${formatRM(receipt!.change_amount)}` : '',
   'Terima kasih!',
  ].filter(Boolean).join('\n');

  try {
   if (navigator.share) {
    await navigator.share({ title: 'RKJ Receipt', text });
   } else {
    await navigator.clipboard.writeText(text);
    toast.success('Teks resit disalin.');
   }
  } catch (error) {
   if (error instanceof Error && error.name !== 'AbortError') toast.error('Resit tidak dapat dikongsi.');
  }
 }

 return (
  <Dialog open={open} onOpenChange={onOpenChange}>
   <DialogContent className="max-h-[92dvh] overflow-y-auto sm:max-w-md">
    <DialogHeader><DialogTitle className="text-center">Resit pelanggan</DialogTitle></DialogHeader>

    <div id="pos-receipt" className="space-y-3 font-mono text-sm">
     <div className="text-center">
      <p className="font-bold">ROTI KAYA JUNUS</p>
      <p className="text-xs text-muted-foreground">{branchName}</p>
      <p className="text-xs" ref={receiptNumberRef}>{receipt.receipt_number}</p>
      <p className="text-xs">{receipt.transaction_number}</p>
      {soldAt && <p className="text-xs">{soldAt}</p>}
     </div>
     <Separator />
     {receipt.items.map((item, index) => (
      <div key={`${item.sku}-${index}`} className="flex justify-between gap-2">
       <span className="min-w-0 flex-1 break-words">{item.quantity}x {item.name}</span>
       <span>{formatRM(item.line_total)}</span>
      </div>
     ))}
     <Separator />
     {receipt.discount > 0 && (
      <>
       <div className="flex justify-between"><span>Subtotal</span><span>{formatRM(receipt.subtotal)}</span></div>
       <div className="flex justify-between"><span>Diskaun</span><span>-{formatRM(receipt.discount)}</span></div>
      </>
     )}
     <div className="flex justify-between font-bold"><span>JUMLAH</span><span>{formatRM(receipt.total)}</span></div>
     {receipt.change_amount > 0 && <div className="flex justify-between"><span>Baki</span><span>{formatRM(receipt.change_amount)}</span></div>}
     <p className="pt-2 text-center text-xs">Terima kasih!</p>
    </div>

    <ReceiptPrinterSettings expandRequest={printerSetupRequest} onStatusChange={setPrinterStatus} />
    {printerStatus?.autoPrintEnabled && (
     <p className={`rounded-lg px-3 py-2 text-xs ${autoPrintState === 'failed' ? 'bg-red-50 text-red-900' : 'bg-emerald-50 text-emerald-900'}`} aria-live="polite">
      {autoPrintState === 'printing'
       ? 'Auto-cetak: menghantar resit ke printer...'
       : autoPrintState === 'printed'
        ? 'Auto-cetak selesai. Gunakan Cetak terus jika pelanggan perlukan salinan.'
        : autoPrintState === 'failed'
         ? 'Auto-cetak gagal, tetapi transaksi selamat. Semak printer atau tekan Cetak terus.'
         : 'Auto-cetak aktif dan akan bermula selepas printer disahkan.'}
     </p>
    )}
    <p className="sr-only" aria-live="assertive">{printing || autoPrintState === 'printing' ? 'Resit sedang dihantar ke printer.' : ''}</p>

    <DialogFooter className="grid grid-cols-2 gap-2 sm:grid-cols-2">
     <Button variant="outline" onClick={() => void handleShare()}><Share2 className="mr-2 h-4 w-4" /> Kongsi</Button>
     <Button className="bg-amber-500 hover:bg-amber-600" onClick={() => void handlePrint()} disabled={printing}>
      {printing ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Printer className="mr-2 h-4 w-4" />}
      {directPrinterReady ? 'Cetak terus' : printerStatus?.nativeAndroid ? 'Sedia printer' : 'Cetak sistem'}
     </Button>
    </DialogFooter>
   </DialogContent>
  </Dialog>
 );
}

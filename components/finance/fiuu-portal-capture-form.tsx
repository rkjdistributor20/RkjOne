'use client';

import { useRef, useState, type FormEvent } from 'react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { submitFiuuPortalCapture } from '@/lib/finance/fiuu-portal-capture';
import type { FiuuVtProviderErrorReview } from '@/lib/finance/types';

export function FiuuPortalCaptureForm({ review, onClose, onResolved }: {
 review: FiuuVtProviderErrorReview;
 onClose: () => void;
 onResolved: () => void;
}) {
 const inFlight = useRef(false);
 const [submitting, setSubmitting] = useState(false);
 const [paidAtMyt, setPaidAtMyt] = useState('');
 const [notes, setNotes] = useState('');
 const [confirmed, setConfirmed] = useState(false);
 const [error, setError] = useState<string | null>(null);
 const [result, setResult] = useState<{ receiptNumber: string | null } | null>(null);

 async function submit(event: FormEvent<HTMLFormElement>) {
  event.preventDefault();
  if (inFlight.current || result) return;
  inFlight.current = true;
  setSubmitting(true);
  setError(null);
  try {
   setResult(await submitFiuuPortalCapture(review, { paidAtMyt, notes, confirmed }));
   onResolved();
  } catch (err) {
   setError(err instanceof Error ? err.message : 'Padanan belum dapat disahkan. Semak audit sebelum menghantar semula.');
  } finally {
   inFlight.current = false;
   setSubmitting(false);
  }
 }

 return (
  <Dialog open onOpenChange={(open) => { if (!open && !inFlight.current) onClose(); }}>
   <DialogContent className="sm:max-w-lg" showCloseButton={!submitting}>
    <DialogHeader>
     <DialogTitle>Padankan Caj Captured</DialogTitle>
     <DialogDescription>Catat bayaran yang sudah ditangkap oleh Fiuu pada pesanan dan syif asal. Tiada caj baharu dibuat.</DialogDescription>
    </DialogHeader>
    <dl className="grid gap-2 rounded-lg border p-3">
     <div><dt>Cawangan</dt><dd className="font-semibold">{review.branch?.branch_code} {review.branch?.branch_name}</dd></div>
     <div><dt>Order ID</dt><dd className="break-all font-mono text-xs">{review.order_id}</dd></div>
     <div><dt>ID Fiuu · Amaun bil</dt><dd className="font-semibold">{review.provider_transaction_id} · RM {Number(review.amount_rm).toFixed(2)}</dd></div>
    </dl>
    {result ? (
     <>
      <p role="status" className="rounded-lg bg-emerald-50 p-3 text-emerald-950">
       Jualan asal telah direkodkan. {result.receiptNumber ? `Resit: ${result.receiptNumber}.` : 'Semak resit pada jualan asal.'}
      </p>
      <Button type="button" onClick={onClose}>Tutup</Button>
     </>
    ) : (
     <form onSubmit={(event) => void submit(event)} noValidate className="grid gap-3">
      <div className="grid gap-1.5">
       <Label htmlFor="fiuu-capture-paid-on">Paid On (waktu Malaysia)</Label>
       <Input id="fiuu-capture-paid-on" value={paidAtMyt} onChange={(event) => setPaidAtMyt(event.target.value)}
        placeholder="YYYY-MM-DD HH:mm:ss" disabled={submitting} autoComplete="off" required />
      </div>
      <div className="grid gap-1.5">
       <Label htmlFor="fiuu-capture-notes">Catatan bukti portal</Label>
       <Textarea id="fiuu-capture-notes" value={notes} onChange={(event) => setNotes(event.target.value)}
        disabled={submitting} maxLength={1000} required />
      </div>
      <label className="flex items-start gap-2">
       <input type="checkbox" className="mt-1" checked={confirmed} disabled={submitting}
        onChange={(event) => setConfirmed(event.target.checked)} />
       Saya sahkan portal Fiuu menunjukkan Captured dan rujukan, ID Fiuu serta amaun bil yang sama.
      </label>
      {error && <p role="alert" className="rounded-lg bg-red-50 p-2 text-red-950">{error}</p>}
      <div className="flex flex-wrap justify-end gap-2">
       <Button type="button" variant="outline" onClick={onClose} disabled={submitting}>Kembali</Button>
       <Button type="submit" disabled={submitting}>{submitting ? 'Menghantar padanan…' : 'Sahkan & Rekod Resit'}</Button>
      </div>
     </form>
    )}
   </DialogContent>
  </Dialog>
 );
}

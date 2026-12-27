export type FiuuVtStatusReceiptTiming = {
 attemptId: string;
 nativeReceivedAt: number | null;
 webReceivedAt: number;
 resultAcceptedAt: number;
};

export type FiuuVtReceiptTiming = {
 paymentId: string;
 handedOffAt: number;
 recoveryStartedAt?: number;
 recoverySource?: 'manual' | 'reconnect';
 offlineAt?: number;
 transport?: 'wifi' | 'cellular' | 'unknown';
 status: FiuuVtStatusReceiptTiming | null;
};

export function reportFiuuVtTiming(paymentId: string, measurements: object) {
 void fetch(`/api/pos/qr-payments/${encodeURIComponent(paymentId)}/vt-receipt-timing`, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  keepalive: true,
  body: JSON.stringify(measurements),
 }).catch(() => undefined);
}

// Two frame callbacks give the browser a paint opportunity. The caller supplies
// the visibility test for the receipt, including whether another dialog covers it.
export function afterVisibleReceiptFrame(isVisible: () => boolean, onVisible: () => void) {
 const startedAt = performance.now();
 let previousFrameVisible = false;
 let frame = requestAnimationFrame(check);

 function check() {
  const visible = isVisible();
  if (visible && previousFrameVisible) {
   onVisible();
   return;
  }
  previousFrameVisible = visible;
  if (performance.now() - startedAt < 2_000) frame = requestAnimationFrame(check);
 }

 return () => cancelAnimationFrame(frame);
}

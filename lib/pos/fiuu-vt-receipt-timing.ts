export function measuresFiuuVtReceiptTiming(branchCode: string | null | undefined) {
 return branchCode === 'BR019' || branchCode === 'BR034';
}

export type FiuuVtStatusReceiptTiming = {
 attemptId: string;
 nativeReceivedAt: number | null;
 webReceivedAt: number;
 resultAcceptedAt: number;
};

export type FiuuVtReceiptTiming = {
 paymentId: string;
 handedOffAt: number;
 status: FiuuVtStatusReceiptTiming | null;
};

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

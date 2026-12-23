import { afterEach, expect, it, vi } from 'vitest';
import { afterVisibleReceiptFrame } from './fiuu-vt-receipt-timing';

afterEach(() => vi.unstubAllGlobals());

function frameClock() {
 let nextFrame = 0;
 const frames = new Map<number, FrameRequestCallback>();
 vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
  frames.set(++nextFrame, callback);
  return nextFrame;
 });
 vi.stubGlobal('cancelAnimationFrame', (id: number) => frames.delete(id));
 return () => {
  for (const [id, callback] of Array.from(frames)) {
   frames.delete(id);
   callback(performance.now());
  }
 };
}

it('reports only after two visible frames and only once', () => {
 const tick = frameClock();
 let visible = false;
 const report = vi.fn();
 afterVisibleReceiptFrame(() => visible, report);
 tick();
 visible = true;
 tick();
 visible = false;
 tick();
 visible = true;
 tick();
 expect(report).not.toHaveBeenCalled();
 tick();
 tick();
 expect(report).toHaveBeenCalledTimes(1);
});

it('cancels the measurement if the receipt closes', () => {
 const tick = frameClock();
 const report = vi.fn();
 const cancel = afterVisibleReceiptFrame(() => true, report);
 tick();
 cancel();
 tick();
 expect(report).not.toHaveBeenCalled();
});

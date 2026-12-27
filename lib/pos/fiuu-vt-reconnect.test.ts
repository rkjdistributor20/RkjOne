import { describe, expect, it } from 'vitest';
import { fiuuVtNetworkTransport, mayResumeFiuuVtStatus, noteFiuuVtOffline } from './fiuu-vt-reconnect';

describe('Fiuu VT reconnect eligibility', () => {
 it('requires a real same-order disconnect and reconnect', () => {
  const offline = noteFiuuVtOffline(null, 'original', 1_000);
  expect(noteFiuuVtOffline(offline, 'original', 2_000)).toBe(offline);
  expect(mayResumeFiuuVtStatus(offline, 'original', 2_000)).toBe(false);
  const reconnected = { ...offline, onlineAt: 2_000 };
  expect(mayResumeFiuuVtStatus(reconnected, 'original', 2_005)).toBe(true);
  expect(mayResumeFiuuVtStatus(reconnected, 'replacement', 2_005)).toBe(false);
  expect(mayResumeFiuuVtStatus(reconnected, 'original', 62_001)).toBe(false);
  expect(mayResumeFiuuVtStatus({ ...reconnected, statusRequested: true }, 'original', 2_005)).toBe(false);
 });

 it('records unknown transport when the browser reports only estimated connection quality', () => {
  expect(fiuuVtNetworkTransport({ effectiveType: '4g' })).toBe('unknown');
  expect(fiuuVtNetworkTransport({ type: 'wifi' })).toBe('wifi');
  expect(fiuuVtNetworkTransport({ type: 'cellular' })).toBe('cellular');
 });
});

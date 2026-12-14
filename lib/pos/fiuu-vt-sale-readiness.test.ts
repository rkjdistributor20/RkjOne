import { afterEach, describe, expect, it, vi } from 'vitest';
import { getFiuuVtFreshSaleReadinessError } from './fiuu-vt-sale-readiness';
import type { PosDeviceManagementStatus } from './types';

describe('fresh VT SALE compatibility', () => {
 afterEach(() => vi.unstubAllEnvs());
 const now = Date.parse('2026-12-14T05:00:00Z');
 const current = { nativeApp: true, packageName: 'com.rkjone.staff', versionCode: 25,
  reportedAt: new Date(now).toISOString() } as PosDeviceManagementStatus;
 function enabled() {
  vi.stubEnv('FIUU_VT_RECOVERY_ENABLED', 'true');
  vi.stubEnv('CRON_SECRET', 'a'.repeat(32));
 }
 it('accepts a current compatible registered-device report', () => {
  enabled();
  expect(getFiuuVtFreshSaleReadinessError(1, current, now)).toBeNull();
 });
 it.each([undefined, null, '1', 0, 2])('rejects old or missing protocol %s', (protocol) => {
  enabled();
  expect(getFiuuVtFreshSaleReadinessError(protocol, current, now)).toContain('Muat semula');
 });
 it.each([
  undefined, { ...current, versionCode: 24 }, { ...current, nativeApp: false },
  { ...current, reportedAt: 'invalid' },
  { ...current, reportedAt: new Date(now - 86400001).toISOString() },
  { ...current, reportedAt: new Date(now + 300001).toISOString() },
 ])('rejects unavailable, outdated, or stale device report %#', (management) => {
  enabled();
  expect(getFiuuVtFreshSaleReadinessError(1, management, now)).not.toBeNull();
 });
 it('requires independent worker runtime readiness', () => {
  enabled();
  vi.stubEnv('FIUU_VT_RECOVERY_ENABLED', 'false');
  expect(getFiuuVtFreshSaleReadinessError(1, current, now)).toContain('Pemulihan');
 });
});

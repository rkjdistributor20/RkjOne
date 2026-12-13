import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
const mocks = vi.hoisted(() => ({ check: vi.fn() }));
vi.mock('../../../../lib/pos/fiuu-vt-recovery-monitor', () => ({ checkFiuuVtRecoveryMonitor: mocks.check }));
import { GET } from './route';
const original = { ...process.env };
const secret = 'independent-monitor-secret-at-least-32-characters';
const request = (authorization = `Bearer ${secret}`) => new Request('https://rkj.one/api/cron/fiuu-vt-monitor',{ headers:{authorization} });
beforeEach(() => {
 vi.clearAllMocks();
 process.env = { ...original, FIUU_VT_RECOVERY_ENABLED:'true',CRON_SECRET:secret };
 vi.spyOn(console,'error').mockImplementation(() => undefined);
 mocks.check.mockResolvedValue(true);
});
afterEach(() => { process.env = { ...original }; vi.restoreAllMocks(); });
describe('independent recovery monitor cron', () => {
 it('requires a valid configured server secret before any DB work', async () => {
  expect((await GET(request('Bearer wrong'))).status).toBe(401);
  process.env.CRON_SECRET='short';
  expect((await GET(request('Bearer short'))).status).toBe(503);
  expect(mocks.check).not.toHaveBeenCalled();
 });
 it('keeps observing even when the recovery worker is disabled', async () => {
  process.env.FIUU_VT_RECOVERY_ENABLED='false';
  expect((await GET(request())).status).toBe(200);
  expect(mocks.check).toHaveBeenCalledTimes(1);
 });
 it.each([[true,200,'recent'],[false,503,'stale']])('reports independently observed freshness %j', async (fresh,status,label) => {
  mocks.check.mockResolvedValue(fresh);
  const response = await GET(request());
  expect(response.status).toBe(status);
  expect(response.headers.get('cache-control')).toBe('no-store');
  await expect(response.json()).resolves.toEqual({ok:fresh,status:label});
 });
 it('reports unavailable monitoring without internal diagnostics', async () => {
  mocks.check.mockResolvedValue(null);
  const response=await GET(request());
  expect(response.status).toBe(503);
  await expect(response.json()).resolves.toEqual({error:'Fiuu recovery monitoring is unavailable'});
 });
});

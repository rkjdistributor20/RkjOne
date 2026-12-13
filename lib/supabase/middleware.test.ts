import { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { isPublicApiPath } from './public-api-paths';

const mock = vi.hoisted(() => ({ createServerClient: vi.fn(), getUser: vi.fn() }));
vi.mock('@supabase/ssr', () => ({ createServerClient: mock.createServerClient }));
import { updateSession } from './middleware';

describe('Supabase middleware Auth availability', () => {
 beforeEach(() => {
  vi.resetAllMocks();
  mock.createServerClient.mockReturnValue({ auth: { getUser: mock.getUser } });
 });
 it('lets only the exact credential POST authenticate in its own handler', async () => {
  const response = await updateSession(new NextRequest('https://rkj.one/api/auth/login', { method: 'POST' }));
  expect(response.headers.get('x-middleware-next')).toBe('1');
  expect(mock.getUser).not.toHaveBeenCalled();
 });
 it.each(['GET', 'HEAD'])('does not call Auth on exact public diagnostics (%s) even with a stale cookie', async (method) => {
  for (const path of ['/api/health', '/api/release']) {
   const response = await updateSession(new NextRequest(`https://rkj.one${path}`, {
    method, headers: { cookie: 'sb-test-auth-token=stale' },
   }));
   expect(response.headers.get('x-middleware-next')).toBe('1');
  }
  expect(mock.createServerClient).not.toHaveBeenCalled();
 });
 it.each(['GET', 'HEAD'])('serves the exact public Gmail overview without Auth (%s)', async (method) => {
  const response = await updateSession(new NextRequest('https://rkj.one/fiuu-gmail-reconciliation', {
   method, headers: { cookie: 'sb-test-auth-token=stale' },
  }));
  expect(response.headers.get('x-middleware-next')).toBe('1');
  expect(mock.createServerClient).not.toHaveBeenCalled();
 });
 it('does not make child, write, or Finance routes public with the Gmail overview', async () => {
  mock.getUser.mockResolvedValue({ data: { user: null }, error: { status: 400 } });
  for (const [path, method] of [
   ['/fiuu-gmail-reconciliation/details', 'GET'],
   ['/fiuu-gmail-reconciliation', 'POST'],
   ['/finance', 'GET'],
  ]) {
   const response = await updateSession(new NextRequest(`https://rkj.one${path}`, { method }));
   expect(new URL(response.headers.get('location')!).pathname).toBe('/login');
  }
  expect(mock.getUser).toHaveBeenCalledTimes(3);
 });
 it('does not extend the bypass to neighboring URLs or non-read methods', async () => {
  mock.getUser.mockResolvedValue({ data: { user: null }, error: { status: 400 } });
  expect((await updateSession(new NextRequest('https://rkj.one/api/health/extra'))).status).toBe(401);
  await updateSession(new NextRequest('https://rkj.one/api/health', { method: 'POST' }));
  expect(mock.getUser).toHaveBeenCalledTimes(2);
 });
 it('does not mistake a temporary Auth error for a session that must sign in again', async () => {
  mock.getUser.mockResolvedValue({ data: { user: null }, error: { status: 504 } });
  const api = await updateSession(new NextRequest('https://rkj.one/api/pos/device'));
  expect(api.status).toBe(503);
  expect(await api.json()).toMatchObject({ code: 'AUTH_SERVICE_UNAVAILABLE' });
  const page = await updateSession(new NextRequest('https://rkj.one/pos'));
  expect(new URL(page.headers.get('location')!).searchParams.get('error')).toBe('auth_unavailable');
 });
 it('still denies a request with no valid user or session', async () => {
  mock.getUser.mockResolvedValue({ data: { user: null }, error: { status: 400 } });
  const response = await updateSession(new NextRequest('https://rkj.one/api/pos/device'));
  expect(response.status).toBe(401);
 });
});

describe('Supabase middleware public API allowlist', () => {
 it('allows only the exact public release metadata route', () => {
  expect(isPublicApiPath('/api/release')).toBe(true);
  expect(isPublicApiPath('/api/release/')).toBe(false);
  expect(isPublicApiPath('/api/release/extra')).toBe(false);
 });

 it('allows the exact Fiuu VT recovery cron route to use bearer authentication', () => {
  expect(isPublicApiPath('/api/cron/fiuu-vt-recover')).toBe(true);
 });

 it('does not allow related or suffixed cron paths without a user session', () => {
  expect(isPublicApiPath('/api/cron/fiuu-vt-recover/')).toBe(false);
  expect(isPublicApiPath('/api/cron/fiuu-vt-recover/extra')).toBe(false);
  expect(isPublicApiPath('/api/cron/other')).toBe(false);
 });

 it('preserves the existing exact public webhook allowlist', () => {
  expect(isPublicApiPath('/api/pos/qr-payments/webhook')).toBe(true);
  expect(isPublicApiPath('/api/pos/qr-payments/webhook/extra')).toBe(false);
 });
});

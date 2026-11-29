import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
 createLoginClient: vi.fn(),
 signInWithPassword: vi.fn(),
 signOut: vi.fn(),
 from: vi.fn(),
 select: vi.fn(),
 eq: vi.fn(),
 maybeSingle: vi.fn(),
 commitSession: vi.fn(),
}));
vi.mock('@/lib/security/rate-limit', () => ({ enforceRateLimit: () => null }));
vi.mock('@/lib/supabase/server', () => ({ createLoginClient: mocks.createLoginClient }));

import { POST } from './route';

function login(body: unknown = { email: ' Operator@Example.invalid ', password: 'test-only' }) {
 return POST(new Request('https://rkj.one/api/auth/login', {
  method: 'POST', body: JSON.stringify(body),
 }));
}

describe('RKJ Staff login', () => {
 beforeEach(() => {
  vi.resetAllMocks();
  mocks.createLoginClient.mockResolvedValue({
   commitSession: mocks.commitSession,
   supabase: {
    auth: { signInWithPassword: mocks.signInWithPassword, signOut: mocks.signOut },
    from: mocks.from,
   },
  });
  mocks.signInWithPassword.mockResolvedValue({
   data: { user: { id: 'operator-1' }, session: {} }, error: null,
  });
  mocks.from.mockReturnValue({ select: mocks.select });
  mocks.select.mockReturnValue({ eq: mocks.eq });
  mocks.eq.mockReturnValue({ maybeSingle: mocks.maybeSingle });
  mocks.maybeSingle.mockResolvedValue({
   data: { status: 'ACTIVE', role: 'STAFF' }, error: null,
  });
 });

 it('commits authenticated cookies only after the exact active profile is verified', async () => {
  const response = await login();
  expect(response.status).toBe(200);
  expect(response.headers.get('cache-control')).toBe('private, no-store');
  expect(await response.json()).toEqual({ success: true, role: 'STAFF' });
  expect(mocks.signInWithPassword).toHaveBeenCalledWith({
   email: 'operator@example.invalid', password: 'test-only',
  });
  expect(mocks.eq).toHaveBeenCalledWith('id', 'operator-1');
  expect(mocks.commitSession).toHaveBeenCalledTimes(1);
  expect(mocks.maybeSingle.mock.invocationCallOrder[0])
   .toBeLessThan(mocks.commitSession.mock.invocationCallOrder[0]);
  expect(mocks.signOut).not.toHaveBeenCalled();
 });

 it.each([
  { status: 500, code: 'unexpected_failure' },
  { status: 504, code: 'request_timeout' },
  { name: 'AuthRetryableFetchError', status: 0 },
 ])('reports an Auth outage without classifying credentials or mutating sessions', async error => {
  mocks.signInWithPassword.mockResolvedValue({ data: { user: null, session: null }, error });
  const response = await login();
  expect(response.status).toBe(503);
  expect(await response.json()).toMatchObject({ code: 'AUTH_SERVICE_UNAVAILABLE' });
  expect(mocks.from).not.toHaveBeenCalled();
  expect(mocks.commitSession).not.toHaveBeenCalled();
  expect(mocks.signOut).not.toHaveBeenCalled();
 });

 it('does not describe an unreachable profile as missing or revoke valid sessions', async () => {
  mocks.maybeSingle.mockResolvedValue({ data: null, error: { code: 'PGRST003' } });
  const response = await login();
  expect(response.status).toBe(503);
  expect(await response.json()).toMatchObject({ code: 'PROFILE_SERVICE_UNAVAILABLE' });
  expect(mocks.commitSession).not.toHaveBeenCalled();
  expect(mocks.signOut).not.toHaveBeenCalled();
 });

 it.each([null, { status: 'INACTIVE', role: 'STAFF' }])('denies a genuinely missing or inactive profile', async data => {
  mocks.maybeSingle.mockResolvedValue({ data, error: null });
  expect((await login()).status).toBe(403);
  expect(mocks.commitSession).not.toHaveBeenCalled();
  expect(mocks.signOut).not.toHaveBeenCalled();
 });

 it.each([[400, 401], [429, 429]])('distinguishes invalid credentials from upstream rate limiting', async (status, expected) => {
  mocks.signInWithPassword.mockResolvedValue({
   data: { user: null, session: null }, error: { status, code: 'invalid_credentials', message: 'internal' },
  });
  const response = await login();
  expect(response.status).toBe(expected);
  expect(await response.text()).not.toContain('internal');
  expect(mocks.commitSession).not.toHaveBeenCalled();
 });

 it('rejects a null request body without contacting Auth', async () => {
  expect((await login(null)).status).toBe(400);
  expect(mocks.createLoginClient).not.toHaveBeenCalled();
 });
});

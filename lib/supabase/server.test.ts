import { beforeEach, describe, expect, it, vi } from 'vitest';

const mock = vi.hoisted(() => ({
 cookies: vi.fn(),
 getAll: vi.fn(),
 set: vi.fn(),
 createServerClient: vi.fn(),
}));
vi.mock('next/headers', () => ({ cookies: mock.cookies }));
vi.mock('@supabase/ssr', () => ({ createServerClient: mock.createServerClient }));

import { createLoginClient } from './server';

describe('login cookie staging', () => {
 beforeEach(() => {
  vi.resetAllMocks();
  mock.cookies.mockResolvedValue({ getAll: mock.getAll, set: mock.set });
  mock.getAll.mockReturnValue([{ name: 'session.0', value: 'existing' }]);
 });
 it('stages replacement and stale chunk deletion without writing before explicit commit', async () => {
  const login = await createLoginClient();
  const adapter = mock.createServerClient.mock.calls[0][2].cookies;
  expect(adapter.getAll()).toEqual([{ name: 'session.0', value: 'existing' }]);
  adapter.setAll([{ name: 'session.0', value: '', options: { maxAge: 0 } }]);
  adapter.setAll([{ name: 'session', value: 'new-session', options: { path: '/' } }]);
  expect(mock.set).not.toHaveBeenCalled();
  expect(adapter.getAll()).toContainEqual({ name: 'session', value: 'new-session' });
  login.commitSession();
  expect(mock.set).toHaveBeenCalledWith('session.0', '', { maxAge: 0 });
  expect(mock.set).toHaveBeenCalledWith('session', 'new-session', { path: '/' });
 });
});

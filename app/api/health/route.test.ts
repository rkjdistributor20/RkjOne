import { beforeEach, describe, expect, it, vi } from 'vitest';

const db = vi.hoisted(() => ({
 create: vi.fn(), from: vi.fn(), select: vi.fn(), limit: vi.fn(), abort: vi.fn(),
}));
vi.mock('@/lib/supabase/admin', () => ({ createAdminClient: db.create }));
import { GET } from './route';

beforeEach(() => {
 vi.resetAllMocks();
 db.create.mockReturnValue({ from: db.from });
 db.from.mockReturnValue({ select: db.select });
 db.select.mockReturnValue({ limit: db.limit });
 db.limit.mockReturnValue({ abortSignal: db.abort });
});

describe('public production database probe', () => {
 it('reports ready only after a bounded, cookie-free read', async () => {
  db.abort.mockResolvedValue({ error: null });
  const response = await GET();
  expect(response.status).toBe(200);
  expect(response.headers.get('Cache-Control')).toBe('no-store');
  expect(await response.json()).toEqual({ ok: true, status: 'ready' });
  expect(db.from).toHaveBeenCalledWith('branches');
  expect(db.select).toHaveBeenCalledWith('id', { head: true });
  expect(db.limit).toHaveBeenCalledWith(1);
  expect(db.abort).toHaveBeenCalledWith(expect.any(AbortSignal));
 });
 it.each(['error', 'abort'])('returns a generic 503 on a database %s', async (kind) => {
  if (kind === 'error') db.abort.mockResolvedValue({ error: { code: '57014', message: 'internal detail' } });
  else db.abort.mockRejectedValue(new DOMException('internal detail', 'TimeoutError'));
  const response = await GET();
  expect(response.status).toBe(503);
  expect(await response.json()).toEqual({ ok: false, status: 'degraded' });
 });
});

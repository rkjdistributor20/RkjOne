import { NextResponse } from 'next/server';
import { getCurrentProfile } from '@/lib/auth/session';
import { createAdminClient } from '@/lib/supabase/admin';

const ROLES = new Set(['SUPER_ADMIN', 'FINANCE']);
const OWNER_ACTIONS = new Set(['scan_only', 'enable_posting', 'disable', 'reset_stop']);
const ACTIONS = new Set(['scan', 'stop', 'match', ...OWNER_ACTIONS]);
const headers = { 'Cache-Control': 'private, no-store' };

type ReconciliationRpc = {
 rpc(name: 'fiuu_gmail_dashboard' | 'fiuu_gmail_control' | 'fiuu_gmail_post', params: Record<string, string | null>):
 PromiseLike<{ data: unknown; error: { code?: string } | null }>;
};

function respond(body: unknown, status = 200) {
 return NextResponse.json(body, { status, headers });
}

function profileError(profile: Awaited<ReturnType<typeof getCurrentProfile>>) {
 if (!profile) return respond({ error: 'Sesi diperlukan' }, 401);
 if (!ROLES.has(profile.role)) return respond({ error: 'Akses Finance HQ diperlukan' }, 403);
 return null;
}

function validDate(value: string) {
 if (!/^\d{4}-\d{2}-\d{2}$/.test(value) || value.startsWith('0000')) return false;
 const date = new Date(`${value}T00:00:00Z`);
 return Number.isFinite(date.getTime()) && date.toISOString().startsWith(`${value}T`);
}

export async function GET(request: Request) {
 const profile = await getCurrentProfile();
 const denied = profileError(profile);
 if (denied || !profile) return denied!;

 const query = new URL(request.url).searchParams;
 const branch = query.get('branch');
 const from = query.get('from');
 const through = query.get('through');
 const shift = query.get('shift');
 if ((branch && !/^[A-Za-z0-9_-]{1,32}$/.test(branch)) || (from && !validDate(from))
  || (through && !validDate(through)) || (from && through && from > through)
  || (shift && !['OPEN', 'CLOSED'].includes(shift))) return respond({ error: 'Penapis tidak sah' }, 400);

 const db = createAdminClient() as unknown as ReconciliationRpc;
 const { data, error } = await db.rpc('fiuu_gmail_dashboard', {
  p_organization_id: profile.organization_id, p_actor_id: profile.id,
  p_branch: branch || null, p_from: from || null, p_through: through || null, p_shift: shift || null,
 });
 if (error || !data) return respond({ error: 'Dashboard rekonsiliasi tidak tersedia' }, error?.code === '42501' ? 403 : 503);
 return respond(data);
}

export async function POST(request: Request) {
 const profile = await getCurrentProfile();
 const denied = profileError(profile);
 if (denied || !profile) return denied!;
 if (request.headers.get('origin') !== new URL(request.url).origin
  || !/^application\/json(?:\s*;|$)/i.test(request.headers.get('content-type') ?? '')) {
  return respond({ error: 'Permintaan tidak sah' }, 403);
 }
 const body = await request.json().catch(() => null) as { action?: unknown; messageId?: unknown } | null;
 const action = body?.action;
 if (typeof action !== 'string' || !ACTIONS.has(action)) return respond({ error: 'Tindakan tidak sah' }, 400);
 if (OWNER_ACTIONS.has(action) && profile.role !== 'SUPER_ADMIN') return respond({ error: 'Akses Super Admin diperlukan' }, 403);
 const args = { p_organization_id: profile.organization_id, p_actor_id: profile.id };
 if (action === 'match') {
  const messageId = body?.messageId;
  if (typeof messageId !== 'string' || !/^[0-9a-f]{10,32}$/.test(messageId)) {
   return respond({ error: 'Rujukan e-mel tidak sah' }, 400);
  }
  const db = createAdminClient() as unknown as ReconciliationRpc;
  const { data, error } = await db.rpc('fiuu_gmail_post', { ...args, p_message_id: messageId });
  if (error) return respond({ error: 'Padanan tidak dapat dipos' }, error.code === '42501' ? 403 : 503);
  const status = (data as { status?: string } | null)?.status;
  if (status !== 'PAID') return respond({ error: 'Transaksi masih memerlukan semakan', status }, 409);
  return respond({ status });
 }

 const db = createAdminClient() as unknown as ReconciliationRpc;
 const { error } = await db.rpc('fiuu_gmail_control', { ...args, p_action: action });
 if (error) return respond({ error: 'Tindakan tidak dapat dilaksanakan' }, error.code === '42501' ? 403 : 409);
 return respond({ status: action === 'scan' ? 'QUEUED' : 'UPDATED' });
}

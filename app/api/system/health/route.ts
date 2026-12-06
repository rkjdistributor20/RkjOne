import { NextResponse } from 'next/server';
import { getCurrentProfile } from '@/lib/auth/session';
import { createAdminClient } from '@/lib/supabase/admin';
import { buildSystemHealthSnapshot } from '@/lib/system/health';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

const noStore = { 'Cache-Control': 'no-store' };

export async function GET() {
 try {
  const profile = await getCurrentProfile();
  if (!profile) {
   return NextResponse.json({ error: 'Tidak dibenarkan' }, { status: 401, headers: noStore });
  }
  if (profile.role !== 'SUPER_ADMIN' && profile.role !== 'ADMIN') {
   return NextResponse.json({ error: 'Akses admin sahaja' }, { status: 403, headers: noStore });
  }
  const supabase = createAdminClient();
  const snapshot = await buildSystemHealthSnapshot(supabase, profile);
  return NextResponse.json({ snapshot }, { headers: noStore });
 } catch {
  // Upstream exceptions can contain internal configuration or credentials.
  return NextResponse.json({ error: 'Gagal semak kesihatan sistem' }, { status: 500, headers: noStore });
 }
}

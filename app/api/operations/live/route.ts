import { NextResponse } from 'next/server';
import { getCurrentProfile } from '@/lib/auth/session';
import { createClient } from '@/lib/supabase/server';
import { canReadLiveOperations, readLiveOperations } from '@/lib/dashboard/live-operations';

const json = (body: unknown, status = 200) => NextResponse.json(body, {status,headers:{'Cache-Control':'private, no-store'}});

export async function GET() {
 const profile = await getCurrentProfile();
 if (!profile) return json({error:'Sesi diperlukan'}, 401);
 if (!canReadLiveOperations(profile.role)) return json({error:'Akses operasi ditolak'}, 403);
 try {
  return json(await readLiveOperations(await createClient(), profile));
 } catch {
  return json({error:'Status operasi tidak dapat disahkan'}, 503);
 }
}

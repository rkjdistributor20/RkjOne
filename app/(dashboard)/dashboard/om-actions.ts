'use server';

import { revalidatePath } from 'next/cache';
import type { SupabaseClient } from '@supabase/supabase-js';
import { getCurrentProfile } from '@/lib/auth/session';
import { createClient } from '@/lib/supabase/server';

export type OmActionState = { message: string; ok: boolean } | null;

export async function submitOmAction(_previous: OmActionState, form: FormData): Promise<OmActionState> {
 const profile = await getCurrentProfile();
 if (profile?.role !== 'OPERATION_MANAGER') return { ok: false, message: 'Akses OM diperlukan.' };
 const field = (name: string) => {
  const value = form.get(name);
  return typeof value === 'string' ? value.trim() : '';
 };
 const action = field('action');
 const id = field('id');
 const isUuid = (value: string) => /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(value);
 if (!isUuid(id)) return { ok: false, message: 'Rujukan tindakan tidak sah.' };
 const client = await createClient() as SupabaseClient;
 let error;
 let message;
 if (action === 'ASSIGN' || action === 'REMIND') {
  const [am, branch] = field('assignment').split('/');
  if (action === 'ASSIGN' && (!isUuid(am ?? '') || !isUuid(branch ?? ''))) {
   return { ok: false, message: 'Pilih AM dan cawangannya.' };
  }
  ({ error } = await client.rpc('manage_om_am_task', {
   p_action: action, p_id: id, p_branch: branch || null, p_am: am || null,
   p_title: field('title') || null, p_note: field('note') || null, p_due: field('due') || null,
  }));
  message = action === 'ASSIGN' ? 'Tugasan telah diberikan kepada AM.' : 'Permintaan kemas kini telah dihantar kepada AM.';
 } else if (action === 'APPROVE' || action === 'REJECT') {
  ({ error } = await client.rpc('resolve_om_am_approval', { p_id: id, p_action: action, p_reason: field('reason') || null }));
  message = action === 'APPROVE' ? 'Keputusan kelulusan telah disimpan.' : 'Permohonan telah ditolak.';
 } else {
  return { ok: false, message: 'Tindakan tidak sah.' };
 }
 if (error) {
  console.error('[om-am-action]', error.code);
  return { ok: false, message: error.code === '42501'
   ? 'Rekod ini di luar skop anda atau sudah berubah.'
   : error.code === '22023' ? 'Semak maklumat tindakan yang diisi.'
   : 'Tindakan tidak dapat disimpan. Semak status terkini sebelum mencuba semula.' };
 }
 revalidatePath('/dashboard');
 return { ok: true, message };
}

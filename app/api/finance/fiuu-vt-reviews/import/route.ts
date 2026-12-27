import { createHash } from 'node:crypto';
import { NextResponse } from 'next/server';
import { getCurrentProfile } from '@/lib/auth/session';
import { FIUU_VT_IMPORT_BYTES, parseFiuuVtImport } from '@/lib/pos/fiuu-vt-import';
import { enforceRateLimit } from '@/lib/security/rate-limit';
import { createAdminClient } from '@/lib/supabase/admin';

const ROLES = new Set(['SUPER_ADMIN', 'ADMIN', 'FINANCE']);
const headers = { 'Cache-Control': 'private, no-store' };

export async function POST(request: Request) {
 const profile = await getCurrentProfile();
 if (!profile || !ROLES.has(profile.role)) return new NextResponse(null, { status: profile ? 403 : 401, headers });
 const limit = enforceRateLimit(request, { key: 'fiuu-vt-finance-import', identity: profile.id, limit: 8, windowMs: 60_000 });
 if (limit) return limit;
 const mode = new URL(request.url).searchParams.get('mode');
 if (!request.headers.get('content-type')?.startsWith('text/csv') || (mode !== 'preview' && mode !== 'record')) {
  return NextResponse.json({ error: 'Pilih fail CSV dan mod import yang sah.' }, { status: 400, headers });
 }
 const reader = request.body?.getReader();
 if (!reader) return new NextResponse(null, { status: 400, headers });
 const chunks: Uint8Array[] = [];
 let size = 0;
 try {
  while (true) {
   const { done, value } = await reader.read();
   if (done) break;
   size += value.byteLength;
   if (size > FIUU_VT_IMPORT_BYTES) {
    void reader.cancel().catch(() => undefined);
    return NextResponse.json({ error: 'Fail melebihi 512 KB. Pecahkan eksport mengikut cawangan atau julat tarikh.' }, { status: 413, headers });
   }
   chunks.push(value);
  }
 } catch {
  return NextResponse.json({ error: 'Fail tidak dapat dibaca.' }, { status: 400, headers });
 }
 const csv = Buffer.concat(chunks);
 let evidence: ReturnType<typeof parseFiuuVtImport>;
 try {
  evidence = parseFiuuVtImport(new TextDecoder('utf-8', { fatal: true }).decode(csv));
 } catch (error) {
  return NextResponse.json({ error: error instanceof Error ? error.message : 'CSV tidak sah.' }, { status: 400, headers });
 }
 const sha = createHash('sha256').update(csv).digest('hex');
 if (mode === 'record' && request.headers.get('x-fiuu-preview-sha') !== sha) {
  return NextResponse.json({ error: 'Semak semula fail ini sebelum menyimpan bukti.' }, { status: 409, headers });
 }
 const { data, error } = await createAdminClient().rpc('import_pos_fiuu_vt_review_evidence', {
  p_actor: profile.id, p_source: evidence.source, p_sha: sha, p_rows: evidence.rows, p_record: mode === 'record',
 });
 if (error || !Array.isArray(data)) {
  return NextResponse.json({ error: 'Padanan tidak dapat dijalankan. Cuba semula kemudian.' }, { status: error?.code === '42501' ? 403 : 503, headers });
 }
 return NextResponse.json({ rows: data, sha, source: evidence.source, skipped: evidence.skipped, checkedAt: new Date().toISOString() }, { headers });
}

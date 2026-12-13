import { NextResponse } from 'next/server';
import { hasValidBearerAuthorization } from '../../../../lib/pos/fiuu-vt-recovery-worker';
import { checkFiuuVtRecoveryMonitor } from '../../../../lib/pos/fiuu-vt-recovery-monitor';

export const maxDuration = 30;
const headers = { 'Cache-Control': 'no-store' };

export async function GET(request: Request) {
 const secret = (process.env.CRON_SECRET ?? '').trim();
 if (secret.length < 32) {
  return NextResponse.json({ error: 'Fiuu recovery monitoring is not configured' }, { status: 503, headers });
 }
 if (!hasValidBearerAuthorization(request, secret)) {
  return NextResponse.json({ error: 'Unauthorized' }, { status: 401, headers });
 }
 const recent = await checkFiuuVtRecoveryMonitor();
 if (recent === null) {
  console.error('[pos-fiuu-vt] recovery_monitor_unavailable');
  return NextResponse.json({ error: 'Fiuu recovery monitoring is unavailable' }, { status: 503, headers });
 }
 return NextResponse.json({ ok: recent, status: recent ? 'recent' : 'stale' }, { status: recent ? 200 : 503, headers });
}

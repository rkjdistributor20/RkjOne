import { createFiuuGmailClient } from '../_shared/fiuu-gmail/gmail-client.mjs';

type Claim = { id: string; after: number; before: number; pageToken: string | null };

const env = (name: string) => Deno.env.get(name) ?? '';
const organization = env('FIUU_GMAIL_ORGANIZATION_ID');
const workerKey = env('FIUU_GMAIL_WORKER_KEY');
const dbUrl = env('SUPABASE_URL');
const dbKey = env('SUPABASE_SERVICE_ROLE_KEY');
let gmail: ReturnType<typeof createFiuuGmailClient> | undefined;

async function authorized(request: Request) {
  const presented = request.headers.get('x-fiuu-worker-key') ?? '';
  if (!/^[A-Za-z0-9_-]{43,128}$/.test(workerKey) || !/^[A-Za-z0-9_-]{43,128}$/.test(presented)) return false;
  const digest = async (value: string) => new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value)));
  const [expected, actual] = await Promise.all([digest(workerKey), digest(presented)]);
  return expected.reduce((difference, byte, index) => difference | (byte ^ actual[index]), 0) === 0;
}

async function rpc<T>(name: string, args: Record<string, unknown> = {}): Promise<T> {
  const response = await fetch(`${dbUrl}/rest/v1/rpc/${name}`, {
    method: 'POST', redirect: 'error', signal: AbortSignal.timeout(7000),
    headers: { 'content-type': 'application/json', apikey: dbKey, Authorization: `Bearer ${dbKey}` },
    body: JSON.stringify({ p_organization_id: organization, ...args }),
  }).catch(() => { throw new Error('RECONCILIATION_DB_NETWORK'); });
  if (!response.ok) throw new Error(`RECONCILIATION_DB_HTTP_${response.status}`);
  return response.json();
}

function safeCode(error: unknown) {
  return error instanceof Error && /^(GMAIL|RECONCILIATION)_[A-Z0-9_]{1,60}$/.test(error.message)
    ? error.message : 'RECONCILIATION_UNKNOWN';
}

function gmailClient() {
  return gmail ??= createFiuuGmailClient({
    clientId: env('FIUU_GMAIL_CLIENT_ID'), clientSecret: env('FIUU_GMAIL_CLIENT_SECRET'),
    refreshToken: env('FIUU_GMAIL_REFRESH_TOKEN'), mailbox: env('FIUU_GMAIL_MAILBOX'),
  });
}

async function scan(claim: Claim) {
  let count = 0;
  let nextPage: string | null = null;
  let error: string | null = null;
  try {
    const client = gmailClient();
    const page = await client.listMessages({ after: claim.after, before: claim.before, pageToken: claim.pageToken });
    nextPage = page.nextPageToken;
    for (let start = 0; start < page.ids.length; start += 10) {
      const notices = await Promise.all(page.ids.slice(start, start + 10).map(id => client.getEvidence(id)));
      // The database checks the lease and stop control on every evidence write.
      for (const notice of notices) {
        count++;
        if (notice) await rpc('fiuu_gmail_record', { p_run_id: claim.id, p_evidence: notice });
      }
    }
  } catch (failure) {
    error = safeCode(failure);
  }
  const saved = await rpc<boolean>('fiuu_gmail_finish', {
    p_run_id: claim.id, p_messages: count, p_next_page: nextPage, p_error: error,
  });
  if (!saved) throw new Error('RECONCILIATION_LEASE_LOST');
  if (error) throw new Error(error);
}

Deno.serve(async request => {
  if (request.method !== 'POST') return Response.json({ status: 'METHOD_NOT_ALLOWED' }, { status: 405 });
  if (!await authorized(request)) return Response.json({ status: 'UNAUTHORIZED' }, { status: 401 });
  if (!/^[a-f0-9-]{36}$/i.test(organization) || !dbUrl || !dbKey) {
    return Response.json({ status: 'CONFIGURATION_MISSING' }, { status: 503 });
  }
  const startedAt = Date.now();
  try {
    const claim = await rpc<Claim | null>('fiuu_gmail_claim');
    if (!claim) return Response.json({ status: 'IDLE' });
    await scan(claim);
    const queue = await rpc<string[]>('fiuu_gmail_post_queue');
    for (const id of queue) {
      if (Date.now() - startedAt > 45_000) break;
      await rpc('fiuu_gmail_post', { p_message_id: id });
    }
    return Response.json({ status: 'SCANNED' });
  } catch (error) {
    const status = safeCode(error);
    console.error(status);
    return Response.json({ status }, { status: 503 });
  }
});

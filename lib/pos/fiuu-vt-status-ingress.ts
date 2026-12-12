import { createHmac, timingSafeEqual } from 'node:crypto';

export const VT_STATUS_EVIDENCE_PATH = '/api/pos/fiuu-vt/status-evidence';
const ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const BODY_LIMIT = 4096;
const MAX_SKEW_SECONDS = 120;

export type StatusEvidence = {
 organizationId: string;
 branchId: string;
 paymentId: string;
 attemptId: string;
 orderId: string;
 amountCents: number;
 status: '00' | '5000';
 transactionId: string | null;
};

export type StatusEvidenceResult = 'STORED' | 'DUPLICATE' | 'CONFLICT' | 'OUT_OF_SCOPE';
type ScanScope = { organizationId: string; branchId: string; keyHex: string };
type EvidenceSink = (evidence: StatusEvidence) => Promise<StatusEvidenceResult>;
const BODY_FIELDS = ['opType', 'organizationId', 'branchId', 'paymentId', 'attemptId',
 'orderId', 'amountCents', 'currency', 'status', 'transactionId'] as const;

function parseEvidence(raw: Buffer): StatusEvidence | null {
 let body: Record<string, unknown>;
 try {
  const value: unknown = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(raw));
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  body = value as Record<string, unknown>;
 } catch {
  return null;
 }
 if (Object.keys(body).length !== BODY_FIELDS.length || !BODY_FIELDS.every(key => Object.hasOwn(body, key))) return null;
 const { organizationId, branchId, paymentId, attemptId, orderId, amountCents, status, transactionId } = body;
 if (body.opType !== 'STATUS' || body.currency !== 'MYR'
  || typeof organizationId !== 'string' || !ID.test(organizationId)
  || typeof branchId !== 'string' || !ID.test(branchId)
  || typeof paymentId !== 'string' || !ID.test(paymentId)
  || typeof attemptId !== 'string' || !ID.test(attemptId)
  || typeof orderId !== 'string' || !/^RKJ_[A-Z0-9]{1,60}$/.test(orderId)
  || typeof amountCents !== 'number' || !Number.isInteger(amountCents) || amountCents < 1 || amountCents > 2147483647
  || (status !== '00' && status !== '5000')
  || (transactionId !== null && (typeof transactionId !== 'string' || !/^[a-zA-Z0-9_-]{1,96}$/.test(transactionId)))
  || (status === '00' && transactionId === null)) return null;
 return { organizationId, branchId, paymentId, attemptId, orderId, amountCents, status, transactionId };
}

async function boundedBody(request: Request): Promise<Buffer | null> {
 const reader = request.body?.getReader();
 if (!reader) return Buffer.alloc(0);
 const chunks: Uint8Array[] = [];
 let length = 0;
 try {
  for (;;) {
   const { value, done } = await reader.read();
   if (done) return Buffer.concat(chunks, length);
   length += value.byteLength;
   if (length > BODY_LIMIT) {
    await reader.cancel().catch(() => {});
    return null;
   }
   chunks.push(value);
  }
 } finally {
  reader.releaseLock();
 }
}

const reply = (status: number, outcome: string) => Response.json({ outcome }, {
 status, headers: { 'Cache-Control': 'no-store' },
});

// RKJ internal relay protocol; not the Fiuu native or CloudECR wire format.
// This handler has one write capability: add evidence through the supplied sink.
export async function handleVtStatusEvidence(request: Request, scope: ScanScope | null, sink: EvidenceSink, now = Date.now()) {
 if (!scope || !ID.test(scope.organizationId) || !ID.test(scope.branchId) || !/^[a-f0-9]{64}$/.test(scope.keyHex)) {
  return reply(404, 'DISABLED');
 }
 if (request.method !== 'POST') return reply(405, 'METHOD_NOT_ALLOWED');
 if (request.headers.get('content-type')?.split(';')[0].trim().toLowerCase() !== 'application/json') {
  return reply(415, 'JSON_REQUIRED');
 }
 const timestamp = request.headers.get('x-rkj-status-timestamp') ?? '';
 const signature = request.headers.get('x-rkj-status-signature') ?? '';
 if (!/^\d{10}$/.test(timestamp) || !/^v1=[a-f0-9]{64}$/.test(signature)
  || Math.abs(Math.floor(now / 1000) - Number(timestamp)) > MAX_SKEW_SECONDS) return reply(401, 'NOT_AUTHORIZED');

 let raw: Buffer | null;
 try {
  raw = await boundedBody(request);
 } catch {
  return reply(400, 'INVALID_BODY');
 }
 if (raw === null) return reply(413, 'BODY_TOO_LARGE');
 const expected = createHmac('sha256', Buffer.from(scope.keyHex, 'hex'))
  .update(`rkj-vt-status-evidence/v1.${timestamp}.`).update(raw).digest();
 if (!timingSafeEqual(expected, Buffer.from(signature.slice(3), 'hex'))) return reply(401, 'NOT_AUTHORIZED');

 const evidence = parseEvidence(raw);
 if (!evidence) return reply(422, 'INVALID_STATUS');
 if (evidence.organizationId !== scope.organizationId || evidence.branchId !== scope.branchId) {
  return reply(403, 'OUT_OF_SCOPE');
 }
 try {
  const result = await sink(evidence);
  if (result === 'STORED') return reply(202, result);
  if (result === 'DUPLICATE') return reply(200, result);
  if (result === 'CONFLICT') return reply(409, result);
  if (result === 'OUT_OF_SCOPE') return reply(404, result);
 } catch {
  // Do not return SQL errors, credentials, payloads or provider references.
 }
 return reply(503, 'EVIDENCE_UNAVAILABLE');
}

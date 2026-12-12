import { createHmac, randomBytes, randomUUID } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import { handleVtStatusEvidence, VT_STATUS_EVIDENCE_PATH } from './fiuu-vt-status-ingress';

const now = Date.now();
const scope = { organizationId: randomUUID(), branchId: randomUUID(), keyHex: randomBytes(32).toString('hex') };
const body = { opType: 'STATUS', organizationId: scope.organizationId, branchId: scope.branchId,
 paymentId: randomUUID(), attemptId: randomUUID(), orderId: 'RKJ_SYNTHETIC', amountCents: 250,
 currency: 'MYR', status: '00', transactionId: 'QA-TXN' };

function event(content: string, opts: { at?: number; signBody?: string; key?: string; type?: string } = {}) {
 const timestamp = String(Math.floor(now / 1000) + (opts.at ?? 0));
 const hmac = createHmac('sha256', Buffer.from(opts.key ?? scope.keyHex, 'hex'))
  .update(`rkj-vt-status-evidence/v1.${timestamp}.`).update(opts.signBody ?? content).digest('hex');
 return new Request(`http://localhost${VT_STATUS_EVIDENCE_PATH}`, { method: 'POST', body: content,
  headers: { 'content-type': opts.type ?? 'application/json', 'x-rkj-status-timestamp': timestamp,
   'x-rkj-status-signature': `v1=${hmac}` },
 });
}

describe('isolated VT STATUS evidence ingress', () => {
 it('fails closed when disabled', async () => {
  const sink = vi.fn();
  expect((await handleVtStatusEvidence(event(JSON.stringify(body)), null, sink, now)).status).toBe(404);
  expect(sink).not.toHaveBeenCalled();
 });

 it.each([
  ['wrong key', event(JSON.stringify(body), { key: randomBytes(32).toString('hex') }), 401],
  ['tampered body', event(JSON.stringify({ ...body, amountCents: 251 }), { signBody: JSON.stringify(body) }), 401],
  ['old', event(JSON.stringify(body), { at: -121 }), 401],
  ['future', event(JSON.stringify(body), { at: 121 }), 401],
  ['foreign branch', event(JSON.stringify({ ...body, branchId: randomUUID() })), 403],
  ['foreign organization', event(JSON.stringify({ ...body, organizationId: randomUUID() })), 403],
  ['unsupported media type', event(JSON.stringify(body), { type: 'text/plain' }), 415],
  ['large', event(' '.repeat(4097)), 413],
  ['bad JSON', event('{'), 422],
  ['non-status', event(JSON.stringify({ ...body, opType: 'SALE' })), 422],
  ['success without reference', event(JSON.stringify({ ...body, transactionId: null })), 422],
  ['unknown field', event(JSON.stringify({ ...body, note: 'do not archive' })), 422],
 ])('rejects %s before touching storage', async (_label, request, status) => {
  const sink = vi.fn();
  expect((await handleVtStatusEvidence(request, scope, sink, now)).status).toBe(status);
  expect(sink).not.toHaveBeenCalled();
 });

 it.each([
  ['STORED', 202], ['DUPLICATE', 200], ['CONFLICT', 409], ['OUT_OF_SCOPE', 404],
 ] as const)('maps %s without leaking the stored record', async (outcome, status) => {
  const sink = vi.fn(async () => outcome);
  const response = await handleVtStatusEvidence(event(JSON.stringify(body)), scope, sink, now);
  expect(response.status).toBe(status);
  expect(await response.json()).toEqual({ outcome });
  expect(sink).toHaveBeenCalledExactlyOnceWith({
   organizationId: body.organizationId, branchId: body.branchId, paymentId: body.paymentId,
   attemptId: body.attemptId, orderId: body.orderId, amountCents: 250, status: '00', transactionId: 'QA-TXN',
  });
 });

 it('does not fall back to a payment path when storage fails', async () => {
  const sink = vi.fn().mockRejectedValue(new Error('internal storage details'));
  const response = await handleVtStatusEvidence(event(JSON.stringify(body)), scope, sink, now);
  expect(response.status).toBe(503);
  expect(await response.json()).toEqual({ outcome: 'EVIDENCE_UNAVAILABLE' });
 });
});

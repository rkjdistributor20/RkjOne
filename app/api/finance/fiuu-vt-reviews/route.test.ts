import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
 createAdminClient: vi.fn(),
 getCurrentProfile: vi.fn(),
}));

vi.mock('@/lib/auth/session', () => ({ getCurrentProfile: mocks.getCurrentProfile }));
vi.mock('@/lib/supabase/admin', () => ({ createAdminClient: mocks.createAdminClient }));

import { GET } from './route';

const PROFILE = {
 id: '11111111-1111-4111-8111-111111111111',
 organization_id: '22222222-2222-4222-8222-222222222222',
 role: 'FINANCE',
};

function reviewQuery(rows: Record<string, unknown>[], count = rows.length) {
 const query = {
 select: vi.fn(),
  eq: vi.fn(),
  in: vi.fn(),
  not: vi.fn(),
  or: vi.fn(),
  lte: vi.fn(),
  is: vi.fn(),
 order: vi.fn(),
  limit: vi.fn(async () => ({ data: rows, error: null, count })),
 };
 for (const method of ['select', 'eq', 'in', 'not', 'or', 'lte', 'is', 'order'] as const) {
  query[method].mockReturnValue(query);
 }
 return query;
}

function adminWithRows(rows: Record<string, unknown>[], awaitingRows: Record<string, unknown>[] = []) {
 const query = reviewQuery(rows);
 const awaitingQuery = reviewQuery(awaitingRows);
 const from = vi.fn().mockReturnValueOnce(query).mockReturnValueOnce(awaitingQuery).mockReturnValue(reviewQuery([]));
 return { admin: { from }, query, awaitingQuery };
}

describe('GET /api/finance/fiuu-vt-reviews', () => {
 beforeEach(() => {
 vi.clearAllMocks();
 mocks.getCurrentProfile.mockResolvedValue(PROFILE);
 });

 it('preserves the organization-scoped quarantine queue and redacts secrets', async () => {
 const { admin, query } = adminWithRows([{
 id: '33333333-3333-4333-8333-333333333333',
 amount_rm: 2.5,
 status: 'QUARANTINED',
 provider_order_id: 'RKJ_ORDER_1',
 created_at: '2026-11-21T10:00:00.000Z',
 fiuu_vt_provider_error_code: 'STATUS_TIMEOUT',
 fiuu_vt_provider_error_count: 3,
 fiuu_vt_provider_error_at: '2026-11-21T10:10:00.000Z',
 fiuu_vt_reconciliation_state: 'PROVIDER_ERROR_REVIEW',
 fiuu_vt_review_evidence: { reason: 'timeout', secretKey: 'do-not-return' },
 provider_transaction_id: null,
 provider_result: { opType: 'VOID', errorCode: '5000', secretKey: 'not-in-summary' },
 provider_confirmed_at: null,
 provider_confirmed_by: null,
 paid_at: null,
 failed_at: null,
 transaction_id: null,
 branch: { branch_code: 'BR001', branch_name: 'Juru' },
 }]);
 mocks.createAdminClient.mockReturnValue(admin);

 const response = await GET(new Request('http://localhost/api/finance/fiuu-vt-reviews'));
 const body = await response.json();

 expect(response.status).toBe(200);
 expect(body.pending_count).toBe(1);
 expect(body.reviews[0]).toMatchObject({
 order_id: 'RKJ_ORDER_1',
 review_evidence: { reason: 'timeout', secretKey: '[DILINDUNGI]' },
 last_provider_evidence: { operation: 'VOID', error_code: '5000', status_code: null },
 });
 expect(JSON.stringify(body)).not.toContain('not-in-summary');
 expect(query.eq).toHaveBeenCalledWith('organization_id', PROFILE.organization_id);
 expect(query.eq).toHaveBeenCalledWith('provider', 'fiuu_vt');
 expect(query.in).toHaveBeenCalledWith('status', ['QUARANTINED', 'PAID']);
 expect(query.is).toHaveBeenCalledWith('fiuu_vt_review_archived_at', null);
 expect(query.eq).toHaveBeenCalledWith('fiuu_vt_review_required', true);
 });

 it('lists archived orders separately under Finance organization scope', async () => {
  const archived_at = '2026-12-28T00:00:00Z';
  const { admin, query } = adminWithRows([{ id: 'archived', status: 'QUARANTINED', fiuu_vt_review_archived_at: archived_at }]);
  mocks.createAdminClient.mockReturnValue(admin);
  const response = await GET(new Request('http://localhost/api/finance/fiuu-vt-reviews?archived=1'));
  expect(await response.json()).toMatchObject({ pending_count: 1, reviews: [{ id: 'archived', archived_at }] });
  expect(query.not).toHaveBeenCalledWith('fiuu_vt_review_archived_at', 'is', null);
  expect(query.eq).toHaveBeenCalledWith('organization_id', PROFILE.organization_id);
  expect(admin.from).toHaveBeenCalledTimes(1);
 });

 it('exposes expired locked SALE with STATUS errors to HQ without changing the payment', async () => {
  const { admin, awaitingQuery } = adminWithRows([], [{
   id: '44444444-4444-4444-8444-444444444444',
   status: 'PENDING',
   provider_order_id: 'RKJ_AWAITING_PROVIDER',
   provider_transaction_id: 'TX-MATCH-ONLY',
   fiuu_vt_provider_error_count: 3,
   fiuu_vt_reconciliation_state: null,
   fiuu_vt_review_evidence: null,
   provider_result: { opType: 'STATUS', errorCode: '-100' },
   branch: { branch_code: 'BR010', branch_name: 'Plaza' },
  }]);
  mocks.createAdminClient.mockReturnValue(admin);
  const response = await GET(new Request('http://localhost/api/finance/fiuu-vt-reviews'));
  expect(await response.json()).toMatchObject({
   pending_count: 1,
   reviews: [{
    status: 'PENDING',
    review_state: null,
    automatic_status_matched: false,
    order_id: 'RKJ_AWAITING_PROVIDER',
    last_provider_evidence: { operation: 'STATUS', error_code: '-100' },
   }],
  });
  expect(awaitingQuery.eq).toHaveBeenCalledWith('organization_id', PROFILE.organization_id);
  expect(awaitingQuery.eq).toHaveBeenCalledWith('provider', 'fiuu_vt');
  expect(awaitingQuery.eq).toHaveBeenCalledWith('status', 'PENDING');
  expect(awaitingQuery.eq).toHaveBeenCalledWith('fiuu_vt_review_required', false);
  expect(awaitingQuery.or).toHaveBeenCalledWith(expect.stringContaining(
   'and(fiuu_vt_cashier_released_at.is.null,or(and(provider_sale_reported_at.not.is.null,fiuu_vt_provider_error_count.gt.0,expires_at.lte.',
  ));
  expect(awaitingQuery.or).toHaveBeenCalledWith(expect.stringContaining('and(expires_at.is.null,created_at.lte.'));
  for (const field of ['paid_at', 'transaction_id']) {
   expect(awaitingQuery.is).toHaveBeenCalledWith(field, null);
  }
 });

 it('shows a released and expired payment with an unknown outcome in the Finance queue', async () => {
  const releasedAt = '2026-01-01T00:05:00.000Z';
  const { admin, awaitingQuery } = adminWithRows([], [{
   id: 'released-order',
   status: 'PENDING',
   created_at: '2026-01-01T00:00:00.000Z',
   expires_at: '2026-01-01T00:30:00.000Z',
   fiuu_vt_cashier_released_at: releasedAt,
   fiuu_vt_review_required: false,
   provider_result: { opType: 'SALE', errorCode: '5000' },
  }]);
  mocks.createAdminClient.mockReturnValue(admin);
  const response = await GET(new Request('http://localhost/api/finance/fiuu-vt-reviews'));
  expect(await response.json()).toMatchObject({
   pending_count: 1,
   reviews: [{
    status: 'PENDING',
    operational_attention: { kind: 'RELEASED_PENDING', attention_since: releasedAt, final_status_unknown: true },
    last_provider_evidence: { operation: 'SALE', error_code: '5000' },
   }],
  });
  expect(awaitingQuery.or).toHaveBeenCalledWith(expect.stringContaining(
   'and(fiuu_vt_cashier_released_at.not.is.null,or(expires_at.lte.',
  ));
  expect(awaitingQuery.is).not.toHaveBeenCalledWith('fiuu_vt_cashier_released_at', null);
 });

 it('shows an aged intent with no native callback as operational attention, keeping its outcome unknown', async()=>{
  const {admin,awaitingQuery}=adminWithRows([], [{id:'stalled',status:'PENDING',created_at:'2026-01-01T00:00:00Z',expires_at:'2026-01-01T00:03:00Z',provider_result:null,provider_transaction_id:null,fiuu_vt_review_required:false,fiuu_vt_cashier_released_at:null}]);
  mocks.createAdminClient.mockReturnValue(admin);
  const response=await GET(new Request('http://localhost/api/finance/fiuu-vt-reviews'));
  expect(await response.json()).toMatchObject({reviews:[{status:'PENDING',automatic_status_matched:false,last_provider_evidence:null,operational_attention:{kind:'AGED_PENDING',attention_since:'2026-01-01T00:23:00.000Z',final_status_unknown:true}}]});
  expect(awaitingQuery.or).toHaveBeenCalledWith(expect.stringContaining('expires_at.lte.'));
 });

 it('shows an expired recent SALE error that has no provider transaction ID', async () => {
  const { admin, awaitingQuery } = adminWithRows([], [{
   id: '55555555-5555-4555-8555-555555555555',
   status: 'PENDING',
   provider_order_id: 'RKJ_ORIGINAL',
   provider_transaction_id: null,
   provider_result: { opType: 'SALE', errorCode: '310', errorMessage: 'not disclosed' },
   branch: { branch_code: 'BR003', branch_name: 'Semanggul Utara' },
  }]);
  mocks.createAdminClient.mockReturnValue(admin);
  const response = await GET(new Request('http://localhost/api/finance/fiuu-vt-reviews'));
  expect(await response.json()).toMatchObject({
   pending_count: 1,
   reviews: [{
    status: 'PENDING',
    order_id: 'RKJ_ORIGINAL',
    provider_transaction_id: null,
    last_provider_evidence: { operation: 'SALE', error_code: '310', status_code: null },
   }],
  });
  expect(awaitingQuery.or).toHaveBeenCalledWith(expect.stringMatching(
   /and\(provider_sale_reported_at\.is\.null,provider_result->>opType\.eq\.SALE,provider_result->>errorCode\.not\.is\.null,created_at\.gte\.[^)]+\)/,
  ));
 });

 it('does not duplicate a payment seen on both sides of a quarantine transition', async () => {
  const id = '44444444-4444-4444-8444-444444444444';
  mocks.createAdminClient.mockReturnValue(adminWithRows(
   [{ id, status: 'QUARANTINED' }], [{ id, status: 'PENDING' }],
  ).admin);
  const response = await GET(new Request('http://localhost/api/finance/fiuu-vt-reviews'));
  const body = await response.json();
  expect(body.pending_count).toBe(1);
  expect(body.reviews.map((review: { status: string }) => review.status)).toEqual(['QUARANTINED']);
 });

 it('looks up the exact reference in both organization-scoped review queues', async () => {
  const order = 'RKJ_AAAAAAAABBBB4CCC8DDDEEEEEEEEEEEE';
  const { admin, query, awaitingQuery } = adminWithRows([{ id: 'one', status: 'QUARANTINED', provider_order_id: order }]);
  mocks.createAdminClient.mockReturnValue(admin);
  const response = await GET(new Request(`http://localhost/api/finance/fiuu-vt-reviews?limit=1&orderId=${order.toLowerCase()}`));
  expect(response.status).toBe(200);
  expect(await response.json()).toMatchObject({ reviews: [{ order_id: order }], pending_count: 1 });
  for (const q of [query, awaitingQuery]) {
   expect(q.eq).toHaveBeenCalledWith('organization_id', PROFILE.organization_id);
   expect(q.eq).toHaveBeenCalledWith('provider_order_id', order);
  }
  expect(awaitingQuery.or).toHaveBeenCalledWith(expect.stringMatching(/,fiuu_vt_cashier_released_at\.not\.is\.null$/));
 });

 it('rejects a partial or wildcard order search without querying the database', async () => {
  const response = await GET(new Request('http://localhost/api/finance/fiuu-vt-reviews?orderId=RKJ_%25'));
  expect(response.status).toBe(400);
  expect(mocks.createAdminClient).not.toHaveBeenCalled();
 });

 it('rejects non-finance roles before creating a service client', async () => {
 mocks.getCurrentProfile.mockResolvedValue({ ...PROFILE, role: 'OPERATION_MANAGER' });

 const response = await GET(new Request('http://localhost/api/finance/fiuu-vt-reviews'));

 expect(response.status).toBe(403);
 expect(mocks.createAdminClient).not.toHaveBeenCalled();
 });
});

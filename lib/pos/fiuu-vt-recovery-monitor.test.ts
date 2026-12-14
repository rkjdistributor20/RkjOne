import { afterEach, describe, expect, it, vi } from 'vitest';
import { recordFiuuVtRecoveryObservation } from './fiuu-vt-recovery-monitor';

const originalBranches = process.env.POS_FIUU_VT_BRANCHES;
afterEach(() => {
 if (originalBranches === undefined) delete process.env.POS_FIUU_VT_BRANCHES;
 else process.env.POS_FIUU_VT_BRANCHES = originalBranches;
});

function service(data: unknown = true, error: unknown = null) {
 return { rpc: vi.fn(async () => ({ data, error })) } as unknown as NonNullable<Parameters<typeof recordFiuuVtRecoveryObservation>[2]>;
}

describe('independent recovery observations', () => {
 it('records bounded counters and degradation without payment evidence or free text', async () => {
  process.env.POS_FIUU_VT_BRANCHES = 'BR002,BR001';
  const db = service();
  await expect(recordFiuuVtRecoveryObservation({ status: 200, body: {
   branches: ['BR001'], skippedBranches: ['BR002'], examined: 100, rotated: -3,
   quarantined: Number.NaN, automaticReview: { error: 'unavailable' },
   error: 'secret internal diagnostic', results: { 'private-payment-id': 1 },
  } }, Number.POSITIVE_INFINITY, db)).resolves.toBe(true);
  expect(db.rpc).toHaveBeenCalledWith('record_pos_fiuu_vt_recovery_observation', {
   p_branch_codes: ['BR001','BR002'], p_run_status: 200,
   p_metrics: { duration_ms: 0, examined: 100, received_examined: 0, released_examined: 0,
    rotated: 0, quarantined: 0, skipped_branches: 1, review_unavailable: 1, configuration_invalid: 0,
    stalled_examined: 0, stalled_attention: 0, stalled_deferred: 0, stalled_truncated_branches: 0 },
  });
 });

 it('persists failure even when branch configuration cannot be parsed', async () => {
  process.env.POS_FIUU_VT_BRANCHES = 'invalid-sensitive-value';
  const db = service();
  await expect(recordFiuuVtRecoveryObservation({ status: 503, body: {} }, 2_000_000, db)).resolves.toBe(true);
  expect(db.rpc).toHaveBeenCalledWith('record_pos_fiuu_vt_recovery_observation', expect.objectContaining({
   p_branch_codes: [], p_run_status: 503,
   p_metrics: expect.objectContaining({ configuration_invalid: 1, duration_ms: 1_000_000 }),
  }));
 });
 it('persists the bounded aged-pending counters without payment identifiers',async()=>{
  const db=service();await recordFiuuVtRecoveryObservation({status:200,body:{stalledPending:{examined:3,attention:1,deferred:2,truncatedBranches:0}}},10,db);
  expect(db.rpc).toHaveBeenCalledWith('record_pos_fiuu_vt_recovery_observation',expect.objectContaining({p_metrics:expect.objectContaining({stalled_examined:3,stalled_attention:1,stalled_deferred:2,stalled_truncated_branches:0})}));
 });

 it.each([[null,null],[true,{ message:'unavailable' }],[false,null]])('requires an explicit successful RPC result', async (data,error) => {
  await expect(recordFiuuVtRecoveryObservation({ status:503,body:{} },1,service(data,error))).resolves.toBe(false);
 });

 it('contains transport exceptions without changing payment state', async () => {
  const db = { rpc: vi.fn().mockRejectedValue(new Error('private upstream error')) };
  await expect(recordFiuuVtRecoveryObservation({ status:503,body:{} },1,db as unknown as NonNullable<Parameters<typeof recordFiuuVtRecoveryObservation>[2]>)).resolves.toBe(false);
 });
});

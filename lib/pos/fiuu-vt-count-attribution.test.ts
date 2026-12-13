import { describe, expect, it } from 'vitest';
import { runCountAttributionSuite } from '../../supabase/tests/fiuu_vt_count_attribution_local.mjs';

describe('late Fiuu sale/count-loss attribution PostgreSQL boundary', () => {
 it('executes actual official sale, stock validation and ledger/batch triggers with adversarial guards', async () => {
  const result = await runCountAttributionSuite();
  expect(result.result).toBe('PASS');
  expect(result.checks).toBeGreaterThanOrEqual(22);
  expect(result.financial_writes_to_live_database).toBe(0);
 }, 60_000);
});

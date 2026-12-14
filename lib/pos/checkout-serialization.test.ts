import{describe,it,expect}from'vitest';
import{runCashCheckoutRealCoreSuite}from'../../supabase/tests/pos_cash_checkout_real_core_local.mjs';
describe('exact checkout cross-tender insertion boundary',()=>{
 it('executes both trigger paths, isolation guards and original financial processors in PostgreSQL',async()=>{
  const r=await runCashCheckoutRealCoreSuite({serializeCheckout:true});expect(r.result).toBe('PASS');expect(r.checks).toBeGreaterThanOrEqual(17);expect(r.financial_writes_to_live_database).toBe(0);
  // PGlite executes PostgreSQL but has one connection. Native interleaved-session
  // behavior is not asserted by this test; catalog and both causal orders are.
  expect(r.native_two_session_race_executed).toBe(false);
 },60_000);
});

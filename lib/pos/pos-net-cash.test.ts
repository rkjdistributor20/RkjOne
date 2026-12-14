import{test,expect}from'vitest';import{runPosNetCashSuite}from'../../supabase/tests/pos_net_cash_local.mjs';
test('actual PostgreSQL net cash reporting preserves financial sources and trial scope',async()=>{const result=await runPosNetCashSuite();expect(result.result).toBe('PASS');expect(result.checks).toBeGreaterThanOrEqual(17);expect(result.financial_writes_to_live_database).toBe(0);},60000);

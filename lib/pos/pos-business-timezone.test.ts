import{test,expect}from'vitest';
import{runPosBusinessTimezoneSuite}from'../../supabase/tests/pos_business_timezone_local.mjs';
test('actual PostgreSQL POS reversal and summary business-day contract',async()=>{
 const result=await runPosBusinessTimezoneSuite();
 expect(result.result).toBe('PASS');expect(result.liveWrites).toBe(0);expect(result.checks).toBeGreaterThanOrEqual(37);
},60000);

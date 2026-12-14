import {test,expect} from 'vitest';
test('legacy approved-request attribution executes actual PostgreSQL guards and rollback faults',async()=>{
 const {runLegacyCountAttributionSuite}=await import('../../supabase/tests/fiuu_vt_legacy_count_attribution_local.mjs');
 const result=await runLegacyCountAttributionSuite();
 expect(result.passed).toBeGreaterThanOrEqual(40);
},120000);

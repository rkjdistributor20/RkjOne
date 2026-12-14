import {describe,expect,it} from 'vitest';
import {checkoutRequestIdentity,getCashCheckoutReplayKey,sameCheckoutRequest} from './checkout-replay';
import {runCashCheckoutReplaySuite} from '../../supabase/tests/pos_cash_checkout_replay_local.mjs';
import {runCashCheckoutRealCoreSuite} from '../../supabase/tests/pos_cash_checkout_real_core_local.mjs';

const sale={branchId:'branch',shiftId:'shift',cart_session_id:'cart-1797246000000-original',items:[{product_id:'p',quantity:2}],payment_method:'QR',cash_amount:0,qr_amount:10};
describe('checkout request binding',()=>{
 it('compares immutable client intent independently of changed server prices/config/stock',()=>{
  expect(sameCheckoutRequest({...sale,pricing_snapshot:[{unit_price:5}],fiuu_environment:'production'}, {...sale,pricing_snapshot:[{unit_price:99}],fiuu_environment:'sandbox'})).toBe(true);
 });
 it.each([{cart_session_id:'cart-next'},{items:[{product_id:'p',quantity:3}]},{cash_amount:1},{qr_amount:11},{discount:1},{payment_method:'CASH'},{receipt_phone:'synthetic'},{offline_id:'different'}])('rejects conflicting client intent %o',change=>{
  expect(sameCheckoutRequest(sale,{...sale,...change})).toBe(false);
 });
 it.each([{items:[{product_id:'p',quantity:1.5}]},{items:[{product_id:'p',quantity:1},{product_id:'p',quantity:1}]},{cash_amount:NaN},{qr_amount:1.001},{discount:-1}])('rejects invalid identity %o',change=>expect(checkoutRequestIdentity({...sale,...change})).toBeNull());
 it('namespaces an online CASH cart separately from another customer and manual QR',()=>{
  const key=getCashCheckoutReplayKey('shift','cart-1797246000000-original');
  expect(key).toBe('cash-cart:shift:cart-1797246000000-original');
  expect(getCashCheckoutReplayKey('shift','cart-1797246000001-next')).not.toBe(key);
  expect(getCashCheckoutReplayKey('shift',null)).toBeNull();
 });
 it('runs actual PostgreSQL migration and existing replay/device boundary against adversarial requests',async()=>{
  const result=await runCashCheckoutReplaySuite();expect(result.result).toBe('PASS');expect(result.checks).toBeGreaterThanOrEqual(20);expect(result.financial_writes_to_live_database).toBe(0);
 },60_000);
 it('proves replay and atomic rollback through the real financial processor, ledger and FIFO triggers',async()=>{
  const result=await runCashCheckoutRealCoreSuite();expect(result.result).toBe('PASS');expect(result.checks).toBe(3);expect(result.financial_writes_to_live_database).toBe(0);
 },60_000);
});

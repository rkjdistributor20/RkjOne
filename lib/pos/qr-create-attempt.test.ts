import {describe,it,expect,vi} from 'vitest';
import {getOrCreateQrCreateAttempt,hasUnresolvedQrCreateAttempt,forgetQrCreateAttempt,type QrCreateAttemptStorage} from './qr-create-attempt';
import {posPaymentFingerprintFromSalePayload} from './payment-fingerprint';
const key='550e8400-e29b-41d4-a716-446655440000',otherKey='550e8400-e29b-41d4-a716-446655440001';
const payload={branchId:'branch-1',shiftId:'shift-1',cart_session_id:'cart-1795770347809-original',items:[{product_id:'product-1',quantity:1}],payment_method:'QR',cash_amount:0,qr_amount:7};
function memory(){
 const values=new Map<string,string>();
 const storage={getItem:vi.fn((k:string)=>values.get(k)??null),setItem:vi.fn((k:string,v:string)=>{values.set(k,v);}),removeItem:vi.fn((k:string)=>{values.delete(k);})};
 return{storage,values};
}
describe('durable QR create identity before POST',()=>{
 it('persists and reads back the exact key/fingerprint before returning',()=>{
  const{storage,values}=memory();expect(getOrCreateQrCreateAttempt(storage,payload,key)).toBe(key);
  expect(storage.getItem).toHaveBeenCalledTimes(2);expect(values.size).toBe(1);
  expect(JSON.parse([...values.values()][0])).toEqual({idempotencyKey:key,fingerprint:posPaymentFingerprintFromSalePayload(payload)});
 });
 it('reuses the key after reload/lost response rather than generating a new preferred key',()=>{
  const{storage,values}=memory();getOrCreateQrCreateAttempt(storage,payload,key);
  const reloaded:QrCreateAttemptStorage={getItem:k=>values.get(k)??null,setItem:(k,v)=>{values.set(k,v);},removeItem:k=>{values.delete(k);}};
  expect(getOrCreateQrCreateAttempt(reloaded,structuredClone(payload),otherKey)).toBe(key);
 });
 it('does not scope by actor so a staff change cannot bypass the original checkout',()=>{
  const{storage}=memory();getOrCreateQrCreateAttempt(storage,{...payload,created_by:'staff-A'},key);
  expect(getOrCreateQrCreateAttempt(storage,{...payload,created_by:'staff-B'})).toBe(key);
 });
 it.each([{qr_amount:8},{cash_amount:1,payment_method:'MIXED'},{items:[{product_id:'product-1',quantity:2}]}])('rejects changed same-cart intent without replacing its key %#',change=>{
  const{storage,values}=memory();getOrCreateQrCreateAttempt(storage,payload,key);const before=[...values.entries()];
  expect(()=>getOrCreateQrCreateAttempt(storage,{...payload,...change},otherKey)).toThrow();expect([...values.entries()]).toEqual(before);
 });
 it('keeps the same-cart CASH/manual/offline barrier even when the fingerprint changes',()=>{
  const{storage}=memory();getOrCreateQrCreateAttempt(storage,payload,key);
  expect(hasUnresolvedQrCreateAttempt(storage,{...payload,payment_method:'CASH',cash_amount:7,qr_amount:0})).toBe(true);
  expect(hasUnresolvedQrCreateAttempt(storage,{...payload,items:[{product_id:'other',quantity:1}]})).toBe(true);
 });
 it.each(['branchId','shiftId','cart_session_id'])('does not block an actually distinct %s scope',field=>{
  const{storage}=memory();getOrCreateQrCreateAttempt(storage,payload,key);
  expect(hasUnresolvedQrCreateAttempt(storage,{...payload,[field]:'other'})).toBe(false);
  expect(getOrCreateQrCreateAttempt(storage,{...payload,[field]:'other'},otherKey)).toBe(otherKey);
 });
 it('fails closed when read/write/readback is denied or a write silently disappears',()=>{
  const{storage}=memory();for(const broken of [
   {...storage,getItem:()=>{throw Error('denied');}},
   {...storage,setItem:()=>{throw Error('denied');}},
   {...storage,setItem:()=>{},getItem:()=>null},
  ])expect(()=>getOrCreateQrCreateAttempt(broken,payload,key)).toThrow();
  expect(hasUnresolvedQrCreateAttempt({...storage,getItem:()=>{throw Error('denied');}},payload)).toBe(true);
 });
 it.each(['not JSON','null','{}',JSON.stringify({idempotencyKey:'bad',fingerprint:'{}'})])('does not overwrite a corrupt existing marker: %s',raw=>{
  const{storage,values}=memory();getOrCreateQrCreateAttempt(storage,payload,key);const scope=[...values.keys()][0];values.set(scope,raw);
  expect(()=>getOrCreateQrCreateAttempt(storage,payload,otherKey)).toThrow();expect(hasUnresolvedQrCreateAttempt(storage,payload)).toBe(true);expect(values.get(scope)).toBe(raw);
 });
 it('fails closed on conflicting readback instead of returning an unstored request key',()=>{
  const{storage}=memory();let reads=0;
  storage.getItem=vi.fn(()=>++reads===1?null:JSON.stringify({idempotencyKey:otherKey,fingerprint:posPaymentFingerprintFromSalePayload(payload)}));
  expect(()=>getOrCreateQrCreateAttempt(storage,payload,key)).toThrow();
 });
 it('removes only an exact key and original fingerprint after durable handoff',()=>{
  const{storage}=memory();getOrCreateQrCreateAttempt(storage,payload,key);
  forgetQrCreateAttempt(storage,payload,otherKey);expect(hasUnresolvedQrCreateAttempt(storage,payload)).toBe(true);
  forgetQrCreateAttempt(storage,{...payload,qr_amount:8},key);expect(hasUnresolvedQrCreateAttempt(storage,payload)).toBe(true);
  forgetQrCreateAttempt(storage,payload,key);expect(hasUnresolvedQrCreateAttempt(storage,payload)).toBe(false);
 });
 it('contains cleanup failure after committed handoff and keeps unresolved evidence',()=>{
  const{storage}=memory();getOrCreateQrCreateAttempt(storage,payload,key);
  expect(()=>forgetQrCreateAttempt({...storage,removeItem:()=>{throw Error('denied');}},payload,key)).not.toThrow();
  expect(hasUnresolvedQrCreateAttempt(storage,payload)).toBe(true);
 });
 it('has no TTL deletion and validates preferred key and required checkout scope',()=>{
  const{storage}=memory();getOrCreateQrCreateAttempt(storage,payload,key);
  expect(()=>getOrCreateQrCreateAttempt(storage,payload,'short')).toThrow();
  expect(()=>getOrCreateQrCreateAttempt(storage,{...payload,cart_session_id:undefined},key)).toThrow();
  expect(()=>getOrCreateQrCreateAttempt(storage,{...payload,payment_method:'CASH',qr_amount:0},key)).toThrow();
  expect(hasUnresolvedQrCreateAttempt(storage,{...payload,cart_session_id:undefined})).toBe(true);
  expect(storage.removeItem).not.toHaveBeenCalled();
 });
});

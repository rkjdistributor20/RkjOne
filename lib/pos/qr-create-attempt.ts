import {posPaymentFingerprintFromSalePayload} from './payment-fingerprint';
import {createPosPaymentIdempotencyKey,isValidPosPaymentIdempotencyKey} from './payment-idempotency';

export type QrCreateAttemptStorage = Pick<Storage,'getItem'|'setItem'|'removeItem'>;
type Attempt = {idempotencyKey:string;fingerprint:string};
const PREFIX='rkj-pos-qr-create-attempt:v1:';
const UNCERTAIN='Percubaan QR asal belum dapat dipastikan. Semak pesanan asal; jangan caj semula atau tukar kaedah bayaran.';

function scope(payload:unknown):{key:string;branchId:string;shiftId:string;cartSessionId:string}|null{
 if(!payload||typeof payload!=='object'||Array.isArray(payload))return null;
 const p=payload as Record<string,unknown>;
 if(typeof p.branchId!=='string'||!p.branchId||p.branchId.length>128
  ||typeof p.shiftId!=='string'||!p.shiftId||p.shiftId.length>128
  ||typeof p.cart_session_id!=='string'||!p.cart_session_id||p.cart_session_id.length>128)return null;
 return{key:PREFIX+encodeURIComponent(JSON.stringify([p.branchId,p.shiftId,p.cart_session_id])),branchId:p.branchId,shiftId:p.shiftId,cartSessionId:p.cart_session_id};
}
function decode(raw:string,identity:NonNullable<ReturnType<typeof scope>>):Attempt{
 const value:unknown=JSON.parse(raw);
 if(!value||typeof value!=='object'||Array.isArray(value))throw new Error(UNCERTAIN);
 const row=value as Record<string,unknown>;
 if(!isValidPosPaymentIdempotencyKey(row.idempotencyKey)||typeof row.fingerprint!=='string'||!row.fingerprint||row.fingerprint.length>100_000
  ||Object.keys(row).some(k=>k!=='idempotencyKey'&&k!=='fingerprint'))throw new Error(UNCERTAIN);
 const fingerprint:unknown=JSON.parse(row.fingerprint);
 if(!fingerprint||typeof fingerprint!=='object'||Array.isArray(fingerprint))throw new Error(UNCERTAIN);
 const p=fingerprint as Record<string,unknown>;
 if(p.branchId!==identity.branchId||p.shiftId!==identity.shiftId||p.cartSessionId!==identity.cartSessionId)throw new Error(UNCERTAIN);
 return{idempotencyKey:row.idempotencyKey,fingerprint:row.fingerprint};
}

/** Persist and verify the exact key BEFORE create POST. No clock/TTL/actor or provider operation. */
export function getOrCreateQrCreateAttempt(storage:QrCreateAttemptStorage,payload:unknown,preferredKey?:string|null):string{
 const identity=scope(payload),fingerprint=posPaymentFingerprintFromSalePayload(payload);
 const p=payload as Record<string,unknown>|null;
 if(!identity||!fingerprint||!p||!['QR','MIXED'].includes(String(p.payment_method))
  ||typeof p.qr_amount!=='number'||p.qr_amount<=0||typeof p.cash_amount!=='number'||p.cash_amount<0
  ||(preferredKey!==undefined&&preferredKey!==null&&!isValidPosPaymentIdempotencyKey(preferredKey)))throw new Error(UNCERTAIN);
 try{
  const raw=storage.getItem(identity.key);
  if(raw!==null){
   const previous=decode(raw,identity);
   if(previous.fingerprint!==fingerprint)throw new Error(UNCERTAIN);
   // An in-memory preferred key never supersedes the already persisted identity.
   return previous.idempotencyKey;
  }
  const key=preferredKey??createPosPaymentIdempotencyKey();
  if(!isValidPosPaymentIdempotencyKey(key))throw new Error(UNCERTAIN);
  storage.setItem(identity.key,JSON.stringify({idempotencyKey:key,fingerprint}));
  const persisted=storage.getItem(identity.key);
  if(persisted===null)throw new Error(UNCERTAIN);
  const verified=decode(persisted,identity);
  if(verified.idempotencyKey!==key||verified.fingerprint!==fingerprint)throw new Error(UNCERTAIN);
  return key;
 }catch{throw new Error(UNCERTAIN);}
}

/** The barrier uses cart scope, including after tender/items change. Unknown storage stays blocked. */
export function hasUnresolvedQrCreateAttempt(storage:QrCreateAttemptStorage,payload:unknown):boolean{
 const identity=scope(payload);if(!identity)return true;
 try{
  const raw=storage.getItem(identity.key);
  if(raw===null)return false;
  decode(raw,identity);
  return true;
 }catch{return true;}
}

/** Call only after durable handoff/authoritative completion. Never remove another key or changed intent. */
export function forgetQrCreateAttempt(storage:QrCreateAttemptStorage,payload:unknown,key:string):void{
 try{
  const identity=scope(payload),fingerprint=posPaymentFingerprintFromSalePayload(payload);
  if(!identity||!fingerprint||!isValidPosPaymentIdempotencyKey(key))return;
  const raw=storage.getItem(identity.key);if(raw===null)return;
  const previous=decode(raw,identity);
  if(previous.idempotencyKey===key&&previous.fingerprint===fingerprint)storage.removeItem(identity.key);
 }catch{
  // A cleanup/storage failure must never turn an already committed sale into a failed payment.
 }
}

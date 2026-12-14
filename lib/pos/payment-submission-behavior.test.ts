import {readFileSync} from 'node:fs';
import {createContext,runInContext} from 'node:vm';
import ts from 'typescript';
import {describe,it,expect,vi} from 'vitest';
import {checkoutCartSnapshot,checkoutReceipt,storedQrSlotsBlockCheckoutCart} from './checkout-finalization';
import {posPaymentFingerprintFromSalePayload} from './payment-fingerprint';
import {PosQrPaymentError} from './api';
import {forgetResolvedOnlineCashAttempt,hasUnresolvedOnlineCashAttempt,rememberOnlineCashAttempt} from './online-cash-attempt';
import {forgetQrCreateAttempt,getOrCreateQrCreateAttempt,hasUnresolvedQrCreateAttempt} from './qr-create-attempt';
import {shouldKeepPosQrAttemptKey} from './payment-idempotency';

// Execute the actual component handlers, extracted mechanically from its AST.
// This tests their asynchronous behavior without duplicating the handlers or
// pretending a Node fixture mounts React/the native Android application.
const source=ts.createSourceFile('payment-dialog.tsx',readFileSync(new URL('../../components/pos/payment-dialog.tsx',import.meta.url),'utf8'),ts.ScriptTarget.Latest,true,ts.ScriptKind.TSX);
function actualFunction(name:string):string{
 let found:ts.FunctionDeclaration|undefined;
 function visit(node:ts.Node){if(ts.isFunctionDeclaration(node)&&node.name?.text===name)found=node;ts.forEachChild(node,visit);}
 visit(source);if(!found)throw new Error(`Actual PaymentDialog function missing: ${name}`);
 return ts.transpileModule(found.getText(source),{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.None}}).outputText;
}
function deferred<T>(){let resolve!:(value:T)=>void;let reject!:(reason:unknown)=>void;const promise=new Promise<T>((yes,no)=>{resolve=yes;reject=no;});return{promise,resolve,reject};}
const original={branchId:'branch-a',shift:{id:'shift-a'},cartSessionId:'customer-a',cart:[{productId:'item-a',quantity:1,price:10,name:'Synthetic',sku:'TEST'}]};
const receipt={transaction_id:'original-sale',receipt_number:'original-receipt',payment_method:'CASH',cash_amount:10,qr_amount:0,total:10};
function persistentStorage(){const data=new Map<string,string>();return{getItem:vi.fn((key:string)=>data.get(key)??null),setItem:vi.fn((key:string,value:string)=>{data.set(key,value);}),removeItem:vi.fn((key:string)=>{data.delete(key);})};}
function activeQrWindow(fingerprint:unknown){const localStorage=persistentStorage(),sessionStorage=persistentStorage();localStorage.setItem('active-qr',JSON.stringify({payment:{cartFingerprint:fingerprint}}));return{localStorage,sessionStorage};}
const cashIdentity={branchId:original.branchId,shiftId:original.shift.id,cart_session_id:original.cartSessionId};
function harness(overrides:Record<string,unknown>={}){
 let live=structuredClone(original);
 const clearCart=vi.fn(()=>{live={...live,cart:[]};});
 const globals={
  ...structuredClone(original),Error,Date,JSON,Promise,
  window:{localStorage:persistentStorage()},forgetResolvedOnlineCashAttempt,hasUnresolvedOnlineCashAttempt,rememberOnlineCashAttempt,
  forgetQrCreateAttempt,getOrCreateQrCreateAttempt,hasUnresolvedQrCreateAttempt,shouldKeepPosQrAttemptKey,
  method:'CASH',cashNum:10,qrNum:0,trainingMode:false,isOnline:true,currentQrBlocker:false,findingOriginalQr:false,
  fiuuVtNativeCleanupPending:false,paymentErrorWithoutNativeCleanup:false,fiuuVtRecoveryOnly:false,
  paymentSubmissionInFlight:{current:false},setOriginalQrLookupNotice:vi.fn(),setManualQrVerified:vi.fn(),setLoading:vi.fn(),
  qrConfig:null,vtManualFallback:false,requiresManualQrVerification:false,manualFiuuReference:null,
  createSale:vi.fn(),createPosQrPayment:vi.fn(),fetchPosQrPayment:vi.fn(),
  checkoutCartSnapshot,checkoutReceipt,storedQrSlotsBlockCheckoutCart,posPaymentFingerprintFromSalePayload,PosQrPaymentError,
  clearCart,handleDialogOpenChange:vi.fn(),onOpenChange:vi.fn(),onSuccess:vi.fn(),resetPaymentForm:vi.fn(),
  dialogOpenRef:{current:true},usePosStore:{getState:()=>live},
  toast:{success:vi.fn(),warning:vi.fn(),error:vi.fn(),info:vi.fn()},
  storageKey:null,qrAttemptKeyRef:{current:'original-attempt'},removeStoredQrPayment:vi.fn(),
  readStoredQrPayment:vi.fn(()=>null),
  activeQrPaymentIdRef:{current:null},activeQrPaymentRef:{current:null},vtSaleWatchdogStartedAtRef:{current:null},
  setQrPayment:vi.fn(),setQrStatus:vi.fn(),setQrSecondsRemaining:vi.fn(),setQrPollError:vi.fn(),setQrImageError:vi.fn(),setVtSaleOpened:vi.fn(),storeActiveQrPayment:vi.fn(()=>false),
  handleFiuuVtNativeCleanup:vi.fn(),
  profile:{id:'cashier-a'},deviceContext:{device:{id:'official-device',branchId:original.branchId,enrollmentGeneration:1}},
  generateOfflineId:vi.fn(()=>'new-offline-id'),enqueueOfflineSale:vi.fn(),getOfflineQueue:vi.fn(()=>[]),setOfflineCount:vi.fn(),total:10,changeAmount:0,
  ...overrides,
 };
 const context=createContext(globals);
 const handlers=runInContext(actualFunction('buildSalePayload')+'\n'+actualFunction('performPayment')+'\n'+actualFunction('handlePay')+'\n({handlePay,performPayment})',context)as{handlePay:()=>Promise<void>;performPayment:()=>Promise<void>};
 return{...globals,...handlers,getLive:()=>live,setLive:(value:typeof original)=>{live=value;}};
}

describe('actual PaymentDialog submitted-handler behavior',()=>{
 it('suppresses synchronous double press while the actual createSale promise is pending',async()=>{
  const response=deferred<{result:typeof receipt}>();const h=harness();h.createSale.mockReturnValue(response.promise);
  const first=h.handlePay();const duplicate=h.handlePay();expect(h.createSale).toHaveBeenCalledTimes(1);
  response.resolve({result:receipt});await Promise.all([first,duplicate]);
  expect(h.onSuccess).toHaveBeenCalledTimes(1);expect(h.clearCart).toHaveBeenCalledTimes(1);expect(h.paymentSubmissionInFlight.current).toBe(false);
 });
 it('releases the submission guard after rejected work so the original request can retry',async()=>{
  const response=deferred<{result:typeof receipt}>();const h=harness();h.createSale.mockReturnValueOnce(response.promise).mockResolvedValueOnce({result:receipt});
  const first=h.handlePay();response.reject(new Error('Synthetic unavailable'));await first;
  expect(h.clearCart).not.toHaveBeenCalled();expect(h.paymentSubmissionInFlight.current).toBe(false);await h.handlePay();expect(h.createSale).toHaveBeenCalledTimes(2);expect(h.onSuccess).toHaveBeenCalledTimes(1);
 });
 it.each([
  {...original,cartSessionId:'customer-b'},
  {...original,branchId:'branch-b'},
  {...original,shift:{id:'shift-b'}},
  {...original,cart:[{...original.cart[0],quantity:2}]},
  {...original,cart:[{...original.cart[0],price:11}]},
 ])('keeps changed live cart/context after original cash response %#',async changed=>{
  const response=deferred<{result:typeof receipt}>();const h=harness();h.createSale.mockReturnValue(response.promise);
  const work=h.handlePay();h.setLive(structuredClone(changed));response.resolve({result:receipt});await work;
  expect(h.clearCart).not.toHaveBeenCalled();expect(h.handleDialogOpenChange).not.toHaveBeenCalled();expect(h.getLive()).toEqual(changed);expect(h.onSuccess).toHaveBeenCalledWith(receipt);
  expect(h.createSale.mock.calls[0][0]).toMatchObject({cart_session_id:'customer-a',items:[{product_id:'item-a',quantity:1}]});
 });
 it('retains the clicked original render when asynchronous native cleanup precedes request creation',async()=>{
  const cleanup=deferred<string>();const h=harness({fiuuVtNativeCleanupPending:true});h.handleFiuuVtNativeCleanup.mockReturnValue(cleanup.promise);h.createSale.mockResolvedValue({result:receipt});
  const work=h.handlePay();h.setLive({...structuredClone(original),cartSessionId:'customer-b'});cleanup.resolve('CLEAN_FOR_NEW_CART');await work;
  expect(h.createSale.mock.calls[0][0]).toMatchObject({cart_session_id:'customer-a'});expect(h.clearCart).not.toHaveBeenCalled();expect(h.onSuccess).toHaveBeenCalledWith(receipt);
 });
 it('automatic paid replay preserves original recorded tender and a changed replacement dialog',async()=>{
  const response=deferred<{result:typeof receipt}>();const h=harness({method:'MIXED',cashNum:5,qrNum:5,qrConfig:{mode:'FIUU_DYNAMIC'}});
  h.createPosQrPayment.mockResolvedValue({payment:{id:'original-payment',status:'PAID',integration:'opa'}});h.fetchPosQrPayment.mockReturnValue(response.promise);
  const work=h.handlePay();await Promise.resolve();h.setLive({...structuredClone(original),cartSessionId:'customer-b'});response.resolve({result:receipt});await work;
  expect(h.clearCart).not.toHaveBeenCalled();expect(h.onOpenChange).not.toHaveBeenCalled();expect(h.resetPaymentForm).not.toHaveBeenCalled();expect(h.onSuccess).toHaveBeenCalledWith(receipt);
 });
 it.each([true,false])('hands off the QR creation marker only after durable active-payment storage=%s',async(durable)=>{
  const storage=persistentStorage();const h=harness({window:{localStorage:storage},method:'QR',cashNum:0,qrNum:10,qrConfig:{mode:'FIUU_DYNAMIC'},storeActiveQrPayment:vi.fn(()=>durable)});
  h.createPosQrPayment.mockResolvedValue({payment:{id:'original-payment',status:'PENDING',integration:'opa',expires_at:'2030-01-01T00:00:00Z',qr_image_url:'/synthetic-qr',amount_rm:10,environment:'sandbox'}});
  await h.handlePay();expect(h.storeActiveQrPayment).toHaveBeenCalledOnce();expect(hasUnresolvedQrCreateAttempt(storage,cashIdentity)).toBe(!durable);
 });
 it('keeps a delayed new QR intent for recovery after the customer cart changes',async()=>{
  const response=deferred<{payment:Record<string,unknown>}>();const h=harness({method:'QR',cashNum:0,qrNum:10,qrConfig:{mode:'FIUU_DYNAMIC'}});h.createPosQrPayment.mockReturnValue(response.promise);
  const work=h.handlePay();h.setLive({...structuredClone(original),cartSessionId:'customer-b'});response.resolve({payment:{id:'original-payment',status:'PENDING',integration:'opa',expires_at:'2030-01-01T00:00:00Z',qr_image_url:'/synthetic-qr',amount_rm:10,environment:'sandbox'}});await work;
  expect(h.setQrPayment).toHaveBeenCalledWith(expect.objectContaining({id:'original-payment',recoveryOnly:true}));expect(h.clearCart).not.toHaveBeenCalled();expect(h.onSuccess).not.toHaveBeenCalled();expect(h.setQrPollError).toHaveBeenLastCalledWith(expect.stringContaining('Troli telah berubah'));
 });
 it('persists the QR key before POST and reuses it after a lost response and reload',async()=>{
  const storage=persistentStorage();
  const first=harness({window:{localStorage:storage},method:'QR',cashNum:0,qrNum:10,qrConfig:{mode:'FIUU_DYNAMIC'}});
  first.createPosQrPayment.mockImplementation(async()=>{expect(hasUnresolvedQrCreateAttempt(storage,cashIdentity)).toBe(true);throw new Error('Lost QR response');});
  await first.handlePay();expect(first.createPosQrPayment).toHaveBeenCalledOnce();
  const oldKey=first.createPosQrPayment.mock.calls[0][1];
  const retry=harness({window:{localStorage:storage},method:'QR',cashNum:0,qrNum:10,qrConfig:{mode:'FIUU_DYNAMIC'},qrAttemptKeyRef:{current:'different-attempt-key'}});
  retry.createPosQrPayment.mockResolvedValue({payment:{id:'original-payment',status:'PAID',integration:'opa'}});retry.fetchPosQrPayment.mockResolvedValue({result:receipt});
  await retry.handlePay();expect(retry.createPosQrPayment.mock.calls[0][1]).toBe(oldKey);expect(retry.onSuccess).toHaveBeenCalledWith(receipt);expect(hasUnresolvedQrCreateAttempt(storage,cashIdentity)).toBe(false);
 });
 it.each([true,false])('stored active QR blocks same-cart offline CASH=%s after key handoff',async(sameCart)=>{
  const fingerprint=JSON.stringify({branchId:original.branchId,shiftId:original.shift.id,cartSessionId:sameCart?original.cartSessionId:'another-customer'});
  const h=harness({isOnline:false,storageKey:'active-qr',window:activeQrWindow(fingerprint)});await h.handlePay();
  expect(h.enqueueOfflineSale).toHaveBeenCalledTimes(sameCart?0:1);expect(h.createSale).not.toHaveBeenCalled();
 });
 it.each(['CASH','QR','MIXED'])('known active QR blocks alternate online %s after durable handoff',async(method)=>{
  const fingerprint=JSON.stringify({branchId:original.branchId,shiftId:original.shift.id,cartSessionId:original.cartSessionId});
  const h=harness({method,qrNum:method==='CASH'?0:10,cashNum:method==='CASH'?10:0,qrConfig:null,storageKey:'active-qr',window:activeQrWindow(fingerprint)});await h.handlePay();expect(h.createSale).not.toHaveBeenCalled();expect(h.createPosQrPayment).not.toHaveBeenCalled();expect(h.enqueueOfflineSale).not.toHaveBeenCalled();
 });
 it.each([undefined,'corrupt',JSON.stringify({branchId:original.branchId,shiftId:original.shift.id})])('blocks legacy or corrupt known active QR identity offline %s',async(fingerprint)=>{
  const h=harness({isOnline:false,storageKey:'active-qr',window:activeQrWindow(fingerprint)});await h.handlePay();expect(h.enqueueOfflineSale).not.toHaveBeenCalled();
 });
 it('corrupt active slot and conflicting session copy stay blocked after parser failure',async()=>{
  const storage=activeQrWindow(JSON.stringify({branchId:original.branchId,shiftId:original.shift.id,cartSessionId:'different-customer'}));storage.sessionStorage.setItem('active-qr','invalid-json');
  const h=harness({isOnline:false,storageKey:'active-qr',window:storage});await h.handlePay();expect(h.enqueueOfflineSale).not.toHaveBeenCalled();expect(h.createSale).not.toHaveBeenCalled();
 });
 it.each([true,false])('unresolved QR creation blocks replacement CASH online=%s',async(isOnline)=>{
  const storage=persistentStorage();getOrCreateQrCreateAttempt(storage,{...cashIdentity,items:[{product_id:'item-a',quantity:1}],payment_method:'QR',cash_amount:0,qr_amount:10},'original-attempt');
  const h=harness({window:{localStorage:storage},isOnline});await h.handlePay();expect(h.createSale).not.toHaveBeenCalled();expect(h.enqueueOfflineSale).not.toHaveBeenCalled();expect(h.clearCart).not.toHaveBeenCalled();expect(hasUnresolvedQrCreateAttempt(storage,cashIdentity)).toBe(true);
 });
 it('lost online response persists across reload and blocks same-cart offline entry even for another cashier',async()=>{
  const storage=persistentStorage(),online=harness({window:{localStorage:storage}});online.createSale.mockRejectedValue(new Error('Response lost'));
  await online.handlePay();expect(online.createSale).toHaveBeenCalledTimes(1);expect(hasUnresolvedOnlineCashAttempt(storage,cashIdentity)).toBe(true);
  const reloaded=harness({window:{localStorage:storage},isOnline:false,profile:{id:'cashier-b'}});await reloaded.handlePay();
  expect(reloaded.enqueueOfflineSale).not.toHaveBeenCalled();expect(reloaded.createSale).not.toHaveBeenCalled();expect(reloaded.onSuccess).not.toHaveBeenCalled();expect(reloaded.clearCart).not.toHaveBeenCalled();expect(reloaded.toast.error).toHaveBeenCalledWith(expect.stringContaining('belum disahkan'));
 });
 it.each(['QR','MIXED'])('does not convert ambiguous CASH into a second online %s checkout',async(method)=>{
  const storage=persistentStorage();rememberOnlineCashAttempt(storage,cashIdentity);
  const h=harness({window:{localStorage:storage},method,qrNum:method==='QR'?10:5,cashNum:method==='QR'?0:5,qrConfig:{mode:'FIUU_DYNAMIC'}});
  await h.handlePay();expect(h.createSale).not.toHaveBeenCalled();expect(h.createPosQrPayment).not.toHaveBeenCalled();expect(h.enqueueOfflineSale).not.toHaveBeenCalled();expect(h.onSuccess).not.toHaveBeenCalled();expect(hasUnresolvedOnlineCashAttempt(storage,cashIdentity)).toBe(true);
 });
 it('a new customer cart remains eligible offline while the original online ambiguity stays retained',async()=>{
  const storage=persistentStorage();rememberOnlineCashAttempt(storage,cashIdentity);
  const h=harness({window:{localStorage:storage},isOnline:false,cartSessionId:'customer-b',profile:{id:'cashier-b'}});h.setLive({...structuredClone(original),cartSessionId:'customer-b'});await h.handlePay();
  expect(h.enqueueOfflineSale).toHaveBeenCalledTimes(1);expect(h.enqueueOfflineSale.mock.calls[0][0]).toMatchObject({actorId:'cashier-b',offlineId:'new-offline-id',branchId:original.branchId,shiftId:original.shift.id});expect(h.onSuccess).toHaveBeenCalledTimes(1);expect(hasUnresolvedOnlineCashAttempt(storage,cashIdentity)).toBe(true);
 });
 it.each(['write failure','readback failure'])('does not submit online cash before durable marker confirmation: %s',async kind=>{
  const storage=persistentStorage();if(kind==='write failure')storage.setItem.mockImplementation(()=>{throw new Error('Storage unavailable');});else storage.setItem.mockImplementation(()=>{});
  const h=harness({window:{localStorage:storage}});await h.handlePay();expect(h.createSale).not.toHaveBeenCalled();expect(h.onSuccess).not.toHaveBeenCalled();expect(h.clearCart).not.toHaveBeenCalled();expect(h.paymentSubmissionInFlight.current).toBe(false);
 });
 it('exact success forgets only the submitted original key and retains an unrelated live-cart marker',async()=>{
  const storage=persistentStorage(),otherIdentity={...cashIdentity,cart_session_id:'customer-b'};rememberOnlineCashAttempt(storage,otherIdentity);
  const response=deferred<{result:typeof receipt}>();const h=harness({window:{localStorage:storage}});h.createSale.mockReturnValue(response.promise);const work=h.handlePay();h.setLive({...structuredClone(original),cartSessionId:'customer-b'});
  expect(hasUnresolvedOnlineCashAttempt(storage,cashIdentity)).toBe(true);response.resolve({result:receipt});await work;
  expect(hasUnresolvedOnlineCashAttempt(storage,cashIdentity)).toBe(false);expect(hasUnresolvedOnlineCashAttempt(storage,otherIdentity)).toBe(true);expect(h.onSuccess).toHaveBeenCalledWith(receipt);expect(h.clearCart).not.toHaveBeenCalled();
 });
 it('failed marker cleanup never turns the committed receipt into a payment failure',async()=>{
  const storage=persistentStorage();storage.removeItem.mockImplementation(()=>{throw new Error('Cleanup unavailable');});const h=harness({window:{localStorage:storage}});h.createSale.mockResolvedValue({result:receipt});await h.handlePay();
  expect(h.onSuccess).toHaveBeenCalledWith(receipt);expect(h.toast.error).not.toHaveBeenCalled();expect(hasUnresolvedOnlineCashAttempt(storage,cashIdentity)).toBe(true);
 });
});

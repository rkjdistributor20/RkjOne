import {beforeEach,describe,expect,it,vi} from 'vitest';
const m=vi.hoisted(()=>({profile:vi.fn(),branch:vi.fn(),schedule:vi.fn(),member:vi.fn(),device:vi.fn(),rpc:vi.fn(),inventory:vi.fn(),server:vi.fn()}));
vi.mock('@/lib/auth/session',()=>({getCurrentProfile:m.profile}));
vi.mock('@/lib/pos/access',()=>({assertCanAccessPosBranch:m.branch,assertAreaManagerScheduledForPos:m.schedule,assertActivePosShiftMember:m.member,canViewFullPosHistory:()=>true,posAccessErrorStatus:()=>403}));
vi.mock('@/lib/pos/device-auth',()=>({assertOfficialPosDevice:m.device}));
vi.mock('@/lib/supabase/server',()=>({createClient:m.server}));
vi.mock('@/lib/supabase/admin',()=>({createAdminClient:()=>({})}));
vi.mock('@/lib/supabase/rpc',()=>({callRpc:m.rpc}));
vi.mock('@/lib/supabase/inventory-rpc',()=>({inventoryRpc:m.inventory}));
import{POST}from'./route';
const body={branchId:'33333333-3333-4333-8333-333333333333',shiftId:'44444444-4444-4444-8444-444444444444',cart_session_id:'cart-1797246000000-original',payment_method:'CASH',cash_amount:10,qr_amount:0,items:[{product_id:'88888888-8888-4888-8888-888888888888',quantity:2}]};
const receipt={transaction_id:'tx-original',receipt_number:'RC-original',total:10,payment_method:'CASH',cash_amount:10,qr_amount:0};
const request=(change={})=>new Request('http://localhost/api/pos/transactions',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({...body,checkout_protocol:1,...change})});
beforeEach(()=>{vi.clearAllMocks();m.profile.mockResolvedValue({id:'actor',organization_id:'org',role:'STAFF'});m.branch.mockResolvedValue(undefined);m.schedule.mockResolvedValue(undefined);m.member.mockResolvedValue(undefined);m.server.mockResolvedValue({});m.device.mockResolvedValue({id:'official-device',enrollmentGeneration:1});m.inventory.mockResolvedValue({data:null,error:null});m.rpc.mockImplementation((_client,name)=>Promise.resolve({data:name==='replay_registered_pos_cash_checkout'?null:receipt,error:null}));});
describe('online CASH durable checkout replay',()=>{
 it('replays after response loss without posting another sale',async()=>{
  const first=await POST(request());expect(first.status).toBe(200);
  m.rpc.mockImplementation((_c,name)=>Promise.resolve({data:name==='replay_registered_pos_cash_checkout'?receipt:null,error:null}));
  const second=await POST(request());expect(await second.json()).toEqual(await first.json());
  expect(m.rpc.mock.calls.filter(c=>c[1]==='process_registered_pos_cash_checkout')).toHaveLength(1);
  expect(m.rpc.mock.calls.filter(c=>c[1]==='replay_registered_pos_cash_checkout')).toHaveLength(2);
 });
 it('returns original receipt before changed SOP, schedule or closed-shift membership checks',async()=>{
  m.rpc.mockResolvedValue({data:receipt,error:null});m.inventory.mockResolvedValue({data:{required_stock_check:'OPENING'},error:null});m.schedule.mockRejectedValue(new Error('schedule changed'));m.member.mockRejectedValue(new Error('shift closed'));
  const response=await POST(request());expect(response.status).toBe(200);expect((await response.json()).result).toEqual(receipt);expect(m.inventory).not.toHaveBeenCalled();expect(m.schedule).not.toHaveBeenCalled();expect(m.member).not.toHaveBeenCalled();
 });
 it('binds replay to current authenticated actor and official tablet',async()=>{
  await POST(request());expect(m.rpc.mock.calls[0]).toMatchObject([{},'replay_registered_pos_cash_checkout',{p_actor_id:'actor',p_device_id:'official-device',p_enrollment_generation:1,p_sale:body}]);
 });
 it('rejects changed bound requests without falling through to a fresh sale',async()=>{
  m.rpc.mockResolvedValue({data:null,error:{code:'22023',message:'checkout conflict'}});const response=await POST(request({cash_amount:11}));expect(response.status).toBe(409);expect(m.rpc).toHaveBeenCalledTimes(1);expect(m.inventory).not.toHaveBeenCalled();
 });
 it('fails closed if replay lookup is unavailable',async()=>{
  m.rpc.mockResolvedValue({data:null,error:{code:'42883',message:'missing replay function'}});expect((await POST(request())).status).toBe(503);expect(m.rpc).toHaveBeenCalledTimes(1);
 });
 it('blocks old-protocol first creates but still returns a bound original receipt',async()=>{
  expect((await POST(request({checkout_protocol:undefined}))).status).toBe(409);
  expect(m.rpc.mock.calls.filter(c=>c[1]==='process_registered_pos_cash_checkout')).toHaveLength(0);
  m.rpc.mockResolvedValue({data:receipt,error:null});expect((await POST(request({checkout_protocol:undefined}))).status).toBe(200);
 });
 it('still enforces fresh-sale membership and SOP when there is no original receipt',async()=>{
  m.inventory.mockResolvedValue({data:{required_stock_check:'OPENING'},error:null});expect((await POST(request())).status).toBe(400);expect(m.member).toHaveBeenCalled();expect(m.rpc).toHaveBeenCalledTimes(1);
 });
 it.each([{cart_session_id:undefined},{cart_session_id:'invalid'},{offline_id:'caller-selected'},{items:[{product_id:'p',quantity:0}]}])('rejects invalid/unbound CASH identity before RPC %o',async change=>{
  expect((await POST(request(change))).status).toBe(400);expect(m.rpc).not.toHaveBeenCalled();
 });
 it('never looks up a receipt after failed branch authorization',async()=>{m.branch.mockRejectedValue(new Error('denied'));expect((await POST(request())).status).toBe(403);expect(m.rpc).not.toHaveBeenCalled();});
});

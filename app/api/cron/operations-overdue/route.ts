import { NextResponse } from 'next/server';
import { createAdminClient } from '@/lib/supabase/admin';
import { inventoryRpc } from '@/lib/supabase/inventory-rpc';
import { hasValidBearerAuthorization } from '@/lib/pos/fiuu-vt-recovery-worker';

export const maxDuration=30;
const headers={'Cache-Control':'no-store'};

export async function GET(request:Request) {
 const secret=(process.env.CRON_SECRET??'').trim();
 if (secret.length<32) return NextResponse.json({error:'Penjadual tidak dikonfigurasi'},{status:503,headers});
 if (!hasValidBearerAuthorization(request,secret)) return NextResponse.json({error:'Unauthorized'},{status:401,headers});
 const dryRun=new URL(request.url).searchParams.get('dry_run')==='1';
 const {data,error}=await inventoryRpc(createAdminClient(),'process_operations_overdue_reminders',{p_dry_run:dryRun});
 if (error) {
  console.error('[operations-overdue]',error.code);
  return NextResponse.json({error:'Peringatan tidak dapat diproses'},{status:503,headers});
 }
 const result={dryRun,candidates:Number(data?.candidates??0),sent:Number(data?.sent??0)};
 console.info('[operations-overdue]',result);
 return NextResponse.json(result,{headers});
}

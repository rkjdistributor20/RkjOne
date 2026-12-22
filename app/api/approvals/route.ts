import { NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { getCurrentProfile } from '@/lib/auth/session';
import { isDatabaseEnumValue } from '@/lib/validation/database-enum';
import type { Enums } from '@/types/database';
import { resolveScopedBranches } from '@/lib/auth/branch-scope';
import { isAdminRole } from '@/lib/auth/permissions';

const APPROVAL_STATUSES = [
 'PENDING',
 'APPROVED',
 'REJECTED',
] as const satisfies readonly Enums<'approval_status'>[];

export const dynamic = 'force-dynamic';
export const revalidate = 0;

export async function GET(request: Request) {
 const profile = await getCurrentProfile();
 if (!profile) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

 const {searchParams}=new URL(request.url);
 const status = searchParams.get('status') ?? 'PENDING';
 const branch=searchParams.get('branch');
 const id=searchParams.get('request');
 if ([branch,id].some(value=>value!==null && !/^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i.test(value))) {
  return NextResponse.json({error:'Penapis kelulusan tidak sah'},{status:400});
 }
 if (!isDatabaseEnumValue(status, APPROVAL_STATUSES)) {
  return NextResponse.json({ error: 'Invalid approval status' }, { status: 400 });
 }
 const supabase = await createClient();

 let query = supabase.from('approval_requests').select(`
 id, entity_type, entity_id, title, description, status, created_at,
 branch:branches(branch_name),
 requester:profiles!approval_requests_requested_by_fkey(full_name, email)
 `).eq('organization_id', profile.organization_id).order('created_at', { ascending: false }).limit(50);

 if (status) query = query.eq('status', status);
 if (branch && (profile.role === 'AREA_MANAGER' || isAdminRole(profile.role))) {
  try { await resolveScopedBranches(supabase,profile,branch); }
  catch { return NextResponse.json({error:'Cawangan di luar skop'},{status:403}); }
 }
 if (branch) query=query.eq('branch_id',branch);
 if (id) query=query.eq('id',id);

 const { data, error } = await query;
 if (error) return NextResponse.json({ error: error.message }, { status: 500 });
 return NextResponse.json({ approvals: data ?? [] });
}

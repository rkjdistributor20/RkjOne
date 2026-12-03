import type { SupabaseClient } from '@supabase/supabase-js';
import { generateTemporaryPassword } from '@/lib/security/passwords';
import type { UserRole } from '@/types/enums';

export function staffLoginEmail(staffCode: string): string {
 return `${staffCode.trim().toLowerCase()}@rkj.com`;
}

export const REDACTED_STAFF_PASSWORD = '[HIDDEN_AFTER_ISSUE]';

/** Kata laluan sementara. Dipaparkan sekali sahaja ketika cipta/reset akaun. */
export function generateStaffPortalPassword(staffCode: string): string {
 const code = staffCode.trim().toLowerCase().replace(/[^a-z0-9]/g, '');
 return generateTemporaryPassword(`Rkj${code || 'Staff'}`);
}

type ProvisionInput = {
 staffId: string;
 staffCode: string;
 fullName: string;
 role?: UserRole;
 branchId: string | null;
 regionId: string | null;
 organizationId: string;
 legalEntityId: string | null;
 createdBy: string;
 phone?: string | null;
 icNumber?: string | null;
 dateOfBirth?: string | null;
 gender?: 'MALE' | 'FEMALE' | 'OTHER' | null;
 nationality?: string | null;
 addressLine1?: string | null;
 addressLine2?: string | null;
 city?: string | null;
 state?: string | null;
 postcode?: string | null;
 emergencyContactName?: string | null;
 emergencyContactPhone?: string | null;
 emergencyContactRelation?: string | null;
 jobTitle?: string | null;
 department?: string | null;
 employmentStartDate?: string | null;
 workScope?: string | null;
};

export async function provisionStaffPortalAccount(
 service: SupabaseClient,
 input: ProvisionInput): Promise<{ login_email: string; portal_password: string; profile_id: string }> {
 const email = staffLoginEmail(input.staffCode);
 const password = generateStaffPortalPassword(input.staffCode);
 const role = input.role ?? 'STAFF';
 const metadata = {
 hr_onboarding: {
 job_title: input.jobTitle ?? null,
 department: input.department ?? null,
 employment_start_date: input.employmentStartDate ?? null,
 work_scope: input.workScope ?? null,
 registered_by: input.createdBy,
 registered_at: new Date().toISOString(),
 },
 };

 // Onboarding is not a password reset or account reassignment. If this
 // address already exists, stop without touching the previous account.
 const { data: authData, error: authErr } = await service.auth.admin.createUser({
 email,
 password,
 email_confirm: true,
 user_metadata: {
 full_name: input.fullName,
 role,
 employee_code: input.staffCode,
 },
 });
 if (authErr) {
  if (authErr.code === 'email_exists' || authErr.code === 'user_already_exists') {
   throw new Error('Alamat log masuk sudah digunakan. Gunakan rekod individu baharu atau rujuk HQ; akaun lama tidak akan digunakan semula.');
  }
  throw new Error(authErr.message);
 }
 const userId = authData.user.id;

 const { data: savedProfile, error: profileErr } = await service.from('profiles').update({
 organization_id: input.organizationId,
 full_name: input.fullName,
 email,
 role,
 branch_id: input.branchId,
 region_id: input.regionId,
 employee_code: input.staffCode,
 legal_entity_id: input.legalEntityId,
 phone: input.phone ?? null,
 ic_number: input.icNumber ?? null,
 date_of_birth: input.dateOfBirth ?? null,
 gender: input.gender ?? null,
 nationality: input.nationality ?? null,
 address_line1: input.addressLine1 ?? null,
 address_line2: input.addressLine2 ?? null,
 city: input.city ?? null,
 state: input.state ?? null,
 postcode: input.postcode ?? null,
 emergency_contact_name: input.emergencyContactName ?? null,
 emergency_contact_phone: input.emergencyContactPhone ?? null,
 emergency_contact_relation: input.emergencyContactRelation ?? null,
 metadata,
 status: 'ACTIVE',
 must_change_password: true,
 }).eq('id', userId).select('id').maybeSingle();

 if (profileErr) throw new Error(profileErr.message);
 if (savedProfile?.id !== userId) throw new Error('Profil bagi akaun baharu belum dapat disahkan. Rujuk HQ.');

 const { data: savedStaff, error: linkErr } = await service.from('staff').update({ profile_id: userId })
  .eq('id', input.staffId).eq('organization_id', input.organizationId).is('profile_id', null)
  .select('id').maybeSingle();

 if (linkErr) throw new Error(linkErr.message);
 if (savedStaff?.id !== input.staffId) throw new Error('Rekod staf sudah berubah atau telah dipautkan. Rujuk HQ.');

 const { error: credErr } = await service.from('staff_portal_credentials').upsert(
 {
 staff_id: input.staffId,
 organization_id: input.organizationId,
 login_email: email,
 portal_password: REDACTED_STAFF_PASSWORD,
 updated_by: input.createdBy,
 updated_at: new Date().toISOString(),
 },
 { onConflict: 'staff_id' });

 if (credErr) throw new Error(credErr.message);

 return { login_email: email, portal_password: password, profile_id: userId };
}

export async function resetStaffPortalPassword(
 service: SupabaseClient,
 staffId: string,
 staffCode: string,
 updatedBy: string): Promise<{ login_email: string; portal_password: string }> {
  const [{ data: cred }, { data: staffRow }] = await Promise.all([
  service.from('staff_portal_credentials').select('login_email').eq('staff_id', staffId).maybeSingle(),
  service.from('staff').select('profile_id').eq('id', staffId).single(),
  ]);

 if (!cred?.login_email) {
 throw new Error('Staf tiada akaun portal - cipta akaun dahulu');
 }

 const password = generateStaffPortalPassword(staffCode);

 if (!staffRow?.profile_id) {
 throw new Error('Profil login staf tidak dijumpai');
 }

  const { data: profileRow } = await service
  .from('profiles')
  .select('email')
  .eq('id', staffRow.profile_id)
  .maybeSingle();
  const loginEmail = profileRow?.email?.trim() || cred.login_email;

 const { error: authErr } = await service.auth.admin.updateUserById(staffRow.profile_id, {
 password,
 });
 if (authErr) throw new Error(authErr.message);

 await service.from('profiles').update({ must_change_password: true }).eq('id', staffRow.profile_id);

 const { error: credErr } = await service.from('staff_portal_credentials').update({
  login_email: loginEmail,
 portal_password: REDACTED_STAFF_PASSWORD,
 updated_by: updatedBy,
 updated_at: new Date().toISOString(),
 }).eq('staff_id', staffId);

 if (credErr) throw new Error(credErr.message);

  return { login_email: loginEmail, portal_password: password };
}

export async function loadStaffPortalCredentials(
 service: SupabaseClient,
 staffId: string) {
 const { data } = await service.from('staff_portal_credentials').select('login_email, portal_password, updated_at').eq('staff_id', staffId).maybeSingle();

 return data as {
 login_email: string;
 portal_password: string;
 updated_at: string;
 } | null;
}

export async function loadStaffProfileMeta(
 service: SupabaseClient,
 profileId: string | null,
 organizationId: string) {
 if (!profileId) return null;
 const { data } = await service.from('profiles').select('id, email, full_name, must_change_password, last_login_at, status')
 .eq('id', profileId).eq('organization_id', organizationId).maybeSingle();
 return data;
}

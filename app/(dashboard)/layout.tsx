import { redirect } from 'next/navigation';
import { AuthProvider } from '@/components/layout/auth-provider';
import { getCurrentProfile, getRolePermissions } from '@/lib/auth/session';
import { getPosDeviceContext, isPosKioskBypassed } from '@/lib/pos/device-auth';
import { readOmRoster } from '@/lib/dashboard/om-am-supervision';

export default async function DashboardLayout({
 children,
}: {
 children: React.ReactNode;
}) {
 const profile = await getCurrentProfile();

 if (!profile) {
 redirect('/login');
 }

 if (profile.must_change_password) {
 redirect('/change-password');
 }

 const [permissions, posDeviceContext, kioskBypassed, omRoster] = await Promise.all([
 getRolePermissions(profile.organization_id, profile.role),
 getPosDeviceContext(profile),
 isPosKioskBypassed(profile.id),
 profile.role === 'OPERATION_MANAGER' ? readOmRoster() : null,
 ]);

 return (
 <AuthProvider
 profile={profile}
 permissions={permissions}
 posDeviceContext={posDeviceContext}
 kioskBypassed={kioskBypassed}
 showOmSupervision={Boolean(omRoster?.length)}
 >
 {children}
 </AuthProvider>);
}

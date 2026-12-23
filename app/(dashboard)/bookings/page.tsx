import { redirect } from 'next/navigation';
import { getCurrentProfile } from '@/lib/auth/session';
import { BookingsDashboard } from '@/components/bookings/bookings-dashboard';
import { canAccessBookings } from '@/lib/auth/permissions';

export default async function BookingsPage({searchParams}: {searchParams:Promise<{booking?:string}>}) {
 const profile = await getCurrentProfile();
 if (!profile) redirect('/login');
 if (!canAccessBookings(profile.role)) redirect('/dashboard');

 const {booking}=await searchParams;
 return <BookingsDashboard bookingId={booking&&/^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i.test(booking)?booking:undefined} />;
}

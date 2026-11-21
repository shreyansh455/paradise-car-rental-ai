import { Redirect } from 'expo-router';

/** The staff console moved into the admin app. */
export default function StaffIndex() {
  return <Redirect href="/admin/bookings" />;
}

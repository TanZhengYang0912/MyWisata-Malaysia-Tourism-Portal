import { redirect } from 'next/navigation';

/** Staff who type /admin, or sign in with it as the return address, land on the overview. */
export default function AdminIndexPage() {
  redirect('/admin/dashboard');
}

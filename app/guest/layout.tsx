import { ReactNode } from 'react';
import { redirect } from 'next/navigation';
import { getCurrentUser } from '@/lib/authz';
import { roleHome } from '@/lib/role-home';

// SEC-02: booking / move-out history pages of an applicant or (former) tenant. Role and active status come from the DB;
// staff accounts go to their own pages.
export default async function GuestLayout({ children }: { children: ReactNode }) {
  const user = await getCurrentUser();
  if (!user) redirect('/signin?callbackUrl=' + encodeURIComponent('/guest'));
  if (user.role !== 'guest' && user.role !== 'tenant') redirect(roleHome(user.role, user.sub_role));
  return <>{children}</>;
}

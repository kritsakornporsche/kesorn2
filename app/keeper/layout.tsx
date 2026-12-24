import { ReactNode } from 'react';
import { redirect } from 'next/navigation';
import { getCurrentUser } from '@/lib/authz';
import { roleHome } from '@/lib/role-home';

export default async function KeeperLayout({ children }: { children: ReactNode }) {
  // SEC-01 / SEC-02: role and active status come from the DB (getCurrentUser), not from the session token
  const user = await getCurrentUser();
  if (!user) {
    redirect('/signin?callbackUrl=' + encodeURIComponent('/keeper'));
  }

  // Keeper pages: keepers (maid / technician) and the owner; any other role goes to its own pages
  if (user.role !== 'keeper' && user.role !== 'owner') {
    redirect(roleHome(user.role, user.sub_role));
  }

  return <>{children}</>;
}

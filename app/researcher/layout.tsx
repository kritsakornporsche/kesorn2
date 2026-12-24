import { ReactNode } from 'react';
import { redirect } from 'next/navigation';
import { getCurrentUser } from '@/lib/authz';
import { roleHome } from '@/lib/role-home';

// SEC-02: the lab page uses the dynamic-QR / research APIs, open to owner, manager and researcher; every other role is
// sent to its own home. Role and active status come from the DB.
const LAB_ROLES = ['owner', 'manager', 'researcher'];

export default async function ResearcherLayout({ children }: { children: ReactNode }) {
  const user = await getCurrentUser();
  if (!user) redirect('/signin?callbackUrl=' + encodeURIComponent('/researcher'));
  if (!LAB_ROLES.includes(user.role)) redirect(roleHome(user.role, user.sub_role));
  return <>{children}</>;
}

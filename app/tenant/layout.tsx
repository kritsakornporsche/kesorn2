import { ReactNode } from 'react';
import { getCurrentUser } from '@/lib/authz';
import { roleHome } from '@/lib/role-home';
import { getDb } from '@/lib/db';
import { redirect } from 'next/navigation';
import { headers } from 'next/headers';
import { hasMoveOutDues } from '@/lib/moveOut';

import TenantSidebar from './components/TenantSidebar';
import TenantBottomNav from './components/TenantBottomNav';

export default async function TenantLayout({ children }: { children: ReactNode }) {
  // SEC-01 / SEC-02: role and active status come from the DB (getCurrentUser), not from the session token
  const user = await getCurrentUser();
  if (!user) {
    redirect('/signin?callbackUrl=' + encodeURIComponent('/tenant'));
  }

  // Tenant pages: the owner, or a tenant account whose tenant record (by user id or e-mail) holds an Active contract
  let isAllowed = user.role === 'owner';
  if (user.role === 'tenant') {
    try {
      const sql = getDb();
      const u = await sql`
        SELECT
          (SELECT COUNT(*) FROM contracts c JOIN tenants t ON c.tenant_id = t.id
            WHERE (t.user_id = ${user.id} OR LOWER(t.email) = LOWER(${user.email})) AND c.status = 'Active') AS active_contract_count,
          (SELECT COUNT(*) FROM tenants t WHERE (t.user_id = ${user.id} OR LOWER(t.email) = LOWER(${user.email})) AND t.status = 'Active') AS active_tenant_count
      `;
      isAllowed = Number(u[0]?.active_contract_count) > 0 || Number(u[0]?.active_tenant_count) > 0;
    } catch {
      isAllowed = false;
    }
  }

  // 31 f3: a returned room with dues larger than the deposit — only the billing and move-out pages until it is paid
  if (!isAllowed && user.role === 'tenant' && (await hasMoveOutDues(user))) {
    const path = (await headers()).get('x-pathname') || '';
    if (path.startsWith('/tenant/billing') || path.startsWith('/tenant/move-out')) isAllowed = true;
    else redirect('/tenant/billing');
  }

  if (!isAllowed) {
    // Staff go to their own pages; a guest or an account without an Active contract stays on /guest
    redirect(['manager', 'keeper', 'researcher'].includes(user.role) ? roleHome(user.role, user.sub_role) : '/guest');
  }

  const session = { user: { name: user.name, email: user.email, id: user.id } };
  const userName = session?.user?.name || 'ผู้ใช้งาน';
  const userEmail = session?.user?.email;

  let roomInfo = 'ยังไม่ระบุห้อง';
  if (userEmail) {
    const sql = getDb();
    const res = await sql`
      SELECT r.room_number, r.floor, dp.name as dorm_name, c.status as contract_status
      FROM tenants t
      LEFT JOIN contracts c ON t.id = c.tenant_id
      LEFT JOIN rooms r ON r.id = COALESCE(t.room_id, c.room_id)
      LEFT JOIN dormitory_profile dp ON 1=1
      WHERE t.email = ${userEmail} OR t.user_id = ${user.id}
      ORDER BY c.id DESC
      LIMIT 1
    `;
    if (res.length > 0 && res[0].room_number) {
      if (res[0].contract_status === 'PendingOwnerSignature') {
        roomInfo = `ห้อง ${res[0].room_number} (รออนุมัติสัญญา)`;
      } else {
        roomInfo = `ห้อง ${res[0].room_number} • ชั้น ${res[0].floor || 1} (หอพักเกษร 2)`;
      }
    }
  }

  return (
    <div className="flex flex-col h-screen bg-background text-foreground font-sans overflow-hidden">
      <TenantSidebar roomInfo={roomInfo} userName={userName} />

      {/* Main Content */}
      <main className="flex-1 flex flex-col overflow-hidden relative">
        {/* Scrollable Content */}
        <div className="flex-1 overflow-y-auto pb-[calc(4.5rem+env(safe-area-inset-bottom))] md:pb-0">
          {children}
        </div>
      </main>

      {/* Mobile Bottom Navigation */}
      <TenantBottomNav />
    </div>
  );
}

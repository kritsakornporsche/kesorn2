import { getDb } from '@/lib/db';
import { auth } from '@/auth';
import { daysPastDue, getRates, lateFeeRateOf } from '@/lib/billing';
import { getPaymentSummaries, outstandingFor } from '@/lib/payments';
import { formatBaht, formatThaiDate } from '@/lib/format';
import { contractDepositLabel } from '@/lib/status-text';
import Link from 'next/link';
import AnnouncementsSection from '../components/AnnouncementsSection';
import DormRulesCard from './components/DormRulesCard';
import CancelBookingButton from './components/CancelBookingButton';
import TenantLiveMeterCard from './components/TenantLiveMeterCard';
import { roomTypeLabel } from '@/lib/room-types';

async function getDashboardData() {
  const session = await auth();
  if (!session?.user?.email) {
    return { unpaidBills: [], recentMaintenance: [], roomInfo: null, pendingContract: null };
  }

  const sql = getDb();
  const userEmail = session.user.email;
  const userId = (session.user as any)?.id || 0;
  
  // Find tenant, room info and contract status
  const contractRes = await sql`
    SELECT 
      t.id as tenant_id,
      t.name as tenant_name,
      r.id as room_id,
      r.room_number,
      r.room_type,
      r.floor,
      r.price,
      c.id as contract_id,
      c.start_date,
      c.end_date,
      c.deposit_amount,
      c.status as contract_status,
      c.created_at as contract_created_at,
      dp.id as dorm_id,
      dp.name as dorm_name,
      dp.address as dorm_address,
      dp.phone as owner_phone,
      'เจ้าของหอพักเกษร 2' as owner_name
    FROM tenants t
    LEFT JOIN contracts c ON t.id = c.tenant_id
    LEFT JOIN rooms r ON r.id = COALESCE(t.room_id, c.room_id)
    LEFT JOIN dormitory_profile dp ON 1=1
    WHERE (t.email = ${userEmail} OR t.user_id = ${userId} OR t.user_id IN (SELECT id FROM users WHERE email = ${userEmail}))
    ORDER BY c.id DESC
    LIMIT 1
  `;

  if (contractRes.length === 0) {
    return { unpaidBills: [], recentMaintenance: [], roomInfo: null, pendingContract: null };
  }

  const latestRecord = contractRes[0];
  const isPending = latestRecord.contract_status === 'PendingOwnerSignature';
  const hasRoom = Boolean(latestRecord.room_number || latestRecord.room_id);
  const isActive = latestRecord.contract_status === 'Active' || (!latestRecord.contract_id && hasRoom);

  // Find all unpaid bills for this tenant
  const unpaidBills = await sql`
    SELECT * FROM bills 
    WHERE tenant_id IN (
      SELECT id FROM tenants 
      WHERE email = ${userEmail} 
         OR user_id = ${userId}
         OR user_id IN (SELECT id FROM users WHERE email = ${userEmail})
    ) 
    AND LOWER(status) IN ('unpaid', 'overdue', 'pending', 'partial', 'pendingcorrection')
    ORDER BY due_date ASC
  `;

  // What is owed is computed on the server (late fee to today, partial payments deducted), never in the page
  const rates = await getRates(sql);
  const now = new Date();
  const summaries = await getPaymentSummaries(sql, unpaidBills.map((b: any) => b.id));
  const unpaidSummary = {
    total: unpaidBills.reduce((sum: number, b: any) => sum + outstandingFor(b, summaries.get(b.id)?.paid_total || 0, now, rates).outstanding, 0),
    overdue: unpaidBills.some((b: any) => b.due_date && daysPastDue(b.due_date, now) > 0),
    // The rate saved on the overdue bill when it was sent (a later rate change does not apply to it)
    lateFeePerDay: lateFeeRateOf(unpaidBills.find((b: any) => b.due_date && daysPastDue(b.due_date, now) > 0) || {}, rates),
    nextDue: unpaidBills[0]?.due_date || null,
  };

  // Find recent maintenance requests
  const recentMaintenance = await sql`
    SELECT * FROM maintenance_requests 
    WHERE tenant_id IN (
      SELECT id FROM tenants 
      WHERE email = ${userEmail} 
         OR user_id = ${userId}
         OR user_id IN (SELECT id FROM users WHERE email = ${userEmail})
    ) 
    ORDER BY created_at DESC 
    LIMIT 3
  `;

  return { 
    unpaidBills, 
    unpaidSummary,
    recentMaintenance, 
    roomInfo: (isActive || hasRoom) ? latestRecord : null,
    pendingContract: isPending ? latestRecord : null
  };
}

export default async function TenantDashboard() {
  const { unpaidBills, unpaidSummary, recentMaintenance, roomInfo, pendingContract } = await getDashboardData();

  return (
    <div className="p-4 sm:p-6 hidden-scrollbar">
      <div className="max-w-7xl mx-auto pb-8 space-y-4">
        
        {/* ========================================================================= */}
        {/* 1. GUEST PENDING BOOKING STATUS BANNER (เมื่อจองแล้วและรอเจ้าของหออนุมัติ) */}
        {/* ========================================================================= */}
        {pendingContract && (
          <section className="relative overflow-hidden bg-white rounded-[2.5rem] border border-amber-200 p-8 sm:p-10 lg:p-12 shadow-xs space-y-8 animate-in fade-in slide-in-from-top-4 duration-700">
            <div className="relative z-10 flex flex-col md:flex-row justify-between items-start md:items-center gap-6 border-b border-slate-200 pb-8">
              <div className="space-y-2">
                <div className="inline-flex items-center gap-2 px-3 py-1 bg-amber-50 text-amber-800 border border-amber-200 rounded-full text-xs font-bold">
                  <span className="w-2 h-2 rounded-full bg-amber-500 animate-pulse" />
                  สถานะการจองห้องพัก
                </div>
                <h1 className="text-3xl sm:text-4xl font-black text-slate-900 tracking-tight">
                  กำลังรอการตรวจสอบและอนุมัติสัญญา
                </h1>
                <p className="text-sm text-slate-600">
                  คุณได้ส่งคำขอจองและยืนยันสัญญาเช่าเรียบร้อยแล้ว เจ้าของหอพักกำลังดำเนินการตรวจสอบ
                </p>
              </div>

              <div className="px-5 py-3 bg-amber-50 border border-amber-200 rounded-2xl text-amber-800 text-xs font-bold flex items-center gap-2.5">
                <span className="text-xl">⏳</span>
                <span>รอเจ้าของหอพักอนุมัติ</span>
              </div>
            </div>

            {/* Stepper Progress */}
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
              <div className="p-4 bg-emerald-50 border border-emerald-200 rounded-2xl flex items-center gap-3.5">
                <div className="w-9 h-9 rounded-xl bg-emerald-100 text-emerald-800 border border-emerald-300 flex items-center justify-center font-bold text-sm shrink-0">
                  ✓
                </div>
                <div>
                  <p className="text-[10px] font-bold uppercase tracking-wider text-emerald-800">ขั้นตอนที่ 1</p>
                  <p className="text-xs font-bold text-slate-900">ยืนยันสัญญาเช่าออนไลน์</p>
                </div>
              </div>

              <div className="p-4 bg-amber-50 border border-amber-200 rounded-2xl flex items-center gap-3.5 shadow-xs">
                <div className="w-9 h-9 rounded-xl bg-amber-500 text-white flex items-center justify-center font-bold text-sm shrink-0 animate-pulse">
                  2
                </div>
                <div>
                  <p className="text-[10px] font-bold uppercase tracking-wider text-amber-800">ขั้นตอนที่ 2 (ปัจจุบัน)</p>
                  <p className="text-xs font-bold text-slate-900">เจ้าของหอพักตรวจสอบ & อนุมัติ</p>
                </div>
              </div>

              <div className="p-4 bg-slate-50 border border-slate-200 rounded-2xl flex items-center gap-3.5 opacity-60">
                <div className="w-9 h-9 rounded-xl bg-slate-200 text-slate-600 flex items-center justify-center font-bold text-sm shrink-0">
                  3
                </div>
                <div>
                  <p className="text-[10px] font-bold uppercase tracking-wider text-slate-500">ขั้นตอนที่ 3</p>
                  <p className="text-xs font-bold text-slate-900">ปลดล็อกสิทธิ์ผู้เช่า & เข้าอยู่</p>
                </div>
              </div>
            </div>

            {/* Booked Room Details Card */}
            <div className="bg-slate-50 rounded-[2rem] border border-slate-200 p-6 sm:p-8 grid grid-cols-1 md:grid-cols-4 gap-6">
              <div className="space-y-1">
                <span className="text-[10px] font-bold text-slate-500 uppercase tracking-widest">หอพัก</span>
                <p className="text-lg font-bold text-slate-900 truncate">{pendingContract.dorm_name || 'SmartDom Dormitory'}</p>
                {pendingContract.dorm_address && (
                  <p className="text-[11px] text-slate-500 truncate">{pendingContract.dorm_address}</p>
                )}
              </div>

              <div className="space-y-1">
                <span className="text-[10px] font-bold text-slate-500 uppercase tracking-widest">ห้องพักที่จอง</span>
                <p className="text-2xl font-black text-primary">
                  ห้อง {pendingContract.room_number} <span className="text-xs font-normal text-slate-600">({roomTypeLabel(pendingContract.room_type)})</span>
                </p>
                <p className="text-[11px] text-slate-500">ชั้น {pendingContract.floor || 1}</p>
              </div>

              <div className="space-y-1">
                <span className="text-[10px] font-bold text-slate-500 uppercase tracking-widest">ค่าเช่า / ประกันสัญญา</span>
                <p className="text-lg font-bold text-slate-900">฿{Number(pendingContract.price || 0).toLocaleString()} <span className="text-xs font-normal text-slate-500">/เดือน</span></p>
                <p className="text-[11px] text-emerald-700 font-semibold">{contractDepositLabel(pendingContract.contract_status)}: ฿{Number(pendingContract.deposit_amount || 0).toLocaleString()}</p>
              </div>

              <div className="space-y-1">
                <span className="text-[10px] font-bold text-slate-500 uppercase tracking-widest">วันที่ทำรายการ</span>
                <p className="text-sm font-bold text-slate-900">
                  {pendingContract.contract_created_at ? new Date(pendingContract.contract_created_at).toLocaleDateString('th-TH', { day: 'numeric', month: 'short', year: 'numeric' }) : '-'}
                </p>
                <p className="text-[11px] text-slate-500">
                  เริ่มสัญญา: {new Date(pendingContract.start_date).toLocaleDateString('th-TH')}
                </p>
              </div>
            </div>

            {/* Actions & Contact */}
            <div className="flex flex-col sm:flex-row justify-between items-center gap-4 pt-2">
              
              <div className="flex items-center gap-3 flex-wrap justify-center sm:justify-end">
                <CancelBookingButton 
                  contractId={pendingContract.contract_id} 
                  roomId={pendingContract.room_id} 
                />
                <Link
                  href="/tenant/chat"
                  className="px-5 py-2.5 bg-primary hover:bg-primary/90 text-white font-bold rounded-2xl text-xs transition-all shadow-xs flex items-center gap-2 cursor-pointer"
                >
                  <span>💬</span>
                  <span>แชทสอบถามเจ้าของหอ</span>
                </Link>
                <Link
                  href="/explore"
                  className="px-5 py-2.5 bg-white hover:bg-slate-50 text-slate-700 font-bold rounded-2xl text-xs transition-all border border-slate-300 shadow-xs"
                >
                  สำรวจห้องอื่น
                </Link>
              </div>
            </div>
          </section>
        )}

        {/* 2. ACTIVE TENANT SINGLE-CANVAS SHEET (1 big white card divided by hairlines) */}
        {roomInfo && (
          <div className="bg-white border border-slate-200 rounded-xl shadow-none divide-y divide-slate-100 overflow-hidden">
            {/* Row 1: Room & Payment Status */}
            <section className="px-5 py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div>
                <h1 className="text-xl sm:text-2xl font-black text-slate-900 tracking-tight">
                  ห้อง {roomInfo.room_number}
                </h1>
                <p className="text-xs text-slate-500 font-medium">
                  ชั้น {roomInfo.floor} · {roomTypeLabel(roomInfo.room_type)} · {roomInfo.dorm_name || 'หอพักเกษร 2'}
                </p>
              </div>

              {unpaidBills.length > 0 ? (
                <div className="flex flex-wrap items-center gap-3">
                  <div className="text-left sm:text-right">
                    <p className="text-xs font-black text-amber-800">
                      ค้างชำระ {unpaidBills.length} รายการ · ฿{formatBaht(unpaidSummary?.total)}
                    </p>
                    <p className="text-[11px] text-slate-500">
                      {unpaidSummary?.overdue
                        ? `เกินกำหนด (ค่าปรับวันละ ${formatBaht(unpaidSummary.lateFeePerDay)} บ.)`
                        : `ครบกำหนด ${formatThaiDate(unpaidSummary?.nextDue)}`}
                    </p>
                  </div>
                  <Link
                    href="/tenant/billing"
                    className="px-5 py-2.5 bg-primary hover:bg-primary/90 text-white font-bold rounded-xl text-xs shadow-xs whitespace-nowrap"
                  >
                    ชำระเงินทันที
                  </Link>
                </div>
              ) : (
                <span className="px-3.5 py-1.5 rounded-full bg-emerald-50 border border-emerald-200 text-emerald-700 text-xs font-bold self-start sm:self-auto">
                  ✓ ไม่มียอดค้างชำระ
                </span>
              )}
            </section>

            {/* Row 2: Smart Meter (blended flat into sheet) */}
            <div className="[&>*]:border-0 [&>*]:shadow-none [&>*]:rounded-none">
              <TenantLiveMeterCard roomNumber={roomInfo.room_number} />
            </div>

            {/* Row 3: Maintenance (Left) | Announcements (Right) divided by vertical hairline */}
            <div className="grid grid-cols-1 lg:grid-cols-2 divide-y lg:divide-y-0 lg:divide-x divide-slate-100">
              <section className="flex flex-col">
                <div className="flex items-center justify-between px-5 py-3.5 border-b border-slate-100">
                  <h2 className="text-sm font-black text-slate-900">
                    สถานะแจ้งซ่อม & ทำความสะอาด
                  </h2>
                  <Link href="/tenant/maintenance" className="text-xs font-bold text-primary hover:underline">ดูทั้งหมด →</Link>
                </div>
                <div className="divide-y divide-slate-100 flex-1">
                  {recentMaintenance.length === 0 ? (
                    <div className="p-8 text-center">
                      <p className="text-slate-500 font-bold text-xs">ยังไม่มีรายการแจ้งซ่อมหรือทำความสะอาดในขณะนี้</p>
                      <Link href="/tenant/maintenance" className="mt-2 inline-block text-primary font-bold text-xs">แจ้งซ่อม / ทำความสะอาด →</Link>
                    </div>
                  ) : recentMaintenance.map((maint: any) => {
                    const closedText = maint.state === 'Cancelled' ? 'ยกเลิก' : maint.state === 'Rejected' ? 'ปฏิเสธ' : maint.state === 'Done' ? 'รอตรวจสอบค่าใช้จ่าย' : 'เสร็จสิ้น';
                    const isPending = maint.state ? ['Requested', 'Assigned'].includes(maint.state) : (maint.status === 'Pending' || maint.status === 'pending');
                    const isInProgress = maint.state ? maint.state === 'InProgress' : (maint.status === 'InProgress' || maint.status === 'in_progress' || maint.status === 'In Progress');
                    return (
                      <div key={maint.id} className="px-5 py-3 flex items-center justify-between gap-3 hover:bg-slate-50/50 transition-colors">
                        <div className="min-w-0">
                          <div className="flex items-center gap-2">
                            <h4 className="font-bold text-slate-900 text-sm truncate">{maint.issue_type || 'รายการแจ้งซ่อม'}</h4>
                            <span className="text-[11px] text-slate-400 shrink-0">{new Date(maint.created_at).toLocaleDateString('th-TH')}</span>
                          </div>
                          <p className="text-xs text-slate-500 truncate mt-0.5">{maint.description}</p>
                        </div>
                        <span className={`px-2.5 py-1 text-[10px] font-bold rounded-full border shrink-0 ${
                          isPending ? 'bg-amber-50 text-amber-800 border-amber-200' :
                          isInProgress ? 'bg-sky-50 text-sky-700 border-sky-200' :
                          'bg-emerald-50 text-emerald-700 border-emerald-200'
                        }`}>
                          {isPending ? (maint.state === 'Assigned' ? 'มอบงานแล้ว' : 'รอดำเนินการ') : isInProgress ? 'กำลังดำเนินการ' : closedText}
                        </span>
                      </div>
                    );
                  })}
                </div>
              </section>

              <div className="[&>*]:border-0 [&>*]:shadow-none [&>*]:rounded-none">
                <AnnouncementsSection />
              </div>
            </div>

            {/* Row 4: Collapsible Dormitory Rules */}
            <details className="group">
              <summary className="px-5 py-3.5 text-sm font-black text-slate-900 cursor-pointer flex items-center justify-between list-none hover:bg-slate-50/60 transition-colors">
                <span>ระเบียบและข้อควรปฏิบัติหอพัก</span>
                <span className="text-xs font-bold text-slate-400 group-open:rotate-180 transition-transform">▾</span>
              </summary>
              <div className="px-5 pb-4 pt-1 border-t border-slate-100">
                <DormRulesCard />
              </div>
            </details>
          </div>
        )}

        {/* ========================================================================= */}
        {/* 3. NO BOOKING OR ROOM (เมื่อเป็น Guest ที่ยังไม่ได้จองห้องพักใดๆ) */}
        {/* ========================================================================= */}
        {!roomInfo && !pendingContract && (
          <section className="bg-card rounded-[3rem] border border-border p-10 sm:p-14 text-center shadow-xl space-y-6">
            <div className="w-20 h-20 rounded-full bg-primary/10 border border-primary/20 text-primary flex items-center justify-center text-4xl mx-auto">
              🏠
            </div>
            <div className="space-y-2 max-w-md mx-auto">
              <h2 className="text-2xl sm:text-3xl font-black text-foreground tracking-tight">คุณยังไม่มีรายการห้องพักหรือการจอง</h2>
              <p className="text-sm text-slate-300">
                เลือกชมห้องพักที่ว่างพร้อมเข้าอยู่ของหอพักเกษร 2 แล้วเริ่มต้นจองห้องพักออนไลน์ได้ทันที
              </p>
            </div>
            <div className="pt-2 flex flex-col sm:flex-row items-center justify-center gap-3">
              <Link
                href="/explore"
                className="inline-flex items-center gap-2 px-8 py-4 bg-primary hover:bg-primary/90 text-white font-bold rounded-full text-sm shadow-xl shadow-primary/20 transition-all hover:scale-105 active:scale-95"
              >
                <span>🔍 สำรวจหอพักและห้องว่าง</span>
              </Link>
              <Link
                href="/explore/booking-status"
                className="inline-flex items-center gap-2 px-8 py-4 bg-secondary hover:bg-secondary/80 text-foreground font-bold rounded-full text-sm border border-border transition-all hover:scale-105 active:scale-95"
              >
                <span>📋 ตรวจสอบสถานะการจอง</span>
              </Link>
            </div>
          </section>
        )}

        {/* Non-active fallback for announcements if guest */}
        {!roomInfo && (
          <div className="bg-white border border-slate-200 rounded-2xl shadow-xs overflow-hidden">
            <AnnouncementsSection />
          </div>
        )}
      </div>
    </div>
  );
}

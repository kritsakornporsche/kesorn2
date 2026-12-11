'use client';

import { useState, useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { useSession } from 'next-auth/react';
import Link from 'next/link';
import { formatBaht } from '@/lib/format';
import { getRecentFeatures, recordRecentFeature, type OwnerFeature } from '@/lib/recent-features';
import OverdueNotifyModal from '@/components/OverdueNotifyModal';

interface DashboardStats {
  totalRooms: number;
  occupiedRooms: number;
  bookedRooms: number;
  availableRooms: number;
  totalTenants: number;
  pendingBookings: number;
  pendingSlips: number;
  pendingMaintenance: number;
  unpaidBillsCount: number;
  unpaidBillsAmount: number;
  paidBillsCount: number;
  paidBillsAmount: number | null;
  expiringContracts: number;
  overdueBills?: { id: number; title: string; room_number: string; tenant_name: string; days_overdue: number; outstanding: number }[];
  occupancyRate: number;
  collectionRate: number;
  recentActivities: {
    type: string;
    title: string;
    time: string;
    badge: string;
  }[];
}

export default function OwnerDashboardPage() {
  const { data: session } = useSession();
  const router = useRouter();

  const [stats, setStats] = useState<DashboardStats>({
    totalRooms: 20,
    occupiedRooms: 18,
    bookedRooms: 1,
    availableRooms: 1,
    totalTenants: 18,
    pendingBookings: 0,
    pendingSlips: 0,
    pendingMaintenance: 0,
    unpaidBillsCount: 0,
    unpaidBillsAmount: 0,
    paidBillsCount: 0,
    paidBillsAmount: 0,
    expiringContracts: 0,
    occupancyRate: 90,
    collectionRate: 85,
    recentActivities: [],
  });

  const [loading, setLoading] = useState(true);
  const [showOverdueModal, setShowOverdueModal] = useState(false);
  // Standard booking fee from the server (lib/billing bookingFeeFor via /api/rates)
  const [bookingFee, setBookingFee] = useState<number | null>(null);
  useEffect(() => {
    fetch('/api/rates')
      .then((res) => res.json())
      .then((data) => { if (data.success && typeof data.bookingFee === 'number') setBookingFee(data.bookingFee); })
      .catch(() => {});
  }, []);
  const [activeTab, setActiveTab] = useState<'bookings' | 'slips' | 'unpaid' | 'maintenance'>('bookings');
  const [mobileChip, setMobileChip] = useState<'all' | 'bookings' | 'slips' | 'maintenance'>('all');
  const [recentFeatures, setRecentFeatures] = useState<OwnerFeature[]>([]);

  useEffect(() => {
    setRecentFeatures(getRecentFeatures(5));
    const handleUpdate = () => setRecentFeatures(getRecentFeatures(5));
    window.addEventListener('owner-recent-features-updated', handleUpdate);
    return () => window.removeEventListener('owner-recent-features-updated', handleUpdate);
  }, []);

  const getBadgeCount = (featId: string) => {
    if (featId === 'bookings') return stats.pendingBookings;
    if (featId === 'billing') return stats.pendingSlips;
    if (featId === 'maintenance') return stats.pendingMaintenance;
    if (featId === 'contracts') return stats.expiringContracts;
    return 0;
  };

  const fetchStats = async () => {
    try {
      setLoading(true);
      const res = await fetch('/api/owner/stats');
      const data = await res.json();
      if (data.success) {
        setStats(data.data);
      }
    } catch (err) {
      console.error('Fetch owner stats error:', err);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchStats();
  }, []);

  return (
    <div className="h-full flex flex-col bg-slate-50 text-slate-900 overflow-y-auto lg:overflow-hidden select-none p-4 sm:p-6 lg:p-8">
      {/* 1. Header & Critical Action Required / To-Do Bar */}
      <div className="shrink-0 space-y-4 pb-4 border-b border-slate-200">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <div className="flex items-center gap-2 text-xs font-bold text-primary">
              <span>หอพักเกษร 2</span>
              <span>•</span>
              <span>สวัสดี, {session?.user?.name || 'คุณเจ้าของหอ'} 👋</span>
            </div>
            <h1 className="text-2xl font-black text-slate-900 tracking-tight mt-0.5">ภาพรวมการบริหารหอพัก (Command Center)</h1>
          </div>

          <div className="flex items-center gap-2">
            <button
              onClick={fetchStats}
              className="px-3.5 py-2 rounded-md bg-white hover:bg-slate-100 text-slate-700 text-xs font-bold border border-slate-200 transition-colors flex items-center gap-1.5"
            >
              <span>🔄</span>
              <span>รีเฟรชข้อมูล</span>
            </button>
          </div>
        </div>

        {/* Bills unpaid more than 15 days after the due date */}
        {(stats.overdueBills?.length ?? 0) > 0 && (
          <div className="bg-rose-50/70 border border-rose-200 border-l-4 border-l-rose-500 rounded-md overflow-hidden">
            <div className="flex items-center justify-between gap-3 px-4 py-2.5 border-b border-rose-200/80 flex-wrap">
              <p className="text-sm font-bold text-rose-700">🚨 บิลค้างชำระเกิน 15 วัน ({stats.overdueBills!.length})</p>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => setShowOverdueModal(true)}
                  className="px-3 py-1 bg-white hover:bg-rose-100 text-rose-700 border border-rose-300 text-xs font-bold rounded-md cursor-pointer"
                >
                  📢 ส่งประกาศ & แจ้งเตือน
                </button>
                <Link href="/owner/billing" className="px-3 py-1 bg-rose-600 hover:bg-rose-500 text-white text-xs font-bold rounded-md">
                  ไปหน้าบิล ➔
                </Link>
              </div>
            </div>
            <div className="divide-y divide-rose-200/70 bg-white">
              {stats.overdueBills!.map((b) => (
                <div key={b.id} className="flex flex-wrap items-center justify-between gap-2 text-xs px-4 py-2">
                  <span className="text-slate-900 font-bold">ห้อง {b.room_number || '-'} · {b.tenant_name}</span>
                  <span className="text-slate-500 truncate">{b.title}</span>
                  <span className="text-rose-700 font-bold">ค้าง {b.days_overdue} วัน · ฿{formatBaht(b.outstanding)}</span>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* Clean single-screen dashboard */}
      </div>

      {/* Mobile Sticky Action Chips (สำหรับมือถือ) */}
      <div className="lg:hidden flex items-center gap-2 py-3 overflow-x-auto scrollbar-none shrink-0">
        <button
          onClick={() => setMobileChip('all')}
          className={`px-3 py-1.5 rounded-full text-xs font-black whitespace-nowrap transition-all ${
            mobileChip === 'all' ? 'bg-primary text-white shadow-xs' : 'bg-white border border-slate-200 text-slate-600'
          }`}
        >
          ทั้งหมด
        </button>
        <button
          onClick={() => setMobileChip('bookings')}
          className={`px-3 py-1.5 rounded-full text-xs font-black whitespace-nowrap transition-all ${
            mobileChip === 'bookings' ? 'bg-amber-500 text-white shadow-xs' : 'bg-white border border-slate-200 text-slate-600'
          }`}
        >
          🔔 จองห้อง ({stats.pendingBookings})
        </button>
        <button
          onClick={() => setMobileChip('slips')}
          className={`px-3 py-1.5 rounded-full text-xs font-black whitespace-nowrap transition-all ${
            mobileChip === 'slips' ? 'bg-blue-600 text-white shadow-xs' : 'bg-white border border-slate-200 text-slate-600'
          }`}
        >
          💸 ตรวจสลิป ({stats.pendingSlips})
        </button>
        <button
          onClick={() => setMobileChip('maintenance')}
          className={`px-3 py-1.5 rounded-full text-xs font-black whitespace-nowrap transition-all ${
            mobileChip === 'maintenance' ? 'bg-rose-600 text-white shadow-xs' : 'bg-white border border-slate-200 text-slate-600'
          }`}
        >
          🔧 แจ้งซ่อม ({stats.pendingMaintenance})
        </button>
      </div>

      {/* 2. Desktop 3-Column Layout (100vh One-Screen Fit) */}
      <div className="flex-1 grid grid-cols-1 lg:grid-cols-12 gap-5 pt-4 min-h-0">
        {/* คอลัมน์ซ้าย (25% - Col 3): สรุปสถานะหลัก KPI */}
        <div className="lg:col-span-3 overflow-y-auto pr-1">
          <div className="bg-white border border-slate-200 rounded-md divide-y divide-slate-200">
            {/* ส่วนที่ 1: สรุปสถานะห้องพัก */}
            <div className="p-4 space-y-3">
              <div className="flex justify-between items-center">
                <span className="text-xs font-bold uppercase tracking-wider text-slate-500">สถานะห้องพัก</span>
                <span className="px-2 py-0.5 rounded-sm bg-emerald-50 text-emerald-700 border border-emerald-200 text-[10px] font-bold">
                  {stats.occupancyRate}% เต็ม
                </span>
              </div>

              <div className="space-y-2">
                <div className="flex justify-between items-center text-xs">
                  <span className="text-slate-500">ห้องพักทั้งหมด:</span>
                  <span className="font-bold text-slate-900 font-mono">{stats.totalRooms} ห้อง</span>
                </div>
                <div className="flex justify-between items-center text-xs">
                  <span className="text-emerald-700 font-bold flex items-center gap-1.5">
                    <span className="w-2 h-2 rounded-full bg-emerald-500"></span> พักอยู่แล้ว:
                  </span>
                  <span className="font-bold text-emerald-700 font-mono">{stats.occupiedRooms} ห้อง</span>
                </div>
                <div className="flex justify-between items-center text-xs">
                  <span className="text-amber-800 font-bold flex items-center gap-1.5">
                    <span className="w-2 h-2 rounded-full bg-amber-500"></span> ติดจอง/ทำสัญญา:
                  </span>
                  <span className="font-bold text-amber-800 font-mono">{stats.bookedRooms} ห้อง</span>
                </div>
                <div className="flex justify-between items-center text-xs">
                  <span className="text-blue-700 font-bold flex items-center gap-1.5">
                    <span className="w-2 h-2 rounded-full bg-blue-500"></span> ห้องว่างพร้อมอยู่:
                  </span>
                  <span className="font-bold text-blue-700 font-mono">{stats.availableRooms} ห้อง</span>
                </div>
              </div>

              {/* Progress Bar */}
              <div className="w-full h-1.5 rounded-sm bg-slate-100 overflow-hidden flex">
                <div style={{ width: `${(stats.occupiedRooms / stats.totalRooms) * 100}%` }} className="bg-emerald-500 h-full" />
                <div style={{ width: `${(stats.bookedRooms / stats.totalRooms) * 100}%` }} className="bg-amber-500 h-full" />
              </div>
            </div>

            {/* ส่วนที่ 2: สรุปการเงินรอบเดือน */}
            <div className="p-4 space-y-3">
              <div className="flex justify-between items-center">
                <span className="text-xs font-bold uppercase tracking-wider text-slate-500">การเก็บเงินรอบเดือน</span>
                <span className="px-2 py-0.5 rounded-sm bg-primary/10 text-primary border border-primary/20 text-[10px] font-bold">
                  {stats.collectionRate}%
                </span>
              </div>

              <div className="space-y-2">
                {stats.paidBillsAmount !== null && (
                <div className="flex justify-between items-center text-xs">
                  <span className="text-slate-500">ชำระแล้ว:</span>
                  <span className="font-bold text-emerald-700 font-mono">฿{stats.paidBillsAmount.toLocaleString()}</span>
                </div>
                )}
                <div className="flex justify-between items-center text-xs">
                  <span className="text-slate-500">ค้างชำระ <span className="text-[10px]">(รวมค่าปรับถึงวันนี้)</span>:</span>
                  <span className="font-bold text-rose-700 font-mono">฿{stats.unpaidBillsAmount.toLocaleString()} ({stats.unpaidBillsCount} ห้อง)</span>
                </div>
              </div>
            </div>
          </div>
        </div>

        {/* คอลัมน์ขวา (75% - Col 9): Workstream & Action Workspace */}
        <div className="lg:col-span-9 bg-white border border-slate-200 rounded-md flex flex-col min-h-[350px]">
          {/* Underline Tabs */}
          <div className="flex items-center border-b border-slate-200 px-4 shrink-0 overflow-x-auto">
            <button
              onClick={() => setActiveTab('bookings')}
              className={`py-3 px-4 text-xs font-bold border-b-2 transition-colors flex items-center gap-1.5 whitespace-nowrap -mb-px ${
                activeTab === 'bookings' ? 'border-amber-500 text-amber-700' : 'border-transparent text-slate-500 hover:text-slate-900'
              }`}
            >
              <span>🔔</span>
              <span>จองใหม่ ({stats.pendingBookings})</span>
            </button>

            <button
              onClick={() => setActiveTab('slips')}
              className={`py-3 px-4 text-xs font-bold border-b-2 transition-colors flex items-center gap-1.5 whitespace-nowrap -mb-px ${
                activeTab === 'slips' ? 'border-blue-600 text-blue-700' : 'border-transparent text-slate-500 hover:text-slate-900'
              }`}
            >
              <span>💸</span>
              <span>สลิปรอตรวจ ({stats.pendingSlips})</span>
            </button>

            <button
              onClick={() => setActiveTab('maintenance')}
              className={`py-3 px-4 text-xs font-bold border-b-2 transition-colors flex items-center gap-1.5 whitespace-nowrap -mb-px ${
                activeTab === 'maintenance' ? 'border-rose-600 text-rose-700' : 'border-transparent text-slate-500 hover:text-slate-900'
              }`}
            >
              <span>🔧</span>
              <span>งานซ่อม ({stats.pendingMaintenance})</span>
            </button>
          </div>

          {/* Action List with Internal Scroll */}
          <div className="flex-1 overflow-y-auto p-4 scrollbar-thin scrollbar-thumb-slate-200">
            {activeTab === 'bookings' && (
              <div>
                {stats.pendingBookings === 0 ? (
                  <div className="py-10 text-center text-slate-500 text-xs font-medium">
                    ✨ ไม่มีรายการจองที่รอทำสัญญาในขณะนี้
                  </div>
                ) : (
                  <div className="py-3 border-b border-slate-100 flex items-center justify-between gap-3">
                    <div className="flex items-center gap-3">
                      <span className="w-9 h-9 rounded-md bg-amber-50 text-amber-700 border border-amber-200 flex items-center justify-center text-base">🚪</span>
                      <div>
                        <p className="text-xs font-bold text-slate-900">มีรายการจองใหม่รอทำสัญญา ({stats.pendingBookings} รายการ)</p>
                        <p className="text-[11px] text-slate-500">ตรวจสอบสลิปค่าจอง{bookingFee !== null ? ` ${formatBaht(bookingFee)} บาท` : ''} และอัปโหลดสัญญา</p>
                      </div>
                    </div>
                    <Link
                      href="/owner/bookings"
                      className="px-3.5 py-1.5 bg-amber-500 hover:bg-amber-600 text-white text-xs font-bold rounded-md transition-colors shrink-0"
                    >
                      จัดการ ➔
                    </Link>
                  </div>
                )}
              </div>
            )}

            {activeTab === 'slips' && (
              <div>
                {stats.pendingSlips === 0 ? (
                  <div className="py-10 text-center text-slate-500 text-xs font-medium">
                    ✨ ตรวจสอบสลิปค่าเช่าครบถ้วนแล้ว ไม่มีสลิปตกค้าง
                  </div>
                ) : (
                  <div className="py-3 border-b border-slate-100 flex items-center justify-between gap-3">
                    <div className="flex items-center gap-3">
                      <span className="w-9 h-9 rounded-md bg-blue-50 text-blue-700 border border-blue-200 flex items-center justify-center text-base">🧾</span>
                      <div>
                        <p className="text-xs font-bold text-slate-900">มีสลิปค่าเช่ารอตรวจสอบ ({stats.pendingSlips} ใบ)</p>
                        <p className="text-[11px] text-slate-500">ตรวจสอบและอนุมัติผ่านระบบ SlipOK</p>
                      </div>
                    </div>
                    <Link
                      href="/owner/billing"
                      className="px-3.5 py-1.5 bg-blue-600 hover:bg-blue-500 text-white text-xs font-bold rounded-md transition-colors shrink-0"
                    >
                      ตรวจสลิป ➔
                    </Link>
                  </div>
                )}
              </div>
            )}

            {activeTab === 'maintenance' && (
              <div>
                {stats.pendingMaintenance === 0 ? (
                  <div className="py-10 text-center text-slate-500 text-xs font-medium">
                    ✨ ไม่มีรายการแจ้งซ่อมที่ค้างอยู่
                  </div>
                ) : (
                  <div className="py-3 border-b border-slate-100 flex items-center justify-between gap-3">
                    <div className="flex items-center gap-3">
                      <span className="w-9 h-9 rounded-md bg-rose-50 text-rose-700 border border-rose-200 flex items-center justify-center text-base">🛠️</span>
                      <div>
                        <p className="text-xs font-bold text-slate-900">งานแจ้งซ่อม/แม่บ้าน ({stats.pendingMaintenance} รายการ)</p>
                        <p className="text-[11px] text-slate-500">มอบหมายช่างหรือติดตามการปิดงาน</p>
                      </div>
                    </div>
                    <Link
                      href="/owner/maintenance"
                      className="px-3.5 py-1.5 bg-rose-600 hover:bg-rose-500 text-white text-xs font-bold rounded-md transition-colors shrink-0"
                    >
                      ดูงานซ่อม ➔
                    </Link>
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      </div>
      <OverdueNotifyModal
        open={showOverdueModal}
        onClose={() => setShowOverdueModal(false)}
        bills={stats.overdueBills || []}
      />
    </div>
  );
}

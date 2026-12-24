'use client';

// Room risk (31 c1, from commit 29 ca0a1b6): scores from real data in lib/risk via /api/owner/risk — overdue bills,
// electricity units against the room's 3-cycle average, days left on the Active contract. Owner and manager only.
// Test rooms (T01) are left out by lib/risk. A room without data shows "ข้อมูลไม่พอ", never a made-up score.

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { useSession } from 'next-auth/react';
import { subscribeDeviceToWebPush } from '@/lib/features/web-push-client';

type RiskLevel = 'LOW' | 'MEDIUM' | 'CRITICAL' | 'INSUFFICIENT';

interface RoomRiskItem {
  roomId: number;
  roomNumber: string;
  floor: number | null;
  tenantName: string;
  roomStatus: string;
  financialScore: number;
  energyScore: number;
  contractScore: number;
  totalScore: number;
  riskLevel: RiskLevel;
  primaryFactor: string;
  totalOverdue: number;
  overdueBills: number;
  energy: { cycle: string; units: number; average3: number; ratio: number | null } | null;
  contract: { endDate: string; daysLeft: number } | null;
}

interface RiskSummary {
  criticalRoomsCount: number;
  warningRoomsCount: number;
  normalRoomsCount: number;
  insufficientRoomsCount: number;
  totalExposureAmount: number;
  pushSubscribersCount: number;
}

const LEVEL: Record<RiskLevel, { text: string; cls: string }> = {
  CRITICAL: { text: 'วิกฤต', cls: 'bg-rose-50 text-rose-700 border-rose-200' },
  MEDIUM: { text: 'เฝ้าระวัง', cls: 'bg-amber-50 text-amber-700 border-amber-200' },
  LOW: { text: 'ปกติ', cls: 'bg-emerald-50 text-emerald-700 border-emerald-200' },
  INSUFFICIENT: { text: 'ข้อมูลไม่พอ', cls: 'bg-slate-50 text-slate-500 border-slate-200' },
};

const FILTERS: { id: 'ALL' | RiskLevel; label: string }[] = [
  { id: 'ALL', label: 'ทั้งหมด' },
  { id: 'CRITICAL', label: 'วิกฤต' },
  { id: 'MEDIUM', label: 'เฝ้าระวัง' },
  { id: 'LOW', label: 'ปกติ' },
  { id: 'INSUFFICIENT', label: 'ข้อมูลไม่พอ' },
];

const baht = (n: number) => `฿${Number(n || 0).toLocaleString('th-TH', { maximumFractionDigits: 2 })}`;

/** Where the owner fixes the room's main risk */
const actionFor = (r: RoomRiskItem) =>
  r.financialScore > 0
    ? { href: '/owner/billing', label: 'ดูบิล' }
    : r.energyScore > 0
    ? { href: '/owner/meters', label: 'ดูมิเตอร์' }
    : r.contractScore > 0
    ? { href: '/owner/contracts', label: 'ดูสัญญา' }
    : { href: `/owner/rooms/${r.roomId}`, label: 'ดูห้อง' };

export default function OwnerRiskPage() {
  const { data: session, status } = useSession();
  const role = (session?.user as { role?: string } | undefined)?.role;
  const allowed = role === 'owner' || role === 'manager';

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [summary, setSummary] = useState<RiskSummary | null>(null);
  const [rooms, setRooms] = useState<RoomRiskItem[]>([]);
  const [filter, setFilter] = useState<'ALL' | RiskLevel>('ALL');
  const [notice, setNotice] = useState<string | null>(null);
  const [subscribing, setSubscribing] = useState(false);

  const apply = useCallback((data: { success?: boolean; message?: string; summary?: RiskSummary; rooms?: RoomRiskItem[] }) => {
    if (!data.success) throw new Error(data.message || 'โหลดข้อมูลไม่สำเร็จ');
    setSummary(data.summary ?? null);
    setRooms(data.rooms ?? []);
  }, []);
  const fail = (e: unknown) => setError(e instanceof Error ? e.message : 'โหลดข้อมูลไม่สำเร็จ');
  const fetchRisk = () => fetch('/api/owner/risk', { cache: 'no-store' }).then((res) => res.json());

  const load = async () => {
    setLoading(true);
    setError(null);
    try {
      apply(await fetchRisk());
    } catch (e) {
      fail(e);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (!allowed) return;
    fetchRisk()
      .then(apply)
      .catch(fail)
      .finally(() => setLoading(false));
  }, [allowed, apply]);

  const flash = (text: string) => {
    setNotice(text);
    setTimeout(() => setNotice(null), 4000);
  };

  const subscribe = async () => {
    setSubscribing(true);
    try {
      const ok = await subscribeDeviceToWebPush({ role: role || 'owner' });
      flash(ok ? 'เปิดรับการแจ้งเตือนบนอุปกรณ์นี้แล้ว' : 'เปิดรับไม่สำเร็จ (กรุณาอนุญาตการแจ้งเตือน)');
      if (ok) void load();
    } catch (e) {
      flash(e instanceof Error ? e.message : 'เปิดรับไม่สำเร็จ');
    } finally {
      setSubscribing(false);
    }
  };

  const alertRoom = async (roomNumber: string) => {
    try {
      const res = await fetch('/api/owner/risk', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'trigger_simulation', roomNumber }),
      });
      const data = await res.json();
      flash(data.message || (data.success ? 'ส่งแจ้งเตือนแล้ว' : 'ส่งไม่สำเร็จ'));
    } catch {
      flash('ส่งไม่สำเร็จ');
    }
  };

  if (status === 'loading') return null;
  if (!allowed) {
    return (
      <div className="min-h-screen w-full bg-slate-50 p-8 text-center text-sm font-bold text-slate-500">
        หน้านี้สำหรับเจ้าของหอและผู้จัดการเท่านั้น
      </div>
    );
  }

  const shown = rooms.filter((r) => filter === 'ALL' || r.riskLevel === filter);
  const stats = [
    { label: 'วิกฤต', value: summary?.criticalRoomsCount ?? 0, cls: 'text-rose-600' },
    { label: 'เฝ้าระวัง', value: summary?.warningRoomsCount ?? 0, cls: 'text-amber-600' },
    { label: 'ปกติ', value: summary?.normalRoomsCount ?? 0, cls: 'text-emerald-600' },
    { label: 'ข้อมูลไม่พอ', value: summary?.insufficientRoomsCount ?? 0, cls: 'text-slate-500' },
  ];

  return (
    <div className="min-h-screen w-full bg-slate-50 text-slate-900 p-4 sm:p-6 lg:p-8 space-y-5 pb-24 md:pb-10">
      <div className="flex items-center justify-between gap-3 pb-4 border-b border-slate-200">
        <h1 className="text-2xl font-black tracking-tight">วิเคราะห์ความเสี่ยง</h1>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={subscribe}
            disabled={subscribing}
            className="px-3 py-2 rounded-xl bg-white hover:bg-slate-100 border border-slate-200 text-xs font-bold disabled:opacity-50 cursor-pointer"
          >
            🔔 {subscribing ? 'กำลังเปิด…' : 'รับแจ้งเตือน'}
          </button>
          <button
            type="button"
            onClick={() => void load()}
            disabled={loading}
            className="px-3 py-2 rounded-xl bg-white hover:bg-slate-100 border border-slate-200 text-xs font-bold disabled:opacity-50 cursor-pointer"
          >
            รีเฟรช
          </button>
        </div>
      </div>

      {notice && <p className="px-4 py-2.5 rounded-xl bg-primary text-white text-xs font-bold">{notice}</p>}
      {error && <p role="alert" className="px-4 py-2.5 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 text-xs font-bold">{error}</p>}

      {/* Summary: one strip, thin dividers */}
      <div className="bg-white border border-slate-200 rounded-2xl grid grid-cols-2 sm:grid-cols-5 divide-y sm:divide-y-0 sm:divide-x divide-slate-100">
        {stats.map((s) => (
          <div key={s.label} className="px-5 py-4">
            <p className="text-[11px] font-bold text-slate-500">{s.label}</p>
            <p className={`text-2xl font-black font-mono ${s.cls}`}>{loading ? '–' : s.value}<span className="text-xs text-slate-400 font-bold ml-1">ห้อง</span></p>
          </div>
        ))}
        <div className="px-5 py-4 col-span-2 sm:col-span-1">
          <p className="text-[11px] font-bold text-slate-500">ยอดค้างชำระรวม</p>
          <p className="text-2xl font-black font-mono text-rose-600">{loading ? '–' : baht(summary?.totalExposureAmount ?? 0)}</p>
        </div>
      </div>

      <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden">
        <div className="px-4 py-3 border-b border-slate-100 flex flex-wrap items-center gap-1.5">
          {FILTERS.map((f) => (
            <button
              key={f.id}
              type="button"
              onClick={() => setFilter(f.id)}
              className={`px-3 py-1.5 rounded-lg text-xs font-bold cursor-pointer ${filter === f.id ? 'bg-primary text-white' : 'text-slate-600 hover:bg-slate-100'}`}
            >
              {f.label}
            </button>
          ))}
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="text-slate-500 font-bold border-b border-slate-100">
              <tr>
                <th className="py-3 px-4">ห้อง</th>
                <th className="py-3 px-4">ผู้เช่า</th>
                <th className="py-3 px-4">ระดับ</th>
                <th className="py-3 px-4 text-center">คะแนน (เงิน · ไฟ · สัญญา)</th>
                <th className="py-3 px-4">สาเหตุหลัก</th>
                <th className="py-3 px-4 text-right">ค้างชำระ</th>
                <th className="py-3 px-4 text-center">หน่วยไฟล่าสุด / เฉลี่ย 3 รอบ</th>
                <th className="py-3 px-4" />
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {loading ? (
                <tr><td colSpan={8} className="py-10 text-center text-slate-400 font-bold">กำลังคำนวณ…</td></tr>
              ) : shown.length === 0 ? (
                <tr><td colSpan={8} className="py-10 text-center text-slate-400 font-bold">ไม่มีห้องในกลุ่มนี้</td></tr>
              ) : (
                shown.map((r) => {
                  const a = actionFor(r);
                  return (
                    <tr key={r.roomId} data-risk-room={r.roomNumber} className="hover:bg-slate-50">
                      <td className="py-3 px-4 font-black font-mono text-sm">{r.roomNumber}</td>
                      <td className="py-3 px-4 font-bold text-slate-700">{r.tenantName || '-'}</td>
                      <td className="py-3 px-4">
                        <span className={`px-2 py-0.5 rounded-full border text-[10px] font-black ${LEVEL[r.riskLevel].cls}`}>{LEVEL[r.riskLevel].text}</span>
                      </td>
                      <td className="py-3 px-4 text-center font-mono">
                        {r.riskLevel === 'INSUFFICIENT' ? (
                          <span className="text-slate-400">–</span>
                        ) : (
                          <>
                            <span className="font-black text-sm">{r.totalScore}</span>
                            <span className="text-slate-400"> ({r.financialScore} · {r.energyScore} · {r.contractScore})</span>
                          </>
                        )}
                      </td>
                      <td className="py-3 px-4 text-slate-700">{r.primaryFactor}</td>
                      <td className="py-3 px-4 text-right font-mono">{r.totalOverdue > 0 ? <span className="text-rose-600 font-bold">{baht(r.totalOverdue)}</span> : <span className="text-slate-400">–</span>}</td>
                      <td className="py-3 px-4 text-center font-mono">
                        {r.energy ? (
                          <span title={`รอบ ${r.energy.cycle}`}>
                            {r.energy.units} / {r.energy.average3}
                            {r.energy.ratio !== null && <span className="text-slate-400"> (×{r.energy.ratio})</span>}
                          </span>
                        ) : (
                          <span className="text-slate-400 font-bold">ข้อมูลไม่พอ</span>
                        )}
                      </td>
                      <td className="py-3 px-4">
                        <div className="flex items-center justify-end gap-1.5">
                          <Link href={a.href} className="px-2.5 py-1 rounded-lg border border-slate-200 hover:bg-slate-100 font-bold text-[11px] whitespace-nowrap">
                            {a.label}
                          </Link>
                          {r.riskLevel !== 'INSUFFICIENT' && r.riskLevel !== 'LOW' && (
                            <button
                              type="button"
                              onClick={() => void alertRoom(r.roomNumber)}
                              title="ส่งแจ้งเตือนห้องนี้ถึงเจ้าของหอ/ผู้จัดการ"
                              className="px-2 py-1 rounded-lg hover:bg-slate-100 cursor-pointer"
                            >
                              🔔
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}

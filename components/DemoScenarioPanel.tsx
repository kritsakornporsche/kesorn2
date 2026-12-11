'use client';

import { useState, useEffect } from 'react';
import { useSession } from 'next-auth/react';
import { useRouter } from 'next/navigation';
import { toast } from 'sonner';

const ALLOWED_ROLES = ['owner', 'researcher', 'admin', 'platform_admin'];

interface ScenarioItem {
  id: string;
  label: string;
  tc: string;
  kind: 'api' | 'iot';
}

const SCENARIOS: ScenarioItem[] = [
  { id: 'booking_expired', label: 'จองเกิน 10 นาที (หมดเวลา)', tc: 'TC-2.2', kind: 'api' },
  { id: 'overdue_bill', label: 'สร้างบิลค้างชำระ (เลยกำหนด)', tc: 'TC-3.3', kind: 'api' },
  { id: 'iot_high_load', label: 'จำลองไฟ IoT พุ่งสูง (>250 kWh)', tc: 'TC-3.1', kind: 'iot' },
  { id: 'maintenance_charge', label: 'งานซ่อมรอตัดสินค่าใช้จ่าย', tc: 'TC-4.2', kind: 'api' },
];

const QUICK_STARTS: { label: string; href: string; tag: string }[] = [
  { label: '1. สมัครสมาชิก', href: '/signup', tag: 'Guest' },
  { label: '2. จองห้อง (แขก)', href: '/', tag: 'Guest' },
  { label: '2. จัดการจอง (เจ้าของ)', href: '/owner/bookings', tag: 'Owner' },
  { label: '3. ศูนย์จัดการหอพัก / IoT', href: '/owner/rooms', tag: 'Owner' },
  { label: '3. ชำระบิลรายเดือน', href: '/tenant/billing', tag: 'Tenant' },
  { label: '4. แจ้งซ่อม (ผู้เช่า)', href: '/tenant/maintenance', tag: 'Tenant' },
  { label: '4. ตัดสินค่าซ่อม (เจ้าของ)', href: '/owner/maintenance', tag: 'Owner' },
  { label: '5. แจ้งย้ายออก (ผู้เช่า)', href: '/tenant/move-out', tag: 'Tenant' },
  { label: '5. ปิดยอดย้ายออก (เจ้าของ)', href: '/owner/move-out', tag: 'Owner' },
];

export default function DemoScenarioPanel() {
  const { data: session } = useSession();
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [snapshotSavedAt, setSnapshotSavedAt] = useState<string | null>(null);
  const [now, setNow] = useState<Date | null>(null);

  useEffect(() => {
    setNow(new Date());
    const id = setInterval(() => setNow(new Date()), 1000);
    return () => clearInterval(id);
  }, []);

  const isEnabled =
    process.env.NODE_ENV !== 'production' || process.env.NEXT_PUBLIC_DEMO_PANEL === 'true';
  const role = (session?.user as { role?: string } | undefined)?.role;
  const canShow =
    process.env.NODE_ENV !== 'production'
      ? true
      : Boolean(isEnabled && role && ALLOWED_ROLES.includes(role));

  useEffect(() => {
    if (!canShow || !open) return;
    fetch('/api/demo/snapshot')
      .then((r) => r.json())
      .then((d) => {
        if (d.success && d.exists) setSnapshotSavedAt(d.savedAt);
      })
      .catch(() => {});
  }, [canShow, open]);

  if (!canShow) {
    return null;
  }

  const runSnapshot = async (action: 'save' | 'restore') => {
    if (busyId) return;
    if (action === 'restore') {
      const ok = window.confirm('ยืนยันกู้คืนข้อมูลทั้งหมดกลับไปยังจุดที่เซฟไว้ก่อนอัดคลิป?');
      if (!ok) return;
    }
    setBusyId(`snap_${action}`);
    try {
      const res = await fetch('/api/demo/snapshot', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action }),
      });
      const data = await res.json();
      if (!res.ok || !data.success) throw new Error(data.message || 'ดำเนินการไม่สำเร็จ');
      if (data.savedAt) setSnapshotSavedAt(data.savedAt);
      toast.success(data.message);
      if (action === 'restore') {
        window.location.reload();
      }
    } catch (err: unknown) {
      toast.error(err instanceof Error ? err.message : 'เกิดข้อผิดพลาด');
    } finally {
      setBusyId(null);
    }
  };

  const runScenario = async (item: ScenarioItem) => {
    if (busyId) return;
    setBusyId(item.id);
    try {
      if (item.kind === 'iot') {
        const res = await fetch('/api/features/iot-meter', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            action: 'esp32_telemetry',
            roomNumber: '101',
            voltage: 229.4,
            current: 13.8,
            power: 3150,
            energyKwh: 285.5,
            relayState: 'ON',
            sensorStatus: 'CONNECTED',
          }),
        });
        const data = await res.json();
        if (!res.ok || !data.success) throw new Error(data.message || 'ส่งค่า IoT ไม่สำเร็จ');
        toast.success('จำลองค่าไฟ IoT พุ่งสูง (3,150W / 285.5 kWh) สำเร็จ');
        router.refresh();
        return;
      }

      const res = await fetch('/api/demo/scenario', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ scenario: item.id }),
      });
      const data = await res.json();
      if (!res.ok || !data.success) throw new Error(data.message || 'ดำเนินการไม่สำเร็จ');
      toast.success(data.message);
      if (data.redirect) {
        router.push(data.redirect);
      }
      router.refresh();
    } catch (err: unknown) {
      toast.error(err instanceof Error ? err.message : 'เกิดข้อผิดพลาด');
    } finally {
      setBusyId(null);
    }
  };

  const runReset = async () => {
    if (busyId) return;
    setBusyId('reset');
    try {
      const res = await fetch('/api/demo/scenario', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ scenario: 'reset' }),
      });
      const data = await res.json();
      if (!res.ok || !data.success) throw new Error(data.message || 'รีเซ็ตไม่สำเร็จ');
      toast.success(data.message);
      router.refresh();
    } catch (err: unknown) {
      toast.error(err instanceof Error ? err.message : 'เกิดข้อผิดพลาด');
    } finally {
      setBusyId(null);
    }
  };

  const liveTimeText = now
    ? now.toLocaleTimeString('th-TH', { hour: '2-digit', minute: '2-digit', second: '2-digit' })
    : '';
  const liveDateText = now
    ? now.toLocaleDateString('th-TH', { day: '2-digit', month: 'short', year: '2-digit' })
    : '';

  return (
    <div className="fixed right-0 top-1/2 -translate-y-1/2 z-50 flex items-center">
      {/* Toggle tab with live recording timestamp */}
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        title="Demo & Snapshot Panel"
        className="px-2 py-2 bg-white/95 hover:bg-slate-50 border border-r-0 border-slate-300 rounded-l-md shadow-sm text-[11px] font-bold text-slate-700 hover:text-slate-900 cursor-pointer transition-colors flex flex-col items-center gap-0.5"
      >
        <span>{open ? '>>' : '<<'}</span>
        {liveTimeText && (
          <span className="font-mono text-[10px] text-slate-600 tabular-nums">{liveTimeText}</span>
        )}
      </button>

      {/* Expandable drawer */}
      {open && (
        <div className="w-72 max-h-[85vh] overflow-y-auto bg-white border border-r-0 border-slate-200 rounded-l-md shadow-lg p-3.5 space-y-3">
          <div className="flex items-center justify-between pb-2 border-b border-slate-100">
            <div>
              <span className="text-xs font-black text-slate-900 block">Demo & Snapshot</span>
              {now && (
                <span className="text-[10px] font-mono text-slate-500 tabular-nums">
                  {liveDateText} · {liveTimeText}
                </span>
              )}
            </div>
            <button
              type="button"
              onClick={() => setOpen(false)}
              className="text-xs font-bold text-slate-400 hover:text-slate-700 cursor-pointer"
            >
              ✕
            </button>
          </div>

          {/* Snapshot Section */}
          <div className="space-y-1.5 pb-2.5 border-b border-slate-100">
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-bold text-slate-500">จุดเริ่มอัดคลิป (Snapshot)</span>
              {snapshotSavedAt && (
                <span className="text-[10px] font-mono text-emerald-700">
                  {new Date(snapshotSavedAt).toLocaleTimeString('th-TH', { hour: '2-digit', minute: '2-digit' })}
                </span>
              )}
            </div>
            <div className="grid grid-cols-2 gap-1.5">
              <button
                type="button"
                disabled={busyId !== null}
                onClick={() => runSnapshot('save')}
                className="py-2 px-2 rounded-xl bg-primary hover:bg-primary/90 text-white text-[11px] font-bold transition-all disabled:opacity-50 cursor-pointer"
              >
                {busyId === 'snap_save' ? 'กำลังเซฟ...' : 'เซฟจุดเริ่มอัด'}
              </button>
              <button
                type="button"
                disabled={busyId !== null || !snapshotSavedAt}
                onClick={() => runSnapshot('restore')}
                className="py-2 px-2 rounded-xl bg-amber-50 hover:bg-amber-100 border border-amber-200 text-amber-800 text-[11px] font-bold transition-all disabled:opacity-40 cursor-pointer"
              >
                {busyId === 'snap_restore' ? 'กำลังกู้คืน...' : 'รีเซ็ตกลับ'}
              </button>
            </div>
          </div>

          {/* Quick Start Links for all 5 Flows */}
          <div className="space-y-1.5 pb-2.5 border-b border-slate-100">
            <button
              type="button"
              onClick={() => {
                window.dispatchEvent(new CustomEvent('demo:autofill-signup'));
                toast.success('กรอกข้อมูลสมัครสมาชิกอัตโนมัติแล้ว');
                setOpen(false);
              }}
              className="w-full py-2 px-3 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold transition-all cursor-pointer"
            >
              กรอกข้อมูลสมัครสมาชิกอัตโนมัติ
            </button>
            <span className="block text-[11px] font-bold text-slate-500 pt-1">ไปจุดเริ่มต้น (5 Flows)</span>
            <div className="space-y-1">
              {QUICK_STARTS.map((q) => (
                <button
                  key={`${q.label}-${q.href}`}
                  type="button"
                  onClick={() => {
                    router.push(q.href);
                    setOpen(false);
                  }}
                  className="w-full text-left px-2.5 py-1.5 rounded-lg hover:bg-slate-50 border border-transparent hover:border-slate-200 flex items-center justify-between gap-2 transition-all cursor-pointer"
                >
                  <span className="text-xs font-bold text-slate-800 truncate">{q.label}</span>
                  <span className="text-[10px] font-bold text-slate-400 shrink-0">{q.tag}</span>
                </button>
              ))}
            </div>
          </div>

          {/* Scenarios Section */}
          <div className="space-y-1.5">
            {SCENARIOS.map((item) => (
              <button
                key={item.id}
                type="button"
                disabled={busyId !== null}
                onClick={() => runScenario(item)}
                className="w-full text-left px-3 py-2 rounded-xl bg-slate-50 hover:bg-primary/5 border border-slate-200 hover:border-primary/30 transition-all disabled:opacity-50 cursor-pointer"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-bold text-slate-800">{item.label}</span>
                  <span className="text-[10px] font-mono font-bold text-slate-400">{item.tc}</span>
                </div>
              </button>
            ))}
          </div>

          <button
            type="button"
            disabled={busyId !== null}
            onClick={runReset}
            className="w-full py-2 rounded-xl bg-white hover:bg-rose-50 border border-rose-200 text-rose-700 text-xs font-bold transition-all disabled:opacity-50 cursor-pointer"
          >
            {busyId === 'reset' ? 'กำลังล้าง...' : 'ล้างรายการจำลอง [DEMO]'}
          </button>
        </div>
      )}
    </div>
  );
}

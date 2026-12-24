'use client';

import { useEffect, useState, useCallback } from 'react';
import Link from 'next/link';
import { toast } from 'sonner';
import { roomTypeLabel } from '@/lib/room-types';

export interface HubRoom {
  id: number;
  room_number: string;
  floor?: number;
  room_type?: string;
  price?: number;
  deposit_amount?: number;
  status?: string;
  tenant_name?: string | null;
  tenant_phone?: string | null;
  tenant_email?: string | null;
}

interface ContractItem {
  id: number;
  room_id: number;
  room_number?: string;
  status: string;
  start_date?: string;
  end_date?: string;
  deposit_amount?: number;
  tenant_name?: string;
}

interface BillItem {
  id: number;
  room_number: string;
  title?: string;
  amount: number;
  status: string;
  billing_cycle?: string;
  due_date?: string;
}

interface MeterNode {
  roomNumber: string;
  activePowerWatt?: number;
  currentMeterKwh?: number;
  previousMonthKwh?: number;
  monthlyUnitsKwh?: number;
  relayState?: 'ON' | 'OFF';
  esp32Meta?: { espStatus?: string };
}

type HubTab = 'overview' | 'contract' | 'meter' | 'billing';

export default function RoomHubDrawer({
  room,
  onClose,
}: {
  room: HubRoom | null;
  onClose: () => void;
}) {
  const [tab, setTab] = useState<HubTab>('overview');
  const [loading, setLoading] = useState(false);
  const [contracts, setContracts] = useState<ContractItem[]>([]);
  const [bills, setBills] = useState<BillItem[]>([]);
  const [meter, setMeter] = useState<MeterNode | null>(null);
  const [togglingRelay, setTogglingRelay] = useState(false);

  const loadRoomData = useCallback(async (r: HubRoom) => {
    setLoading(true);
    try {
      const [cRes, bRes, mRes] = await Promise.all([
        fetch('/api/owner/contracts').then((res) => res.json()).catch(() => ({})),
        fetch('/api/owner/billing').then((res) => res.json()).catch(() => ({})),
        fetch('/api/features/iot-meter').then((res) => res.json()).catch(() => ({})),
      ]);

      const cList: ContractItem[] = Array.isArray(cRes?.data)
        ? cRes.data
        : Array.isArray(cRes?.contracts)
        ? cRes.contracts
        : [];
      setContracts(
        cList.filter(
          (c) => String(c.room_id) === String(r.id) || String(c.room_number) === String(r.room_number)
        )
      );

      const bList: BillItem[] = Array.isArray(bRes?.data)
        ? bRes.data
        : Array.isArray(bRes?.bills)
        ? bRes.bills
        : [];
      setBills(bList.filter((b) => String(b.room_number) === String(r.room_number)).slice(0, 12));

      const mList: MeterNode[] = Array.isArray(mRes?.rooms) ? mRes.rooms : [];
      setMeter(mList.find((m) => String(m.roomNumber) === String(r.room_number)) || null);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!room) return;
    let active = true;
    const run = async () => {
      if (active) await loadRoomData(room);
    };
    void run();
    return () => { active = false; };
  }, [room, loadRoomData]);

  if (!room) return null;

  const activeContract = contracts.find((c) => c.status === 'Active') || contracts[0] || null;
  const unpaidBills = bills.filter((b) => b.status === 'Unpaid' || b.status === 'Overdue' || b.status === 'Partial');

  const toggleRelay = async () => {
    if (!meter || togglingRelay) return;
    const nextState = meter.relayState === 'OFF' ? 'ON' : 'OFF';
    setTogglingRelay(true);
    try {
      const res = await fetch('/api/features/iot-meter', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'set_relay',
          roomNumber: room.room_number,
          relayState: nextState,
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.success) throw new Error(data.message || 'สั่งงานไม่สำเร็จ');
      setMeter((prev) => (prev ? { ...prev, relayState: nextState } : prev));
      toast.success(`สั่ง${nextState === 'ON' ? 'เปิด' : 'ตัด'}ไฟห้อง ${room.room_number} สำเร็จ`);
    } catch (err: unknown) {
      toast.error(err instanceof Error ? err.message : 'เกิดข้อผิดพลาด');
    } finally {
      setTogglingRelay(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-slate-900/30 backdrop-blur-xs">
      <div className="w-full max-w-lg bg-white h-full shadow-2xl border-l border-slate-200 flex flex-col">
        {/* Header */}
        <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between">
          <div>
            <h2 className="text-lg font-black text-slate-900">ห้อง {room.room_number}</h2>
            <p className="text-xs text-slate-500">
              {roomTypeLabel(room.room_type || 'Standard')} · ชั้น {room.floor || 1} · ฿{Number(room.price || 0).toLocaleString()}/เดือน
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="w-8 h-8 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-600 font-bold text-sm cursor-pointer"
          >
            ✕
          </button>
        </div>

        {/* Tabs */}
        <div className="px-5 pt-3 pb-2 border-b border-slate-100 flex gap-1.5 overflow-x-auto">
          {(
            [
              { id: 'overview', label: 'ภาพรวม' },
              { id: 'contract', label: 'สัญญาเช่า' },
              { id: 'meter', label: 'ค่าไฟ / IoT' },
              { id: 'billing', label: `บิล${unpaidBills.length > 0 ? ` (${unpaidBills.length})` : ''}` },
            ] as { id: HubTab; label: string }[]
          ).map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setTab(t.id)}
              className={`px-3.5 py-2 rounded-xl text-xs font-bold transition-all whitespace-nowrap cursor-pointer ${
                tab === t.id
                  ? 'bg-primary text-white'
                  : 'bg-slate-50 text-slate-600 hover:bg-slate-100 border border-slate-200'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-5 space-y-4">
          {loading ? (
            <div className="py-12 text-center text-xs font-bold text-slate-400">กำลังโหลดข้อมูล...</div>
          ) : tab === 'overview' ? (
            <div className="space-y-3">
              <div className="p-4 rounded-2xl bg-slate-50 border border-slate-200 space-y-1.5">
                <p className="text-[11px] font-bold text-slate-500">ผู้เช่าปัจจุบัน</p>
                <p className="text-sm font-black text-slate-900">{room.tenant_name || 'ยังไม่มีผู้เช่า'}</p>
                {room.tenant_phone && <p className="text-xs text-slate-600">โทร: {room.tenant_phone}</p>}
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div className="p-3.5 rounded-2xl bg-white border border-slate-200">
                  <p className="text-[11px] font-bold text-slate-500">สถานะสัญญา</p>
                  <p className="text-sm font-black text-slate-900 mt-0.5">{activeContract?.status || '-'}</p>
                </div>
                <div className="p-3.5 rounded-2xl bg-white border border-slate-200">
                  <p className="text-[11px] font-bold text-slate-500">บิลค้างชำระ</p>
                  <p className={`text-sm font-black mt-0.5 ${unpaidBills.length > 0 ? 'text-rose-600' : 'text-emerald-700'}`}>
                    {unpaidBills.length > 0 ? `${unpaidBills.length} บิล` : 'ไม่มียอดค้าง'}
                  </p>
                </div>
              </div>
            </div>
          ) : tab === 'contract' ? (
            <div className="space-y-3">
              {activeContract ? (
                <div className="p-4 rounded-2xl bg-slate-50 border border-slate-200 space-y-2 text-xs">
                  <div className="flex justify-between">
                    <span className="text-slate-500">สถานะ</span>
                    <span className="font-black text-slate-900">{activeContract.status}</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-slate-500">วันเริ่มสัญญา</span>
                    <span className="font-bold text-slate-800">{activeContract.start_date?.slice(0, 10) || '-'}</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-slate-500">วันสิ้นสุด</span>
                    <span className="font-bold text-slate-800">{activeContract.end_date?.slice(0, 10) || '-'}</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-slate-500">เงินประกัน</span>
                    <span className="font-mono font-black text-slate-900">
                      ฿{Number(activeContract.deposit_amount || room.deposit_amount || 0).toLocaleString()}
                    </span>
                  </div>
                  <div className="pt-2 flex gap-2">
                    <Link
                      href={`/contract-print/${activeContract.id}`}
                      target="_blank"
                      className="flex-1 text-center py-2 rounded-xl bg-white hover:bg-slate-100 border border-slate-200 text-slate-800 font-bold"
                    >
                      พิมพ์สัญญา
                    </Link>
                    <Link
                      href={`/owner/contracts/${activeContract.id}`}
                      className="flex-1 text-center py-2 rounded-xl bg-primary text-white font-bold"
                    >
                      จัดการสัญญา
                    </Link>
                  </div>
                </div>
              ) : (
                <p className="text-xs text-slate-500 text-center py-8">ยังไม่มีสัญญาเช่าสำหรับห้องนี้</p>
              )}
            </div>
          ) : tab === 'meter' ? (
            <div className="space-y-3">
              {meter ? (
                <div className="p-4 rounded-2xl bg-slate-50 border border-slate-200 space-y-3">
                  <div className="grid grid-cols-2 gap-3 text-xs">
                    <div>
                      <p className="text-slate-500">กำลังไฟปัจจุบัน</p>
                      <p className="text-lg font-black font-mono text-slate-900">{meter.activePowerWatt ?? 0} W</p>
                    </div>
                    <div>
                      <p className="text-slate-500">หน่วยเดือนนี้</p>
                      <p className="text-lg font-black font-mono text-slate-900">{meter.monthlyUnitsKwh ?? 0} kWh</p>
                    </div>
                  </div>
                  <div className="flex items-center justify-between pt-2 border-t border-slate-200">
                    <span className="text-xs font-bold text-slate-700">
                      เบรกเกอร์ (Relay):{' '}
                      <span className={meter.relayState === 'OFF' ? 'text-rose-600' : 'text-emerald-700'}>
                        {meter.relayState || 'ON'}
                      </span>
                    </span>
                    <button
                      type="button"
                      disabled={togglingRelay}
                      onClick={toggleRelay}
                      className="px-3 py-1.5 rounded-xl bg-white hover:bg-slate-100 border border-slate-200 text-xs font-bold text-slate-800 cursor-pointer"
                    >
                      {meter.relayState === 'OFF' ? 'เปิดไฟ' : 'ตัดไฟ'}
                    </button>
                  </div>
                </div>
              ) : (
                <p className="text-xs text-slate-500 text-center py-6">ยังไม่มีข้อมูลมิเตอร์ IoT สำหรับห้องนี้</p>
              )}
              <div className="flex gap-2">
                <Link
                  href="/owner/billing/record"
                  className="flex-1 text-center py-2.5 rounded-xl bg-primary text-white text-xs font-bold"
                >
                  จดมิเตอร์รายเดือน
                </Link>
                <Link
                  href="/owner/meters"
                  className="flex-1 text-center py-2.5 rounded-xl bg-white hover:bg-slate-50 border border-slate-200 text-slate-700 text-xs font-bold"
                >
                  ดูกราฟพลังงาน
                </Link>
              </div>
            </div>
          ) : (
            <div className="space-y-2.5">
              {bills.length === 0 ? (
                <p className="text-xs text-slate-500 text-center py-8">ยังไม่มีบิลสำหรับห้องนี้</p>
              ) : (
                bills.map((b) => (
                  <div key={b.id} className="p-3.5 rounded-xl bg-slate-50 border border-slate-200 flex items-center justify-between gap-2">
                    <div>
                      <p className="text-xs font-bold text-slate-900">{b.title || `รอบ ${b.billing_cycle}`}</p>
                      <p className="text-[11px] text-slate-500 font-mono">฿{Number(b.amount || 0).toLocaleString()}</p>
                    </div>
                    <span
                      className={`px-2.5 py-1 rounded-lg text-[10px] font-bold ${
                        b.status === 'Paid'
                          ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                          : b.status === 'Overdue'
                          ? 'bg-rose-50 text-rose-700 border border-rose-200'
                          : 'bg-amber-50 text-amber-700 border border-amber-200'
                      }`}
                    >
                      {b.status}
                    </span>
                  </div>
                ))
              )}
              <Link
                href="/owner/billing"
                className="block w-full text-center py-2.5 rounded-xl bg-primary text-white text-xs font-bold mt-2"
              >
                จัดการบิลทั้งหมด
              </Link>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

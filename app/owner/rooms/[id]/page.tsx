'use client';

import { useEffect, useState } from 'react';
import { useParams, useRouter } from 'next/navigation';
import { useSession } from 'next-auth/react';
import Link from 'next/link';
import Image from 'next/image';
import { formatBaht } from '@/lib/format';
import { statusText } from '@/lib/status-text';
import { roomTypeLabel } from '@/lib/room-types';
import { thaiDate, ymdTh } from '@/lib/thai-date';
import ThaiDatePicker from '@/components/ThaiDatePicker';
import { NUMBER_INPUT_PROPS } from '@/lib/number-input';
import TestRoomBadge from '@/components/TestRoomBadge';

interface BillPayment {
  id: number;
  amount: number;
  method: string;
  paid_at: string;
  voided: boolean;
}

interface PendingCorrection {
  id: number;
  requested_by: string;
  old_electric_reading: number;
  new_electric_reading: number;
  old_total_amount: number;
  new_total_amount: number;
  reason: string;
  requester_name: string | null;
  created_at: string;
}

interface BillItem {
  id: number;
  title: string | null;
  billing_cycle: string | null;
  due_date: string | null;
  status: string;
  bill_type: string | null;
  amount: number;
  room_amount: number;
  electric_units: number;
  electric_amount: number;
  water_amount: number;
  common_fee: number;
  late_fee: number;
  days_overdue: number;
  paid_total: number;
  outstanding: number;
  payments: BillPayment[];
  pending_correction?: PendingCorrection | null;
}

interface MeterReadingItem {
  id: number;
  type: string;
  previous_reading: number | null;
  current_reading: number | null;
  units_used: number;
  billing_cycle: string | null;
  kind: string | null;
  event: string | null;
  photo_url: string | null;
  event_note: string | null;
  recorded_at: string | null;
  created_at: string | null;
  recorded_by_name: string | null;
}

interface RoomDetailData {
  room: {
    id: number;
    room_number: string;
    room_type: string;
    floor: number;
    price: number;
    deposit_amount: number;
    booking_fee: number;
    status: string;
    is_test_room?: boolean;
    contract_id?: number | null;
    contract_status?: string | null;
    start_date?: string | null;
    end_date?: string | null;
    occupants?: number | null;
    start_meter_reading?: number | null;
    tenant_name?: string | null;
    tenant_phone?: string | null;
    tenant_email?: string | null;
  };
  bills: BillItem[];
  unpaidBills: BillItem[];
  meterReadings: MeterReadingItem[];
  summary: {
    unpaidCount: number;
    unpaidTotal: number;
    totalBills: number;
    paidBills: number;
    latestMeterReading: number | null;
    latestMeterUnits: number | null;
    latestMeterCycle: string | null;
  };
}

interface IotLiveInfo {
  online: boolean;
  voltage: number;
  current: number;
  activePowerWatt: number;
  currentMeterKwh: number;
}

const KIND_LABEL: Record<string, string> = {
  cycle: 'จดรอบบิล',
  start: 'มิเตอร์แรกเข้า',
  move_out: 'วันคืนห้อง',
};

const BILL_STATUS_STYLE: Record<string, { label: string; cls: string }> = {
  paid: { label: 'ชำระแล้ว', cls: 'bg-emerald-50 text-emerald-700 border-emerald-200' },
  unpaid: { label: 'รอชำระ', cls: 'bg-amber-50 text-amber-800 border-amber-200' },
  overdue: { label: 'เกินกำหนด', cls: 'bg-rose-50 text-rose-700 border-rose-200' },
  partial: { label: 'ชำระบางส่วน', cls: 'bg-blue-50 text-blue-700 border-blue-200' },
  pendingcorrection: { label: 'รอแก้ไขบิล', cls: 'bg-purple-50 text-purple-700 border-purple-200' },
  draft: { label: 'บิลร่าง', cls: 'bg-slate-100 text-slate-600 border-slate-200' },
};

export default function OwnerRoomDetailPage() {
  const params = useParams();
  const roomId = params?.id as string;
  const router = useRouter();
  const { status: authStatus } = useSession();

  const [data, setData] = useState<RoomDetailData | null>(null);
  const [iotLive, setIotLive] = useState<IotLiveInfo | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [activeTab, setActiveTab] = useState<'unpaid' | 'bills' | 'meters'>('unpaid');
  const [selectedPhoto, setSelectedPhoto] = useState<string | null>(null);
  const [toast, setToast] = useState<{ msg: string; type: 'success' | 'error' } | null>(null);
  const [actingBillId, setActingBillId] = useState<number | null>(null);
  const [editingBill, setEditingBill] = useState<BillItem | null>(null);
  const [editTitle, setEditTitle] = useState('');
  const [editAmount, setEditAmount] = useState('');
  const [editDueDate, setEditDueDate] = useState('');
  const [editUnlockToUnpaid, setEditUnlockToUnpaid] = useState(true);
  const [savingEdit, setSavingEdit] = useState(false);

  const showToast = (msg: string, type: 'success' | 'error' = 'success') => {
    setToast({ msg, type });
    setTimeout(() => setToast(null), 3500);
  };

  const loadDetail = async (silent = false) => {
    if (!roomId) return;
    try {
      if (!silent) setLoading(true);
      setError('');
      const [detailRes, iotRes] = await Promise.all([
        fetch(`/api/owner/rooms/${roomId}/detail`),
        fetch('/api/features/iot-meter').catch(() => null),
      ]);
      const detailJson = await detailRes.json();
      if (!detailJson.success) {
        setError(detailJson.message || 'ไม่พบข้อมูลห้องพัก');
        return;
      }
      setData(detailJson.data);

      if (!silent && (detailJson.data?.unpaidBills?.length || 0) === 0) {
        setActiveTab('bills');
      }

      if (iotRes && iotRes.ok) {
        const iotJson = await iotRes.json().catch(() => null);
        const roomNum = String(detailJson.data?.room?.room_number || '').toUpperCase();
        const match = (iotJson?.rooms || []).find((r: any) => String(r.roomNumber).toUpperCase() === roomNum);
        if (match) {
          setIotLive({
            online: match.esp32Meta?.espStatus === 'ONLINE' || match.esp32Meta?.isHardwareConnected === true,
            voltage: Number(match.voltage || 0),
            current: Number(match.current || 0),
            activePowerWatt: Number(match.activePowerWatt || 0),
            currentMeterKwh: Number(match.currentMeterKwh || 0),
          });
        }
      }
    } catch {
      setError('เกิดข้อผิดพลาดในการโหลดข้อมูลห้องพัก');
    } finally {
      if (!silent) setLoading(false);
    }
  };

  useEffect(() => {
    if (authStatus === 'unauthenticated') {
      router.push(`/signin?callbackUrl=/owner/rooms/${roomId}`);
      return;
    }
    if (!roomId) return;
    loadDetail();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [roomId, authStatus, router]);

  // Poll simulated IoT meter every 3 seconds so live wattage/voltage/current tick continuously
  useEffect(() => {
    const roomNum = data?.room?.room_number;
    if (!roomNum) return;
    const pollIot = async () => {
      try {
        const res = await fetch(`/api/features/iot-meter?logsRoom=${encodeURIComponent(roomNum)}`);
        if (!res.ok) return;
        const iotJson = await res.json().catch(() => null);
        const match = (iotJson?.rooms || []).find(
          (r: { roomNumber?: string }) => String(r.roomNumber).toUpperCase() === String(roomNum).toUpperCase()
        );
        if (match) {
          setIotLive({
            online: match.esp32Meta?.espStatus === 'ONLINE' || match.esp32Meta?.isHardwareConnected === true,
            voltage: Number(match.voltage || 0),
            current: Number(match.current || 0),
            activePowerWatt: Number(match.activePowerWatt || 0),
            currentMeterKwh: Number(match.currentMeterKwh || 0),
          });
        }
      } catch {
        // Ignore transient poll errors
      }
    };
    const timer = setInterval(pollIot, 3000);
    return () => clearInterval(timer);
  }, [data?.room?.room_number]);

  const handleSendDraft = async (billId: number) => {
    setActingBillId(billId);
    try {
      const res = await fetch('/api/owner/billing/send', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ billIds: [billId] }),
      });
      const json = await res.json();
      if (!json.success) {
        showToast(json.message || 'ส่งบิลไม่สำเร็จ', 'error');
        return;
      }
      showToast(json.message || 'ส่งบิลให้ผู้เช่าเรียบร้อยแล้ว', 'success');
      await loadDetail(true);
    } catch {
      showToast('เกิดข้อผิดพลาดในการส่งบิล', 'error');
    } finally {
      setActingBillId(null);
    }
  };

  const openEditModal = (bill: BillItem) => {
    setEditingBill(bill);
    setEditTitle(bill.title || `ค่าเช่าห้องและสาธารณูปโภค (${bill.billing_cycle || '-'})`);
    setEditAmount(String(bill.amount ?? 0));
    setEditDueDate(bill.due_date ? ymdTh(bill.due_date) : ''); // 31 e7: Bangkok calendar date (YYYY-MM-DD) for the picker
    setEditUnlockToUnpaid(String(bill.status).toLowerCase() === 'pendingcorrection');
  };

  const handleSaveEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingBill) return;
    const numericAmount = Number(editAmount);
    if (!Number.isFinite(numericAmount) || numericAmount < 0) {
      showToast('กรุณาระบุยอดเงินที่ถูกต้อง', 'error');
      return;
    }

    setSavingEdit(true);
    try {
      const isPendingCorrection = String(editingBill.status).toLowerCase() === 'pendingcorrection';
      const payload: Record<string, unknown> = {
        title: editTitle.trim() || editingBill.title || 'บิลค่าเช่า',
        amount: numericAmount,
        due_date: editDueDate || null,
      };
      if (isPendingCorrection && editUnlockToUnpaid) {
        payload.status = 'Unpaid';
      }

      const res = await fetch(`/api/owner/billing/${editingBill.id}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const json = await res.json();
      if (!json.success) {
        showToast(json.message || 'บันทึกการแก้ไขไม่สำเร็จ', 'error');
        return;
      }
      showToast('บันทึกการแก้ไขบิลเรียบร้อยแล้ว', 'success');
      setEditingBill(null);
      await loadDetail(true);
    } catch {
      showToast('เกิดข้อผิดพลาดในการบันทึกบิล', 'error');
    } finally {
      setSavingEdit(false);
    }
  };

  const handleCancelBill = async (billId: number) => {
    if (!window.confirm(`ยืนยันยกเลิกบิล #${billId} ใช่หรือไม่?`)) return;
    setSavingEdit(true);
    try {
      const res = await fetch(`/api/owner/billing/${billId}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status: 'Cancelled' }),
      });
      const json = await res.json();
      if (!json.success) {
        showToast(json.message || 'ยกเลิกบิลไม่สำเร็จ', 'error');
        return;
      }
      showToast('ยกเลิกบิลเรียบร้อยแล้ว', 'success');
      setEditingBill(null);
      await loadDetail(true);
    } catch {
      showToast('เกิดข้อผิดพลาดในการยกเลิกบิล', 'error');
    } finally {
      setSavingEdit(false);
    }
  };

  const handleResolveCorrection = async (correctionId: number, action: 'approve' | 'reject') => {
    setSavingEdit(true);
    try {
      const res = await fetch('/api/owner/billing/dispute', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ correctionId, action }),
      });
      const json = await res.json();
      if (!json.success) {
        showToast(json.message || 'ดำเนินการไม่สำเร็จ', 'error');
        return;
      }
      showToast(json.message || (action === 'approve' ? 'อนุมัติคำขอแก้ไขแล้ว' : 'ปฏิเสธคำขอแก้ไขแล้ว'), 'success');
      setEditingBill(null);
      await loadDetail(true);
    } catch {
      showToast('เกิดข้อผิดพลาดในการดำเนินการ', 'error');
    } finally {
      setSavingEdit(false);
    }
  };

  if (loading) {
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center p-8">
        <div className="w-8 h-8 rounded-full border-3 border-slate-700 border-t-transparent animate-spin" />
      </div>
    );
  }

  if (error || !data) {
    return (
      <div className="p-6 sm:p-10 max-w-5xl mx-auto space-y-4">
        <Link href="/owner/rooms" className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-600 hover:text-slate-900">
          ← กลับหน้าผังห้องพัก
        </Link>
        <div className="bg-white border border-rose-300 rounded-md p-5 text-rose-700 font-semibold text-sm">
          {error || 'ไม่พบข้อมูลห้องพัก'}
        </div>
      </div>
    );
  }

  const { room, bills, unpaidBills, meterReadings, summary } = data;

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 p-4 sm:p-8">
      {toast && (
        <div
          className={`fixed top-5 right-5 z-50 px-4 py-2.5 rounded-md border text-xs font-bold shadow-sm ${
            toast.type === 'success'
              ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
              : 'bg-rose-50 border-rose-200 text-rose-800'
          }`}
        >
          {toast.msg}
        </div>
      )}
      <div className="max-w-6xl w-full mx-auto space-y-5">
        {/* Formal Document Header */}
        <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 pb-4 border-b border-slate-200">
          <div className="space-y-1">
            <Link href="/owner/rooms" className="inline-flex items-center gap-1 text-xs font-semibold text-slate-500 hover:text-slate-900 transition-colors">
              ← กลับหน้าผังห้องพัก
            </Link>
            <div className="flex flex-wrap items-center gap-2.5 pt-0.5">
              <h1 className="text-2xl font-bold text-slate-900 tracking-tight">
                รายละเอียดห้อง {room.room_number}
              </h1>
              <TestRoomBadge roomNumber={room.room_number} />
              <span className={`px-2 py-0.5 rounded text-[11px] font-semibold border ${
                room.status === 'Available' ? 'bg-emerald-50 text-emerald-700 border-emerald-200' :
                room.status === 'Occupied' ? 'bg-blue-50 text-blue-700 border-blue-200' :
                'bg-amber-50 text-amber-800 border-amber-200'
              }`}>
                {statusText('room', room.status)}
              </span>
            </div>
            <p className="text-xs text-slate-600">
              ชั้น {room.floor} · {roomTypeLabel(room.room_type)} · ค่าเช่า ฿{formatBaht(room.price)}/เดือน ·{' '}
              {room.tenant_name ? `ผู้เช่า: ${room.tenant_name} (${room.tenant_phone || '-'})` : 'ไม่มีผู้เช่า'}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <Link
              href={`/owner/meters/${room.id}`}
              className="px-3.5 py-2 bg-white hover:bg-slate-100 text-slate-700 font-semibold text-xs rounded-md border border-slate-300 transition-colors"
            >
              มิเตอร์ IoT และกราฟ
            </Link>
            <Link
              href="/owner/billing"
              className="px-3.5 py-2 bg-slate-900 hover:bg-slate-800 text-white font-semibold text-xs rounded-md transition-colors"
            >
              จัดการบิลค่าเช่า
            </Link>
          </div>
        </div>

        {/* Unified Horizontal Summary Strip (No separate floating cards) */}
        <div className="bg-white border border-slate-200 rounded-md grid grid-cols-2 lg:grid-cols-4 divide-y lg:divide-y-0 lg:divide-x divide-slate-200">
          <div className="px-5 py-3.5">
            <p className="text-[11px] font-semibold text-slate-500">ยอดค้างชำระ</p>
            <p className={`text-xl font-bold font-mono tabular-nums mt-0.5 ${summary.unpaidCount > 0 ? 'text-rose-700' : 'text-emerald-700'}`}>
              ฿{formatBaht(summary.unpaidTotal)}
            </p>
            <p className="text-[11px] text-slate-500 mt-0.5">
              {summary.unpaidCount > 0 ? `${summary.unpaidCount} รายการที่ยังไม่ชำระ` : 'ไม่มีบิลค้างชำระ'}
            </p>
          </div>

          <div className="px-5 py-3.5">
            <p className="text-[11px] font-semibold text-slate-500">ประวัติบิลทั้งหมด</p>
            <p className="text-xl font-bold font-mono tabular-nums text-slate-900 mt-0.5">
              {summary.totalBills} ใบ
            </p>
            <p className="text-[11px] text-slate-500 mt-0.5">
              ชำระแล้ว {summary.paidBills} ใบ
            </p>
          </div>

          <div className="px-5 py-3.5">
            <p className="text-[11px] font-semibold text-slate-500">เลขมิเตอร์ไฟล่าสุด</p>
            <p className="text-xl font-bold font-mono tabular-nums text-slate-900 mt-0.5">
              {summary.latestMeterReading !== null ? Number(summary.latestMeterReading).toLocaleString() : '-'}
              <span className="text-xs font-normal text-slate-500 ml-1">kWh</span>
            </p>
            <p className="text-[11px] text-slate-500 mt-0.5">
              {summary.latestMeterCycle ? `รอบ ${summary.latestMeterCycle} (${summary.latestMeterUnits ?? 0} หน่วย)` : 'ยังไม่มีประวัติจดมิเตอร์'}
            </p>
          </div>

          <div className="px-5 py-3.5">
            <p className="text-[11px] font-semibold text-slate-500">สถานะมิเตอร์ IoT</p>
            {iotLive ? (
              <>
                <div className="flex items-center gap-2 mt-0.5">
                  <span className={`w-2 h-2 rounded-full ${iotLive.online ? 'bg-emerald-500' : 'bg-rose-500'}`} />
                  <p className="text-xl font-bold font-mono tabular-nums text-slate-900">{iotLive.activePowerWatt} W</p>
                </div>
                <p className="text-[11px] text-slate-500 mt-0.5">
                  {iotLive.online ? `Online · ${iotLive.voltage}V · ${iotLive.current}A` : 'Offline'}
                </p>
              </>
            ) : (
              <>
                <p className="text-xl font-bold text-slate-400 mt-0.5">-</p>
                <p className="text-[11px] text-slate-400 mt-0.5">ไม่ได้เชื่อมต่ออุปกรณ์ IoT</p>
              </>
            )}
          </div>
        </div>

        {/* Formal Underline Tabs */}
        <div className="border-b border-slate-200 flex flex-wrap gap-6">
          <button
            onClick={() => setActiveTab('unpaid')}
            className={`pb-2.5 text-xs font-bold border-b-2 transition-colors flex items-center gap-2 cursor-pointer ${
              activeTab === 'unpaid'
                ? 'border-slate-900 text-slate-900'
                : 'border-transparent text-slate-500 hover:text-slate-800'
            }`}
          >
            <span>บิลค้างชำระ</span>
            <span className={`px-1.5 py-0.5 rounded text-[10px] font-mono ${
              unpaidBills.length > 0 ? 'bg-rose-100 text-rose-700' : 'bg-slate-100 text-slate-600'
            }`}>
              {unpaidBills.length}
            </span>
          </button>

          <button
            onClick={() => setActiveTab('bills')}
            className={`pb-2.5 text-xs font-bold border-b-2 transition-colors flex items-center gap-2 cursor-pointer ${
              activeTab === 'bills'
                ? 'border-slate-900 text-slate-900'
                : 'border-transparent text-slate-500 hover:text-slate-800'
            }`}
          >
            <span>ประวัติบิลทั้งหมด</span>
            <span className="px-1.5 py-0.5 rounded text-[10px] font-mono bg-slate-100 text-slate-700">
              {bills.length}
            </span>
          </button>

          <button
            onClick={() => setActiveTab('meters')}
            className={`pb-2.5 text-xs font-bold border-b-2 transition-colors flex items-center gap-2 cursor-pointer ${
              activeTab === 'meters'
                ? 'border-slate-900 text-slate-900'
                : 'border-transparent text-slate-500 hover:text-slate-800'
            }`}
          >
            <span>มิเตอร์ไฟและประวัติการจดมิเตอร์</span>
            <span className="px-1.5 py-0.5 rounded text-[10px] font-mono bg-slate-100 text-slate-700">
              {meterReadings.length}
            </span>
          </button>
        </div>

        {/* Tab 1: Unpaid Bills */}
        {activeTab === 'unpaid' && (
          <div className="bg-white border border-slate-200 rounded-md overflow-hidden">
            <div className="px-5 py-3 border-b border-slate-200 bg-slate-50 flex items-center justify-between">
              <h2 className="text-xs font-bold text-slate-800">รายการบิลค้างชำระ — ห้อง {room.room_number}</h2>
              <span className="text-xs font-bold text-rose-700 font-mono">รวมค้างชำระ ฿{formatBaht(summary.unpaidTotal)}</span>
            </div>
            {unpaidBills.length === 0 ? (
              <div className="p-10 text-center text-slate-500 text-xs">
                ไม่มีบิลค้างชำระสำหรับห้อง {room.room_number}
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-xs text-left min-w-[750px] border-collapse">
                  <thead className="bg-slate-50/70 border-b border-slate-200 text-slate-600 font-bold">
                    <tr>
                      <th className="px-5 py-2.5">รอบบิล / รายการ</th>
                      <th className="px-4 py-2.5">ครบกำหนด</th>
                      <th className="px-4 py-2.5 text-right">ยอดบิลหลัก</th>
                      <th className="px-4 py-2.5 text-right">ค่าปรับล่าช้า</th>
                      <th className="px-4 py-2.5 text-right">ชำระแล้ว</th>
                      <th className="px-4 py-2.5 text-right">ยอดค้างชำระ</th>
                      <th className="px-4 py-2.5 text-center">สถานะ</th>
                      <th className="px-5 py-2.5 text-right">จัดการ</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200">
                    {unpaidBills.map((b) => {
                      const stLower = String(b.status).toLowerCase();
                      const st = BILL_STATUS_STYLE[stLower] || { label: b.status, cls: 'bg-slate-100 text-slate-700 border-slate-200' };
                      const canEdit = ['draft', 'pendingcorrection', 'unpaid', 'overdue'].includes(stLower);
                      return (
                        <tr key={b.id} className="hover:bg-slate-50/70">
                          <td className="px-5 py-3">
                            <p className="font-semibold text-slate-900">{b.title || `บิลรอบ ${b.billing_cycle}`}</p>
                            <p className="text-[11px] text-slate-500">เลขที่ #{b.id} · รอบ {b.billing_cycle || '-'}</p>
                            {b.pending_correction && (
                              <p className="text-[11px] text-purple-700 font-medium mt-0.5">
                                คำขอแก้ไข: {b.pending_correction.reason || 'ขอตรวจสอบตัวเลขมิเตอร์'}
                              </p>
                            )}
                          </td>
                          <td className="px-4 py-3 text-slate-700 whitespace-nowrap">
                            {b.due_date ? thaiDate(b.due_date) : '-'}
                            {b.days_overdue > 0 && <span className="block text-[11px] text-rose-600 font-semibold">เลยกำหนด {b.days_overdue} วัน</span>}
                          </td>
                          <td className="px-4 py-3 text-right font-mono tabular-nums text-slate-700">฿{formatBaht(b.amount)}</td>
                          <td className="px-4 py-3 text-right font-mono tabular-nums text-rose-600">
                            {b.late_fee > 0 ? `+฿${formatBaht(b.late_fee)}` : '-'}
                          </td>
                          <td className="px-4 py-3 text-right font-mono tabular-nums text-emerald-700">
                            {b.paid_total > 0 ? `฿${formatBaht(b.paid_total)}` : '-'}
                          </td>
                          <td className="px-4 py-3 text-right font-mono tabular-nums font-bold text-rose-700">
                            ฿{formatBaht(b.outstanding)}
                          </td>
                          <td className="px-4 py-3 text-center">
                            <span className={`px-2 py-0.5 rounded text-[11px] font-semibold border ${st.cls}`}>{st.label}</span>
                          </td>
                          <td className="px-5 py-3 text-right whitespace-nowrap">
                            <div className="inline-flex items-center justify-end gap-1.5">
                              {stLower === 'draft' && (
                                <button
                                  type="button"
                                  disabled={actingBillId === b.id}
                                  onClick={() => handleSendDraft(b.id)}
                                  className="px-2.5 py-1 bg-blue-600 hover:bg-blue-700 text-white rounded text-[11px] font-semibold disabled:opacity-50 cursor-pointer"
                                >
                                  {actingBillId === b.id ? 'กำลังส่ง...' : 'ส่งบิล'}
                                </button>
                              )}
                              {canEdit && (
                                <button
                                  type="button"
                                  onClick={() => openEditModal(b)}
                                  className={`px-2.5 py-1 rounded text-[11px] font-semibold border cursor-pointer ${
                                    stLower === 'pendingcorrection'
                                      ? 'bg-purple-600 hover:bg-purple-700 text-white border-purple-600'
                                      : 'bg-white hover:bg-slate-100 text-slate-700 border-slate-300'
                                  }`}
                                >
                                  {stLower === 'pendingcorrection' ? 'แก้ไขบิล' : 'แก้ไข'}
                                </button>
                              )}
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )}

        {/* Tab 2: Full Bill History */}
        {activeTab === 'bills' && (
          <div className="bg-white border border-slate-200 rounded-md overflow-hidden">
            <div className="px-5 py-3 border-b border-slate-200 bg-slate-50 flex items-center justify-between">
              <h2 className="text-xs font-bold text-slate-800">ประวัติบิลทั้งหมด — ห้อง {room.room_number}</h2>
              <span className="text-xs text-slate-500">ทั้งหมด {bills.length} รายการ</span>
            </div>
            {bills.length === 0 ? (
              <div className="p-10 text-center text-slate-500 text-xs">ยังไม่มีประวัติบิลสำหรับห้องนี้</div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-xs text-left min-w-[850px] border-collapse">
                  <thead className="bg-slate-50/70 border-b border-slate-200 text-slate-600 font-bold">
                    <tr>
                      <th className="px-5 py-2.5">รอบบิล / รายการ</th>
                      <th className="px-3 py-2.5 text-right">ค่าห้อง</th>
                      <th className="px-3 py-2.5 text-right">ค่าไฟ (หน่วย)</th>
                      <th className="px-3 py-2.5 text-right">ค่าน้ำ</th>
                      <th className="px-3 py-2.5 text-right">ส่วนกลาง</th>
                      <th className="px-3 py-2.5 text-right">รวมสุทธิ</th>
                      <th className="px-3 py-2.5 text-right">จ่ายแล้ว</th>
                      <th className="px-4 py-2.5 text-center">สถานะ</th>
                      <th className="px-5 py-2.5 text-right">ใบเสร็จ</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200">
                    {bills.map((b) => {
                      const st = BILL_STATUS_STYLE[String(b.status).toLowerCase()] || { label: b.status, cls: 'bg-slate-100 text-slate-700 border-slate-200' };
                      const validPayments = (b.payments || []).filter((p) => !p.voided);
                      return (
                        <tr key={b.id} className="hover:bg-slate-50/70">
                          <td className="px-5 py-3">
                            <p className="font-semibold text-slate-900">{b.title || `บิลรอบ ${b.billing_cycle}`}</p>
                            <p className="text-[11px] text-slate-500">#{b.id} · {b.billing_cycle || '-'}</p>
                          </td>
                          <td className="px-3 py-3 text-right font-mono tabular-nums text-slate-700">฿{formatBaht(b.room_amount)}</td>
                          <td className="px-3 py-3 text-right font-mono tabular-nums text-slate-800">
                            ฿{formatBaht(b.electric_amount)}
                            <span className="block text-[10px] text-slate-500">{b.electric_units} หน่วย</span>
                          </td>
                          <td className="px-3 py-3 text-right font-mono tabular-nums text-slate-700">฿{formatBaht(b.water_amount)}</td>
                          <td className="px-3 py-3 text-right font-mono tabular-nums text-slate-600">฿{formatBaht(b.common_fee)}</td>
                          <td className="px-3 py-3 text-right font-mono tabular-nums font-bold text-slate-900">
                            ฿{formatBaht(b.amount + b.late_fee)}
                          </td>
                          <td className="px-3 py-3 text-right font-mono tabular-nums font-semibold text-emerald-700">
                            {b.paid_total > 0 ? `฿${formatBaht(b.paid_total)}` : '-'}
                          </td>
                          <td className="px-4 py-3 text-center">
                            <span className={`px-2 py-0.5 rounded text-[11px] font-semibold border ${st.cls}`}>{st.label}</span>
                          </td>
                          <td className="px-5 py-3 text-right whitespace-nowrap">
                            <div className="inline-flex items-center justify-end gap-1.5 flex-wrap">
                              {String(b.status).toLowerCase() === 'draft' && (
                                <button
                                  type="button"
                                  disabled={actingBillId === b.id}
                                  onClick={() => handleSendDraft(b.id)}
                                  className="px-2 py-0.5 bg-blue-600 hover:bg-blue-700 text-white rounded text-[11px] font-semibold disabled:opacity-50 cursor-pointer"
                                >
                                  {actingBillId === b.id ? 'กำลังส่ง...' : 'ส่งบิล'}
                                </button>
                              )}
                              {['draft', 'pendingcorrection', 'unpaid', 'overdue'].includes(String(b.status).toLowerCase()) && (
                                <button
                                  type="button"
                                  onClick={() => openEditModal(b)}
                                  className="px-2 py-0.5 bg-white hover:bg-slate-100 text-slate-700 border border-slate-300 rounded text-[11px] font-semibold cursor-pointer"
                                >
                                  แก้ไข
                                </button>
                              )}
                              {validPayments.map((p) => (
                                <Link
                                  key={p.id}
                                  href={`/receipt/${p.id}`}
                                  target="_blank"
                                  className="px-2 py-0.5 bg-white hover:bg-slate-100 text-slate-700 border border-slate-300 rounded text-[11px] font-semibold"
                                >
                                  ใบเสร็จ #{p.id}
                                </Link>
                              ))}
                              {validPayments.length === 0 && !['draft', 'pendingcorrection', 'unpaid', 'overdue'].includes(String(b.status).toLowerCase()) && '-'}
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )}

        {/* Tab 3: Meter Readings History */}
        {activeTab === 'meters' && (
          <div className="bg-white border border-slate-200 rounded-md overflow-hidden">
            <div className="px-5 py-3 border-b border-slate-200 bg-slate-50 flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="text-xs font-bold text-slate-800">ประวัติการจดมิเตอร์ไฟ — ห้อง {room.room_number}</h2>
                <p className="text-[11px] text-slate-500">เลขมิเตอร์เริ่มต้นสัญญา: {room.start_meter_reading ?? '-'}</p>
              </div>
              <Link
                href={`/owner/meters/${room.id}`}
                className="px-3 py-1 bg-white hover:bg-slate-100 text-slate-700 border border-slate-300 rounded text-[11px] font-semibold"
              >
                เปิดหน้ากราฟมิเตอร์ IoT
              </Link>
            </div>

            {meterReadings.length === 0 ? (
              <div className="p-10 text-center text-slate-500 text-xs">ยังไม่มีประวัติการจดมิเตอร์สำหรับห้องนี้</div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-xs text-left min-w-[700px] border-collapse">
                  <thead className="bg-slate-50/70 border-b border-slate-200 text-slate-600 font-bold">
                    <tr>
                      <th className="px-5 py-2.5">รอบบิล</th>
                      <th className="px-4 py-2.5">ประเภท</th>
                      <th className="px-4 py-2.5 text-right">เลขครั้งก่อน</th>
                      <th className="px-4 py-2.5 text-right">เลขครั้งนี้</th>
                      <th className="px-4 py-2.5 text-right">หน่วยที่ใช้</th>
                      <th className="px-4 py-2.5">วันที่บันทึก</th>
                      <th className="px-4 py-2.5">ผู้บันทึก</th>
                      <th className="px-5 py-2.5 text-right">หลักฐาน</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200">
                    {meterReadings.map((m) => (
                      <tr key={m.id} className="hover:bg-slate-50/70">
                        <td className="px-5 py-3 font-bold text-slate-900 font-mono">{m.billing_cycle || '-'}</td>
                        <td className="px-4 py-3">
                          <span className="px-2 py-0.5 rounded bg-slate-100 text-slate-700 border border-slate-200 text-[11px] font-semibold">
                            {KIND_LABEL[String(m.kind || 'cycle')] || m.kind || 'จดรอบบิล'}
                          </span>
                          {m.event && m.event !== 'normal' && (
                            <span className="ml-1.5 px-2 py-0.5 rounded bg-amber-50 text-amber-800 border border-amber-200 text-[11px] font-semibold">
                              {m.event}
                            </span>
                          )}
                        </td>
                        <td className="px-4 py-3 text-right font-mono tabular-nums text-slate-500">
                          {m.previous_reading !== null ? m.previous_reading.toLocaleString() : '-'}
                        </td>
                        <td className="px-4 py-3 text-right font-mono tabular-nums font-semibold text-slate-900">
                          {m.current_reading !== null ? m.current_reading.toLocaleString() : '-'}
                        </td>
                        <td className="px-4 py-3 text-right font-mono tabular-nums font-bold text-slate-900">
                          {m.units_used.toLocaleString()} หน่วย
                        </td>
                        <td className="px-4 py-3 text-slate-600 whitespace-nowrap">
                          {(m.recorded_at || m.created_at) ? thaiDate(String(m.recorded_at || m.created_at).slice(0, 10)) : '-'}
                        </td>
                        <td className="px-4 py-3 text-slate-600">{m.recorded_by_name || '-'}</td>
                        <td className="px-5 py-3 text-right">
                          {m.photo_url ? (
                            <button
                              type="button"
                              onClick={() => setSelectedPhoto(m.photo_url)}
                              className="px-2.5 py-1 bg-white hover:bg-slate-100 text-slate-700 border border-slate-300 rounded text-[11px] font-semibold cursor-pointer"
                            >
                              ดูรูป
                            </button>
                          ) : (
                            <span className="text-slate-400">-</span>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )}
      </div>

      {/* Edit / Resolve Bill Modal */}
      {editingBill && (
        <div
          className="fixed inset-0 z-50 bg-black/60 flex items-center justify-center p-4"
          onClick={() => !savingEdit && setEditingBill(null)}
        >
          <div
            className="bg-white rounded-md border border-slate-200 max-w-md w-full p-5 space-y-4"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between border-b border-slate-200 pb-3">
              <div>
                <h3 className="text-sm font-bold text-slate-900">จัดการบิล #{editingBill.id}</h3>
                <p className="text-[11px] text-slate-500">ห้อง {room.room_number} · รอบ {editingBill.billing_cycle || '-'}</p>
              </div>
              <button
                type="button"
                disabled={savingEdit}
                onClick={() => setEditingBill(null)}
                className="w-7 h-7 rounded bg-slate-100 hover:bg-slate-200 text-slate-600 flex items-center justify-center cursor-pointer text-xs"
              >
                ✕
              </button>
            </div>

            {editingBill.pending_correction && (
              <div className="bg-purple-50 border border-purple-200 rounded-md p-3 text-xs space-y-2">
                <p className="font-bold text-purple-900">
                  คำขอแก้ไขบิล ({editingBill.pending_correction.requested_by === 'tenant' ? 'จากผู้เช่า' : 'จากเจ้าของหอ'})
                </p>
                <p className="text-purple-800">เหตุผล: {editingBill.pending_correction.reason || '-'}</p>
                <div className="flex flex-wrap gap-x-4 gap-y-1 text-[11px] text-purple-900 font-mono">
                  <span>ไฟ: {editingBill.pending_correction.old_electric_reading} → {editingBill.pending_correction.new_electric_reading} หน่วย</span>
                  <span>ยอด: ฿{formatBaht(editingBill.pending_correction.old_total_amount)} → ฿{formatBaht(editingBill.pending_correction.new_total_amount)}</span>
                </div>
                {editingBill.pending_correction.requested_by === 'tenant' && (
                  <div className="flex items-center gap-2 pt-1">
                    <button
                      type="button"
                      disabled={savingEdit}
                      onClick={() => handleResolveCorrection(editingBill.pending_correction!.id, 'approve')}
                      className="px-3 py-1 bg-emerald-600 hover:bg-emerald-700 text-white rounded text-[11px] font-semibold disabled:opacity-50 cursor-pointer"
                    >
                      อนุมัติคำขอนี้
                    </button>
                    <button
                      type="button"
                      disabled={savingEdit}
                      onClick={() => handleResolveCorrection(editingBill.pending_correction!.id, 'reject')}
                      className="px-3 py-1 bg-white hover:bg-rose-50 text-rose-700 border border-rose-300 rounded text-[11px] font-semibold disabled:opacity-50 cursor-pointer"
                    >
                      ปฏิเสธคำขอ
                    </button>
                  </div>
                )}
              </div>
            )}

            <form onSubmit={handleSaveEdit} className="space-y-3 text-xs">
              <div className="space-y-1">
                <label className="block font-semibold text-slate-700">ชื่อรายการบิล</label>
                <input
                  type="text"
                  value={editTitle}
                  onChange={(e) => setEditTitle(e.target.value)}
                  required
                  className="w-full px-3 py-2 border border-slate-300 rounded-md bg-white text-slate-900 focus:outline-none focus:border-slate-900"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1">
                  <label className="block font-semibold text-slate-700">ยอดบิลหลัก (บาท)</label>
                  <input
                    type="number" {...NUMBER_INPUT_PROPS} /* 31 e8: no "-", "e", "+" */
                    step="0.01"
                    min="0"
                    value={editAmount}
                    onChange={(e) => setEditAmount(e.target.value)}
                    required
                    className="w-full px-3 py-2 border border-slate-300 rounded-md bg-white text-slate-900 font-mono focus:outline-none focus:border-slate-900"
                  />
                </div>
                <div className="space-y-1">
                  <label className="block font-semibold text-slate-700">วันครบกำหนด</label>
                  {/* 31 e7: Thai date picker (rule 28-9) */}
                  <ThaiDatePicker
                    aria-label="วันครบกำหนด"
                    value={editDueDate}
                    onChange={setEditDueDate}
                    className="w-full px-3 py-2 border border-slate-300 rounded-md bg-white text-slate-900 focus:outline-none focus:border-slate-900"
                  />
                </div>
              </div>

              {String(editingBill.status).toLowerCase() === 'pendingcorrection' && (
                <label className="flex items-center gap-2 pt-1 cursor-pointer select-none text-slate-700">
                  <input
                    type="checkbox"
                    checked={editUnlockToUnpaid}
                    onChange={(e) => setEditUnlockToUnpaid(e.target.checked)}
                    className="rounded border-slate-300"
                  />
                  <span>เปลี่ยนสถานะเป็น &ldquo;รอชำระ&rdquo; หลังบันทึกเพื่อเปิดรับชำระ</span>
                </label>
              )}

              <div className="flex items-center justify-between pt-3 border-t border-slate-200">
                <button
                  type="button"
                  disabled={savingEdit}
                  onClick={() => handleCancelBill(editingBill.id)}
                  className="px-3 py-1.5 text-rose-700 hover:bg-rose-50 border border-rose-200 rounded-md font-semibold disabled:opacity-50 cursor-pointer"
                >
                  ยกเลิกบิล
                </button>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={savingEdit}
                    onClick={() => setEditingBill(null)}
                    className="px-3 py-1.5 bg-white hover:bg-slate-100 text-slate-700 border border-slate-300 rounded-md font-semibold cursor-pointer"
                  >
                    ปิด
                  </button>
                  <button
                    type="submit"
                    disabled={savingEdit}
                    className="px-4 py-1.5 bg-slate-900 hover:bg-slate-800 text-white rounded-md font-semibold disabled:opacity-50 cursor-pointer"
                  >
                    {savingEdit ? 'กำลังบันทึก...' : 'บันทึกการแก้ไข'}
                  </button>
                </div>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Meter Photo Lightbox Modal */}
      {selectedPhoto && (
        <div
          className="fixed inset-0 z-50 bg-black/75 flex items-center justify-center p-4"
          onClick={() => setSelectedPhoto(null)}
        >
          <div className="bg-white rounded-md p-4 max-w-lg w-full space-y-3 border border-slate-200" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-center justify-between border-b border-slate-200 pb-2.5">
              <h3 className="text-sm font-bold text-slate-900">รูปหลักฐานมิเตอร์ไฟฟ้า</h3>
              <button
                onClick={() => setSelectedPhoto(null)}
                className="w-7 h-7 rounded bg-slate-100 hover:bg-slate-200 text-slate-600 flex items-center justify-center cursor-pointer text-xs"
              >
                ✕
              </button>
            </div>
            <div className="relative aspect-[4/3] bg-slate-100 rounded overflow-hidden border border-slate-200">
              <Image src={selectedPhoto} alt="Meter photo" fill unoptimized className="object-contain p-2" />
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

'use client';

import { useState, useEffect, useRef } from 'react';
import { handleSignOut } from '@/lib/auth-client';
import { toast } from 'sonner';
import { NUMBER_INPUT_PROPS } from '@/lib/number-input';

interface QrSession {
  sessionId: string;
  roomNumber: string;
  baseAmount: number;
  expectedAmount: number;
  status: 'PENDING' | 'PAID' | 'EXPIRED';
  receiptNo?: string;
  paidAt?: string;
  verifiedBy?: string;
}

export default function ResearcherPage() {
  const [amount, setAmount] = useState('1');
  const [roomNumber, setRoomNumber] = useState('1');
  const [enableSatang, setEnableSatang] = useState(true);
  const [creating, setCreating] = useState(false);

  const [session, setSession] = useState<QrSession | null>(null);
  const [qrDataUrl, setQrDataUrl] = useState<string | null>(null);
  const [polling, setPolling] = useState(false);

  // Slip upload state
  const [slipPreview, setSlipPreview] = useState<string | null>(null);
  const [slipFileName, setSlipFileName] = useState('');
  const [slipVerified, setSlipVerified] = useState(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const createQr = async () => {
    const num = parseFloat(amount);
    if (isNaN(num) || num <= 0) {
      toast.error('กรุณากรอกจำนวนเงินที่มากกว่า 0');
      return;
    }
    setCreating(true);
    setSlipPreview(null);
    setSlipFileName('');
    setSlipVerified(false);
    try {
      const qs = new URLSearchParams({
        amount: String(num),
        roomNumber: roomNumber.trim() || '1',
        enableSatang: String(enableSatang),
      });
      const res = await fetch(`/api/features/dynamic-qr?${qs.toString()}`, { cache: 'no-store' });
      const data = await res.json();
      if (!res.ok || !data.success) throw new Error(data.message || 'สร้าง QR ไม่สำเร็จ');
      setSession(data.session);
      setQrDataUrl(data.qrDataUrl);
      toast.success(`สร้าง QR ยอด ฿${Number(data.session.expectedAmount).toFixed(2)} สำเร็จ`);
    } catch (err: unknown) {
      toast.error(err instanceof Error ? err.message : 'เกิดข้อผิดพลาด');
    } finally {
      setCreating(false);
    }
  };

  // Poll LINE PC OCR every 3.5 seconds while session is PENDING
  const activeSessionId = session?.sessionId;
  const activeSessionStatus = session?.status;
  const activeExpectedAmount = session?.expectedAmount;
  const activeRoomNumber = session?.roomNumber;

  useEffect(() => {
    if (!activeSessionId || activeSessionStatus !== 'PENDING') return;
    let active = true;

    const poll = async () => {
      if (!active) return;
      setPolling(true);
      try {
        const qs = new URLSearchParams({
          action: 'status',
          sessionId: activeSessionId,
          checkImap: 'true',
          amount: String(activeExpectedAmount ?? 1),
          roomNumber: activeRoomNumber || '1',
        });
        const res = await fetch(`/api/features/dynamic-qr?${qs.toString()}`, { cache: 'no-store' });
        const data = await res.json();
        if (active && data.success && data.session) {
          setSession(data.session);
          if (data.session.status === 'PAID') {
            toast.success(`ตรวจพบยอดโอนจาก LINE สำเร็จ (฿${Number(data.session.expectedAmount).toFixed(2)})`);
          }
        }
      } catch {
        // ignore transient poll errors
      } finally {
        if (active) setPolling(false);
      }
    };

    const timer = setInterval(poll, 3500);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, [activeSessionId, activeSessionStatus, activeExpectedAmount, activeRoomNumber]);

  const handleSlipChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (file.size > 5 * 1024 * 1024) {
      toast.error('ไฟล์สลิปต้องมีขนาดไม่เกิน 5MB');
      return;
    }
    setSlipFileName(file.name);
    setSlipVerified(false);
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') setSlipPreview(reader.result);
    };
    reader.readAsDataURL(file);
  };

  const confirmSlip = () => {
    if (!slipPreview) {
      toast.error('กรุณาอัปโหลดรูปสลิปก่อน');
      return;
    }
    setSlipVerified(true);
    if (session) {
      setSession({
        ...session,
        status: 'PAID',
        verifiedBy: 'SLIP_UPLOAD',
        paidAt: new Date().toISOString(),
        receiptNo: session.receiptNo || `SLIP-${Date.now().toString().slice(-6)}`,
      });
    }
    toast.success('บันทึกและยืนยันสลิปสำเร็จ');
  };

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 p-4 sm:p-8">
      <div className="max-w-4xl mx-auto space-y-6">
        {/* Top Bar */}
        <div className="flex items-center justify-between pb-4 border-b border-slate-200">
          <h1 className="text-xl font-black text-slate-900">ทดสอบระบบชำระเงิน (LINE Auto-Payment & สลิป)</h1>
          <button
            type="button"
            onClick={() => handleSignOut()}
            className="px-3.5 py-1.5 rounded-xl bg-white hover:bg-slate-100 border border-slate-200 text-xs font-bold text-slate-700 cursor-pointer"
          >
            ออกจากระบบ
          </button>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-5 items-start">
          {/* Left: Amount Input & Slip Upload */}
          <div className="bg-white border border-slate-200 rounded-2xl p-5 shadow-xs space-y-4">
            <div className="space-y-3">
              <div>
                <label className="block text-xs font-bold text-slate-600 mb-1.5">จำนวนเงิน (บาท)</label>
                <input
                  type="number" {...NUMBER_INPUT_PROPS} /* 31 e8: no "-", "e", "+" */
                  step="0.01"
                  min="0.01"
                  value={amount}
                  onChange={(e) => setAmount(e.target.value)}
                  placeholder="กรอกจำนวนเงิน..."
                  className="w-full px-4 py-2.5 rounded-xl border border-slate-300 bg-white text-lg font-mono font-black text-slate-900 focus:outline-none focus:border-primary"
                />
                <div className="flex gap-1.5 mt-2">
                  {['1', '10', '100', '3500'].map((v) => (
                    <button
                      key={v}
                      type="button"
                      onClick={() => setAmount(v)}
                      className="px-2.5 py-1 rounded-lg bg-slate-100 hover:bg-slate-200 text-xs font-bold text-slate-700 cursor-pointer"
                    >
                      ฿{Number(v).toLocaleString()}
                    </button>
                  ))}
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3 items-center">
                <div>
                  <label className="block text-xs font-bold text-slate-600 mb-1">เลขห้อง</label>
                  <input
                    type="text"
                    value={roomNumber}
                    onChange={(e) => setRoomNumber(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl border border-slate-300 bg-white text-sm font-bold text-slate-900 focus:outline-none focus:border-primary"
                  />
                </div>
                <label className="flex items-center gap-2 pt-5 text-xs font-bold text-slate-700 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={enableSatang}
                    onChange={(e) => setEnableSatang(e.target.checked)}
                    className="w-4 h-4 accent-primary"
                  />
                  <span>สุ่มเศษสตางค์ (.01-.99)</span>
                </label>
              </div>

              <button
                type="button"
                disabled={creating}
                onClick={createQr}
                className="w-full py-3 rounded-xl bg-primary hover:bg-primary/90 text-white text-sm font-black shadow-xs transition-all disabled:opacity-50 cursor-pointer"
              >
                {creating ? 'กำลังสร้าง QR...' : 'สร้าง QR ชำระเงิน (ตรวจจาก LINE)'}
              </button>
            </div>

            {/* Slip Upload Section */}
            <div className="pt-4 border-t border-slate-100 space-y-3">
              <div className="flex items-center justify-between">
                <span className="text-xs font-black text-slate-800">อัปโหลดสลิป (สำรอง)</span>
                {slipFileName && <span className="text-[11px] text-slate-500 truncate max-w-[160px]">{slipFileName}</span>}
              </div>

              <input
                ref={fileInputRef}
                type="file"
                accept="image/*"
                onChange={handleSlipChange}
                className="hidden"
              />

              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className="flex-1 py-2.5 rounded-xl bg-slate-50 hover:bg-slate-100 border border-slate-200 text-xs font-bold text-slate-700 cursor-pointer"
                >
                  เลือกรูปสลิป
                </button>
                <button
                  type="button"
                  disabled={!slipPreview || slipVerified}
                  onClick={confirmSlip}
                  className="flex-1 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold disabled:opacity-40 cursor-pointer"
                >
                  {slipVerified ? 'ยืนยันสลิปแล้ว' : 'ยืนยันสลิป'}
                </button>
              </div>

              {slipPreview && (
                <div className="rounded-xl overflow-hidden border border-slate-200 bg-slate-50 p-2">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={slipPreview} alt="Slip preview" className="max-h-48 mx-auto rounded-lg object-contain" />
                </div>
              )}
            </div>
          </div>

          {/* Right: Live QR & LINE Status */}
          <div className="bg-white border border-slate-200 rounded-2xl p-5 shadow-xs flex flex-col items-center justify-center min-h-[360px] text-center space-y-4">
            {!session || !qrDataUrl ? (
              <p className="text-xs font-bold text-slate-400">กรอกจำนวนเงินแล้วกด &quot;สร้าง QR ชำระเงิน&quot;</p>
            ) : session.status === 'PAID' ? (
              <div className="space-y-3 py-6">
                <div className="w-14 h-14 rounded-full bg-emerald-50 border border-emerald-200 text-emerald-600 flex items-center justify-center text-2xl font-black mx-auto">
                  ✓
                </div>
                <h2 className="text-lg font-black text-emerald-700">ชำระเงินสำเร็จ</h2>
                <p className="text-2xl font-mono font-black text-slate-900">
                  ฿{Number(session.expectedAmount).toFixed(2)}
                </p>
                <div className="text-xs text-slate-500 space-y-0.5">
                  <p>วิธีตรวจ: {session.verifiedBy || 'LINE_SERVER_LISTENER'}</p>
                  {session.receiptNo && <p className="font-mono">เลขที่: {session.receiptNo}</p>}
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setSession(null);
                    setQrDataUrl(null);
                    setSlipPreview(null);
                    setSlipFileName('');
                    setSlipVerified(false);
                  }}
                  className="px-4 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-xs font-bold text-slate-700 cursor-pointer"
                >
                  ทดสอบรายการใหม่
                </button>
              </div>
            ) : (
              <>
                <div className="space-y-1">
                  <p className="text-xs font-bold text-slate-500">ยอดที่ต้องโอน (ห้อง {session.roomNumber})</p>
                  <p className="text-3xl font-mono font-black text-primary">
                    ฿{Number(session.expectedAmount).toFixed(2)}
                  </p>
                </div>

                <div className="p-3 bg-white border border-slate-200 rounded-2xl shadow-2xs">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={qrDataUrl} alt="PromptPay Dynamic QR" className="w-56 h-56 object-contain" />
                </div>

                <div className="inline-flex items-center gap-2 px-3.5 py-1.5 rounded-full bg-amber-50 border border-amber-200 text-amber-800 text-xs font-bold">
                  <span className={`w-2 h-2 rounded-full bg-amber-500 ${polling ? 'animate-ping' : ''}`} />
                  <span>กำลังรอตรวจยอดโอนจาก LINE อัตโนมัติ...</span>
                </div>
              </>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

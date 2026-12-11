'use client';

import { useState, useMemo, useEffect } from 'react';
import { toast } from 'sonner';
import { formatBaht } from '@/lib/format';

export interface OverdueBillItem {
  id: number;
  room_number: string;
  tenant_name: string;
  title: string;
  days_overdue: number;
  outstanding: number;
}

interface Props {
  open: boolean;
  onClose: () => void;
  bills: OverdueBillItem[];
  onSent?: () => void;
}

type Mode = 'both' | 'notify' | 'announce';

export default function OverdueNotifyModal({ open, onClose, bills, onSent }: Props) {
  const [selectedIds, setSelectedIds] = useState<number[]>([]);
  const [mode, setMode] = useState<Mode>('both');
  const [title, setTitle] = useState('📢 แจ้งเตือนผู้เช่าที่มีรายการค้างชำระเกินกำหนด');
  const [customBody, setCustomBody] = useState('');
  const [bodyEdited, setBodyEdited] = useState(false);
  const [sending, setSending] = useState(false);

  useEffect(() => {
    if (open) {
      setSelectedIds(bills.map((b) => b.id));
      setBodyEdited(false);
    }
  }, [open, bills]);

  const selectedBills = useMemo(
    () => bills.filter((b) => selectedIds.includes(b.id)),
    [bills, selectedIds]
  );

  const autoMessage = useMemo(() => {
    const rooms = Array.from(new Set(selectedBills.map((b) => b.room_number))).join(', ');
    if (!rooms) return '';
    return `ขอความร่วมมือผู้เช่าห้อง ${rooms} ที่มีรายการค่าเช่า/ค่าสาธารณูปโภคค้างชำระเกินกำหนด กรุณาตรวจสอบยอดและชำระเงินผ่านระบบได้ที่เมนู "บิลของฉัน" ภายในวันนี้ หากชำระแล้วกรุณาแนบสลิปเพื่อยืนยันยอดครับ`;
  }, [selectedBills]);

  const effectiveMessage = bodyEdited ? customBody : autoMessage;

  if (!open) return null;

  const toggleAll = () => {
    if (selectedIds.length === bills.length) setSelectedIds([]);
    else setSelectedIds(bills.map((b) => b.id));
  };

  const toggleOne = (id: number) => {
    setSelectedIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  };

  const handleSend = async (e: React.FormEvent) => {
    e.preventDefault();
    if (selectedIds.length === 0) {
      toast.error('กรุณาเลือกอย่างน้อย 1 ห้อง');
      return;
    }
    setSending(true);
    try {
      const res = await fetch('/api/owner/billing/notify-overdue', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          billIds: selectedIds,
          mode,
          title: title.trim(),
          message: effectiveMessage.trim(),
        }),
      });
      const json = await res.json();
      if (!res.ok || !json.success) {
        toast.error(json.message || 'ส่งประกาศและแจ้งเตือนไม่สำเร็จ');
        return;
      }
      toast.success(json.message || 'ส่งประกาศและแจ้งเตือนเรียบร้อยแล้ว');
      onSent?.();
      onClose();
    } catch {
      toast.error('เกิดข้อผิดพลาดในการส่งประกาศและแจ้งเตือน');
    } finally {
      setSending(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4"
      onClick={() => !sending && onClose()}
    >
      <div
        className="bg-white border border-slate-200 rounded-md max-w-xl w-full max-h-[90vh] flex flex-col overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between">
          <div>
            <h3 className="text-sm font-bold text-slate-900">📢 ส่งประกาศ & แจ้งเตือนห้องค้างชำระ</h3>
            <p className="text-[11px] text-slate-500">เลือกห้องค้างชำระที่ต้องการแจ้งเตือนและโพสต์ประกาศ</p>
          </div>
          <button
            type="button"
            disabled={sending}
            onClick={onClose}
            className="w-7 h-7 rounded bg-slate-100 hover:bg-slate-200 text-slate-600 flex items-center justify-center text-xs cursor-pointer"
          >
            ✕
          </button>
        </div>

        <form onSubmit={handleSend} className="p-5 space-y-4 overflow-y-auto text-xs">
          {/* Mode */}
          <div className="space-y-1.5">
            <label className="block font-bold text-slate-700">รูปแบบการส่ง</label>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
              {([
                ['both', 'แจ้งเตือนตรง + ประกาศ'],
                ['notify', 'แจ้งเตือนตรงเฉพาะห้อง'],
                ['announce', 'โพสต์ประกาศเท่านั้น'],
              ] as const).map(([m, label]) => (
                <button
                  key={m}
                  type="button"
                  onClick={() => setMode(m)}
                  className={`px-3 py-2 rounded-md border font-bold text-left cursor-pointer transition-colors ${
                    mode === m
                      ? 'bg-rose-600 text-white border-rose-600'
                      : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>

          {/* Room selection */}
          <div className="space-y-1.5">
            <div className="flex items-center justify-between">
              <label className="font-bold text-slate-700">
                ห้องค้างชำระ ({selectedIds.length}/{bills.length} รายการ)
              </label>
              <button
                type="button"
                onClick={toggleAll}
                className="text-[11px] font-bold text-primary hover:underline cursor-pointer"
              >
                {selectedIds.length === bills.length ? 'ยกเลิกทั้งหมด' : 'เลือกทั้งหมด'}
              </button>
            </div>
            <div className="border border-slate-200 rounded-md divide-y divide-slate-200 max-h-44 overflow-y-auto">
              {bills.map((b) => {
                const checked = selectedIds.includes(b.id);
                return (
                  <label
                    key={b.id}
                    className="flex items-center justify-between gap-2 px-3 py-2 hover:bg-slate-50 cursor-pointer"
                  >
                    <span className="flex items-center gap-2 min-w-0">
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() => toggleOne(b.id)}
                        className="rounded border-slate-300"
                      />
                      <span className="font-bold text-slate-900 truncate">
                        ห้อง {b.room_number} · {b.tenant_name}
                      </span>
                    </span>
                    <span className="text-rose-700 font-mono font-bold whitespace-nowrap">
                      ค้าง {b.days_overdue} วัน · ฿{formatBaht(b.outstanding)}
                    </span>
                  </label>
                );
              })}
            </div>
          </div>

          {/* Title */}
          <div className="space-y-1">
            <label className="block font-bold text-slate-700">หัวข้อประกาศ / แจ้งเตือน</label>
            <input
              type="text"
              required
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              className="w-full px-3 py-2 border border-slate-300 rounded-md bg-white text-slate-900 focus:outline-none focus:border-slate-900"
            />
          </div>

          {/* Announcement message */}
          {mode !== 'notify' && (
            <div className="space-y-1">
              <label className="block font-bold text-slate-700">ข้อความประกาศหน้าบอร์ดหอพัก</label>
              <textarea
                rows={3}
                required
                value={effectiveMessage}
                onChange={(e) => {
                  setBodyEdited(true);
                  setCustomBody(e.target.value);
                }}
                className="w-full px-3 py-2 border border-slate-300 rounded-md bg-white text-slate-900 focus:outline-none focus:border-slate-900"
              />
            </div>
          )}

          <div className="flex items-center justify-end gap-2 pt-3 border-t border-slate-200">
            <button
              type="button"
              disabled={sending}
              onClick={onClose}
              className="px-4 py-2 bg-white hover:bg-slate-100 text-slate-700 border border-slate-300 rounded-md font-bold cursor-pointer"
            >
              ยกเลิก
            </button>
            <button
              type="submit"
              disabled={sending || selectedIds.length === 0}
              className="px-4 py-2 bg-rose-600 hover:bg-rose-700 text-white rounded-md font-bold disabled:opacity-50 cursor-pointer"
            >
              {sending ? 'กำลังส่ง...' : '📢 ยืนยันส่งประกาศ & แจ้งเตือน'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

'use client';

import { Suspense, useEffect, useState } from 'react';
import { useSession } from 'next-auth/react';
import { useSearchParams } from 'next/navigation';
import { testRoomSuffix, testRoomsLast } from '@/lib/test-rooms';
import {
  CHARGE_REASON_TEXT, KIND_TEXT, PhotoPicker, kindAndTopic, PhotoStrip, StateBadge, baht, postJson, thaiDateTime,
  type ChargeReason, type Job, type Kind,
} from '@/components/maintenance/shared';
import { NUMBER_INPUT_PROPS } from '@/lib/number-input';
import { useConfirm } from '@/components/ConfirmModalProvider';

interface Keeper { id: number; name: string; phone: string | null }
interface LegacyCleaning { id: number; status: string; job_type: string | null; notes: string | null; created_at: string; room_number: string | null }

type FilterTab = 'all' | 'Requested' | 'Active' | 'Done' | 'Closed' | 'legacy';

const inputClass = 'bg-white border border-slate-300 rounded-xl px-3 py-2 text-xs font-bold text-slate-900 focus:outline-none focus:border-primary';

export default function OwnerMaintenancePage() {
  return (
    <Suspense fallback={<p className="text-sm text-slate-400 text-center py-12">กำลังโหลด...</p>}>
      <Board />
    </Suspense>
  );
}

function Board() {
  const { data: session } = useSession();
  const isOwner = (session?.user as { role?: string } | undefined)?.role === 'owner';
  const search = useSearchParams();
  const [jobs, setJobs] = useState<Job[]>([]);
  const [keepers, setKeepers] = useState<Record<Kind, Keeper[]>>({ repair: [], cleaning: [] });
  const [legacyCleaning, setLegacyCleaning] = useState<LegacyCleaning[]>([]);
  const [rooms, setRooms] = useState<{ id: number; room_number: string }[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [filter, setFilter] = useState<FilterTab>('all');
  const [showCreate, setShowCreate] = useState(!!search.get('new'));
  const [decideJob, setDecideJob] = useState<Job | null>(null);

  const load = async () => {
    setLoadError(null);
    try {
      const res = await fetch('/api/owner/maintenance');
      const d = await res.json();
      if (!d.success) return setLoadError(d.message || 'โหลดข้อมูลไม่สำเร็จ');
      setJobs(d.data || []);
      setKeepers(d.keepers || { repair: [], cleaning: [] });
      setLegacyCleaning(d.legacyCleaning || []);
      setRooms(testRoomsLast((d.rooms || []) as { id: number; room_number: string }[], (r) => r.room_number));
    } catch {
      setLoadError('โหลดข้อมูลไม่สำเร็จ');
    } finally {
      setLoading(false);
    }
  };
  useEffect(() => {
    const run = async () => { await load(); };
    void run();
  }, []);

  const current = jobs.filter((j) => !j.legacy);
  const openJobs = current.filter((j) => j.state !== 'Closed' && j.state !== 'Cancelled' && j.state !== 'Rejected');
  const requestedJobs = current.filter((j) => j.state === 'Requested');
  const activeJobs = current.filter((j) => j.state === 'Assigned' || j.state === 'InProgress');
  const doneJobs = current.filter((j) => j.state === 'Done');
  const closedJobs = current.filter((j) => j.state === 'Closed' || j.state === 'Cancelled' || j.state === 'Rejected');
  const legacyOpen = jobs.filter((j) => j.legacy && !['completed', 'resolved'].includes(String(j.legacy_status || '').toLowerCase()));
  const legacyCleaningOpen = legacyCleaning.filter((c) => String(c.status).toLowerCase() !== 'completed');
  const legacyCount = legacyOpen.length + legacyCleaningOpen.length;

  const visibleJobs =
    filter === 'all' ? openJobs
    : filter === 'Requested' ? requestedJobs
    : filter === 'Active' ? activeJobs
    : filter === 'Done' ? doneJobs
    : filter === 'Closed' ? closedJobs
    : [];

  const tabs: { id: FilterTab; label: string; count: number }[] = [
    { id: 'all', label: 'งานที่เปิดอยู่', count: openJobs.length },
    { id: 'Requested', label: 'รอดำเนินการ', count: requestedJobs.length },
    { id: 'Active', label: 'กำลังทำ', count: activeJobs.length },
    { id: 'Done', label: 'รอตัดสินค่าใช้จ่าย', count: doneJobs.length },
    { id: 'Closed', label: 'เสร็จสิ้น', count: closedJobs.length },
    ...(legacyCount > 0 ? [{ id: 'legacy' as FilterTab, label: 'งานแบบเดิม', count: legacyCount }] : []),
  ];

  const roomLabelOf = (j: Job) => {
    const direct = j.room_number;
    if (direct) return direct;
    const roomId = (j as unknown as { room_id?: number }).room_id;
    const found = rooms.find((r) => r.id === roomId);
    return found?.room_number || '-';
  };

  return (
    <div className="min-h-screen w-full bg-slate-50 text-slate-900 p-4 sm:p-6 lg:p-8 space-y-5 pb-24 md:pb-10">
      {/* Header */}
      <div className="flex items-center justify-between gap-3 pb-4 border-b border-slate-200">
        <h1 className="text-2xl font-black text-slate-900 tracking-tight">งานซ่อม & ทำความสะอาด</h1>
        <button
          type="button"
          onClick={() => setShowCreate(true)}
          className="px-4 py-2.5 bg-primary hover:bg-primary/90 text-white font-bold text-xs rounded-xl shadow-xs cursor-pointer"
        >
          + สร้างงาน
        </button>
      </div>

      {/* Filter Pills */}
      <div className="flex flex-wrap gap-1.5">
        {tabs.map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => setFilter(t.id)}
            className={`px-3.5 py-2 rounded-xl text-xs font-bold transition-all cursor-pointer flex items-center gap-1.5 ${
              filter === t.id
                ? 'bg-primary text-white shadow-xs'
                : 'bg-white text-slate-600 hover:bg-slate-100 border border-slate-200'
            }`}
          >
            <span>{t.label}</span>
            <span className={`px-1.5 py-0.5 rounded-full text-[10px] font-mono ${filter === t.id ? 'bg-white/20 text-white' : 'bg-slate-100 text-slate-600'}`}>
              {t.count}
            </span>
          </button>
        ))}
      </div>

      {/* Content List (Single white container, hairline dividers, no nested cards) */}
      {loading ? (
        <p className="text-sm text-slate-400 text-center py-12">กำลังโหลด...</p>
      ) : loadError ? (
        <p className="text-sm text-rose-600 font-bold text-center py-12">{loadError}</p>
      ) : filter === 'legacy' ? (
        <LegacyList jobs={legacyOpen} cleaning={legacyCleaningOpen} isOwner={isOwner} onDone={load} />
      ) : visibleJobs.length === 0 ? (
        <div className="bg-white border border-slate-200 rounded-2xl p-12 text-center text-sm text-slate-400 font-bold">
          ไม่มีรายการงานในหมวดนี้
        </div>
      ) : (
        <div className="bg-white border border-slate-200 rounded-2xl divide-y divide-slate-100 shadow-xs">
          {visibleJobs.map((j) => (
            <JobRow
              key={j.id}
              job={j}
              roomNumber={roomLabelOf(j)}
              keepers={j.kind ? keepers[j.kind] || [] : []}
              isOwner={isOwner}
              onOpenDecide={() => setDecideJob(j)}
              onDone={load}
            />
          ))}
        </div>
      )}

      {/* Create Job Modal */}
      {showCreate && (
        <CreateModal
          rooms={rooms}
          initialKind={search.get('new') === 'cleaning' ? 'cleaning' : 'repair'}
          onClose={() => setShowCreate(false)}
          onDone={() => { setShowCreate(false); load(); }}
        />
      )}

      {/* Decide Charge Modal */}
      {decideJob && (
        <DecideChargeModal
          job={decideJob}
          roomNumber={roomLabelOf(decideJob)}
          onClose={() => setDecideJob(null)}
          onDone={() => { setDecideJob(null); load(); }}
        />
      )}
    </div>
  );
}

function JobRow({
  job,
  roomNumber,
  keepers,
  isOwner,
  onOpenDecide,
  onDone,
}: {
  job: Job;
  roomNumber: string;
  keepers: Keeper[];
  isOwner: boolean;
  onOpenDecide: () => void;
  onDone: () => void;
}) {
  const [keeperId, setKeeperId] = useState(job.assigned_to ? String(job.assigned_to) : '');
  const [rejecting, setRejecting] = useState(false);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const act = async (body: Record<string, unknown>) => {
    setBusy(true);
    setError(null);
    const r = await postJson(`/api/owner/maintenance/${job.id}`, body);
    setBusy(false);
    if (!r.ok) return setError(r.message);
    setRejecting(false);
    onDone();
  };

  const canAssign = job.state === 'Requested' || job.state === 'Assigned';

  return (
    <div className="p-4 sm:p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4 hover:bg-slate-50/50 transition-colors">
      {/* Left: Room + Issue + Meta */}
      <div className="space-y-1.5 min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-sm font-black text-slate-900">ห้อง {roomNumber}</span>
          <span className="text-xs text-slate-400">#{job.id}</span>
          <span className="text-xs font-bold text-slate-600">· {kindAndTopic(job.kind, job.issue_type)}</span>
          <StateBadge job={job} />
          {job.move_out_settlement_id && (
            <span className="px-2 py-0.5 rounded-full bg-amber-50 border border-amber-200 text-amber-800 text-[10px] font-bold">
              งานย้ายออก
            </span>
          )}
        </div>

        <p className="text-sm text-slate-700">{job.description}</p>

        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-500">
          <span>แจ้ง {thaiDateTime(job.requested_at)}</span>
          {job.tenant_name && <span>· {job.tenant_name}</span>}
          {job.tenant_phone && <span>· {job.tenant_phone}</span>}
          {job.assignee_name && <span className="text-sky-700 font-bold">· ผู้รับงาน: {job.assignee_name}</span>}
          {job.done_note && <span className="text-emerald-700 font-bold">· บันทึกปิดงาน: {job.done_note}</span>}
          {job.closed_reason && <span className="text-rose-700 font-bold">· เหตุผล: {job.closed_reason}</span>}
        </div>

        <PhotoStrip photos={job.photos} />
        {error && <p className="text-xs text-rose-600 font-bold">{error}</p>}
      </div>

      {/* Right: Actions */}
      <div className="flex flex-wrap items-center gap-2 shrink-0">
        {canAssign && (
          <>
            <select value={keeperId} onChange={(e) => setKeeperId(e.target.value)} className={inputClass}>
              <option value="">— {job.kind === 'cleaning' ? 'เลือกแม่บ้าน' : 'เลือกช่าง'} —</option>
              {keepers.map((k) => <option key={k.id} value={k.id}>{k.name}</option>)}
            </select>
            <button
              type="button"
              disabled={busy}
              onClick={() => (keeperId ? act({ action: 'assign', keeperUserId: Number(keeperId) }) : setError('กรุณาเลือกพนักงาน'))}
              className="px-3.5 py-2 bg-primary hover:bg-primary/90 text-white font-bold text-xs rounded-xl disabled:opacity-50 cursor-pointer"
            >
              {job.state === 'Assigned' ? 'เปลี่ยนผู้รับงาน' : 'มอบงาน'}
            </button>
            <button
              type="button"
              onClick={() => setRejecting((v) => !v)}
              className="px-3 py-2 bg-white hover:bg-rose-50 text-rose-700 border border-rose-200 font-bold text-xs rounded-xl cursor-pointer"
            >
              ปฏิเสธ
            </button>
          </>
        )}

        {job.state === 'Done' && (
          <div className="flex items-center gap-2.5">
            <span className="text-xs font-mono font-black text-amber-800 bg-amber-50 border border-amber-200 px-3 py-1.5 rounded-xl">
              เสนอ {baht(job.charge?.proposed)}
            </span>
            {isOwner ? (
              <button
                type="button"
                onClick={onOpenDecide}
                className="px-4 py-2 bg-emerald-600 hover:bg-emerald-500 text-white font-bold text-xs rounded-xl cursor-pointer"
              >
                ตัดสินค่าใช้จ่าย
              </button>
            ) : (
              <span className="text-xs text-slate-400 font-bold">รอเจ้าของหอตัดสิน</span>
            )}
          </div>
        )}

        {job.state === 'Closed' && job.charge?.decided && (
          <span className="text-xs font-bold text-slate-600">
            {(job.charge.amount ?? 0) > 0 ? `เก็บเงิน ${baht(job.charge.amount)}` : 'ไม่มีค่าใช้จ่าย'}
            {job.charge.reason ? ` (${CHARGE_REASON_TEXT[job.charge.reason]})` : ''}
          </span>
        )}
      </div>

      {/* Inline reject reason */}
      {rejecting && (
        <div className="w-full pt-3 border-t border-slate-100 flex flex-wrap items-center gap-2">
          <input
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            placeholder="ระบุเหตุผลที่ปฏิเสธ..."
            className={`${inputClass} flex-1 min-w-[200px]`}
          />
          <button
            type="button"
            disabled={busy || !reason.trim()}
            onClick={() => act({ action: 'reject', reason })}
            className="px-3.5 py-2 bg-rose-600 hover:bg-rose-700 text-white font-bold text-xs rounded-xl disabled:opacity-50 cursor-pointer"
          >
            ยืนยันปฏิเสธ
          </button>
        </div>
      )}
    </div>
  );
}

function CreateModal({
  rooms,
  initialKind,
  onClose,
  onDone,
}: {
  rooms: { id: number; room_number: string }[];
  initialKind: Kind;
  onClose: () => void;
  onDone: () => void;
}) {
  const [kind, setKind] = useState<Kind>(initialKind);
  const [roomId, setRoomId] = useState('');
  const [issueType, setIssueType] = useState('');
  const [description, setDescription] = useState('');
  const [photos, setPhotos] = useState<{ dataUrl: string; bytes: number }[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async () => {
    setError(null);
    if (!roomId) return setError('กรุณาเลือกห้อง');
    if (!description.trim()) return setError('กรุณาระบุรายละเอียดงาน');
    setBusy(true);
    const r = await postJson('/api/owner/maintenance', {
      kind,
      roomId: Number(roomId),
      issueType,
      description,
      photos: photos.map((p) => p.dataUrl),
    });
    setBusy(false);
    if (!r.ok) return setError(r.message);
    onDone();
  };

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/40 backdrop-blur-xs flex items-center justify-center p-4">
      <div className="bg-white border border-slate-200 rounded-2xl max-w-lg w-full p-6 shadow-xl space-y-4">
        <div className="flex items-center justify-between pb-3 border-b border-slate-100">
          <h3 className="text-base font-black text-slate-900">สร้างงานใหม่</h3>
          <button type="button" onClick={onClose} className="text-slate-400 hover:text-slate-700 font-bold text-sm cursor-pointer">✕</button>
        </div>

        <div className="grid grid-cols-2 gap-3">
          <select value={kind} onChange={(e) => setKind(e.target.value as Kind)} className={inputClass}>
            <option value="repair">งานซ่อม</option>
            <option value="cleaning">งานทำความสะอาด</option>
          </select>
          <select value={roomId} onChange={(e) => setRoomId(e.target.value)} className={inputClass}>
            <option value="">— เลือกห้อง —</option>
            {rooms.map((r) => <option key={r.id} value={r.id}>ห้อง {r.room_number}{testRoomSuffix(r.room_number)}</option>)}
          </select>
        </div>

        <input value={issueType} onChange={(e) => setIssueType(e.target.value)} placeholder="หัวข้อ เช่น ไฟฟ้า / ประปา / แอร์" className={`${inputClass} w-full`} />
        <textarea value={description} onChange={(e) => setDescription(e.target.value)} rows={3} placeholder="รายละเอียดงาน" className={`${inputClass} w-full`} />
        <div className="text-slate-700">
          <PhotoPicker value={photos} onChange={setPhotos} />
        </div>

        {error && <p className="text-xs text-rose-600 font-bold">{error}</p>}

        <div className="flex justify-end gap-2 pt-2 border-t border-slate-100">
          <button type="button" onClick={onClose} className="px-4 py-2 rounded-xl bg-white hover:bg-slate-50 border border-slate-200 text-slate-700 text-xs font-bold cursor-pointer">
            ยกเลิก
          </button>
          <button type="button" onClick={submit} disabled={busy} className="px-5 py-2 rounded-xl bg-primary hover:bg-primary/90 text-white text-xs font-bold disabled:opacity-50 cursor-pointer">
            {busy ? 'กำลังบันทึก...' : 'สร้างงาน'}
          </button>
        </div>
      </div>
    </div>
  );
}

function DecideChargeModal({
  job,
  roomNumber,
  onClose,
  onDone,
}: {
  job: Job;
  roomNumber: string;
  onClose: () => void;
  onDone: () => void;
}) {
  const { confirm } = useConfirm();
  const [amount, setAmount] = useState(
    job.charge?.proposed !== null && job.charge?.proposed !== undefined ? String(job.charge.proposed) : '0'
  );
  const [chargeReason, setChargeReason] = useState<'' | ChargeReason>('');
  const [chargeNote, setChargeNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async () => {
    setError(null);
    const num = Number(amount);
    if (isNaN(num) || num < 0) return setError('กรุณาระบุจำนวนเงินที่ถูกต้อง');
    if (num > 0 && !chargeReason) return setError('กรุณาเลือกเหตุผลในการเรียกเก็บเงิน');

    const ok = await confirm({
      title: 'ยืนยันการตัดสินค่าใช้จ่าย?',
      description:
        num > 0 && chargeReason !== 'wear_and_tear'
          ? `เรียกเก็บเงิน ${baht(num)} จากผู้เช่าห้อง ${roomNumber} และปิดงาน`
          : `ปิดงานห้อง ${roomNumber} โดยไม่เรียกเก็บเงินจากผู้เช่า`,
      variant: 'warning',
    });
    if (!ok) return;

    setBusy(true);
    const r = await postJson(`/api/owner/maintenance/${job.id}`, {
      action: 'charge', // 31 b2: the API's action is 'charge' ('decide' was answered "ไม่รู้จักคำสั่งนี้")
      amount: chargeReason === 'wear_and_tear' ? 0 : num,
      reason: chargeReason || 'wear_and_tear',
      note: chargeNote,
    });
    setBusy(false);
    if (!r.ok) return setError(r.message);
    onDone();
  };

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/40 backdrop-blur-xs flex items-center justify-center p-4">
      <div className="bg-white border border-slate-200 rounded-2xl max-w-md w-full p-6 shadow-xl space-y-4">
        <div className="flex items-center justify-between pb-3 border-b border-slate-100">
          <div>
            <h3 className="text-base font-black text-slate-900">ตัดสินค่าใช้จ่าย · ห้อง {roomNumber}</h3>
            <p className="text-xs text-slate-500 mt-0.5">{job.description}</p>
          </div>
          <button type="button" onClick={onClose} className="text-slate-400 hover:text-slate-700 font-bold text-sm cursor-pointer">✕</button>
        </div>

        <div className="text-xs text-amber-800 font-bold">
          พนักงานเสนอค่าใช้จ่าย: <span className="font-mono">{baht(job.charge?.proposed)}</span>
          {job.charge?.proposed_note ? ` (${job.charge.proposed_note})` : ''}
        </div>

        <div className="space-y-3">
          <div>
            <label className="block text-xs font-bold text-slate-600 mb-1">ยอดเรียกเก็บจริง (บาท)</label>
            <input type="number" {...NUMBER_INPUT_PROPS} value={amount} onChange={(e) => setAmount(e.target.value)} className={`${inputClass} w-full font-mono`} />
          </div>
          <div>
            <label className="block text-xs font-bold text-slate-600 mb-1">เหตุผล</label>
            <select value={chargeReason} onChange={(e) => setChargeReason(e.target.value as '' | ChargeReason)} className={`${inputClass} w-full`}>
              <option value="">— เลือกเหตุผล —</option>
              <option value="tenant_damage">{CHARGE_REASON_TEXT.tenant_damage} (ออกบิลเก็บเงิน)</option>
              <option value="service">{CHARGE_REASON_TEXT.service} (ออกบิลเก็บเงิน)</option>
              <option value="wear_and_tear">{CHARGE_REASON_TEXT.wear_and_tear} (ไม่เก็บเงิน)</option>
            </select>
          </div>
          <div>
            <label className="block text-xs font-bold text-slate-600 mb-1">หมายเหตุ (ถ้ามี)</label>
            <input value={chargeNote} onChange={(e) => setChargeNote(e.target.value)} placeholder="ระบุหมายเหตุเพิ่มเติม..." className={`${inputClass} w-full`} />
          </div>
        </div>

        {error && <p className="text-xs text-rose-600 font-bold">{error}</p>}

        <div className="flex justify-end gap-2 pt-2 border-t border-slate-100">
          <button type="button" onClick={onClose} className="px-4 py-2 rounded-xl bg-white hover:bg-slate-50 border border-slate-200 text-slate-700 text-xs font-bold cursor-pointer">
            ยกเลิก
          </button>
          <button type="button" onClick={submit} disabled={busy} className="px-5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold disabled:opacity-50 cursor-pointer">
            {busy ? 'กำลังบันทึก...' : 'ยืนยันและปิดงาน'}
          </button>
        </div>
      </div>
    </div>
  );
}

function LegacyList({
  jobs,
  cleaning,
  isOwner,
  onDone,
}: {
  jobs: Job[];
  cleaning: LegacyCleaning[];
  isOwner: boolean;
  onDone: () => void;
}) {
  const [busyId, setBusyId] = useState<string | null>(null);
  const close = async (kind: 'repair' | 'cleaning', id: number) => {
    setBusyId(`${kind}-${id}`);
    await postJson(`/api/owner/maintenance/${id}`, { action: 'close_legacy', kind });
    setBusyId(null);
    onDone();
  };

  if (jobs.length === 0 && cleaning.length === 0) {
    return <div className="bg-white border border-slate-200 rounded-2xl p-8 text-center text-sm text-slate-400">ไม่มีงานแบบเดิม</div>;
  }

  return (
    <div className="bg-white border border-slate-200 rounded-2xl divide-y divide-slate-100 shadow-xs">
      {jobs.map((j) => (
        <div key={`r-${j.id}`} className="p-4 flex items-center justify-between gap-3 text-xs">
          <div>
            <p className="font-bold text-slate-900">#{j.id} · ห้อง {j.room_number || '-'} · {KIND_TEXT.repair}</p>
            <p className="text-slate-600">{j.description}</p>
            <p className="text-[11px] text-slate-400">{j.legacy_status || '-'}</p>
          </div>
          {isOwner && (
            <button
              type="button"
              disabled={busyId === `repair-${j.id}`}
              onClick={() => close('repair', j.id)}
              className="px-3 py-1.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold cursor-pointer"
            >
              ปิดงาน
            </button>
          )}
        </div>
      ))}
      {cleaning.map((c) => (
        <div key={`c-${c.id}`} className="p-4 flex items-center justify-between gap-3 text-xs">
          <div>
            <p className="font-bold text-slate-900">#{c.id} · ห้อง {c.room_number || '-'} · {KIND_TEXT.cleaning}</p>
            <p className="text-slate-600">{c.notes || c.job_type || '-'}</p>
          </div>
          {isOwner && (
            <button
              type="button"
              disabled={busyId === `cleaning-${c.id}`}
              onClick={() => close('cleaning', c.id)}
              className="px-3 py-1.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold cursor-pointer"
            >
              ปิดงาน
            </button>
          )}
        </div>
      ))}
    </div>
  );
}

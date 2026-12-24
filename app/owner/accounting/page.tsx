'use client';

import { useEffect, useState, useMemo } from 'react';
import { useSession } from 'next-auth/react';
import TestRoomBadge from '@/components/TestRoomBadge';
import ThaiDatePicker from '@/components/ThaiDatePicker';
import { todayTh } from '@/lib/thai-date';
import { NUMBER_INPUT_PROPS } from '@/lib/number-input';

interface Transaction {
  id: number;
  type: string;
  category: string;
  amount: number;
  description: string;
  transaction_date: string;
  legacy?: boolean;
  category_label?: string;
  /** commit 26c: row of a test room (T01, 1) — shown, badge "ทดสอบ", not in the totals */
  is_test_room?: boolean;
}

interface MonthlySummary {
  year: number;
  month: number;
  income: number;
  expense: number;
}

const CATEGORY_TH: Record<string, string> = {
  rent: 'ค่าเช่าห้องและสาธารณูปโภค',
  electricity: 'ค่าไฟฟ้า',
  water: 'ค่าน้ำประปา',
  cleaning: 'ค่าทำความสะอาด',
  maintenance: 'ค่าซ่อมบำรุง',
  internet: 'ค่าอินเทอร์เน็ต',
  deposit: 'เงินประกันสัญญา',
  'deposit offset': 'หักเงินประกันชำระหนี้',
  deposit_offset: 'หักเงินประกันชำระหนี้',
  'deposit refund': 'คืนเงินประกัน',
  deposit_refund: 'คืนเงินประกัน',
  depositrefund: 'คืนเงินประกัน',
  deposit_forfeit: 'ยึดเงินประกัน',
  deposit_reclass: 'ปรับปรุงเงินประกันแบบเดิม',
  booking: 'ค่าจองห้องพัก',
  damage: 'ค่าเสียหาย',
  common: 'ค่าส่วนกลาง',
  other: 'อื่นๆ',
};

function categoryLabel(cat: string | undefined | null): string {
  const raw = String(cat || '').trim();
  if (!raw) return '-';
  return CATEGORY_TH[raw.toLowerCase()] || raw;
}

export default function OwnerAccounting() {
  const { data: session } = useSession();
  const [transactions, setTransactions] = useState<Transaction[]>([]);
  const [monthly, setMonthly] = useState<MonthlySummary[]>([]);
  const [backendTotals, setBackendTotals] = useState({ income: 0, expense: 0, profit: 0, depositsHeld: 0, depositReclass: 0 });
  const [loading, setLoading] = useState(true);
  const [showForm, setShowForm] = useState(false);
  const [form, setForm] = useState({ type: 'Income', category: 'Rent', amount: 0, description: '', transaction_date: todayTh() });
  const [reconciling, setReconciling] = useState(false);
  const [reconcileToast, setReconcileToast] = useState<{ message: string; type: 'success' | 'error' } | null>(null);

  const [dormId, setDormId] = useState<number>(1);

  // ── 6 Filter States ─────────────────────────────────────────────────────────────
  const [search, setSearch] = useState('');
  const [typeFilter, setTypeFilter] = useState<'ALL' | 'Income' | 'Expense' | 'Liability'>('ALL');
  const [categoryFilter, setCategoryFilter] = useState<string>('ALL');
  const [roomFilter, setRoomFilter] = useState<string>('ALL');
  const [testRoomMode, setTestRoomMode] = useState<'EXCLUDE' | 'INCLUDE' | 'ONLY'>('EXCLUDE');
  const [periodPreset, setPeriodPreset] = useState<'ALL' | 'THIS_MONTH' | 'LAST_MONTH' | 'THIS_YEAR' | 'LAST_YEAR' | 'CUSTOM'>('ALL');
  const [startDate, setStartDate] = useState('');
  const [endDate, setEndDate] = useState('');

  const load = (id = 1) => {
    setLoading(true);
    fetch(`/api/owner/accounting?dormId=${id}`)
      .then(r => r.json())
      .then(d => {
        if (d.success) {
          setTransactions(d.transactions);
          setMonthly(d.monthlySummary);
          setBackendTotals(d.totals);
        }
      })
      .catch(console.error)
      .finally(() => setLoading(false));
  };

  useEffect(() => {
    const email = localStorage.getItem('userEmail') || session?.user?.email || 'owner@kaset2.com';
    fetch(`/api/owner/onboarding?email=${email}`)
      .then(res => res.json())
      .then(data => {
        if (data.success && data.hasDorm) {
          setDormId(data.dorm.id);
          load(data.dorm.id);
        } else {
          load(1);
        }
      })
      .catch(() => load(1));
  }, [session]);

  const handleSubmit = async () => {
    await fetch('/api/owner/accounting', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...form, dorm_id: dormId }),
    });
    setShowForm(false);
    setForm({ type: 'Income', category: 'Rent', amount: 0, description: '', transaction_date: todayTh() });
    load(dormId);
  };

  const handleReconcile = async () => {
    setReconciling(true);
    try {
      const res = await fetch('/api/owner/accounting/reconcile', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ dormId }),
      });
      const data = await res.json();
      if (data.success) {
        setReconcileToast({ message: data.message, type: 'success' });
        load(dormId);
      } else {
        setReconcileToast({ message: data.message || 'กระทบยอดไม่สำเร็จ', type: 'error' });
      }
    } catch (err: any) {
      setReconcileToast({ message: 'เกิดข้อผิดพลาด: ' + err.message, type: 'error' });
    } finally {
      setReconciling(false);
      setTimeout(() => setReconcileToast(null), 4000);
    }
  };

  // Quick Period Presets Handler
  const handlePeriodPreset = (preset: 'ALL' | 'THIS_MONTH' | 'LAST_MONTH' | 'THIS_YEAR' | 'LAST_YEAR') => {
    setPeriodPreset(preset);
    const now = new Date();
    const y = now.getFullYear();
    const m = now.getMonth(); // 0-indexed

    if (preset === 'ALL') {
      setStartDate('');
      setEndDate('');
    } else if (preset === 'THIS_MONTH') {
      const start = new Date(Date.UTC(y, m, 1)).toISOString().slice(0, 10);
      const end = new Date(Date.UTC(y, m + 1, 0)).toISOString().slice(0, 10);
      setStartDate(start);
      setEndDate(end);
    } else if (preset === 'LAST_MONTH') {
      const start = new Date(Date.UTC(y, m - 1, 1)).toISOString().slice(0, 10);
      const end = new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10);
      setStartDate(start);
      setEndDate(end);
    } else if (preset === 'THIS_YEAR') {
      setStartDate(`${y}-01-01`);
      setEndDate(`${y}-12-31`);
    } else if (preset === 'LAST_YEAR') {
      setStartDate(`${y - 1}-01-01`);
      setEndDate(`${y - 1}-12-31`);
    }
  };

  const handleCustomDateChange = (start: string, end: string) => {
    setStartDate(start);
    setEndDate(end);
    setPeriodPreset('CUSTOM');
  };

  const resetFilters = () => {
    setSearch('');
    setTypeFilter('ALL');
    setCategoryFilter('ALL');
    setRoomFilter('ALL');
    setTestRoomMode('EXCLUDE');
    setPeriodPreset('ALL');
    setStartDate('');
    setEndDate('');
  };

  const isFiltered = search !== '' || typeFilter !== 'ALL' || categoryFilter !== 'ALL' ||
    roomFilter !== 'ALL' || testRoomMode !== 'EXCLUDE' || periodPreset !== 'ALL' || startDate !== '' || endDate !== '';

  // Extract room number from description (e.g., "ห้อง 101", "ห้อง T01")
  const getRoomFromDesc = (desc: string): string | null => {
    const match = desc.match(/ห้อง\s*([A-Za-z0-9]+)/);
    return match ? match[1] : null;
  };

  // All distinct categories from transactions
  const availableCategories = useMemo(() => {
    const set = new Set<string>();
    transactions.forEach(t => {
      if (typeFilter === 'ALL' || t.type === typeFilter) {
        set.add(t.category);
      }
    });
    return Array.from(set).sort();
  }, [transactions, typeFilter]);

  // List of rooms found in transactions
  const availableRooms = useMemo(() => {
    const set = new Set<string>();
    transactions.forEach(t => {
      const r = getRoomFromDesc(t.description || '');
      if (r) set.add(r);
    });
    return Array.from(set).sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
  }, [transactions]);

  // Filtered transactions
  const filteredTransactions = useMemo(() => {
    return transactions.filter(t => {
      // 1. Test Room Mode
      const isTest = Boolean(t.is_test_room);
      if (testRoomMode === 'EXCLUDE' && isTest) return false;
      if (testRoomMode === 'ONLY' && !isTest) return false;

      // 2. Type Filter
      if (typeFilter !== 'ALL' && t.type !== typeFilter) return false;

      // 3. Category Filter
      if (categoryFilter !== 'ALL' && t.category !== categoryFilter) return false;

      // 4. Room Filter
      if (roomFilter !== 'ALL') {
        const r = getRoomFromDesc(t.description || '');
        if (r !== roomFilter) return false;
      }

      // 5. Search Text (description, category, amount)
      if (search.trim()) {
        const q = search.trim().toLowerCase();
        const desc = (t.description || '').toLowerCase();
        const cat = (t.category || '').toLowerCase();
        const amt = String(t.amount);
        if (!desc.includes(q) && !cat.includes(q) && !amt.includes(q)) return false;
      }

      // 6. Period Date Range
      if (startDate || endDate) {
        const txDate = t.transaction_date ? new Date(t.transaction_date).toISOString().slice(0, 10) : '';
        if (startDate && txDate < startDate) return false;
        if (endDate && txDate > endDate) return false;
      }

      return true;
    });
  }, [transactions, testRoomMode, typeFilter, categoryFilter, roomFilter, search, startDate, endDate]);

  // Dynamic Totals based on filtered transactions
  const dynamicTotals = useMemo(() => {
    const round2 = (n: number) => Math.round(n * 100) / 100;
    let income = 0;
    let expense = 0;
    let liability = 0;

    filteredTransactions.forEach(t => {
      const amt = Number(t.amount) || 0;
      if (t.type === 'Income') income += amt;
      else if (t.type === 'Expense') expense += amt;
      else if (t.type === 'Liability') liability += amt;
    });

    return {
      income: round2(income),
      expense: round2(expense),
      profit: round2(income - expense),
      depositsHeld: round2(liability),
    };
  }, [filteredTransactions]);

  const fmt = (n: number) => Number(n).toLocaleString('th-TH', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

  if (loading) return (
    <div className="flex-1 flex items-center justify-center bg-secondary/40 min-h-screen">
      <div className="w-10 h-10 rounded-full border-4 border-primary border-t-transparent animate-spin" />
    </div>
  );

  return (
    <div className="flex-1 flex flex-col overflow-hidden bg-secondary/40 min-h-screen">
      {/* Header */}
      <header className="h-20 bg-card/60 backdrop-blur-md border-b border-border flex items-center justify-between px-6 sm:px-10 shrink-0 sticky top-0 z-10">
        <div>
          <h1 className="text-xl font-black tracking-tight text-foreground">บัญชีหอพัก</h1>
          <p className="text-[10px] font-bold text-foreground/50 uppercase tracking-widest mt-0.5">Dormitory Accounting & Financial MIS</p>
        </div>
        <div className="flex items-center gap-2.5">
          <button
            onClick={handleReconcile}
            disabled={reconciling}
            className="px-4 py-2.5 bg-secondary hover:bg-secondary/80 text-foreground font-bold text-xs rounded-xl border border-border transition-all flex items-center gap-1.5 shadow-xs cursor-pointer disabled:opacity-50"
            title="ตรวจสอบและซิงก์ยอดบิลที่ชำระแล้วเข้าสู่ระบบบัญชีอัตโนมัติ"
          >
            <span>🔄</span>
            <span>{reconciling ? 'กำลังกระทบยอด...' : 'กระทบยอดบิล (Reconcile)'}</span>
          </button>
          <button
            onClick={() => setShowForm(true)}
            className="px-5 py-2.5 bg-primary text-white rounded-xl font-bold text-sm hover:bg-primary/90 transition-colors shadow-lg shadow-primary/20 cursor-pointer"
          >
            + บันทึกรายการ
          </button>
        </div>
      </header>

      {/* Reconcile Toast */}
      {reconcileToast && (
        <div className={`fixed top-6 right-6 z-50 px-5 py-3 rounded-2xl shadow-xl font-bold text-xs border flex items-center gap-2.5 transition-all ${
          reconcileToast.type === 'success' ? 'bg-emerald-50 border-emerald-300 text-emerald-800' : 'bg-rose-50 border-rose-300 text-rose-800'
        }`}>
          <span>{reconcileToast.type === 'success' ? '✅' : '⚠️'}</span>
          <span>{reconcileToast.message}</span>
        </div>
      )}

      <div className="flex-1 overflow-y-auto p-4 sm:p-8 lg:p-10">
        <div className="max-w-6xl mx-auto space-y-6">

          {/* Dynamic KPI Cards Strip */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <div className="bg-card border border-border shadow-xs rounded-2xl p-5 space-y-1">
              <span className="text-[10px] font-black uppercase tracking-wider text-emerald-600 block">รายรับรวม (Income)</span>
              <p className="text-2xl sm:text-3xl font-black text-[#10B981] font-mono">฿{fmt(dynamicTotals.income)}</p>
              <span className="text-[11px] text-muted-foreground block">{isFiltered ? 'คำนวณตามตัวกรอง' : 'ค่าเช่าและรายรับหอพัก'}</span>
            </div>

            <div className="bg-card border border-border shadow-xs rounded-2xl p-5 space-y-1">
              <span className="text-[10px] font-black uppercase tracking-wider text-rose-600 block">รายจ่ายรวม (Expense)</span>
              <p className="text-2xl sm:text-3xl font-black text-[#EF4444] font-mono">฿{fmt(dynamicTotals.expense)}</p>
              <span className="text-[11px] text-muted-foreground block">{isFiltered ? 'คำนวณตามตัวกรอง' : 'ค่าไฟ PEA, น้ำ, แม่บ้าน, เน็ต'}</span>
            </div>

            <div className="bg-card border border-border shadow-xs rounded-2xl p-5 space-y-1">
              <span className="text-[10px] font-black uppercase tracking-wider text-slate-500 block">กำไรสุทธิ (Net Profit)</span>
              <p className={`text-2xl sm:text-3xl font-black font-mono ${dynamicTotals.profit >= 0 ? 'text-foreground' : 'text-[#EF4444]'}`}>
                ฿{fmt(dynamicTotals.profit)}
              </p>
              <span className="text-[11px] text-muted-foreground block">รายรับหักรายจ่ายดำเนินงาน</span>
            </div>

            <div className="bg-card border border-border shadow-xs rounded-2xl p-5 space-y-1">
              <span className="text-[10px] font-black uppercase tracking-wider text-sky-600 block">เงินประกันที่ถืออยู่ (Liability)</span>
              <p className="text-2xl sm:text-3xl font-black text-sky-600 font-mono">฿{fmt(dynamicTotals.depositsHeld)}</p>
              <span className="text-[11px] text-muted-foreground block">เงินประกันผู้เช่า · ไม่นับเป็นรายได้</span>
            </div>
          </div>

          {/* 🔍 Advanced Filter Toolbar Component */}
          <div className="bg-card border border-border shadow-xs rounded-2xl p-5 space-y-4">
            <div className="flex items-center justify-between flex-wrap gap-2 pb-3 border-b border-border">
              <div className="flex items-center gap-2">
                <span className="text-lg">🔍</span>
                <h3 className="text-sm font-black text-foreground">ตัวกรองรายการบัญชีขั้นสูง (Advanced Filters)</h3>
              </div>
              {isFiltered && (
                <button
                  onClick={resetFilters}
                  className="px-3 py-1 bg-rose-50 hover:bg-rose-100 text-rose-700 text-xs font-bold rounded-lg border border-rose-200 transition-all flex items-center gap-1 cursor-pointer"
                >
                  <span>✕</span>
                  <span>ล้างตัวกรองทั้งหมด</span>
                </button>
              )}
            </div>

            {/* Row 1: Search & Dropdowns */}
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
              {/* Search */}
              <div className="lg:col-span-1">
                <label className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground block mb-1">ค้นหา</label>
                <input
                  type="text"
                  value={search}
                  onChange={e => setSearch(e.target.value)}
                  placeholder="พิมพ์คำค้นหา..."
                  className="w-full bg-background border border-border rounded-xl px-3 py-2 text-xs text-foreground focus:outline-none focus:border-primary"
                />
              </div>

              {/* Transaction Type */}
              <div>
                <label className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground block mb-1">ประเภท</label>
                <select
                  value={typeFilter}
                  onChange={e => {
                    setTypeFilter(e.target.value as any);
                    setCategoryFilter('ALL');
                  }}
                  className="w-full bg-background border border-border rounded-xl px-3 py-2 text-xs text-foreground focus:outline-none focus:border-primary"
                >
                  <option value="ALL">ทั้งหมด (ทุกประเภท)</option>
                  <option value="Income">🟢 รายรับ (Income)</option>
                  <option value="Expense">🔴 รายจ่าย (Expense)</option>
                  <option value="Liability">🔵 หนี้สิน/เงินประกัน (Liability)</option>
                </select>
              </div>

              {/* Category */}
              <div>
                <label className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground block mb-1">หมวดหมู่</label>
                <select
                  value={categoryFilter}
                  onChange={e => setCategoryFilter(e.target.value)}
                  className="w-full bg-background border border-border rounded-xl px-3 py-2 text-xs text-foreground focus:outline-none focus:border-primary"
                >
                  <option value="ALL">ทุกหมวดหมู่</option>
                  {availableCategories.map(cat => (
                    <option key={cat} value={cat}>{categoryLabel(cat)}</option>
                  ))}
                </select>
              </div>

              {/* Room Filter */}
              <div>
                <label className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground block mb-1">ห้องพัก</label>
                <select
                  value={roomFilter}
                  onChange={e => setRoomFilter(e.target.value)}
                  className="w-full bg-background border border-border rounded-xl px-3 py-2 text-xs text-foreground focus:outline-none focus:border-primary"
                >
                  <option value="ALL">ทุกห้องพัก</option>
                  {availableRooms.map(r => (
                    <option key={r} value={r}>ห้อง {r}</option>
                  ))}
                </select>
              </div>

              {/* Test Room Mode */}
              <div>
                <label className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground block mb-1">ห้องทดสอบระบบ</label>
                <select
                  value={testRoomMode}
                  onChange={e => setTestRoomMode(e.target.value as any)}
                  className="w-full bg-background border border-border rounded-xl px-3 py-2 text-xs text-foreground focus:outline-none focus:border-primary"
                >
                  <option value="EXCLUDE">ซ่อนห้องทดสอบ (ค่าเริ่มต้น)</option>
                  <option value="INCLUDE">รวมทุกห้อง (รวมทดสอบ)</option>
                  <option value="ONLY">เฉพาะห้องทดสอบเท่านั้น</option>
                </select>
              </div>
            </div>

            {/* Row 2: Period Range Presets & Date Picker */}
            <div className="pt-2 flex flex-col md:flex-row md:items-center justify-between gap-3 border-t border-border/50 text-xs">
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground mr-1">รอบเวลา:</span>
                {(['ALL', 'THIS_MONTH', 'LAST_MONTH', 'THIS_YEAR', 'LAST_YEAR'] as const).map(preset => {
                  const labelMap = {
                    ALL: 'ทั้งหมด',
                    THIS_MONTH: 'เดือนนี้',
                    LAST_MONTH: 'เดือนก่อน',
                    THIS_YEAR: 'ปีนี้',
                    LAST_YEAR: 'ปีก่อน',
                  };
                  const active = periodPreset === preset;
                  return (
                    <button
                      key={preset}
                      onClick={() => handlePeriodPreset(preset)}
                      className={`px-3 py-1.5 rounded-xl font-bold transition-all cursor-pointer ${
                        active
                          ? 'bg-primary text-white shadow-xs'
                          : 'bg-background hover:bg-secondary/80 text-foreground/80 border border-border'
                      }`}
                    >
                      {labelMap[preset]}
                    </button>
                  );
                })}
              </div>

              {/* Custom Date Range */}
              <div className="flex items-center gap-2">
                <span className="text-[10px] font-bold text-muted-foreground whitespace-nowrap">กำหนดช่วง:</span>
                {/* 31 e7: Thai date picker (rule 28-9) instead of the browser's date box */}
                <ThaiDatePicker
                  aria-label="วันเริ่มต้น"
                  value={startDate}
                  max={endDate || undefined}
                  onChange={(v) => handleCustomDateChange(v, endDate)}
                  className="bg-background border border-border rounded-xl px-2.5 py-1 text-xs text-foreground"
                />
                <span className="text-muted-foreground text-xs">–</span>
                <ThaiDatePicker
                  aria-label="วันสิ้นสุด"
                  value={endDate}
                  min={startDate || undefined}
                  onChange={(v) => handleCustomDateChange(startDate, v)}
                  className="bg-background border border-border rounded-xl px-2.5 py-1 text-xs text-foreground"
                />
              </div>
            </div>

            {/* Summary Bar */}
            <div className="pt-2 flex items-center justify-between text-xs text-muted-foreground border-t border-border/40">
              <p>
                แสดงผล <strong>{filteredTransactions.length}</strong> รายการ จากทั้งหมด <strong>{transactions.length}</strong> รายการ
                {isFiltered && <span className="ml-2 text-primary font-bold">(กำลังใช้งานตัวกรอง)</span>}
              </p>
              <p className="font-mono">
                ยอดสุทธิ: <strong className={dynamicTotals.profit >= 0 ? 'text-emerald-600' : 'text-rose-600'}>
                  {dynamicTotals.profit >= 0 ? '+' : '-'}฿{fmt(Math.abs(dynamicTotals.profit))}
                </strong>
              </p>
            </div>
          </div>

          {/* Transaction Table */}
          <div className="bg-card border border-border shadow-xs rounded-2xl overflow-hidden">
            <div className="px-6 py-4 border-b border-border bg-card flex justify-between items-center">
              <h3 className="text-foreground font-bold">รายการธุรกรรมบัญชี</h3>
              <span className="text-xs text-muted-foreground">เรียงตามวันที่ล่าสุด</span>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-sm min-w-[700px]">
                <thead>
                  <tr className="border-b border-border bg-secondary/30">
                    <th className="text-left px-6 py-3 text-muted-foreground text-xs uppercase tracking-widest font-bold">วันที่</th>
                    <th className="text-left px-6 py-3 text-muted-foreground text-xs uppercase tracking-widest font-bold">ประเภท</th>
                    <th className="text-left px-6 py-3 text-muted-foreground text-xs uppercase tracking-widest font-bold">หมวดหมู่</th>
                    <th className="text-left px-6 py-3 text-muted-foreground text-xs uppercase tracking-widest font-bold">รายละเอียดรายการ</th>
                    <th className="text-right px-6 py-3 text-muted-foreground text-xs uppercase tracking-widest font-bold">จำนวนเงิน</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {filteredTransactions.length === 0 ? (
                    <tr>
                      <td colSpan={5} className="px-6 py-12 text-center text-muted-foreground text-sm">
                        ไม่พบรายการที่ตรงตามเงื่อนไขตัวกรอง
                      </td>
                    </tr>
                  ) : filteredTransactions.map(t => {
                    const signed = t.type === 'Expense' ? -Number(t.amount) : Number(t.amount);
                    const color = t.type === 'Liability' ? 'text-sky-600' : signed >= 0 ? 'text-[#10B981]' : 'text-[#EF4444]';
                    return (
                      <tr key={t.id} className="hover:bg-secondary/40 transition-colors">
                        <td className="px-6 py-4 text-foreground/80 font-mono text-xs whitespace-nowrap">
                          {t.transaction_date ? new Date(t.transaction_date).toLocaleDateString('th-TH', { year: 'numeric', month: 'short', day: 'numeric' }) : '-'}
                        </td>
                        <td className="px-6 py-4 whitespace-nowrap">
                          <span className={`text-[10px] font-black uppercase px-2.5 py-1 rounded-full ${
                            t.type === 'Income' ? 'bg-[#10B981]/10 text-[#10B981] border border-emerald-200'
                              : t.type === 'Liability' ? 'bg-sky-50 text-sky-700 border border-sky-200'
                              : 'bg-[#EF4444]/10 text-[#EF4444] border border-rose-200'
                          }`}>
                            {t.type === 'Income' ? 'รายรับ' : t.type === 'Liability' ? 'หนี้สิน' : 'รายจ่าย'}
                          </span>
                          {t.legacy && (
                            <span className="ml-1.5 text-[10px] font-bold px-2 py-0.5 rounded-full bg-slate-100 text-slate-600 border border-slate-200" title="บันทึกก่อนแยกเงินประกันเป็นหนี้สิน">ข้อมูลเดิม</span>
                          )}
                        </td>
                        <td className="px-6 py-4 text-foreground/80 text-xs font-bold whitespace-nowrap">
                          {t.category_label || categoryLabel(t.category)}
                        </td>
                        <td className="px-6 py-4 text-foreground text-xs">
                          <span>{t.description || '-'}</span>
                          {t.is_test_room && <TestRoomBadge force />}
                        </td>
                        <td className={`px-6 py-4 text-right font-black font-mono text-xs whitespace-nowrap ${color}`}>
                          {t.type === 'Liability' ? '' : signed >= 0 ? '+' : '-'}฿{fmt(Math.abs(Number(t.amount)))}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            <p className="px-6 py-3 border-t border-border text-[11px] text-muted-foreground bg-secondary/10">
              * การ์ดสรุปยอดด้านบนคำนวณยอดเงินตามรายการที่ถูกกรองแบบเรียลไทม์ · เงินประกัน (Liability) ไม่ถูกนับรวมในรายรับหรือกำไรสุทธิ
            </p>
          </div>
        </div>
      </div>

      {/* Add Transaction Modal */}
      {showForm && (
        <div className="fixed inset-0 bg-black/50 backdrop-blur-sm flex items-center justify-center z-50 p-4 overflow-y-auto" onClick={() => setShowForm(false)}>
          <div className="bg-card border border-border rounded-2xl p-6 sm:p-8 w-full max-w-md shadow-2xl my-auto" onClick={e => e.stopPropagation()}>
            <h2 className="text-foreground font-black text-lg mb-6">บันทึกรายการบัญชีใหม่</h2>
            <div className="space-y-4">
              <div>
                <label className="text-muted-foreground text-xs font-bold uppercase tracking-wider block mb-1.5">ประเภท</label>
                <select
                  value={form.type}
                  onChange={e => setForm(f => ({ ...f, type: e.target.value }))}
                  className="w-full bg-card border border-border rounded-xl px-4 py-3 text-foreground text-sm focus:outline-none focus:border-primary"
                >
                  <option value="Income">รายรับ (Income)</option>
                  <option value="Expense">รายจ่าย (Expense)</option>
                  <option value="Liability">หนี้สิน/เงินประกัน (Liability)</option>
                </select>
              </div>
              <div>
                <label className="text-muted-foreground text-xs font-bold uppercase tracking-wider block mb-1.5">หมวดหมู่</label>
                <input
                  value={form.category}
                  onChange={e => setForm(f => ({ ...f, category: e.target.value }))}
                  className="w-full bg-card border border-border rounded-xl px-4 py-3 text-foreground text-sm focus:outline-none focus:border-primary"
                  placeholder="เช่น Rent, Electricity, Water, Cleaning, Maintenance"
                />
              </div>
              <div className="grid grid-cols-2 gap-4">
                <div>
                  <label className="text-muted-foreground text-xs font-bold uppercase tracking-wider block mb-1.5">จำนวน (บาท)</label>
                  <input
                    type="number" {...NUMBER_INPUT_PROPS}
                    value={form.amount}
                    onChange={e => setForm(f => ({ ...f, amount: Number(e.target.value) }))}
                    className="w-full bg-card border border-border rounded-xl px-4 py-3 text-foreground text-sm focus:outline-none focus:border-primary"
                  />
                </div>
                <div>
                  <label className="text-muted-foreground text-xs font-bold uppercase tracking-wider block mb-1.5">วันที่</label>
                  <ThaiDatePicker
                    aria-label="วันที่รายการ"
                    value={form.transaction_date}
                    onChange={(v) => setForm(f => ({ ...f, transaction_date: v }))}
                    className="w-full bg-card border border-border rounded-xl px-4 py-3 text-foreground text-sm focus:outline-none focus:border-primary"
                  />
                </div>
              </div>
              <div>
                <label className="text-muted-foreground text-xs font-bold uppercase tracking-wider block mb-1.5">รายละเอียด</label>
                <input
                  value={form.description}
                  onChange={e => setForm(f => ({ ...f, description: e.target.value }))}
                  className="w-full bg-card border border-border rounded-xl px-4 py-3 text-foreground text-sm focus:outline-none focus:border-primary"
                  placeholder="เช่น ชำระบิลห้อง 101, ค่าไฟ PEA"
                />
              </div>
              <div className="flex gap-3 pt-2">
                <button onClick={() => setShowForm(false)} className="flex-1 py-3 bg-secondary text-foreground rounded-xl font-bold text-sm hover:bg-secondary/80 transition-colors border border-border cursor-pointer">ยกเลิก</button>
                <button onClick={handleSubmit} className="flex-1 py-3 bg-primary text-white rounded-xl font-bold text-sm hover:bg-primary/90 transition-colors shadow-lg shadow-primary/20 cursor-pointer">บันทึก</button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

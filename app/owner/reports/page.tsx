'use client';

import { useEffect, useRef, useState } from 'react';
import { formatBaht } from '@/lib/format';
import { INCOME_SPLIT_NOTE, TODAY_NOTE, UNPAID_NOTE, legacyDepositNote } from '@/lib/report-text';
import type { OwnerReport } from '@/lib/reports';

// Owner report (lib/reports.ts): a month of income / expense from the accounts, the 6-month chart, deposits held,
// and today's occupancy and unpaid bills. Managers see occupancy and unpaid bills only (the server leaves money out).

const SHORT_MONTH = ['ม.ค.', 'ก.พ.', 'มี.ค.', 'เม.ย.', 'พ.ค.', 'มิ.ย.', 'ก.ค.', 'ส.ค.', 'ก.ย.', 'ต.ค.', 'พ.ย.', 'ธ.ค.'];
const shortMonth = (m: string) => { const [y, mm] = m.split('-').map(Number); return `${SHORT_MONTH[mm - 1]} ${String(y + 543).slice(2)}`; };
const longMonth = (m: string) => { const [y, mm] = m.split('-').map(Number); return new Date(Date.UTC(y, mm - 1, 15)).toLocaleDateString('th-TH', { month: 'long', year: 'numeric', timeZone: 'UTC' }); };
const dueText = (d: string | null) => (d ? new Date(`${d}T00:00:00+07:00`).toLocaleDateString('th-TH', { day: 'numeric', month: 'short', year: '2-digit' }) : '-');
const thisMonth = () => new Date(Date.now() + 7 * 3600_000).toISOString().slice(0, 7);

// Chart colors (validated: dataviz validate_palette — light on #FFFFFF, dark on #111827)
const CHART_CSS = `
.report-chart { --series-income: #2a78d6; --series-expense: #eb6834; --chart-grid: #e2e8f0; --chart-axis: #64748b; }
.dark .report-chart { --series-income: #3987e5; --series-expense: #d95926; --chart-grid: #1f2937; --chart-axis: #94a3b8; }
.report-chart .bar { transition: opacity .15s; }
.report-chart g.month:hover .bar { opacity: .8; }
`;

function niceMax(v: number) {
  if (v <= 0) return 1000;
  const p = 10 ** Math.floor(Math.log10(v));
  return Math.ceil(v / p) * p;
}

/** Top-rounded bar (4px) anchored on the baseline. */
function barPath(x: number, y: number, w: number, h: number) {
  if (h <= 0) return '';
  const r = Math.min(4, h, w / 2);
  return `M${x},${y + h} V${y + r} Q${x},${y} ${x + r},${y} H${x + w - r} Q${x + w},${y} ${x + w},${y + r} V${y + h} Z`;
}

function IncomeExpenseChart({ months }: { months: { month: string; income: number; expense: number }[] }) {
  // Drawn at the container's real width so labels stay ~11px on a phone and on a wide screen
  const box = useRef<HTMLDivElement>(null);
  const [W, setW] = useState(640);
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => setW(Math.max(280, Math.round(e.contentRect.width))));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const H = W < 480 ? 200 : 260, L = 44, R = 4, T = 12, B = 26;
  const max = niceMax(Math.max(...months.flatMap((m) => [m.income, m.expense])));
  const plotH = H - T - B;
  const slot = (W - L - R) / months.length;
  const barW = Math.min(26, (slot - 18) / 2);
  const y = (v: number) => T + plotH - (Math.max(0, v) / max) * plotH;
  const ticks = [0, 0.25, 0.5, 0.75, 1].map((f) => max * f);
  return (
    <div className="report-chart" ref={box}>
      <style>{CHART_CSS}</style>
      <div className="flex flex-wrap items-center gap-4 text-xs text-muted-foreground mb-2" aria-hidden="true">
        <span className="flex items-center gap-1.5"><span className="w-3 h-3 rounded-sm" style={{ background: 'var(--series-income)' }} />รายรับ</span>
        <span className="flex items-center gap-1.5"><span className="w-3 h-3 rounded-sm" style={{ background: 'var(--series-expense)' }} />รายจ่าย</span>
      </div>
      <svg width={W} height={H} viewBox={`0 0 ${W} ${H}`} className="block max-w-full" role="img" aria-label={`กราฟแท่งรายรับและรายจ่าย 6 เดือน ${months.map((m) => `${shortMonth(m.month)} รายรับ ${formatBaht(m.income)} รายจ่าย ${formatBaht(m.expense)}`).join(' · ')}`}>
        {ticks.map((t) => (
          <g key={t}>
            <line x1={L} x2={W - R} y1={y(t)} y2={y(t)} stroke="var(--chart-grid)" strokeWidth={1} />
            <text x={L - 6} y={y(t) + 4} textAnchor="end" fontSize={11} fill="var(--chart-axis)">{t >= 1000 ? `${(t / 1000).toLocaleString('th-TH', { maximumFractionDigits: 1 })}k` : t.toLocaleString('th-TH')}</text>
          </g>
        ))}
        {months.map((m, i) => {
          const cx = L + slot * i + slot / 2;
          const x1 = cx - barW - 1;
          const x2 = cx + 1;
          return (
            <g key={m.month} className="month">
              {/* larger hover target than the bars */}
              <rect x={L + slot * i} y={T} width={slot} height={plotH} fill="transparent">
                <title>{`${longMonth(m.month)}\nรายรับ ${formatBaht(m.income)}\nรายจ่าย ${formatBaht(m.expense)}`}</title>
              </rect>
              <path className="bar" d={barPath(x1, y(m.income), barW, T + plotH - y(m.income))} fill="var(--series-income)" pointerEvents="none" />
              <path className="bar" d={barPath(x2, y(m.expense), barW, T + plotH - y(m.expense))} fill="var(--series-expense)" pointerEvents="none" />
              <text x={cx} y={H - 8} textAnchor="middle" fontSize={W < 420 ? 10 : 11} fill="var(--chart-axis)">{shortMonth(m.month)}</text>
            </g>
          );
        })}
        <line x1={L} x2={W - R} y1={T + plotH} y2={T + plotH} stroke="var(--chart-axis)" strokeWidth={1} />
      </svg>
      <details className="mt-2 text-xs">
        <summary className="cursor-pointer text-muted-foreground">ดูเป็นตาราง</summary>
        <table className="w-full mt-2">
          <thead><tr className="text-muted-foreground"><th className="text-left py-1">เดือน</th><th className="text-right">รายรับ</th><th className="text-right">รายจ่าย</th></tr></thead>
          <tbody>
            {months.map((m) => (
              <tr key={m.month} className="border-t border-border"><td className="py-1">{longMonth(m.month)}</td><td className="text-right">{formatBaht(m.income)}</td><td className="text-right">{formatBaht(m.expense)}</td></tr>
            ))}
          </tbody>
        </table>
      </details>
    </div>
  );
}

const Card = ({ title, children, className = '' }: { title: string; children: React.ReactNode; className?: string }) => (
  <section className={`bg-card border border-border rounded-2xl p-4 sm:p-6 ${className}`}>
    <h2 className="text-sm font-black text-foreground mb-3">{title}</h2>
    {children}
  </section>
);

const Tile = ({ label, value, sub, note }: { label: string; value: string; sub?: string; note?: string | null }) => (
  <div className="bg-card border border-border rounded-2xl p-4">
    <p className="text-xs text-muted-foreground">{label}</p>
    <p className="text-xl sm:text-2xl font-black text-foreground mt-1 tabular-nums">{value}</p>
    {sub && <p className="text-[11px] text-muted-foreground mt-0.5">{sub}</p>}
    {note && <p className="text-[11px] text-amber-400 mt-1.5 leading-snug">{note}</p>}
  </div>
);

export default function OwnerReportsPage() {
  const [month, setMonth] = useState(thisMonth());
  const [report, setReport] = useState<OwnerReport | null>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [reconciling, setReconciling] = useState(false);
  const [reconcileToast, setReconcileToast] = useState<{ message: string; type: 'success' | 'error' } | null>(null);

  const fetchReport = () => {
    setLoading(true);
    setError('');
    fetch(`/api/owner/reports?month=${month}`)
      .then(async (r) => {
        const d = await r.json();
        if (d.success) setReport(d.data);
        else setError(d.message || 'โหลดรายงานไม่สำเร็จ');
      })
      .catch(() => setError('โหลดรายงานไม่สำเร็จ'))
      .finally(() => setLoading(false));
  };

  useEffect(() => {
    fetchReport();
  }, [month]);

  const handleReconcile = async () => {
    setReconciling(true);
    try {
      const res = await fetch('/api/owner/accounting/reconcile', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ dormId: 1 }),
      });
      const data = await res.json();
      if (data.success) {
        setReconcileToast({ message: data.message, type: 'success' });
        fetchReport();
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

  const money = report?.money;

  return (
    <div className="p-4 sm:p-6 w-full space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-slate-200">
        <div>
          <h1 className="text-2xl font-black text-slate-900">รายงานหอพัก</h1>
          <p className="text-xs text-slate-500">{longMonth(month)}</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            onClick={handleReconcile}
            disabled={reconciling}
            className="px-3.5 py-2 bg-white hover:bg-slate-50 text-slate-700 font-bold text-xs rounded-xl border border-slate-200 transition-all cursor-pointer disabled:opacity-50"
          >
            {reconciling ? 'กำลังกระทบยอด...' : 'กระทบยอดบิล'}
          </button>
          <input type="month" value={month} max={thisMonth()} onChange={(e) => e.target.value && setMonth(e.target.value)}
            className="px-3 py-1.5 bg-white border border-slate-200 rounded-xl text-xs font-bold text-slate-800" />
          <a href={`/api/owner/reports?month=${month}&format=csv`} className="px-3.5 py-2 bg-primary text-white rounded-xl text-xs font-bold hover:opacity-90">
            ส่งออก CSV
          </a>
        </div>
      </div>

      {/* Reconcile Toast */}
      {reconcileToast && (
        <div className={`p-4 rounded-xl border flex items-center gap-2.5 text-xs font-bold transition-all ${
          reconcileToast.type === 'success' ? 'bg-emerald-50 border-emerald-300 text-emerald-800' : 'bg-rose-50 border-rose-300 text-rose-800'
        }`}>
          <span>{reconcileToast.type === 'success' ? '✅' : '⚠️'}</span>
          <span>{reconcileToast.message}</span>
        </div>
      )}

      {error && <p className="p-4 rounded-xl border border-red-500/40 text-red-400 text-sm">{error}</p>}
      {loading && !report && <p className="text-sm text-muted-foreground">กำลังโหลด...</p>}

      {report && (
        <>
          {money && (
            <>
              {/* Flat KPI Strip (1 row, hairline dividers) */}
              <div className="bg-white border border-slate-200 rounded-2xl grid grid-cols-2 lg:grid-cols-4 divide-y lg:divide-y-0 lg:divide-x divide-slate-100">
                <div className="p-4">
                  <p className="text-[11px] font-bold text-slate-500">รายรับ</p>
                  <p className="text-xl font-black font-mono text-emerald-700 mt-0.5">{formatBaht(money.incomeTotal)}</p>
                </div>
                <div className="p-4">
                  <p className="text-[11px] font-bold text-slate-500">รายจ่าย</p>
                  <p className="text-xl font-black font-mono text-rose-600 mt-0.5">{formatBaht(money.expenseTotal)}</p>
                </div>
                <div className="p-4">
                  <p className="text-[11px] font-bold text-slate-500">กำไรสุทธิ</p>
                  <p className="text-xl font-black font-mono text-slate-900 mt-0.5">{formatBaht(money.profit)}</p>
                </div>
                <div className="p-4">
                  <p className="text-[11px] font-bold text-slate-500">เงินประกันที่ถืออยู่</p>
                  <p className="text-xl font-black font-mono text-primary mt-0.5">{formatBaht(money.depositsHeld)}</p>
                </div>
              </div>

              {/* 3-column single-screen overview: Income | Expense | 6-Month Chart */}
              <div className="grid grid-cols-1 lg:grid-cols-3 gap-4 items-start">
                <div className="bg-white border border-slate-200 rounded-2xl p-4 space-y-2">
                  <h2 className="text-xs font-black text-slate-800">รายรับแยกประเภท</h2>
                  <table className="w-full text-xs">
                    <tbody>
                      {money.income.filter((i) => i.amount > 0).map((i) => (
                        <tr key={i.group} className="border-b border-slate-100">
                          <td className="py-1.5 text-slate-700">{i.label}</td>
                          <td className="py-1.5 text-right font-mono font-bold text-slate-900">{formatBaht(i.amount)}</td>
                        </tr>
                      ))}
                      <tr><td className="pt-2 font-black text-slate-900">รวมรายรับ</td><td className="pt-2 text-right font-mono font-black text-emerald-700">{formatBaht(money.incomeTotal)}</td></tr>
                    </tbody>
                  </table>
                </div>

                <div className="bg-white border border-slate-200 rounded-2xl p-4 space-y-2">
                  <h2 className="text-xs font-black text-slate-800">รายจ่าย</h2>
                  {money.expense.length === 0 ? (
                    <p className="text-xs text-slate-400">ไม่มีรายจ่ายในเดือนนี้</p>
                  ) : (
                    <table className="w-full text-xs">
                      <tbody>
                        {money.expense.map((e) => (
                          <tr key={e.category} className="border-b border-slate-100">
                            <td className="py-1.5 text-slate-700">{e.label}</td>
                            <td className="py-1.5 text-right font-mono font-bold text-slate-900">{formatBaht(e.amount)}</td>
                          </tr>
                        ))}
                        <tr><td className="pt-2 font-black text-slate-900">รวมรายจ่าย</td><td className="pt-2 text-right font-mono font-black text-rose-600">{formatBaht(money.expenseTotal)}</td></tr>
                      </tbody>
                    </table>
                  )}
                </div>

                <div className="bg-white border border-slate-200 rounded-2xl p-4 space-y-2">
                  <h2 className="text-xs font-black text-slate-800">รายรับ / รายจ่าย 6 เดือนล่าสุด</h2>
                  <IncomeExpenseChart months={money.months} />
                </div>
              </div>
            </>
          )}

          <p className="text-xs font-bold text-amber-400">ⓘ {TODAY_NOTE}</p>
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
            <Card title="อัตราการเข้าพัก">
              <p className="text-3xl font-black text-foreground tabular-nums">{report.occupancy.rate}%</p>
              <p className="text-sm text-muted-foreground mt-1">มีผู้เช่า {report.occupancy.occupied} ห้อง จากทั้งหมด {report.occupancy.total} ห้อง</p>
              <div className="h-2 rounded-full bg-border mt-3 overflow-hidden" aria-hidden="true">
                <div className="h-full bg-primary rounded-full" style={{ width: `${Math.min(100, report.occupancy.rate)}%` }} />
              </div>
            </Card>
            <Card title={`บิลค้างชำระ ${report.unpaid.count} บิล · ${formatBaht(report.unpaid.total)}`} className="lg:col-span-2">
              {report.unpaid.bills.length === 0 ? (
                <p className="text-sm text-muted-foreground">ไม่มีบิลค้างชำระ</p>
              ) : (
                <>
                {/* Narrow screens: one card per bill, the amount always visible */}
                <ul className="sm:hidden space-y-2">
                  {report.unpaid.bills.map((b) => (
                    <li key={b.id} className="rounded-xl border border-border/60 p-3">
                      <div className="flex items-baseline justify-between gap-3">
                        <span className="font-black text-foreground">ห้อง {b.room_number}</span>
                        <span className="font-black tabular-nums text-foreground">{formatBaht(b.outstanding)}</span>
                      </div>
                      <p className="text-sm text-foreground mt-1">{b.title || b.billing_cycle}</p>
                      <p className="text-xs text-muted-foreground mt-0.5">
                        ครบกำหนด {dueText(b.due_date)}{b.late_fee > 0 ? ` · ค่าปรับ ${formatBaht(b.late_fee)}` : ''}
                      </p>
                    </li>
                  ))}
                </ul>
                <div className="hidden sm:block overflow-x-auto">
                  <table className="w-full text-sm min-w-[420px]">
                    <thead><tr className="text-xs text-muted-foreground text-left"><th className="py-1">ห้อง</th><th>รายการ</th><th>ครบกำหนด</th><th className="text-right">ค่าปรับ</th><th className="text-right">ค้างชำระ</th></tr></thead>
                    <tbody>
                      {report.unpaid.bills.map((b) => (
                        <tr key={b.id} className="border-t border-border/60">
                          <td className="py-1.5 font-bold text-foreground">{b.room_number}</td>
                          <td className="py-1.5 text-foreground">{b.title || b.billing_cycle}</td>
                          <td className="py-1.5 text-muted-foreground">{dueText(b.due_date)}</td>
                          <td className="py-1.5 text-right tabular-nums text-muted-foreground">{b.late_fee > 0 ? formatBaht(b.late_fee) : '-'}</td>
                          <td className="py-1.5 text-right tabular-nums text-foreground">{formatBaht(b.outstanding)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                </>
              )}
              <p className="text-[11px] text-muted-foreground mt-2">{UNPAID_NOTE} — ตรงกับหน้าภาพรวม</p>
            </Card>
          </div>
        </>
      )}
    </div>
  );
}

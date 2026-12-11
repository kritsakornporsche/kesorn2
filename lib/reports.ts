// Owner report (commit 22): one month of the dorm's accounts, occupancy and unpaid bills.
// Money comes only from accounting_transactions (the same sums as /api/owner/accounting); nothing is recomputed from
// bills. The income split divides each income row by the lines of the bill it paid (rent / electricity / water / common
// fee / late fee), so the split always adds up to the income in the accounts.
// Occupancy and unpaid bills are the state today (same rules as /api/owner/stats), whatever month is chosen.
// Managers get occupancy and unpaid bills only (no income, expense or deposits).

import { getDb } from '@/lib/db';
import { bangkokDate, getRates } from '@/lib/billing';
import { unpaidBillsToday, type UnpaidBill } from '@/lib/payments';
import { withTransaction } from '@/lib/bill-status';
import { depositBase } from '@/lib/moveOut';
import { notTestRoomSql, testRoomAccountSql } from '@/lib/test-rooms';
import { INCOME_GROUPS, INCOME_GROUP_LABELS, INCOME_SPLIT_NOTE, TODAY_NOTE, UNPAID_NOTE, legacyDepositNote, type IncomeGroup } from '@/lib/report-text';

export { INCOME_GROUPS, INCOME_GROUP_LABELS, INCOME_SPLIT_NOTE, TODAY_NOTE, UNPAID_NOTE, type IncomeGroup };

const DORM_ID = 1;

const EXPENSE_LABELS: Record<string, string> = { 'Deposit Refund': 'คืนเงินประกัน (บันทึกแบบเดิม)' };

// Income entered by hand (no bill): its category name, when it is one of the groups
const MANUAL_GROUP: Record<string, IncomeGroup> = {
  rent: 'rent', 'ค่าเช่า': 'rent', 'ค่าเช่าห้อง': 'rent',
  electricity: 'electric', 'ค่าไฟ': 'electric', 'ค่าไฟฟ้า': 'electric',
  water: 'water', 'ค่าน้ำ': 'water', 'ค่าน้ำประปา': 'water',
  common: 'common', 'ค่าส่วนกลาง': 'common',
  'ค่าปรับ': 'late', 'ค่าปรับชำระล่าช้า': 'late',
  'ค่าทำความสะอาด': 'cleaning',
  damage: 'damage', 'ค่าเสียหาย': 'damage',
  'ริบค่าจอง': 'booking_forfeit',
  'ริบเงินประกัน': 'deposit_forfeit',
};

const toSatang = (n: unknown) => Math.round(Number(n || 0) * 100);
const baht = (satang: number) => satang / 100;

export function isMonth(value: unknown): value is string {
  return typeof value === 'string' && /^\d{4}-(0[1-9]|1[0-2])$/.test(value);
}

/** First and last day (YYYY-MM-DD) of a month. */
export function monthRange(month: string): [string, string] {
  const [y, m] = month.split('-').map(Number);
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return [`${month}-01`, `${month}-${String(last).padStart(2, '0')}`];
}

/** The month and the 5 before it, oldest first. */
export function lastMonths(month: string, count = 6): string[] {
  const [y, m] = month.split('-').map(Number);
  return Array.from({ length: count }, (_, i) => {
    const d = new Date(Date.UTC(y, m - 1 - (count - 1 - i), 1));
    return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
  });
}

type Weights = Partial<Record<IncomeGroup, number>>;

/** Split satang over the weights; rounding left-overs go to the largest parts, so the parts add up exactly. */
export function allocate(satang: number, weights: Weights): Partial<Record<IncomeGroup, number>> {
  const entries = (Object.entries(weights) as [IncomeGroup, number][]).filter(([, w]) => w > 0);
  if (entries.length === 0) return { other: satang };
  const total = entries.reduce((s, [, w]) => s + w, 0);
  const sign = satang < 0 ? -1 : 1;
  const abs = Math.abs(satang);
  const raw = entries.map(([g, w]) => ({ g, exact: (abs * w) / total }));
  const parts = raw.map((r) => ({ g: r.g, v: Math.floor(r.exact), rest: r.exact - Math.floor(r.exact) }));
  let left = abs - parts.reduce((s, p) => s + p.v, 0);
  for (const p of [...parts].sort((a, b) => b.rest - a.rest)) {
    if (left <= 0) break;
    p.v += 1;
    left -= 1;
  }
  const out: Partial<Record<IncomeGroup, number>> = {};
  for (const p of parts) out[p.g] = (out[p.g] || 0) + sign * p.v;
  return out;
}

interface BillForSplit {
  bill_type: string | null; is_first_bill: number | null; title: string | null;
  amount: number | string; room_amount: number | string | null; electric_amount: number | string | null;
  water_amount: number | string | null; common_fee: number | string | null; penalty_amount: number | string | null;
  /** income booked for this bill, all months, net of reversals (satang) */
  net_income: number;
  /** a payment was made after the due date */
  paid_late: boolean;
}

/**
 * How the income of one bill divides into groups (weights in satang).
 * Late fee: the one saved on the bill when it was paid (penalty_amount); without it, what was paid above the bill
 * counts as late fee only for a monthly bill paid after its due date — otherwise "อื่น ๆ".
 */
export function billWeights(b: BillForSplit): Weights {
  const type = String(b.bill_type || 'monthly');
  if (type === 'damage' || type === 'move_out_damage') return { damage: 1 };
  if (type === 'service') return String(b.title || '').includes('ทำความสะอาด') ? { cleaning: 1 } : { other: 1 };
  if (Number(b.is_first_bill) === 1) return { rent: 1 }; // move-in bill: its income part is the first month's rent
  if (type === 'booking') return { other: 1 }; // a booking fee is a deposit; no income part normally
  const w: Weights = {
    rent: toSatang(b.room_amount),
    electric: toSatang(b.electric_amount),
    water: toSatang(b.water_amount),
    common: toSatang(b.common_fee),
  };
  const lines = (w.rent || 0) + (w.electric || 0) + (w.water || 0) + (w.common || 0);
  const amount = toSatang(b.amount);
  if (amount > lines) w.other = amount - lines;
  const penalty = toSatang(b.penalty_amount);
  if (penalty > 0) {
    w.late = penalty;
  } else {
    const above = b.net_income - amount;
    if (above > 0) {
      if (type === 'monthly' && b.paid_late) w.late = above;
      else w.other = (w.other || 0) + above;
    }
  }
  return Object.values(w).some((v) => (v || 0) > 0) ? w : { other: 1 };
}

export interface MonthlyLedgerRow {
  roomNumber: string;
  roomType: string;
  prevReading: number | null;
  currReading: number | null;
  unitsUsed: number;
  electricRate: number;
  electricAmount: number;
  occupants: number;
  waterAmount: number;
  roomAmount: number;
  prevOverdue: number;
  commonFee: number;
  totalAmount: number;
  paidAmount: number;
  billStatus: string | null;
  note: string;
}

export interface MonthlyLedger {
  dormName: string;
  electricityRate: number;
  waterRate: number;
  commonFeeRate: number;
  rows: MonthlyLedgerRow[];
  summary: {
    totalUnitsUsed: number;
    totalElectricAmount: number;
    totalOccupants: number;
    totalWaterAmount: number;
    totalRoomAmount: number;
    totalPrevOverdue: number;
    totalCommonFee: number;
    totalBilled: number;
    totalPaid: number;
    totalOutstanding: number;
    occupiedCount: number;
    vacantCount: number;
  };
}

export interface OwnerReport {
  month: string;
  generatedAt: string;
  role: 'owner' | 'manager';
  money: null | {
    income: { group: IncomeGroup; label: string; amount: number }[];
    incomeTotal: number;
    expense: { category: string; label: string; amount: number }[];
    expenseTotal: number;
    profit: number;
    depositsHeld: number;
    /** Active contracts whose deposit is not in the accounts yet (legacy, lib/moveOut depositBase) — a note only */
    legacyDeposits: { count: number; amount: number };
    months: { month: string; income: number; expense: number }[];
  };
  occupancy: { occupied: number; total: number; rate: number };
  unpaid: { count: number; total: number; bills: UnpaidBill[] };
  ledger: MonthlyLedger;
}

async function incomeSplit(sql: any, first: string, last: string) {
  // commit 26c: money of test rooms (T01) is not part of the owner's figures
  const rows = await sql(`
    SELECT a.id, a.category, a.amount, a.reference_type, a.reference_id,
           CASE WHEN a.reference_type IN ('bill_payment', 'bill_payment_reversal') THEN p.bill_id
                WHEN a.reference_type IN ('bill', 'bill_reversal') THEN a.reference_id END AS bill_id
    FROM accounting_transactions a
    LEFT JOIN bill_payments p ON a.reference_type IN ('bill_payment', 'bill_payment_reversal') AND p.id = a.reference_id
    WHERE a.dorm_id = ? AND a.type = 'Income' AND a.transaction_date BETWEEN ? AND ? AND NOT ${testRoomAccountSql('a')}
  `, [DORM_ID, first, last]);
  const billIds = [...new Set((rows as any[]).map((r) => Number(r.bill_id)).filter((id) => id > 0))];
  const bills = new Map<number, BillForSplit>();
  if (billIds.length > 0) {
    const billRows = await sql`
      SELECT b.id, b.bill_type, b.is_first_bill, b.title, b.amount, b.room_amount, b.electric_amount, b.water_amount, b.common_fee,
             b.penalty_amount, b.due_date,
             (SELECT COALESCE(SUM(a.amount), 0) FROM accounting_transactions a
               LEFT JOIN bill_payments p ON a.reference_type IN ('bill_payment', 'bill_payment_reversal') AND p.id = a.reference_id
              WHERE a.type = 'Income'
                AND ((a.reference_type IN ('bill_payment', 'bill_payment_reversal') AND p.bill_id = b.id)
                  OR (a.reference_type IN ('bill', 'bill_reversal') AND a.reference_id = b.id))) AS net_income,
             (SELECT MAX(p.paid_at) FROM bill_payments p WHERE p.bill_id = b.id AND p.voided_at IS NULL) AS last_paid_at
      FROM bills b WHERE b.id IN (${billIds})
    `;
    for (const b of billRows as any[]) {
      const due = b.due_date ? (b.due_date instanceof Date ? bangkokDate(b.due_date) : String(b.due_date).slice(0, 10)) : null;
      bills.set(Number(b.id), {
        ...b,
        net_income: toSatang(b.net_income),
        paid_late: !!(due && b.last_paid_at && bangkokDate(new Date(b.last_paid_at)) > due),
      });
    }
  }
  const sums: Record<IncomeGroup, number> = Object.fromEntries(INCOME_GROUPS.map((g) => [g, 0])) as Record<IncomeGroup, number>;
  for (const r of rows as any[]) {
    const satang = toSatang(r.amount);
    const bill = r.bill_id ? bills.get(Number(r.bill_id)) : undefined;
    let parts: Partial<Record<IncomeGroup, number>>;
    if (bill) parts = allocate(satang, billWeights(bill));
    else if (r.reference_type === 'booking_forfeit') parts = { booking_forfeit: satang };
    else if (r.reference_type === 'settlement_forfeit') parts = { deposit_forfeit: satang }; // deposit kept at move-out (lib/moveOut.ts)
    else if (!r.reference_type) parts = { [MANUAL_GROUP[String(r.category || '').trim().toLowerCase()] || MANUAL_GROUP[String(r.category || '').trim()] || 'other']: satang };
    else parts = { other: satang };
    for (const [g, v] of Object.entries(parts) as [IncomeGroup, number][]) sums[g] += v;
  }
  return sums;
}

/**
 * Active contracts whose deposit is "legacy" by the move-out rule (lib/moveOut depositBase: no booking / move-in bill
 * along the renewal chain, not outside the system) and their contract deposit. Read only; never added to the accounts.
 */
export async function legacyDeposits(sql: any): Promise<{ count: number; amount: number }> {
  // test rooms (T01) left out (commit 26c)
  const active = await sql(`SELECT c.id, c.deposit_amount FROM contracts c LEFT JOIN rooms r ON r.id = c.room_id
    WHERE c.status = 'Active' AND ${notTestRoomSql('r.room_number')} ORDER BY c.id`, []);
  if (active.length === 0) return { count: 0, amount: 0 };
  return withTransaction(async (client) => {
    let count = 0;
    let satang = 0;
    for (const c of active as any[]) {
      if ((await depositBase(client, Number(c.id))).kind !== 'legacy') continue;
      count++;
      satang += toSatang(c.deposit_amount);
    }
    return { count, amount: baht(satang) };
  });
}

const round2 = (n: number) => Math.round(n * 100) / 100;

async function buildMonthlyLedger(sql: any, month: string): Promise<MonthlyLedger> {
  const rates = await getRates(sql);
  const dormRows = await sql('SELECT name FROM dormitory_profile LIMIT 1', []);
  const dormName = String(dormRows[0]?.name || 'หอพักเกษร 2');

  const rooms = await sql(
    `SELECT id, room_number, room_type, price, status FROM rooms WHERE ${notTestRoomSql('room_number')} ORDER BY CAST(room_number AS UNSIGNED), room_number`,
    []
  );

  const meterRows = await sql(
    `SELECT room_id, previous_reading, current_reading, units_used
     FROM meter_readings
     WHERE billing_cycle = ? AND kind = 'cycle'
     ORDER BY id DESC`,
    [month]
  );
  const meterByRoom = new Map<number, any>();
  for (const m of meterRows as any[]) {
    if (!meterByRoom.has(Number(m.room_id))) meterByRoom.set(Number(m.room_id), m);
  }

  const contractRows = await sql(
    `SELECT room_id, occupants, status
     FROM contracts
     WHERE status IN ('Active', 'MoveOutPending')
     ORDER BY id DESC`,
    []
  );
  const contractByRoom = new Map<number, any>();
  for (const c of contractRows as any[]) {
    if (!contractByRoom.has(Number(c.room_id))) contractByRoom.set(Number(c.room_id), c);
  }

  const billRows = await sql(
    `SELECT b.id, b.room_number, b.amount, b.room_amount, b.electric_units, b.electric_amount,
            b.water_amount, b.common_fee, b.penalty_amount, b.status,
            COALESCE((SELECT SUM(bp.amount) FROM bill_payments bp WHERE bp.bill_id = b.id AND bp.voided_at IS NULL), 0) AS paid_total
     FROM bills b
     WHERE b.billing_cycle = ? AND LOWER(b.status) <> 'cancelled' AND COALESCE(b.bill_type, 'monthly') <> 'booking'
     ORDER BY b.id DESC`,
    [month]
  );
  const billByRoom = new Map<string, any>();
  for (const b of billRows as any[]) {
    const key = String(b.room_number);
    if (!billByRoom.has(key)) billByRoom.set(key, b);
  }

  const prevOverdueRows = await sql(
    `SELECT b.room_number,
            SUM(GREATEST(0, b.amount + COALESCE(b.penalty_amount, 0) - COALESCE((
              SELECT SUM(bp.amount) FROM bill_payments bp WHERE bp.bill_id = b.id AND bp.voided_at IS NULL
            ), 0))) AS overdue_amount
     FROM bills b
     WHERE b.billing_cycle < ? AND b.billing_cycle REGEXP '^[0-9]{4}-[0-9]{2}$'
       AND LOWER(b.status) IN ('unpaid', 'overdue', 'partial')
     GROUP BY b.room_number`,
    [month]
  );
  const prevOverdueByRoom = new Map<string, number>();
  for (const p of prevOverdueRows as any[]) {
    prevOverdueByRoom.set(String(p.room_number), round2(Number(p.overdue_amount || 0)));
  }

  const rows: MonthlyLedgerRow[] = [];
  let totalUnitsUsed = 0;
  let totalElectricAmount = 0;
  let totalOccupants = 0;
  let totalWaterAmount = 0;
  let totalRoomAmount = 0;
  let totalPrevOverdue = 0;
  let totalCommonFee = 0;
  let totalBilled = 0;
  let totalPaid = 0;
  let occupiedCount = 0;
  let vacantCount = 0;

  for (const r of rooms as any[]) {
    const roomId = Number(r.id);
    const roomNumber = String(r.room_number);
    const meter = meterByRoom.get(roomId);
    const contract = contractByRoom.get(roomId);
    const bill = billByRoom.get(roomNumber);

    const isOccupied = String(r.status || '').toLowerCase() === 'occupied' || !!bill;
    if (String(r.status || '').toLowerCase() === 'occupied') occupiedCount++;
    else vacantCount++;

    const prevReading = meter?.previous_reading !== undefined && meter?.previous_reading !== null ? Number(meter.previous_reading) : null;
    const currReading = meter?.current_reading !== undefined && meter?.current_reading !== null ? Number(meter.current_reading) : null;
    const unitsUsed = bill ? Number(bill.electric_units || 0) : Number(meter?.units_used || 0);
    const electricAmount = bill ? round2(Number(bill.electric_amount || 0)) : round2(unitsUsed * rates.electricityPerUnit);
    const electricRate = unitsUsed > 0 && electricAmount > 0 ? round2(electricAmount / unitsUsed) : rates.electricityPerUnit;

    const waterAmount = bill ? round2(Number(bill.water_amount || 0)) : 0;
    const occupants = contract ? Number(contract.occupants || 1) : (waterAmount > 0 && rates.waterPerPerson > 0 ? Math.max(1, Math.round(waterAmount / rates.waterPerPerson)) : (isOccupied ? 1 : 0));
    const roomAmount = bill ? round2(Number(bill.room_amount ?? r.price ?? 0)) : 0;
    const prevOverdue = round2((prevOverdueByRoom.get(roomNumber) || 0) + Number(bill?.penalty_amount || 0));
    const commonFee = bill ? round2(Number(bill.common_fee || 0)) : 0;
    const totalAmount = bill ? round2(Number(bill.amount || 0) + Number(bill.penalty_amount || 0)) : 0;
    const paidAmount = bill ? round2(Number(bill.paid_total || 0)) : 0;

    let note = 'ว่าง';
    if (bill) {
      const st = String(bill.status || '').toLowerCase();
      if (st === 'paid') note = 'อยู่ · ชำระแล้ว';
      else if (st === 'overdue') note = 'อยู่ · เกินกำหนด';
      else if (st === 'unpaid' || st === 'partial') note = 'อยู่ · ค้างชำระ';
      else if (st === 'draft') note = 'อยู่ · บิลร่าง';
      else note = 'อยู่';
    } else if (String(r.status || '').toLowerCase() === 'occupied') {
      note = 'อยู่';
    } else if (String(r.status || '').toLowerCase() === 'maintenance') {
      note = 'ปิดปรับปรุง';
    } else if (String(r.status || '').toLowerCase() === 'reserved') {
      note = 'ติดจอง';
    }

    totalUnitsUsed = round2(totalUnitsUsed + unitsUsed);
    totalElectricAmount = round2(totalElectricAmount + electricAmount);
    totalOccupants += occupants;
    totalWaterAmount = round2(totalWaterAmount + waterAmount);
    totalRoomAmount = round2(totalRoomAmount + roomAmount);
    totalPrevOverdue = round2(totalPrevOverdue + prevOverdue);
    totalCommonFee = round2(totalCommonFee + commonFee);
    totalBilled = round2(totalBilled + totalAmount);
    totalPaid = round2(totalPaid + paidAmount);

    rows.push({
      roomNumber,
      roomType: String(r.room_type || ''),
      prevReading,
      currReading,
      unitsUsed,
      electricRate,
      electricAmount,
      occupants,
      waterAmount,
      roomAmount,
      prevOverdue,
      commonFee,
      totalAmount,
      paidAmount,
      billStatus: bill ? String(bill.status) : null,
      note,
    });
  }

  return {
    dormName,
    electricityRate: rates.electricityPerUnit,
    waterRate: rates.waterPerPerson,
    commonFeeRate: rates.commonFee,
    rows,
    summary: {
      totalUnitsUsed,
      totalElectricAmount,
      totalOccupants,
      totalWaterAmount,
      totalRoomAmount,
      totalPrevOverdue,
      totalCommonFee,
      totalBilled,
      totalPaid,
      totalOutstanding: round2(Math.max(0, totalBilled - totalPaid)),
      occupiedCount,
      vacantCount,
    },
  };
}

/** The report of a month (YYYY-MM). `now` decides "today" for occupancy and unpaid bills. */
export async function ownerReport(month: string, role: 'owner' | 'manager', now: Date): Promise<OwnerReport> {
  const sql = getDb();

  // commit 26c: test rooms (T01) are not counted — the dorm has its 20 real rooms
  const [{ total }] = await sql(`SELECT COUNT(*) AS total FROM rooms WHERE ${notTestRoomSql('room_number')}`, []);
  const [{ occupied }] = await sql(`SELECT COUNT(*) AS occupied FROM rooms WHERE status = 'Occupied' AND ${notTestRoomSql('room_number')}`, []);
  const totalRooms = Number(total || 0);
  const occupiedRooms = Number(occupied || 0);

  // Same formula as the dashboard (lib/payments unpaidBillsToday): amount + late fee to today − payments, never below 0
  const unpaid = await unpaidBillsToday(sql, now, { excludeTestRooms: true });
  const ledger = await buildMonthlyLedger(sql, month);

  const report: OwnerReport = {
    month,
    generatedAt: now.toISOString(),
    role,
    money: null,
    occupancy: { occupied: occupiedRooms, total: totalRooms, rate: totalRooms > 0 ? Math.round((occupiedRooms / totalRooms) * 1000) / 10 : 0 },
    unpaid,
    ledger,
  };
  if (role !== 'owner') return report;

  const [first, last] = monthRange(month);
  const split = await incomeSplit(sql, first, last);
  const expenseRows = await sql(`
    SELECT a.category, SUM(a.amount) AS amount FROM accounting_transactions a
    WHERE a.dorm_id = ? AND a.type = 'Expense' AND a.transaction_date BETWEEN ? AND ? AND NOT ${testRoomAccountSql('a')}
    GROUP BY a.category ORDER BY SUM(a.amount) DESC
  `, [DORM_ID, first, last]);
  const months = lastMonths(month);
  const [seriesFirst] = monthRange(months[0]);
  const seriesRows = await sql(`
    SELECT DATE_FORMAT(a.transaction_date, '%Y-%m') AS month,
           SUM(CASE WHEN a.type = 'Income' THEN a.amount ELSE 0 END) AS income,
           SUM(CASE WHEN a.type = 'Expense' THEN a.amount ELSE 0 END) AS expense
    FROM accounting_transactions a
    WHERE a.dorm_id = ? AND a.transaction_date BETWEEN ? AND ? AND NOT ${testRoomAccountSql('a')}
    GROUP BY DATE_FORMAT(a.transaction_date, '%Y-%m')
  `, [DORM_ID, seriesFirst, last]);
  const [held] = await sql(`SELECT COALESCE(SUM(a.amount), 0) AS held FROM accounting_transactions a
    WHERE a.dorm_id = ? AND a.type = 'Liability' AND NOT ${testRoomAccountSql('a')}`, [DORM_ID]);

  const incomeTotal = INCOME_GROUPS.reduce((s, g) => s + split[g], 0);
  const expense = (expenseRows as any[]).map((r) => ({ category: String(r.category), label: EXPENSE_LABELS[r.category] || String(r.category), amount: baht(toSatang(r.amount)) }));
  const expenseTotal = (expenseRows as any[]).reduce((s, r) => s + toSatang(r.amount), 0);
  const byMonth = new Map((seriesRows as any[]).map((r) => [String(r.month), r]));
  report.money = {
    income: INCOME_GROUPS.map((g) => ({ group: g, label: INCOME_GROUP_LABELS[g], amount: baht(split[g]) })),
    incomeTotal: baht(incomeTotal),
    expense,
    expenseTotal: baht(expenseTotal),
    profit: baht(incomeTotal - expenseTotal),
    depositsHeld: baht(toSatang(held?.held)),
    legacyDeposits: await legacyDeposits(sql),
    months: months.map((m) => ({ month: m, income: baht(toSatang(byMonth.get(m)?.income)), expense: baht(toSatang(byMonth.get(m)?.expense)) })),
  };
  return report;
}

const thaiMonth = (month: string) => {
  const [y, m] = month.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, 15)).toLocaleDateString('th-TH', { month: 'long', year: 'numeric', timeZone: 'UTC' });
};

/** CSV of the report: UTF-8 with BOM (Thai text opens correctly in Excel), CRLF lines, plain numbers. */
export function reportCsv(r: OwnerReport): string {
  const cell = (v: unknown) => {
    const s = String(v ?? '');
    return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const num = (n: number) => n.toFixed(2);
  const rows: unknown[][] = [
    [`บัญชี${r.ledger.dormName}`],
    [`เดือน${thaiMonth(r.month)}`],
    ['สร้างเมื่อ', new Date(r.generatedAt).toLocaleString('th-TH', { timeZone: 'Asia/Bangkok' })],
    [],
    [
      'ห้อง',
      `ค่าไฟ (หน่วยละ ${r.ledger.electricityRate} บาท)`, '', '', '', '',
      `ค่าน้ำ (คนละ ${r.ledger.waterRate} บาท)`, '',
      'ค่าห้องพัก',
      'ค้างเดือนก่อน/ค่าปรับ',
      `ค่าส่วนกลาง (${r.ledger.commonFeeRate} บาท)`,
      'รวม',
      'จ่ายแล้ว',
      'หมายเหตุ',
    ],
    [
      '',
      'เลขครั้งก่อน', 'เลขครั้งนี้', 'จำนวนหน่วยที่ใช้ไป', 'หน่วยละ', 'เป็นเงิน',
      'จำนวน(คน)', 'เป็นเงิน',
      '', '', '', '', '', '',
    ],
  ];
  for (const row of r.ledger.rows) {
    rows.push([
      row.roomNumber,
      row.prevReading ?? '',
      row.currReading ?? '',
      row.unitsUsed,
      row.electricRate,
      num(row.electricAmount),
      row.occupants || '',
      num(row.waterAmount),
      num(row.roomAmount),
      row.prevOverdue > 0 ? num(row.prevOverdue) : '',
      num(row.commonFee),
      num(row.totalAmount),
      row.paidAmount > 0 ? num(row.paidAmount) : '',
      row.note,
    ]);
  }
  const s = r.ledger.summary;
  rows.push([
    `รวมสรุปยอด (${r.ledger.rows.length} ห้อง)`,
    '', '',
    s.totalUnitsUsed,
    '',
    num(s.totalElectricAmount),
    s.totalOccupants,
    num(s.totalWaterAmount),
    num(s.totalRoomAmount),
    num(s.totalPrevOverdue),
    num(s.totalCommonFee),
    num(s.totalBilled),
    num(s.totalPaid),
    `ค้างชำระ ${num(s.totalOutstanding)}`,
  ]);
  rows.push([]);
  if (r.money) {
    rows.push(['รายรับแยกประเภท', 'บาท']);
    for (const i of r.money.income) rows.push([i.label, num(i.amount)]);
    rows.push(['รวมรายรับ', num(r.money.incomeTotal)], [INCOME_SPLIT_NOTE], []);
    rows.push(['รายจ่าย', 'บาท']);
    for (const e of r.money.expense) rows.push([e.label, num(e.amount)]);
    rows.push(['รวมรายจ่าย', num(r.money.expenseTotal)], ['กำไรสุทธิ', num(r.money.profit)], []);
    rows.push(['เงินประกันที่ถืออยู่ (ณ วันนี้)', num(r.money.depositsHeld)]);
    const legacyNote = legacyDepositNote(r.money.legacyDeposits);
    if (legacyNote) rows.push(['หมายเหตุ', legacyNote]); // a note only: not part of any accounting figure
    rows.push([]);
    rows.push(['รายรับ/รายจ่าย 6 เดือน', 'รายรับ', 'รายจ่าย']);
    for (const m of r.money.months) rows.push([thaiMonth(m.month), num(m.income), num(m.expense)]);
    rows.push([]);
  }
  rows.push([TODAY_NOTE]);
  rows.push(['อัตราการเข้าพัก', `${r.occupancy.occupied}/${r.occupancy.total}`, `${r.occupancy.rate}%`], []);
  rows.push(['บิลค้างชำระ', `${r.unpaid.count} บิล`, num(r.unpaid.total)], [UNPAID_NOTE]);
  rows.push(['ห้อง', 'รายการ', 'รอบบิล', 'ครบกำหนด', 'ยอดบิล', 'ค่าปรับถึงวันนี้', 'ชำระแล้ว', 'ค้างชำระ (บาท)']);
  for (const b of r.unpaid.bills) rows.push([b.room_number, b.title, b.billing_cycle || '', b.due_date || '', num(b.amount), num(b.late_fee), num(b.paid), num(b.outstanding)]);
  return '﻿' + rows.map((row) => row.map(cell).join(',')).join('\r\n') + '\r\n';
}

import { NextResponse } from 'next/server';
import { getDb } from '@/lib/db';
import { auth } from '@/auth';
import { requireRole } from '@/lib/authz';
import { testRoomAccountSql } from '@/lib/test-rooms';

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

function categoryLabelTh(cat: unknown): string {
  const raw = String(cat || '').trim();
  if (!raw) return '-';
  return CATEGORY_TH[raw.toLowerCase()] || raw;
}

export async function GET(req: Request) {
  try {
    const session = await auth();
    if (!session || !session.user) {
      return NextResponse.json({ success: false, message: 'Unauthorized' }, { status: 401 });
    }
    const guard = await requireRole(['owner']);
    if ('response' in guard) return guard.response;

    const { searchParams } = new URL(req.url);
    const dormId = parseInt(searchParams.get('dormId') || (session.user as any)?.dormId || '1', 10);
    const sql = getDb();
    
    // The list shows the latest 100 rows; totals below are summed over every row.
    // Commit 26c: rows of a test room (T01) stay in the list (real money is never hidden) with is_test_room → "ทดสอบ"
    // badge, and are left out of the totals.
    const isTest = testRoomAccountSql('a');
    const rows = await sql(`
      SELECT a.*, ${isTest} AS is_test_room FROM accounting_transactions a
      WHERE a.dorm_id = ?
      ORDER BY a.transaction_date DESC, a.created_at DESC
      LIMIT 1000
    `, [dormId]);
    // Before deposits were recorded as a liability, they were booked as Income/Deposit and refunds as Expense
    const transactions = rows.map((t: any) => ({
      ...t,
      is_test_room: Boolean(Number(t.is_test_room)),
      legacy: (t.type === 'Income' && t.category === 'Deposit') || (t.type === 'Expense' && t.category === 'Deposit Refund'),
      category_label: categoryLabelTh(t.category),
    }));

    // Monthly summary
    const monthlySummary = await sql(`
      SELECT
        YEAR(a.transaction_date) as year,
        MONTH(a.transaction_date) as month,
        SUM(CASE WHEN a.type = 'Income' THEN a.amount ELSE 0 END) as income,
        SUM(CASE WHEN a.type = 'Income' AND a.category = 'deposit_reclass' THEN a.amount ELSE 0 END) as deposit_reclass,
        SUM(CASE WHEN a.type = 'Expense' THEN a.amount ELSE 0 END) as expense
      FROM accounting_transactions a
      WHERE a.dorm_id = ? AND NOT ${isTest}
      GROUP BY YEAR(a.transaction_date), MONTH(a.transaction_date)
      ORDER BY year DESC, month DESC
      LIMIT 12
    `, [dormId]);

    // Income and profit never include deposits (Liability); deposits held = sum of Liability rows only.
    // deposit_reclass rows are included in income: an old deposit once booked as Income is taken back out (negative) when
    // it is moved to Liability at move-out (lib/moveOut.ts), so after the refund it adds nothing to income. Shown as its own line.
    const [sums] = await sql(`
      SELECT
        COALESCE(SUM(CASE WHEN a.type = 'Income' THEN a.amount ELSE 0 END), 0) as income,
        COALESCE(SUM(CASE WHEN a.type = 'Income' AND a.category = 'deposit_reclass' THEN a.amount ELSE 0 END), 0) as deposit_reclass,
        COALESCE(SUM(CASE WHEN a.type = 'Expense' THEN a.amount ELSE 0 END), 0) as expense,
        COALESCE(SUM(CASE WHEN a.type = 'Liability' THEN a.amount ELSE 0 END), 0) as liability
      FROM accounting_transactions a
      WHERE a.dorm_id = ? AND NOT ${isTest}
    `, [dormId]);
    const round2 = (n: number) => Math.round(n * 100) / 100;
    const totalIncome = round2(Number(sums?.income || 0));
    const totalExpense = round2(Number(sums?.expense || 0));

    return NextResponse.json({
      success: true,
      transactions,
      monthlySummary,
      totals: {
        income: totalIncome,
        expense: totalExpense,
        profit: round2(totalIncome - totalExpense),
        depositsHeld: round2(Number(sums?.liability || 0)),
        // Part of income: old deposits moved back out of income ("ปรับปรุงเงินประกันแบบเดิม")
        depositReclass: round2(Number(sums?.deposit_reclass || 0)),
      },
    });
  } catch (err: any) {
    console.error('[Accounting API Error]', err);
    return NextResponse.json({ success: false, message: err.message }, { status: 500 });
  }
}

export async function POST(req: Request) {
  try {
    const session = await auth();
    if (!session || !session.user) {
      return NextResponse.json({ success: false, message: 'Unauthorized' }, { status: 401 });
    }
    const guard = await requireRole(['owner']);
    if ('response' in guard) return guard.response;

    const body = await req.json();
    const { type, category, amount, description, dorm_id } = body;
    const txDate = body.transaction_date || body.date || new Date().toISOString().slice(0, 10);

    if (!type || !category || amount === undefined) {
      return NextResponse.json({ success: false, message: 'Missing fields' }, { status: 400 });
    }
    // Manual entries are income or expense only; deposits are recorded by the payment and move-out flows
    if (type !== 'Income' && type !== 'Expense') {
      return NextResponse.json({ success: false, message: 'ประเภทรายการต้องเป็นรายรับหรือรายจ่าย' }, { status: 400 });
    }
    if (!Number.isFinite(Number(amount))) {
      return NextResponse.json({ success: false, message: 'จำนวนเงินไม่ถูกต้อง' }, { status: 400 });
    }
    // commit 24b: a negative expense would raise the profit, a negative income hide revenue
    if (Number(amount) < 0) {
      return NextResponse.json({ success: false, message: 'จำนวนเงินห้ามติดลบ' }, { status: 400 });
    }

    const dormId = parseInt(dorm_id || (session.user as any)?.dormId || '1', 10);
    const sql = getDb();
    const result = await sql`
      INSERT INTO accounting_transactions (dorm_id, type, category, amount, description, transaction_date)
      VALUES (${dormId}, ${type}, ${category}, ${amount}, ${description || null}, ${txDate})
    `;

    return NextResponse.json({ success: true, data: { id: (result as any).insertId } });
  } catch (err: any) {
    console.error('[Accounting POST Error]', err);
    return NextResponse.json({ success: false, message: err.message }, { status: 500 });
  }
}

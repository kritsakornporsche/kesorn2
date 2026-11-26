import { getDb } from '@/lib/db';
import { bangkokDate } from '@/lib/billing';
import { depositPortion } from '@/lib/payments';

export interface ReconcileResult {
  checkedCount: number;
  syncedCount: number;
  details: {
    billId: number;
    roomNumber: string;
    totalAmount: number;
    depositPart: number;
    incomePart: number;
  }[];
}

/**
 * Reconciles paid bills (both monthly bills and move-in/first bills) with accounting_transactions.
 * Ensures every paid bill has its matching Income and/or Liability rows in accounting_transactions.
 */
export async function reconcileBillsAndAccounting(dormId = 1): Promise<ReconcileResult> {
  const sql = getDb();

  // Find all Paid bills and their payments that do not yet have corresponding entries in accounting_transactions
  const rows = await sql(`
    SELECT 
      b.id as bill_id,
      b.room_number,
      b.title,
      b.billing_cycle,
      b.amount,
      b.room_amount,
      b.electric_amount,
      b.water_amount,
      b.common_fee,
      b.bill_type,
      b.is_first_bill,
      COALESCE(b.dorm_id, ?) as dorm_id,
      bp.id as payment_id,
      bp.amount as payment_amount,
      bp.paid_at,
      bp.method
    FROM bills b
    JOIN bill_payments bp ON bp.bill_id = b.id AND bp.voided_at IS NULL
    LEFT JOIN accounting_transactions a ON a.reference_type = 'bill_payment' AND a.reference_id = bp.id
    WHERE LOWER(b.status) = 'paid' AND a.id IS NULL
    ORDER BY bp.paid_at ASC, bp.id ASC
  `, [dormId]);

  const details: ReconcileResult['details'] = [];
  let syncedCount = 0;

  for (const item of rows) {
    const billAmount = Number(item.payment_amount ?? item.amount ?? 0);
    const paidAtDate = item.paid_at ? new Date(item.paid_at) : new Date();
    const txDate = bangkokDate(paidAtDate);

    // Calculate deposit portion vs income portion
    const depPart = Math.round(depositPortion(item) * 100) / 100;
    const depositAmount = Math.min(billAmount, depPart);
    const incomeAmount = Math.round((billAmount - depositAmount) * 100) / 100;

    const baseDesc = `ชำระบิลห้อง ${item.room_number || '-'} (${item.title || item.billing_cycle || 'ค่าเช่าและบริการ'}) [${item.method || 'transfer'}]`;

    // 1. If there is a deposit portion, record as Liability (Deposit)
    if (depositAmount > 0) {
      await sql(`
        INSERT INTO accounting_transactions 
          (dorm_id, type, category, amount, description, reference_id, reference_type, transaction_date, created_at)
        VALUES (?, 'Liability', 'Deposit', ?, ?, ?, 'bill_payment', ?, ?)
      `, [
        item.dorm_id,
        depositAmount,
        `${baseDesc} (เงินประกัน)`,
        item.payment_id,
        txDate,
        paidAtDate
      ]);
    }

    // 2. If there is an income portion, record as Income (Rent/Service)
    if (incomeAmount > 0) {
      const category = (item.bill_type === 'service' ? 'Service' : 'Rent');
      await sql(`
        INSERT INTO accounting_transactions 
          (dorm_id, type, category, amount, description, reference_id, reference_type, transaction_date, created_at)
        VALUES (?, 'Income', ?, ?, ?, ?, 'bill_payment', ?, ?)
      `, [
        item.dorm_id,
        category,
        incomeAmount,
        depositAmount > 0 ? `${baseDesc} (ค่าเช่า/บริการ)` : baseDesc,
        item.payment_id,
        txDate,
        paidAtDate
      ]);
    }

    syncedCount++;
    details.push({
      billId: item.bill_id,
      roomNumber: item.room_number,
      totalAmount: billAmount,
      depositPart: depositAmount,
      incomePart: incomeAmount,
    });
  }

  return {
    checkedCount: rows.length,
    syncedCount,
    details,
  };
}

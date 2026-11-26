#!/usr/bin/env node
/**
 * Sync bill payments into accounting_transactions:
 * Finds all bill_payments for Paid bills that are not yet recorded in accounting_transactions
 * and inserts them as type: 'Income', category: 'Rent'.
 */

const mysql = require('mysql2/promise');
const path = require('path');

require('dotenv').config({ path: path.join(__dirname, '..', '.env.local') });
if (!process.env.DATABASE_URL) {
  require('dotenv').config({ path: path.join(__dirname, '..', '.env') });
}

async function main() {
  const uri = process.env.DATABASE_URL;
  if (!uri) throw new Error('DATABASE_URL is not set');
  console.log('⚡ Connecting to database to sync bills with accounting...');
  const db = await mysql.createConnection({ uri, timezone: '+07:00' });

  try {
    await db.beginTransaction();

    const [unlinked] = await db.query(`
      SELECT 
        bp.id as payment_id, 
        bp.bill_id, 
        bp.amount, 
        bp.paid_at, 
        b.room_number, 
        b.billing_cycle, 
        COALESCE(b.dorm_id, 1) as dorm_id,
        b.room_amount, 
        b.electric_amount, 
        b.water_amount, 
        b.common_fee
      FROM bill_payments bp
      JOIN bills b ON b.id = bp.bill_id
      LEFT JOIN accounting_transactions a ON a.reference_type = 'bill_payment' AND a.reference_id = bp.id
      WHERE a.id IS NULL AND b.status = 'Paid'
      ORDER BY bp.paid_at ASC, bp.id ASC
    `);

    console.log(`🔍 Found ${unlinked.length} unlinked bill payments to sync.`);

    let insertedCount = 0;
    for (const item of unlinked) {
      const txDate = item.paid_at ? new Date(item.paid_at).toISOString().slice(0, 10) : new Date().toISOString().slice(0, 10);
      const createdAt = item.paid_at ? new Date(item.paid_at).toISOString().slice(0, 19).replace('T', ' ') : new Date().toISOString().slice(0, 19).replace('T', ' ');
      
      const desc = `ชำระบิลห้อง ${item.room_number} รอบ ${item.billing_cycle || '-'} (ค่าห้อง ฿${item.room_amount || 0} + ไฟ ฿${item.electric_amount || 0} + น้ำ ฿${item.water_amount || 0} + ส่วนกลาง ฿${item.common_fee || 0})`;

      await db.query(`
        INSERT INTO accounting_transactions 
          (dorm_id, type, category, amount, description, reference_id, reference_type, transaction_date, created_at)
        VALUES (?, 'Income', 'Rent', ?, ?, ?, 'bill_payment', ?, ?)
      `, [
        item.dorm_id,
        item.amount,
        desc,
        item.payment_id,
        txDate,
        createdAt
      ]);

      insertedCount++;
    }

    await db.commit();
    console.log(`🎉 [SUCCESS] Successfully synced ${insertedCount} bill payments into accounting_transactions!`);
  } catch (err) {
    await db.rollback();
    console.error('❌ [ERROR] Rollback triggered:', err);
    throw err;
  } finally {
    await db.end();
  }
}

main().catch(err => {
  console.error(err);
  process.exit(1);
});

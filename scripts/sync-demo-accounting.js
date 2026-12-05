#!/usr/bin/env node
/**
 * Sync accounting_transactions cleanly with the 20 Demo Rooms (1-20)
 * so /owner/rooms, /owner/accounting, and /owner/reports all match 100%.
 */
const mysql = require('mysql2/promise');
const path = require('path');

require('dotenv').config({ path: path.join(__dirname, '..', '.env.local') });
if (!process.env.DATABASE_URL) {
  require('dotenv').config({ path: path.join(__dirname, '..', '.env') });
}

async function main() {
  const db = await mysql.createConnection({ uri: process.env.DATABASE_URL, timezone: '+07:00' });
  try {
    const [dorms] = await db.query('SELECT id FROM dormitory_profile LIMIT 1');
    const dormId = dorms[0]?.id || 1;

    await db.query('DELETE FROM accounting_transactions');

    const [activeContracts] = await db.query(
      `SELECT c.id, r.room_number, r.price, COALESCE(c.deposit_amount, 3000) AS dep
       FROM contracts c
       JOIN rooms r ON r.id = c.room_id
       WHERE c.status = 'Active'
       ORDER BY CAST(r.room_number AS UNSIGNED)`
    );

    const unpaidRooms = new Set(['7', '8', '9', '18']);

    for (const ct of activeContracts) {
      // Liability: Security Deposit
      await db.query(
        `INSERT INTO accounting_transactions
         (dorm_id, type, category, amount, description, transaction_date, reference_type, reference_id)
         VALUES (?, 'Liability', 'Deposit', ?, ?, DATE_SUB(CURDATE(), INTERVAL 15 DAY), 'contract', ?)`,
        [dormId, Number(ct.dep), `เงินประกันสัญญา ห้อง ${ct.room_number}`, ct.id]
      );

      // Income: Monthly Rent + Utilities for rooms that are paid this cycle
      if (!unpaidRooms.has(String(ct.room_number))) {
        await db.query(
          `INSERT INTO accounting_transactions
           (dorm_id, type, category, amount, description, transaction_date, reference_type, reference_id)
           VALUES (?, 'Income', 'Rent', ?, ?, CURDATE(), 'contract', ?)`,
          [dormId, Number(ct.price) + 650, `ค่าเช่าและสาธารณูปโภค ห้อง ${ct.room_number}`, ct.id]
        );
      }
    }

    // Operating Expenses for current month
    const expenses = [
      ['Electricity', 'ค่าไฟฟ้าการไฟฟ้าส่วนภูมิภาคประจำเดือน', 6420],
      ['Water', 'ค่าน้ำประปาส่วนภูมิภาคประจำเดือน', 1850],
      ['Internet', 'ค่าอินเทอร์เน็ตไฟเบอร์หอพัก', 1290],
      ['Cleaning', 'ค่าดูแลความสะอาดพื้นที่ส่วนกลาง', 3500],
    ];
    for (const [cat, desc, amt] of expenses) {
      await db.query(
        `INSERT INTO accounting_transactions
         (dorm_id, type, category, amount, description, transaction_date)
         VALUES (?, 'Expense', ?, ?, ?, CURDATE())`,
        [dormId, cat, amt, desc]
      );
    }

    const [summary] = await db.query(
      'SELECT type, COUNT(*) AS cnt, SUM(amount) AS total FROM accounting_transactions GROUP BY type'
    );
    console.log('✅ Synced Accounting & Reports with Rooms 1–20:', summary);
  } finally {
    await db.end();
  }
}

main().catch((err) => {
  console.error('❌ Sync error:', err.code || '', err.sqlMessage || err.message);
  process.exit(1);
});

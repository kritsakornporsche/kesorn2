#!/usr/bin/env node
/**
 * Seed 1 Year (12 Cycles: 2025-11 to 2026-10) for 10 Real Rooms (101 - 110)
 * Excludes test rooms (T01, 1).
 *
 * Populates:
 * 1. Rooms 101 - 110 check & update (rent 3,200 - 3,800, deposit 3,000)
 * 2. 10 Tenants & Active Contracts for 1 year (2025-11-01 to 2026-10-31)
 * 3. Initial Deposits into accounting_transactions (type: 'Liability', category: 'Deposit', amount: 3,000)
 * 4. Monthly meter_readings for 12 cycles with realistic seasonal curve (summer peak)
 * 5. 120 Monthly bills (10 rooms x 12 months) + bill_payments
 * 6. Income recorded into accounting_transactions (type: 'Income', category: 'Rent', amount: payment)
 * 7. Monthly dormitory expenses (PEA electricity, municipal water, maid, internet, repairs) into accounting_transactions (type: 'Expense')
 */

const mysql = require('mysql2/promise');
const bcrypt = require('bcryptjs');
const path = require('path');

require('dotenv').config({ path: path.join(__dirname, '..', '.env.local') });
if (!process.env.DATABASE_URL) {
  require('dotenv').config({ path: path.join(__dirname, '..', '.env') });
}

const PASSWORD_HASH = bcrypt.hashSync('password123', 10);

const ROOMS = [
  { num: '101', floor: 1, type: 'Standard', rent: 3200, dep: 3000, tenant: { name: 'นายสมชาย สายเสมอ', email: 'tenant101@kesorn.com', phone: '081-111-0101' }, startKwh: 1420 },
  { num: '102', floor: 1, type: 'Standard', rent: 3200, dep: 3000, tenant: { name: 'นางสาวกานดา สดใส', email: 'tenant102@kesorn.com', phone: '081-111-0102' }, startKwh: 2150 },
  { num: '103', floor: 1, type: 'Standard', rent: 3200, dep: 3000, tenant: { name: 'นายธนากร มั่งมี', email: 'tenant103@kesorn.com', phone: '081-111-0103' }, startKwh: 3820 },
  { num: '104', floor: 1, type: 'Standard', rent: 3200, dep: 3000, tenant: { name: 'นายพิเชษฐ์ ลืมจ่าย', email: 'tenant104@kesorn.com', phone: '081-111-0104' }, startKwh: 1780 },
  { num: '105', floor: 1, type: 'Deluxe', rent: 3800, dep: 3000, tenant: { name: 'นายณัฐพล คนขยัน', email: 'tenant105@kesorn.com', phone: '081-111-0105' }, startKwh: 3120 },
  { num: '106', floor: 1, type: 'Deluxe', rent: 3800, dep: 3000, tenant: { name: 'นางสาวพิมพา พรทิพย์', email: 'tenant106@kesorn.com', phone: '081-111-0106' }, startKwh: 2450 },
  { num: '107', floor: 1, type: 'Deluxe', rent: 3800, dep: 3000, tenant: { name: 'นายวีรชัย ชอบสงสัย', email: 'tenant107@kesorn.com', phone: '081-111-0107' }, startKwh: 4210 },
  { num: '108', floor: 1, type: 'Deluxe', rent: 3800, dep: 3000, tenant: { name: 'นางสาวลลิตา รักษ์ดี', email: 'tenant108@kesorn.com', phone: '081-111-0108' }, startKwh: 3890 },
  { num: '109', floor: 1, type: 'Standard', rent: 3200, dep: 3000, tenant: { name: 'นายประเสริฐ เจริญพร', email: 'tenant109@kesorn.com', phone: '081-111-0109' }, startKwh: 2650 },
  { num: '110', floor: 1, type: 'Standard', rent: 3200, dep: 3000, tenant: { name: 'นางสาวสิริพร สุขเกษม', email: 'tenant110@kesorn.com', phone: '081-111-0110' }, startKwh: 1980 },
];

const CYCLES = [
  '2025-11', '2025-12', '2026-01', '2026-02', '2026-03', '2026-04',
  '2026-05', '2026-06', '2026-07', '2026-08', '2026-09', '2026-10'
];

// Seasonal electricity multiplier: summer (Mar-May) is highest, winter (Nov-Jan) is lowest
function getMonthlyUnits(baseKwh, cycleIndex) {
  const multipliers = [0.85, 0.80, 0.82, 0.95, 1.45, 1.60, 1.25, 1.15, 1.10, 1.05, 1.00, 1.02];
  const mult = multipliers[cycleIndex] || 1.0;
  return Math.round((baseKwh || 150) * mult);
}

async function main() {
  const uri = process.env.DATABASE_URL;
  if (!uri) throw new Error('DATABASE_URL is not set');
  console.log('⚡ Connecting to database for 1-Year 10-Rooms Seeding...');
  const db = await mysql.createConnection({ uri, timezone: '+07:00' });

  try {
    await db.beginTransaction();

    const [dorms] = await db.query('SELECT id FROM dormitory_profile LIMIT 1');
    const dormId = dorms.length > 0 ? dorms[0].id : 1;
    console.log(`📦 Using Dormitory ID: ${dormId}`);

    // 0. Clean up previous seed transactions for 101-110 to ensure idempotency
    console.log('🧹 Cleaning previous seed data for rooms 101-110 in accounting...');
    await db.query(`
      DELETE FROM accounting_transactions 
      WHERE dorm_id = ? AND (
        (description LIKE '%ห้อง 101%' OR description LIKE '%ห้อง 102%' OR description LIKE '%ห้อง 103%' OR
         description LIKE '%ห้อง 104%' OR description LIKE '%ห้อง 105%' OR description LIKE '%ห้อง 106%' OR
         description LIKE '%ห้อง 107%' OR description LIKE '%ห้อง 108%' OR description LIKE '%ห้อง 109%' OR
         description LIKE '%ห้อง 110%')
        OR category IN ('Electricity', 'Water', 'Cleaning', 'Internet', 'Maintenance')
      )
    `, [dormId]);

    // 1. Process each of the 10 rooms
    for (const r of ROOMS) {
      console.log(`\n➡️ Processing Room ${r.num}...`);

      // 1.1 Upsert Room
      const [existingRooms] = await db.query('SELECT id FROM rooms WHERE room_number = ?', [r.num]);
      let roomId;
      if (existingRooms.length > 0) {
        roomId = existingRooms[0].id;
        await db.query(
          'UPDATE rooms SET floor = ?, room_type = ?, price = ?, deposit_amount = ?, status = ?, water_rate = 18.00, common_fee = 150.00 WHERE id = ?',
          [r.floor, r.type, r.rent, r.dep, 'Occupied', roomId]
        );
      } else {
        const [res] = await db.query(
          'INSERT INTO rooms (dorm_id, room_number, floor, room_type, price, deposit_amount, status, water_rate, common_fee, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, 18.00, 150.00, NOW())',
          [dormId, r.num, r.floor, r.type, r.rent, r.dep, 'Occupied']
        );
        roomId = res.insertId;
      }

      // 1.2 Upsert User Account
      const [existingUsers] = await db.query('SELECT id FROM users WHERE email = ?', [r.tenant.email]);
      let userId;
      if (existingUsers.length > 0) {
        userId = existingUsers[0].id;
        await db.query('UPDATE users SET name = ?, phone = ?, role = ? WHERE id = ?', [r.tenant.name, r.tenant.phone, 'tenant', userId]);
      } else {
        const [uRes] = await db.query(
          'INSERT INTO users (email, password, name, phone, role, primary_role, is_active, created_at) VALUES (?, ?, ?, ?, ?, ?, 1, NOW())',
          [r.tenant.email, PASSWORD_HASH, r.tenant.name, r.tenant.phone, 'tenant', 'tenant']
        );
        userId = uRes.insertId;
      }

      // 1.3 Upsert Tenant Record
      const [existingTenants] = await db.query('SELECT id FROM tenants WHERE email = ?', [r.tenant.email]);
      let tenantId;
      if (existingTenants.length > 0) {
        tenantId = existingTenants[0].id;
        await db.query(
          'UPDATE tenants SET name = ?, phone = ?, room_id = ?, status = ?, user_id = ?, move_in_date = ? WHERE id = ?',
          [r.tenant.name, r.tenant.phone, roomId, 'active', userId, '2025-11-01', tenantId]
        );
      } else {
        const [tRes] = await db.query(
          'INSERT INTO tenants (user_id, dorm_id, room_id, name, email, phone, status, move_in_date, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, NOW())',
          [userId, dormId, roomId, r.tenant.name, r.tenant.email, r.tenant.phone, 'active', '2025-11-01']
        );
        tenantId = tRes.insertId;
      }

      // 1.4 Upsert Contract
      const [existingContracts] = await db.query('SELECT id FROM contracts WHERE room_id = ? AND tenant_id = ?', [roomId, tenantId]);
      let contractId;
      if (existingContracts.length > 0) {
        contractId = existingContracts[0].id;
        await db.query(
          "UPDATE contracts SET status = 'Active', start_date = '2025-11-01 00:00:00', end_date = '2026-10-31 23:59:59', deposit_amount = ?, occupants = 1 WHERE id = ?",
          [r.dep, contractId]
        );
      } else {
        const [cRes] = await db.query(
          "INSERT INTO contracts (tenant_id, room_id, start_date, end_date, deposit_amount, status, occupants, deposit_outside_system, created_at) VALUES (?, ?, '2025-11-01 00:00:00', '2026-10-31 23:59:59', ?, 'Active', 1, 0, NOW())",
          [tenantId, roomId, r.dep]
        );
        contractId = cRes.insertId;
      }

      // 1.5 Record Deposit Liability in accounting_transactions
      await db.query(
        `INSERT INTO accounting_transactions 
         (dorm_id, type, category, amount, description, reference_id, reference_type, transaction_date, created_at)
         VALUES (?, 'Liability', 'Deposit', ?, ?, ?, 'contract', '2025-11-01', '2025-11-01 10:00:00')`,
        [dormId, r.dep, `เงินประกันสัญญาเช่า ห้อง ${r.num} (${r.tenant.name})`, contractId]
      );

      // 1.6 Generate 12 Months of Meter Readings, Bills & Payments
      let currentKwh = r.startKwh;

      for (let i = 0; i < CYCLES.length; i++) {
        const cycle = CYCLES[i];
        const units = getMonthlyUnits(140 + (parseInt(r.num, 10) % 5) * 20, i);
        const prevKwh = currentKwh;
        currentKwh = Math.round((currentKwh + units) * 10) / 10;

        const recDate = `${cycle}-25 10:00:00`;
        const dueDate = `${cycle}-05`;

        // 1.6.1 Meter Readings
        await db.query('DELETE FROM meter_readings WHERE room_id = ? AND billing_cycle = ?', [roomId, cycle]);
        await db.query(
          "INSERT INTO meter_readings (dorm_id, room_id, type, previous_reading, current_reading, units_used, billing_cycle, kind, event, recorded_at, created_at) VALUES (?, ?, 'electric', ?, ?, ?, ?, 'cycle', 'normal', ?, ?)",
          [dormId, roomId, prevKwh, currentKwh, units, cycle, recDate, recDate]
        );

        // 1.6.2 Bill amounts
        const electricAmount = Math.round(units * 7.0 * 100) / 100;
        const waterAmount = 150.0;
        const commonFee = 150.0;
        const roomAmount = r.rent;
        const totalAmount = roomAmount + electricAmount + waterAmount + commonFee;

        // 90% paid on time, 10% overdue/late penalty for realism
        let billStatus = 'Paid';
        let penaltyAmount = 0;
        let daysOverdue = 0;
        const isOverdueScenario = (r.num === '104' && cycle === '2026-10');

        if (isOverdueScenario) {
          billStatus = 'Overdue';
          penaltyAmount = 300.0;
          daysOverdue = 17;
        }

        await db.query('DELETE FROM bills WHERE room_number = ? AND billing_cycle = ?', [r.num, cycle]);
        const [bRes] = await db.query(
          `INSERT INTO bills (
            tenant_id, dorm_id, room_number, title, amount, room_amount, 
            electric_units, electric_amount, water_amount, common_fee,
            penalty_amount, days_overdue, billing_cycle, due_date, status, created_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [
            tenantId, dormId, r.num, `บิลค่าเช่าและน้ำไฟ รอบ ${cycle}`,
            totalAmount + penaltyAmount, roomAmount,
            units, electricAmount, waterAmount, commonFee,
            penaltyAmount, daysOverdue, cycle, dueDate, billStatus, recDate
          ]
        );
        const billId = bRes.insertId;

        // 1.6.3 Bill Payments & Accounting Income
        if (billStatus === 'Paid') {
          await db.query('DELETE FROM bill_payments WHERE bill_id = ?', [billId]);
          const paidAt = `${cycle}-28 14:30:00`;
          const [pRes] = await db.query(
            "INSERT INTO bill_payments (bill_id, amount, method, paid_at, note, created_at) VALUES (?, ?, 'transfer', ?, 'ชำระผ่าน PromptPay QR อัตโนมัติ', ?)",
            [billId, totalAmount, paidAt, paidAt]
          );
          const paymentId = pRes.insertId;

          // Record Income in accounting_transactions
          await db.query(
            `INSERT INTO accounting_transactions
             (dorm_id, type, category, amount, description, reference_id, reference_type, transaction_date, created_at)
             VALUES (?, 'Income', 'Rent', ?, ?, ?, 'bill_payment', ?, ?)`,
            [
              dormId, totalAmount,
              `ชำระบิลห้อง ${r.num} รอบ ${cycle} (ค่าห้อง ฿${roomAmount} + ไฟ ฿${electricAmount} + น้ำ ฿${waterAmount} + ส่วนกลาง ฿${commonFee})`,
              paymentId, `${cycle}-28`, paidAt
            ]
          );
        }
      }
    }

    // 2. Generate Monthly Dormitory Expenses (12 Cycles)
    console.log('\n🏛️ Generating Monthly Dormitory Operating Expenses (PEA Electricity, Water, Cleaning, Internet, Maintenance)...');
    for (let i = 0; i < CYCLES.length; i++) {
      const cycle = CYCLES[i];
      const isSummer = ['2026-03', '2026-04', '2026-05'].includes(cycle);
      const isWinter = ['2025-11', '2025-12', '2026-01'].includes(cycle);

      // 2.1 PEA Electricity Bill (Higher in summer due to AC)
      const peaElectricAmount = isSummer ? 16800.00 : isWinter ? 11200.00 : 13500.00;
      await db.query(
        `INSERT INTO accounting_transactions 
         (dorm_id, type, category, amount, description, reference_id, reference_type, transaction_date, created_at)
         VALUES (?, 'Expense', 'Electricity', ?, ?, NULL, 'manual', ?, ?)`,
        [dormId, peaElectricAmount, `ค่าไฟฟ้าการไฟฟ้าส่วนภูมิภาค (PEA) ประจำรอบ ${cycle}`, `${cycle}-28`, `${cycle}-28 11:00:00`]
      );

      // 2.2 Municipal Water Bill
      const waterExpense = 1450.00;
      await db.query(
        `INSERT INTO accounting_transactions 
         (dorm_id, type, category, amount, description, reference_id, reference_type, transaction_date, created_at)
         VALUES (?, 'Expense', 'Water', ?, ?, NULL, 'manual', ?, ?)`,
        [dormId, waterExpense, `ค่าน้ำประปาส่งเทศบาล ประจำรอบ ${cycle}`, `${cycle}-28`, `${cycle}-28 11:15:00`]
      );

      // 2.3 Maid Cleaning Service (Common Area)
      const maidExpense = 4500.00;
      const maidDay = cycle === '2026-02' ? '28' : '30';
      await db.query(
        `INSERT INTO accounting_transactions 
         (dorm_id, type, category, amount, description, reference_id, reference_type, transaction_date, created_at)
         VALUES (?, 'Expense', 'Cleaning', ?, ?, NULL, 'manual', ?, ?)`,
        [dormId, maidExpense, `ค่าจ้างแม่บ้านทำความสะอาดพื้นที่ส่วนกลาง ประจำเดือน ${cycle}`, `${cycle}-${maidDay}`, `${cycle}-${maidDay} 16:00:00`]
      );

      // 2.4 High-Speed Fiber Internet
      const internetExpense = 1200.00;
      await db.query(
        `INSERT INTO accounting_transactions 
         (dorm_id, type, category, amount, description, reference_id, reference_type, transaction_date, created_at)
         VALUES (?, 'Expense', 'Internet', ?, ?, NULL, 'manual', ?, ?)`,
        [dormId, internetExpense, `ค่าบริการอินเทอร์เน็ตไฟเบอร์หอพัก ประจำเดือน ${cycle}`, `${cycle}-15`, `${cycle}-15 09:00:00`]
      );

      // 2.5 Building / AC Maintenance (every 2-3 months)
      if (['2025-12', '2026-03', '2026-06', '2026-09'].includes(cycle)) {
        const repairAmount = cycle === '2026-03' ? 2400.00 : 1200.00;
        const repairDesc = cycle === '2026-03'
          ? `ค่าล้างแอร์ประจำปีและตรวจเช็กระบบก่อนฤดูร้อน (${cycle})`
          : `ค่าซ่อมแซมหลอดไฟและอุปกรณ์ส่วนกลาง (${cycle})`;
        await db.query(
          `INSERT INTO accounting_transactions 
           (dorm_id, type, category, amount, description, reference_id, reference_type, transaction_date, created_at)
           VALUES (?, 'Expense', 'Maintenance', ?, ?, NULL, 'manual', ?, ?)`,
          [dormId, repairAmount, repairDesc, `${cycle}-18`, `${cycle}-18 14:00:00`]
        );
      }
    }

    await db.commit();
    console.log('\n🎉 [SUCCESS] 1-Year 10-Rooms Simulation Data Seeded Successfully!');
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

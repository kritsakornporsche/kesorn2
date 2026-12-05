#!/usr/bin/env node
/**
 * Seed 20 Demo Rooms (Room 1 - 20) mapped to Test Cases (docs/TEST_CASES.md)
 * Safe & idempotent: upserts rooms 1..20, demo users/tenants, contracts, bills, and maintenance jobs.
 */

const mysql = require('mysql2/promise');
const bcrypt = require('bcryptjs');
const path = require('path');

require('dotenv').config({ path: path.join(__dirname, '..', '.env.local') });
if (!process.env.DATABASE_URL) {
  require('dotenv').config({ path: path.join(__dirname, '..', '.env') });
}

const PASSWORD_HASH = bcrypt.hashSync('password123', 10);

const ROOM_SPECS = [
  { num: '1', floor: 1, type: 'Standard', rent: 3500, dep: 3000, status: 'Available' },
  { num: '2', floor: 1, type: 'Standard', rent: 3500, dep: 3000, status: 'Available' },
  { num: '3', floor: 1, type: 'Standard', rent: 3500, dep: 3000, status: 'Reserved', contractStatus: 'BookingApproved', guest: { name: 'นายทดสอบ รอจ่ายจอง', email: 'guest3@kesorn.com', phone: '0810000003' } },
  { num: '4', floor: 1, type: 'Standard', rent: 3500, dep: 3000, status: 'Reserved', contractStatus: 'PendingOwnerSignature', guest: { name: 'นางสาวทดสอบ รอตรวจห้อง', email: 'guest4@kesorn.com', phone: '0810000004' } },
  { num: '5', floor: 1, type: 'Deluxe', rent: 4000, dep: 3000, status: 'Occupied', tenant: { name: 'นายสมชาย มิเตอร์ไอโอที', email: 'tenant5@kesorn.com', phone: '0810000005' }, startKwh: 1200 },
  { num: '6', floor: 1, type: 'Standard', rent: 3500, dep: 3000, status: 'Occupied', tenant: { name: 'นางสาวกานดา จดมิเตอร์', email: 'tenant6@kesorn.com', phone: '0810000006' }, startKwh: 1500 },
  { num: '7', floor: 1, type: 'Standard', rent: 3500, dep: 3000, status: 'Occupied', tenant: { name: 'นายธนากร รอชำระบิล', email: 'tenant7@kesorn.com', phone: '0810000007' }, startKwh: 1800, billScenario: 'Unpaid' },
  { num: '8', floor: 1, type: 'Standard', rent: 3500, dep: 3000, status: 'Occupied', tenant: { name: 'นายพิเชษฐ์ ค้างชำระ', email: 'tenant8@kesorn.com', phone: '0810000008' }, startKwh: 2100, billScenario: 'Overdue' },
  { num: '9', floor: 1, type: 'Standard', rent: 3500, dep: 3000, status: 'Occupied', tenant: { name: 'นางสาวพิมพา โต้แย้งบิล', email: 'tenant9@kesorn.com', phone: '0810000009' }, startKwh: 1950, billScenario: 'PendingCorrection' },
  { num: '10', floor: 1, type: 'Standard', rent: 3500, dep: 3000, status: 'Occupied', tenant: { name: 'นายณัฐพล ย้ายเข้าใหม่', email: 'tenant10@kesorn.com', phone: '0810000010' }, startKwh: 500, moveInThisMonth: true },
  { num: '11', floor: 2, type: 'Standard', rent: 3500, dep: 3000, status: 'Occupied', tenant: { name: 'นายวีรชัย แจ้งซ่อมปกติ', email: 'tenant11@kesorn.com', phone: '0810000011' }, startKwh: 1300 },
  { num: '12', floor: 2, type: 'Standard', rent: 3500, dep: 3000, status: 'Occupied', tenant: { name: 'นางสาวลลิตา ซ่อมมีค่าใช้จ่าย', email: 'tenant12@kesorn.com', phone: '0810000012' }, startKwh: 1400, maintScenario: 'Done_Charge' },
  { num: '13', floor: 2, type: 'Standard', rent: 3500, dep: 3000, status: 'Occupied', tenant: { name: 'นายประเสริฐ ซ่อมเสื่อมสภาพ', email: 'tenant13@kesorn.com', phone: '0810000013' }, startKwh: 1600, maintScenario: 'Done_Wear' },
  { num: '14', floor: 2, type: 'Standard', rent: 3500, dep: 3000, status: 'Occupied', tenant: { name: 'นางสาวสิริพร ยกเลิกแจ้งซ่อม', email: 'tenant14@kesorn.com', phone: '0810000014' }, startKwh: 1700, maintScenario: 'Requested' },
  { num: '15', floor: 2, type: 'Deluxe', rent: 4000, dep: 3000, status: 'Occupied', tenant: { name: 'นายเอกชัย ย้ายออกปกติ', email: 'tenant15@kesorn.com', phone: '0810000015' }, startKwh: 2200, fullTermEnded: true },
  { num: '16', floor: 2, type: 'Standard', rent: 3500, dep: 3000, status: 'Occupied', tenant: { name: 'นางสาวนภา ย้ายออกก่อนกำหนด', email: 'tenant16@kesorn.com', phone: '0810000016' }, startKwh: 900, earlyTerm: true },
  { num: '17', floor: 2, type: 'Standard', rent: 3500, dep: 3000, status: 'Occupied', tenant: { name: 'นายกิตติ ย้ายออกหักเสียหาย', email: 'tenant17@kesorn.com', phone: '0810000017' }, startKwh: 2400, fullTermEnded: true },
  { num: '18', floor: 2, type: 'Standard', rent: 3500, dep: 3000, status: 'Occupied', tenant: { name: 'นายมานะ ย้ายออกค้างเกินมัดจำ', email: 'tenant18@kesorn.com', phone: '0810000018' }, startKwh: 2600, billScenario: 'HeavyOverdue' },
  { num: '19', floor: 2, type: 'Standard', rent: 3500, dep: 3000, status: 'Maintenance' },
  { num: '20', floor: 2, type: 'Deluxe', rent: 4000, dep: 3000, status: 'Available' },
];

async function upsertUser(db, { name, email, phone, role }) {
  const [rows] = await db.query('SELECT id FROM users WHERE LOWER(email) = LOWER(?) LIMIT 1', [email]);
  if (rows.length > 0) {
    await db.query('UPDATE users SET name = ?, phone = ?, role = ?, is_active = 1 WHERE id = ?', [name, phone, role, rows[0].id]);
    return rows[0].id;
  }
  const [res] = await db.query(
    'INSERT INTO users (name, email, password, role, primary_role, is_active, phone) VALUES (?, ?, ?, ?, ?, 1, ?)',
    [name, email, PASSWORD_HASH, role, role, phone]
  );
  return res.insertId;
}

async function main() {
  const uri = process.env.DATABASE_URL;
  if (!uri) throw new Error('DATABASE_URL is not set');
  const db = await mysql.createConnection({ uri, timezone: '+07:00' });

  try {
    const [dorms] = await db.query('SELECT id FROM dormitory_profile LIMIT 1');
    const dormId = dorms.length > 0 ? dorms[0].id : 1;

    const now = new Date();
    const currentCycle = now.toISOString().slice(0, 7);
    const prevDate = new Date(now.getFullYear(), now.getMonth() - 1, 1);
    const prevCycle = prevDate.toISOString().slice(0, 7);

    for (const r of ROOM_SPECS) {
      // 1. Upsert Room 1..20
      const [existing] = await db.query('SELECT id FROM rooms WHERE room_number = ? LIMIT 1', [r.num]);
      let roomId;
      if (existing.length > 0) {
        roomId = existing[0].id;
        await db.query(
          'UPDATE rooms SET dorm_id = ?, floor = ?, room_type = ?, price = ?, deposit_amount = ?, status = ?, water_rate = 18.00, common_fee = 150.00 WHERE id = ?',
          [dormId, r.floor, r.type, r.rent, r.dep, r.status, roomId]
        );
      } else {
        const [ins] = await db.query(
          'INSERT INTO rooms (dorm_id, room_number, floor, room_type, price, deposit_amount, status, water_rate, common_fee, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, 18.00, 150.00, NOW())',
          [dormId, r.num, r.floor, r.type, r.rent, r.dep, r.status]
        );
        roomId = ins.insertId;
      }

      // 2. Guest booking rooms (3, 4)
      if (r.guest) {
        const userId = await upsertUser(db, { ...r.guest, role: 'guest' });
        const [tRows] = await db.query('SELECT id FROM tenants WHERE user_id = ? LIMIT 1', [userId]);
        let tenantId;
        if (tRows.length > 0) {
          tenantId = tRows[0].id;
        } else {
          const [tIns] = await db.query(
            'INSERT INTO tenants (dorm_id, user_id, name, email, phone, status) VALUES (?, ?, ?, ?, ?, ?)',
            [dormId, userId, r.guest.name, r.guest.email, r.guest.phone, 'pending']
          );
          tenantId = tIns.insertId;
        }
        const [cRows] = await db.query('SELECT id FROM contracts WHERE room_id = ? AND status IN ("BookingApproved", "PendingOwnerSignature") LIMIT 1', [roomId]);
        if (cRows.length === 0) {
          await db.query(
            `INSERT INTO contracts (room_id, tenant_id, status, start_date, end_date, deposit_amount, expires_at, created_at)
             VALUES (?, ?, ?, CURDATE(), DATE_ADD(CURDATE(), INTERVAL 12 MONTH), ?, DATE_ADD(NOW(), INTERVAL 15 MINUTE), NOW())`,
            [roomId, tenantId, r.contractStatus, r.dep]
          );
        }
      }

      // 3. Occupied tenant rooms (5..18)
      if (r.tenant) {
        const userId = await upsertUser(db, { ...r.tenant, role: 'tenant' });
        const [tRows] = await db.query('SELECT id FROM tenants WHERE user_id = ? LIMIT 1', [userId]);
        let tenantId;
        if (tRows.length > 0) {
          tenantId = tRows[0].id;
          await db.query('UPDATE tenants SET status = "Active", room_id = ? WHERE id = ?', [roomId, tenantId]);
        } else {
          const [tIns] = await db.query(
            'INSERT INTO tenants (dorm_id, user_id, room_id, name, email, phone, status) VALUES (?, ?, ?, ?, ?, ?, "Active")',
            [dormId, userId, roomId, r.tenant.name, r.tenant.email, r.tenant.phone]
          );
          tenantId = tIns.insertId;
        }

        const startSql = r.moveInThisMonth
          ? 'DATE_FORMAT(CURDATE(), "%Y-%m-01")'
          : r.earlyTerm
          ? 'DATE_SUB(CURDATE(), INTERVAL 2 MONTH)'
          : r.fullTermEnded
          ? 'DATE_SUB(CURDATE(), INTERVAL 12 MONTH)'
          : 'DATE_SUB(CURDATE(), INTERVAL 6 MONTH)';
        const endSql = r.fullTermEnded
          ? 'CURDATE()'
          : r.earlyTerm
          ? 'DATE_ADD(CURDATE(), INTERVAL 10 MONTH)'
          : 'DATE_ADD(CURDATE(), INTERVAL 6 MONTH)';

        const [cRows] = await db.query('SELECT id FROM contracts WHERE room_id = ? AND status = "Active" LIMIT 1', [roomId]);
        let contractId;
        if (cRows.length > 0) {
          contractId = cRows[0].id;
        } else {
          const [cIns] = await db.query(
            `INSERT INTO contracts (room_id, tenant_id, status, start_date, end_date, deposit_amount, created_at)
             VALUES (?, ?, 'Active', ${startSql}, ${endSql}, ?, NOW())`,
            [roomId, tenantId, r.dep]
          );
          contractId = cIns.insertId;
        }

        // Seed previous month meter reading so current month can be recorded
        const [mRows] = await db.query(
          'SELECT id FROM meter_readings WHERE room_id = ? AND billing_cycle = ? LIMIT 1',
          [roomId, prevCycle]
        );
        if (mRows.length === 0) {
          await db.query(
            `INSERT INTO meter_readings (room_id, type, kind, billing_cycle, previous_reading, current_reading, units_used, recorded_at)
             VALUES (?, 'Electricity', 'cycle', ?, ?, ?, 110, DATE_SUB(NOW(), INTERVAL 30 DAY))`,
            [roomId, prevCycle, r.startKwh - 110, r.startKwh]
          );
        }

        // Seed specific bills
        if (r.billScenario) {
          const [bRows] = await db.query('SELECT id FROM bills WHERE room_number = ? AND billing_cycle = ? LIMIT 1', [r.num, currentCycle]);
          if (bRows.length === 0) {
            if (r.billScenario === 'Unpaid') {
              await db.query(
                `INSERT INTO bills (dorm_id, room_number, tenant_id, title, amount, bill_type, status, billing_cycle, due_date, late_fee_rate, sent_at)
                 VALUES (?, ?, ?, ?, 4250, 'monthly', 'Unpaid', ?, DATE_ADD(CURDATE(), INTERVAL 5 DAY), 50, NOW())`,
                [dormId, r.num, tenantId, `ค่าเช่าและสาธารณูปโภค ห้อง ${r.num} (${currentCycle})`, currentCycle]
              );
            } else if (r.billScenario === 'Overdue') {
              await db.query(
                `INSERT INTO bills (dorm_id, room_number, tenant_id, title, amount, bill_type, status, billing_cycle, due_date, late_fee_rate, sent_at)
                 VALUES (?, ?, ?, ?, 4300, 'monthly', 'Overdue', ?, DATE_SUB(CURDATE(), INTERVAL 10 DAY), 50, DATE_SUB(NOW(), INTERVAL 15 DAY))`,
                [dormId, r.num, tenantId, `ค่าเช่าค้างชำระ ห้อง ${r.num} (${currentCycle})`, currentCycle]
              );
            } else if (r.billScenario === 'PendingCorrection') {
              await db.query(
                `INSERT INTO bills (dorm_id, room_number, tenant_id, title, amount, bill_type, status, billing_cycle, due_date, late_fee_rate, sent_at)
                 VALUES (?, ?, ?, ?, 4950, 'monthly', 'PendingCorrection', ?, DATE_ADD(CURDATE(), INTERVAL 3 DAY), 50, NOW())`,
                [dormId, r.num, tenantId, `บิลรอตรวจสอบมิเตอร์ ห้อง ${r.num} (${currentCycle})`, currentCycle]
              );
            } else if (r.billScenario === 'HeavyOverdue') {
              await db.query(
                `INSERT INTO bills (dorm_id, room_number, tenant_id, title, amount, bill_type, status, billing_cycle, due_date, late_fee_rate, sent_at)
                 VALUES (?, ?, ?, ?, 4600, 'monthly', 'Overdue', ?, DATE_SUB(CURDATE(), INTERVAL 12 DAY), 50, DATE_SUB(NOW(), INTERVAL 18 DAY))`,
                [dormId, r.num, tenantId, `บิลค้างชำระ ห้อง ${r.num} (${currentCycle})`, currentCycle]
              );
            }
          }
        }

        // Seed specific maintenance jobs
        if (r.maintScenario) {
          const [jRows] = await db.query('SELECT id FROM maintenance_requests WHERE room_id = ? LIMIT 1', [roomId]);
          if (jRows.length === 0) {
            if (r.maintScenario === 'Done_Charge') {
              await db.query(
                `INSERT INTO maintenance_requests (dorm_id, room_id, contract_id, tenant_id, kind, issue_type, description, state, status, charge_proposed, charge_note, created_at)
                 VALUES (?, ?, ?, ?, 'repair', 'แอร์ / เครื่องใช้ไฟฟ้า', 'รีโมทแอร์ตกแตก ขอเปลี่ยนใหม่', 'Done', 'In Progress', 450, 'ค่าเปลี่ยนรีโมทแอร์ใหม่ 450 บาท', NOW())`,
                [dormId, roomId, contractId, tenantId]
              );
            } else if (r.maintScenario === 'Done_Wear') {
              await db.query(
                `INSERT INTO maintenance_requests (dorm_id, room_id, contract_id, tenant_id, kind, issue_type, description, state, status, charge_proposed, charge_note, created_at)
                 VALUES (?, ?, ?, ?, 'repair', 'ไฟฟ้า / หลอดไฟ', 'หลอดไฟห้องน้ำดับตามอายุการใช้งาน', 'Done', 'In Progress', 180, 'ค่าหลอดไฟ LED 180 บาท', NOW())`,
                [dormId, roomId, contractId, tenantId]
              );
            } else if (r.maintScenario === 'Requested') {
              await db.query(
                `INSERT INTO maintenance_requests (dorm_id, room_id, contract_id, tenant_id, kind, issue_type, description, state, status, created_at)
                 VALUES (?, ?, ?, ?, 'repair', 'ประปา / ก๊อกน้ำ', 'ก๊อกน้ำอ่างล้างหน้าหยดเล็กน้อย', 'Requested', 'Pending', NOW())`,
                [dormId, roomId, contractId, tenantId]
              );
            }
          }
        }
      }
    }

    console.log('✅ Seeded 20 Demo Rooms (1–20) successfully!');
  } finally {
    await db.end();
  }
}

main().catch((err) => {
  console.error('❌ Seed error:', err);
  process.exit(1);
});

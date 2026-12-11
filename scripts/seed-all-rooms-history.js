require('dotenv').config({ path: '.env.local' });
const mysql = require('mysql2/promise');

const HISTORY_CYCLES = ['2026-04', '2026-05', '2026-06', '2026-07', '2026-08', '2026-09'];

(async () => {
  const conn = await mysql.createConnection({ uri: process.env.DATABASE_URL, timezone: '+07:00' });
  await conn.beginTransaction();

  try {
    const [profRows] = await conn.query('SELECT * FROM dormitory_profile WHERE id = 1 LIMIT 1');
    const prof = profRows[0] || {};
    const dormId = prof.id || 1;
    const elecRate = Number(prof.electricity_rate || 4.88);
    const waterRate = Number(prof.water_rate || 100);
    const commonFee = Number(prof.common_fee || 150);

    const [rooms] = await conn.query(
      `SELECT r.id, r.room_number, r.price, r.status,
              (SELECT c.tenant_id FROM contracts c WHERE c.room_id = r.id ORDER BY c.id DESC LIMIT 1) AS tenant_id
       FROM rooms r
       ORDER BY CAST(r.room_number AS UNSIGNED), r.room_number`
    );

    let addedMeters = 0;
    let addedBills = 0;

    for (const r of rooms) {
      const roomNumInt = parseInt(r.room_number, 10) || r.id;
      let kwh = 600 + roomNumInt * 35;

      // Check existing latest meter reading to avoid overlapping numbers
      const [existingMeters] = await conn.query(
        'SELECT billing_cycle, previous_reading, current_reading FROM meter_readings WHERE room_id = ? ORDER BY billing_cycle ASC, id ASC',
        [r.id]
      );
      const existingMeterCycles = new Set(existingMeters.map((m) => String(m.billing_cycle || '')));
      if (existingMeters.length > 0) {
        const minPrev = Number(existingMeters[0].previous_reading ?? existingMeters[0].current_reading ?? 1000);
        kwh = Math.max(100, minPrev - HISTORY_CYCLES.length * 95);
      }

      const [existingBills] = await conn.query(
        'SELECT billing_cycle FROM bills WHERE room_number = ?',
        [r.room_number]
      );
      const existingBillCycles = new Set(existingBills.map((b) => String(b.billing_cycle || '')));

      for (let idx = 0; idx < HISTORY_CYCLES.length; idx++) {
        const cycle = HISTORY_CYCLES[idx];
        const units = 75 + ((roomNumInt * 7 + idx * 13) % 65);
        const prevKwh = Math.round(kwh * 10) / 10;
        const currKwh = Math.round((prevKwh + units) * 10) / 10;
        kwh = currKwh;

        const recDate = `${cycle}-25 10:00:00`;
        const dueDate = `${cycle}-05`;
        const paidAt = `${cycle}-28 14:30:00`;

        if (!existingMeterCycles.has(cycle)) {
          await conn.query(
            `INSERT INTO meter_readings
             (dorm_id, room_id, type, previous_reading, current_reading, units_used, billing_cycle, kind, event, recorded_at, created_at)
             VALUES (?, ?, 'Electricity', ?, ?, ?, ?, 'cycle', 'normal', ?, ?)`,
            [dormId, r.id, prevKwh, currKwh, units, cycle, recDate, recDate]
          );
          addedMeters++;
        }

        if (r.tenant_id && !existingBillCycles.has(cycle)) {
          const roomAmount = Number(r.price || 3500);
          const electricAmount = Math.round(units * elecRate * 100) / 100;
          const totalAmount = Math.round((roomAmount + electricAmount + waterRate + commonFee) * 100) / 100;

          const [bRes] = await conn.query(
            `INSERT INTO bills
             (tenant_id, dorm_id, room_number, title, amount, room_amount, electric_units, electric_amount, water_amount, common_fee,
              penalty_amount, days_overdue, billing_cycle, due_date, status, created_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 0, ?, ?, 'Paid', ?)`,
            [
              r.tenant_id, dormId, r.room_number,
              `ค่าเช่าห้องและสาธารณูปโภค (${cycle})`,
              totalAmount, roomAmount, units, electricAmount, waterRate, commonFee,
              cycle, dueDate, recDate,
            ]
          );

          const [pRes] = await conn.query(
            `INSERT INTO bill_payments (bill_id, amount, method, paid_at, note, created_at)
             VALUES (?, ?, 'transfer', ?, 'ชำระผ่าน PromptPay QR (ข้อมูลจำลองย้อนหลัง)', ?)`,
            [bRes.insertId, totalAmount, paidAt, paidAt]
          );

          await conn.query(
            `INSERT INTO accounting_transactions
             (dorm_id, type, category, amount, description, reference_id, reference_type, transaction_date, created_at)
             VALUES (?, 'Income', 'Rent', ?, ?, ?, 'bill_payment', ?, ?)`,
            [
              dormId, totalAmount,
              `ค่าเช่าและสาธารณูปโภค ห้อง ${r.room_number} (${cycle})`,
              pRes.insertId, `${cycle}-28`, paidAt,
            ]
          );

          addedBills++;
        }
      }
    }

    await conn.commit();
    console.log(`Done! Added ${addedMeters} meter readings and ${addedBills} historical bills/payments/accounting rows across ${rooms.length} rooms.`);
  } catch (err) {
    await conn.rollback();
    console.error('Seed all rooms history error:', err);
    process.exitCode = 1;
  } finally {
    await conn.end();
  }
})();

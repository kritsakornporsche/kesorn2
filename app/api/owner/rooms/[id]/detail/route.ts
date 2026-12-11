import { NextResponse } from 'next/server';
import { getDb } from '@/lib/db';
import { requireRole } from '@/lib/authz';
import { bangkokDate, getRates } from '@/lib/billing';
import { getPaymentSummaries, outstandingFor } from '@/lib/payments';
import { isTestRoom } from '@/lib/test-rooms';

export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const guard = await requireRole(['owner', 'manager', 'researcher']);
  if ('response' in guard) return guard.response;

  try {
    const { id } = await params;
    const roomId = Number(id);
    if (!Number.isFinite(roomId) || roomId <= 0) {
      return NextResponse.json({ success: false, message: 'รหัสห้องไม่ถูกต้อง' }, { status: 400 });
    }

    const sql = getDb();
    const now = new Date();

    const roomRows = await sql(
      `SELECT r.id, r.room_number, r.room_type, r.floor, r.price, r.deposit_amount, r.booking_fee, r.status,
              r.ready_to_occupy_date, r.image_url,
              c.id AS contract_id, c.status AS contract_status, c.start_date, c.end_date, c.occupants,
              c.start_meter_reading,
              t.id AS tenant_id, t.name AS tenant_name, t.phone AS tenant_phone, t.email AS tenant_email
       FROM rooms r
       LEFT JOIN contracts c ON c.id = (
         SELECT c2.id FROM contracts c2
         WHERE c2.room_id = r.id AND c2.status IN ('Active', 'MoveOutPending', 'BookingApproved', 'PendingOwnerSignature', 'PendingContract', 'PendingFirstBill')
         ORDER BY c2.id DESC LIMIT 1
       )
       LEFT JOIN tenants t ON t.id = c.tenant_id
       WHERE r.id = ?
       LIMIT 1`,
      [roomId]
    );

    if (roomRows.length === 0) {
      return NextResponse.json({ success: false, message: 'ไม่พบข้อมูลห้องพัก' }, { status: 404 });
    }

    const room = roomRows[0];
    room.is_test_room = isTestRoom(room.room_number);

    const rates = await getRates(sql);

    // Fetch all non-cancelled bills for this room
    const billRows = await sql(
      `SELECT b.id, b.title, b.billing_cycle, b.due_date, b.status, b.bill_type, b.is_first_bill,
              b.amount, b.room_amount, b.electric_units, b.electric_amount, b.water_amount, b.common_fee,
              b.penalty_amount, b.days_overdue, b.late_fee_rate, b.paid_at, b.payment_method, b.created_at
       FROM bills b
       WHERE b.room_number = ? AND LOWER(b.status) <> 'cancelled'
       ORDER BY b.billing_cycle DESC, b.id DESC`,
      [room.room_number]
    );

    const billIds = (billRows as any[]).map((b) => Number(b.id));
    const paymentSummaries = await getPaymentSummaries(sql, billIds);

    // Fetch pending correction requests for this room's bills
    const correctionMap = new Map<number, {
      id: number;
      requested_by: string;
      old_electric_reading: number;
      new_electric_reading: number;
      old_total_amount: number;
      new_total_amount: number;
      reason: string;
      requester_name: string | null;
      created_at: string | null;
    }>();
    if (billIds.length > 0) {
      try {
        const placeholders = billIds.map(() => '?').join(',');
        const corrRows = await sql(
          `SELECT bc.id, bc.bill_id, bc.requested_by, bc.old_electric_reading, bc.new_electric_reading,
                  bc.old_total_amount, bc.new_total_amount, bc.reason, bc.status, bc.created_at,
                  u.name AS requester_name
           FROM bill_corrections bc
           LEFT JOIN users u ON u.id = bc.requester_id
           WHERE bc.bill_id IN (${placeholders}) AND LOWER(bc.status) = 'pending'
           ORDER BY bc.id DESC`,
          billIds
        ) as Array<Record<string, unknown>>;
        for (const c of corrRows) {
          const bId = Number(c.bill_id);
          if (!correctionMap.has(bId)) {
            correctionMap.set(bId, {
              id: Number(c.id),
              requested_by: String(c.requested_by || ''),
              old_electric_reading: Number(c.old_electric_reading || 0),
              new_electric_reading: Number(c.new_electric_reading || 0),
              old_total_amount: Number(c.old_total_amount || 0),
              new_total_amount: Number(c.new_total_amount || 0),
              reason: String(c.reason || ''),
              requester_name: c.requester_name ? String(c.requester_name) : null,
              created_at: c.created_at ? String(c.created_at) : null,
            });
          }
        }
      } catch (e) {
        console.warn('[Room detail corrections warn]', e);
      }
    }

    const bills = (billRows as any[]).map((b) => {
      const summary = paymentSummaries.get(Number(b.id));
      const paidTotal = summary?.paid_total || 0;
      const owed = outstandingFor(b, paidTotal, now, rates);
      const stLower = String(b.status || '').toLowerCase();
      const isUnpaid = ['unpaid', 'overdue', 'partial', 'pendingcorrection'].includes(stLower);

      return {
        ...b,
        amount: Number(b.amount || 0),
        room_amount: Number(b.room_amount || 0),
        electric_units: Number(b.electric_units || 0),
        electric_amount: Number(b.electric_amount || 0),
        water_amount: Number(b.water_amount || 0),
        common_fee: Number(b.common_fee || 0),
        due_date: b.due_date ? bangkokDate(b.due_date) : null,
        paid_total: paidTotal,
        late_fee: isUnpaid ? owed.lateFee : Number(b.penalty_amount || 0),
        days_overdue: isUnpaid ? owed.daysOverdue : Number(b.days_overdue || 0),
        outstanding: isUnpaid ? owed.outstanding : stLower === 'draft' ? Number(b.amount || 0) : 0,
        payments: summary?.payments || [],
        pending_correction: correctionMap.get(Number(b.id)) || null,
      };
    });

    const unpaidBills = bills.filter((b) =>
      ['unpaid', 'overdue', 'partial', 'pendingcorrection', 'draft'].includes(String(b.status || '').toLowerCase())
    );
    const sentUnpaidBills = unpaidBills.filter((b) => String(b.status || '').toLowerCase() !== 'draft');

    // Fetch meter reading history for this room
    const meterRows = await sql(
      `SELECT m.id, m.type, m.previous_reading, m.current_reading, m.units_used,
              m.billing_cycle, m.kind, m.event, m.photo_url, m.event_note,
              m.recorded_at, m.created_at, u.name AS recorded_by_name
       FROM meter_readings m
       LEFT JOIN users u ON u.id = m.recorded_by
       WHERE m.room_id = ?
       ORDER BY COALESCE(m.recorded_at, m.created_at) DESC, m.id DESC`,
      [roomId]
    );

    const meterReadings = (meterRows as any[]).map((m) => ({
      ...m,
      previous_reading: m.previous_reading !== null ? Number(m.previous_reading) : null,
      current_reading: m.current_reading !== null ? Number(m.current_reading) : null,
      units_used: Number(m.units_used || 0),
    }));

    return NextResponse.json({
      success: true,
      data: {
        room,
        bills,
        unpaidBills,
        meterReadings,
        summary: {
          unpaidCount: sentUnpaidBills.length,
          unpaidTotal: Math.round(sentUnpaidBills.reduce((s, b) => s + Number(b.outstanding || 0), 0) * 100) / 100,
          totalBills: bills.length,
          paidBills: bills.filter((b) => String(b.status).toLowerCase() === 'paid').length,
          latestMeterReading: meterReadings[0]?.current_reading ?? room.start_meter_reading ?? null,
          latestMeterUnits: meterReadings[0]?.units_used ?? null,
          latestMeterCycle: meterReadings[0]?.billing_cycle ?? null,
        },
      },
    });
  } catch (err: any) {
    console.error('[GET /api/owner/rooms/[id]/detail]', err);
    return NextResponse.json({ success: false, message: err.message || 'โหลดข้อมูลห้องไม่สำเร็จ' }, { status: 500 });
  }
}

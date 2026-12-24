import { auth } from '@/auth';
import { getDb } from '@/lib/db';
import { NextResponse } from 'next/server';
import { requireRole, type CurrentUser } from '@/lib/authz';
import { getRates, ratesForRoom } from '@/lib/billing';

// Same tenant matching as /api/tenant/billing/list (bills.tenant_id -> tenants.id)
async function tenantOwnsBill(sql: any, user: CurrentUser, billId: unknown) {
  const rows = await sql`
    SELECT b.id FROM bills b
    JOIN tenants t ON t.id = b.tenant_id
    WHERE b.id = ${billId} AND (t.user_id = ${user.id} OR LOWER(t.email) = ${user.email.toLowerCase()})
      AND LOWER(b.status) <> 'draft'
    LIMIT 1
  `;
  return rows.length > 0;
}

const forbidden = () => NextResponse.json({ success: false, message: 'ไม่มีสิทธิ์ใช้งานส่วนนี้' }, { status: 403 });

// GET: Fetch disputes/corrections
export async function GET(req: Request) {
  try {
    const session = await auth();
    if (!session?.user) {
      return NextResponse.json({ success: false, message: 'Unauthorized' }, { status: 401 });
    }

    const guard = await requireRole(['owner', 'manager', 'tenant']);
    if ('response' in guard) return guard.response;

    const { searchParams } = new URL(req.url);
    const billId = searchParams.get('billId');
    const sql = getDb();

    if (guard.user.role === 'tenant' && (!billId || !(await tenantOwnsBill(sql, guard.user, billId)))) {
      return forbidden();
    }

    let corrections;
    if (billId) {
      corrections = await sql`
        SELECT bc.*, b.room_number, b.billing_cycle, u.name as requester_name,
               COALESCE(mr.photo_url, (
                 SELECT mr2.photo_url 
                 FROM meter_readings mr2 
                 JOIN rooms r ON r.id = mr2.room_id 
                 WHERE r.room_number = b.room_number 
                   AND mr2.photo_url IS NOT NULL 
                   AND mr2.photo_url != '' 
                 ORDER BY mr2.id DESC 
                 LIMIT 1
               )) as meter_photo_url
        FROM bill_corrections bc
        JOIN bills b ON bc.bill_id = b.id
        LEFT JOIN rooms r ON r.room_number = b.room_number
        LEFT JOIN meter_readings mr ON mr.id = (
          SELECT mr3.id 
          FROM meter_readings mr3 
          WHERE mr3.room_id = r.id 
            AND (mr3.billing_cycle = b.billing_cycle OR mr3.billing_cycle IS NULL)
            AND (mr3.type = 'Electricity' OR mr3.type = 'Electric')
          ORDER BY (mr3.kind = 'cycle') DESC, mr3.id DESC 
          LIMIT 1
        )
        LEFT JOIN users u ON bc.requester_id = u.id
        WHERE bc.bill_id = ${billId}
        ORDER BY bc.id DESC
      `;
    } else {
      corrections = await sql`
        SELECT bc.*, b.room_number, b.billing_cycle, u.name as requester_name,
               COALESCE(mr.photo_url, (
                 SELECT mr2.photo_url 
                 FROM meter_readings mr2 
                 JOIN rooms r ON r.id = mr2.room_id 
                 WHERE r.room_number = b.room_number 
                   AND mr2.photo_url IS NOT NULL 
                   AND mr2.photo_url != '' 
                 ORDER BY mr2.id DESC 
                 LIMIT 1
               )) as meter_photo_url
        FROM bill_corrections bc
        JOIN bills b ON bc.bill_id = b.id
        LEFT JOIN rooms r ON r.room_number = b.room_number
        LEFT JOIN meter_readings mr ON mr.id = (
          SELECT mr3.id 
          FROM meter_readings mr3 
          WHERE mr3.room_id = r.id 
            AND (mr3.billing_cycle = b.billing_cycle OR mr3.billing_cycle IS NULL)
            AND (mr3.type = 'Electricity' OR mr3.type = 'Electric')
          ORDER BY (mr3.kind = 'cycle') DESC, mr3.id DESC 
          LIMIT 1
        )
        LEFT JOIN users u ON bc.requester_id = u.id
        ORDER BY bc.id DESC
        LIMIT 50
      `;
    }

    return NextResponse.json({ success: true, data: corrections });
  } catch (err: any) {
    console.error('[Dispute GET Error]', err);
    return NextResponse.json({ success: false, message: err.message }, { status: 500 });
  }
}

// POST: Submit a new dispute (14.1 Owner or 14.2 Tenant)
export async function POST(req: Request) {
  try {
    const session = await auth();
    if (!session?.user?.email) {
      return NextResponse.json({ success: false, message: 'Unauthorized' }, { status: 401 });
    }

    const guard = await requireRole(['owner', 'manager', 'tenant']);
    if ('response' in guard) return guard.response;

    const body = await req.json();
    const { billId, newElectricReading, reason, evidencePhotoUrl } = body;
    // commit 24b: a negative (or non-number) reading would give negative units and lower the bill
    if (newElectricReading === undefined || newElectricReading === null || newElectricReading === ''
      || !Number.isFinite(Number(newElectricReading)) || Number(newElectricReading) < 0) {
      return NextResponse.json({ success: false, message: 'เลขมิเตอร์ต้องเป็นตัวเลขและห้ามติดลบ' }, { status: 400 });
    }

    const sql = getDb();

    if (guard.user.role === 'tenant' && !(await tenantOwnsBill(sql, guard.user, billId))) {
      return forbidden();
    }

    // 1. Fetch bill details
    const billRes = await sql`
      SELECT b.*, r.price AS room_price
      FROM bills b
      LEFT JOIN rooms r ON r.room_number = b.room_number
      WHERE b.id = ${billId}
      LIMIT 1
    `;

    if (billRes.length === 0) {
      return NextResponse.json({ success: false, message: 'ไม่พบข้อมูลบิล' }, { status: 404 });
    }

    const bill = billRes[0];

    // Rule: Cannot edit if bill is already Paid
    if (['paid', 'partial'].includes(String(bill.status || '').toLowerCase())) {
      return NextResponse.json({ success: false, message: 'ไม่สามารถขอแก้ไขบิลที่ชำระเงินเรียบร้อยแล้วได้' }, { status: 400 });
    }

    // requested_by is ENUM('owner','tenant'): staff (owner/manager) are recorded as 'owner'
    const userRole = guard.user.role === 'tenant' ? 'tenant' : 'owner';
    const userId = guard.user.id;

    // Recalculate new total
    // Support either entering units directly or absolute meter reading
    let newUnits = Number(newElectricReading || 0);
    const prevReading = Number(bill.electric_reading_prev || 0);
    if (newUnits > prevReading && prevReading > 0) {
      newUnits = Math.max(0, newUnits - prevReading);
    }
    // Only the electricity part changes; the other parts keep what the bill charged (0 is a real amount, e.g. rent
    // already paid by the move-in bill). A part the bill never stored comes from the current rates / the room's rent.
    const rates = ratesForRoom(await getRates(sql), bill.room_number);
    const stored = (v: unknown) => (v === null || v === undefined || v === '' ? null : Number(v));
    const newElecAmount = Number((newUnits * rates.electricityPerUnit).toFixed(2));
    const waterAmount = stored(bill.water_amount) ?? rates.waterPerPerson;
    const commonFee = stored(bill.common_fee) ?? rates.commonFee;
    const roomAmount = stored(bill.room_amount) ?? Number(bill.room_price || 0);
    const newTotal = Number((roomAmount + newElecAmount + waterAmount + commonFee).toFixed(2));

    // 2. Insert correction request
    const insertRes = await sql`
      INSERT INTO bill_corrections (
        bill_id, requested_by, requester_id, old_electric_reading, new_electric_reading,
        old_total_amount, new_total_amount, evidence_photo_url, reason, status
      ) VALUES (
        ${billId}, ${userRole}, ${userId}, ${bill.electric_units || 0}, ${newUnits},
        ${bill.amount}, ${newTotal}, ${evidencePhotoUrl || bill.slip_url || null}, ${reason || 'ขอแก้ไขตัวเลขมิเตอร์'}, 'Pending'
      )
    `;

    // 3. Mark bill as PendingCorrection (14.3.1: Freeze payment)
    await sql`
      UPDATE bills
      SET status = 'PendingCorrection'
      WHERE id = ${billId}
    `;

    // Notify Owner if requested by tenant
    if (userRole === 'tenant') {
      try {
        const ownerUser = await sql`
          SELECT u.id FROM users u
          JOIN dormitory_registry dr ON dr.owner_id = u.id OR LOWER(dr.owner_email) = LOWER(u.email)
          WHERE dr.id = 1
          LIMIT 1
        `;
        if (ownerUser.length > 0) {
          await sql`
            INSERT INTO notifications (user_id, title, message, type, is_read, link, created_at)
            VALUES (
              ${ownerUser[0].id},
              'มีคำขอแก้ไขบิลค่าใช้จ่าย',
              ${'ลูกหอห้อง ' + (bill.room_number || '') + ' ได้ส่งคำขอแก้ไขค่ามิเตอร์ไฟในบิล #' + bill.id + ' (' + (reason || 'ขอตรวจสอบมิเตอร์ใหม่') + ')'},
              'bill_dispute',
              0,
              '/owner/billing',
              NOW()
            )
          `;
        }
      } catch (ne) {
        console.warn('Dispute notify warn:', ne);
      }
    }

    return NextResponse.json({
      success: true,
      message: '✅ ส่งคำขอแก้ไขบิลเรียบร้อยแล้ว บิลถูกระงับการชำระชั่วคราวเพื่อรอเจ้าของหอตรวจสอบ',
      correctionId: insertRes.insertId,
    });
  } catch (err: any) {
    console.error('[Dispute POST Error]', err);
    return NextResponse.json({ success: false, message: err.message }, { status: 500 });
  }
}

// PUT: Approve or Reject dispute (14.3.2)
export async function PUT(req: Request) {
  try {
    const session = await auth();
    if (!session?.user) {
      return NextResponse.json({ success: false, message: 'Unauthorized' }, { status: 401 });
    }

    const guard = await requireRole(['owner', 'manager', 'tenant']);
    if ('response' in guard) return guard.response;

    const body = await req.json();
    const { correctionId, action } = body; // action: 'approve' | 'reject'

    const sql = getDb();
    const corrRes = await sql`
      SELECT bc.*, b.room_number, b.billing_cycle, b.due_date 
      FROM bill_corrections bc
      JOIN bills b ON bc.bill_id = b.id
      WHERE bc.id = ${correctionId}
      LIMIT 1
    `;

    if (corrRes.length === 0) {
      return NextResponse.json({ success: false, message: 'ไม่พบคำขอแก้ไข' }, { status: 404 });
    }

    const isStaff = guard.user.role === 'owner' || guard.user.role === 'manager';

    const corr = corrRes[0];

    if (!isStaff && !(await tenantOwnsBill(sql, guard.user, corr.bill_id))) {
      return forbidden();
    }

    // 31 f5: only a request still waiting can be approved or rejected (an approved / rejected one is closed)
    const closedText = (st: string) => (st === 'Approved' ? 'อนุมัติ' : 'ปฏิเสธ');
    if (corr.status !== 'Pending') {
      return NextResponse.json({ success: false, message: `คำขอแก้ไขนี้ถูก${closedText(corr.status)}ไปแล้ว ดำเนินการซ้ำไม่ได้` }, { status: 409 });
    }

    // Rule:
    // If requested_by === 'owner': Tenant must approve/reject. Staff cannot approve their own correction.
    // If requested_by === 'tenant': Owner/Keeper must approve/reject.
    if (corr.requested_by === 'owner' && isStaff) {
      return NextResponse.json({
        success: false,
        message: '⚠️ เนื่องจากคำขอนี้สร้างโดยเจ้าของหอพัก ต้องให้ลูกหอเป็นผู้อนุมัติหรือปฏิเสธเท่านั้น เจ้าของหอไม่สามารถอนุมัติเองได้'
      }, { status: 403 });
    }

    if (corr.requested_by === 'tenant' && !isStaff) {
      return NextResponse.json({
        success: false,
        message: '⚠️ คำขอนี้สร้างโดยลูกหอ ต้องรอให้เจ้าของหอพักเป็นผู้อนุมัติหรือปฏิเสธ'
      }, { status: 403 });
    }

    if (action === 'approve' && !(Number(corr.new_electric_reading) >= 0 && Number(corr.new_total_amount) >= 0)) {
      // commit 24b: a request saved before the check above cannot lower the bill below zero units
      return NextResponse.json({ success: false, message: 'คำขอนี้มีเลขมิเตอร์ติดลบ อนุมัติไม่ได้ กรุณาปฏิเสธแล้วส่งใหม่' }, { status: 400 });
    }

    if (action !== 'approve' && action !== 'reject') {
      return NextResponse.json({ success: false, message: 'ไม่รู้จักคำสั่งนี้' }, { status: 400 });
    }
    // Claim the request first, so two reviewers at once cannot both apply it
    const claim = await sql`
      UPDATE bill_corrections SET status = ${action === 'approve' ? 'Approved' : 'Rejected'}, reviewed_at = NOW()
      WHERE id = ${correctionId} AND status = 'Pending'
    `;
    if (Number((claim as { affectedRows?: number })?.affectedRows ?? 1) === 0) {
      const now = (await sql`SELECT status FROM bill_corrections WHERE id = ${correctionId} LIMIT 1`)[0];
      return NextResponse.json({ success: false, message: `คำขอแก้ไขนี้ถูก${closedText(String(now?.status))}ไปแล้ว ดำเนินการซ้ำไม่ได้` }, { status: 409 });
    }

    if (action === 'approve') {
      // 14.3.2: Recalculate bill and set 5 days due date (14.3.3)
      const newDueDate = new Date();
      newDueDate.setDate(newDueDate.getDate() + 5);
      newDueDate.setHours(23, 59, 59, 999);
      const elecRate = ratesForRoom(await getRates(sql), corr.room_number).electricityPerUnit;

      await sql`
        UPDATE bills
        SET amount = ${corr.new_total_amount},
            electric_units = ${corr.new_electric_reading},
            electric_amount = ${(corr.new_electric_reading * elecRate).toFixed(2)},
            due_date = ${newDueDate.toISOString().slice(0, 19).replace('T', ' ')},
            status = 'Unpaid',
            penalty_amount = 0.00,
            days_overdue = 0
        WHERE id = ${corr.bill_id}
      `;

      // Update meter_readings table
      await sql`
        UPDATE meter_readings
        SET units_used = ${corr.new_electric_reading}
        WHERE room_id = (SELECT id FROM rooms WHERE room_number = ${corr.room_number})
          AND billing_cycle = ${corr.billing_cycle}
          AND type = 'Electricity'
          AND kind = 'cycle'
      `;


      return NextResponse.json({
        success: true,
        message: '✅ อนุมัติการแก้ไขบิลเรียบร้อยแล้ว ยอดบิลถูกปรับปรุงและขยายเวลาชำระให้อีก 5 วัน',
      });
    } else {
      // Reject dispute -> return bill to Unpaid or Overdue
      await sql`
        UPDATE bills
        SET status = 'Unpaid'
        WHERE id = ${corr.bill_id}
      `;


      return NextResponse.json({
        success: true,
        message: 'ปฏิเสธคำขอแก้ไข บิลกลับสู่สถานะรอชำระตามยอดเดิม',
      });
    }
  } catch (err: any) {
    console.error('[Dispute PUT Error]', err);
    return NextResponse.json({ success: false, message: err.message }, { status: 500 });
  }
}

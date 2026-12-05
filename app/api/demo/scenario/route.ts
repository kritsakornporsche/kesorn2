import { NextRequest, NextResponse } from 'next/server';
import { getDb } from '@/lib/db';
import { requireRole } from '@/lib/authz';

const ALLOWED_ROLES = ['owner', 'researcher', 'admin', 'platform_admin'] as const;

function isDemoEnabled() {
  return process.env.NODE_ENV !== 'production' || process.env.NEXT_PUBLIC_DEMO_PANEL === 'true';
}

export async function POST(req: NextRequest) {
  try {
    if (!isDemoEnabled()) {
      return NextResponse.json({ success: false, message: 'Demo Panel ปิดใช้งานในโหมด Production' }, { status: 403 });
    }

    if (process.env.NODE_ENV === 'production') {
      const authRes = await requireRole([...ALLOWED_ROLES]);
      if ('response' in authRes) return authRes.response;
    }

    const body = await req.json().catch(() => ({}));
    const scenario = String(body.scenario || '');
    const sql = getDb();

    // Locate test room T01 (preferred) or first available room
    const roomRows = await sql`
      SELECT id, room_number, price, dorm_id FROM rooms
      WHERE room_number = 'T01'
      LIMIT 1
    `;
    const testRoom = roomRows[0];

    if (scenario === 'booking_expired') {
      // Expire the most recent BookingApproved contract so TC-2.2 triggers immediately
      const approved = await sql`
        SELECT id, room_id FROM contracts
        WHERE status = 'BookingApproved'
        ORDER BY id DESC
        LIMIT 1
      `;
      if (approved.length === 0) {
        return NextResponse.json({
          success: false,
          message: 'ไม่พบรายการจองที่รอชำระค่าจอง (กรุณาอนุมัติคำขอจองก่อน)',
        }, { status: 400 });
      }
      await sql`
        UPDATE contracts
        SET expires_at = DATE_SUB(NOW(), INTERVAL 20 MINUTE),
            status = 'Expired'
        WHERE id = ${approved[0].id}
      `;
      await sql`UPDATE rooms SET status = 'Available' WHERE id = ${approved[0].room_id}`;
      return NextResponse.json({
        success: true,
        message: 'จำลองจองเกิน 10 นาทีสำเร็จ: เปลี่ยนสถานะเป็น Expired และปล่อยห้องว่างแล้ว',
        redirect: '/owner/bookings',
      });
    }

    if (scenario === 'overdue_bill') {
      const targetRoomNum = testRoom?.room_number || '101';
      const targetDormId = testRoom?.dorm_id || 1;
      const cycle = new Date().toISOString().slice(0, 7);
      await sql`
        INSERT INTO bills (dorm_id, room_number, title, amount, bill_type, status, billing_cycle, due_date, late_fee_rate, sent_at)
        VALUES (
          ${targetDormId},
          ${targetRoomNum},
          ${'[DEMO] บิลค่าเช่าค้างชำระ (เลยกำหนด)'},
          3850,
          'monthly',
          'Overdue',
          ${cycle},
          DATE_SUB(CURDATE(), INTERVAL 10 DAY),
          50,
          DATE_SUB(NOW(), INTERVAL 15 DAY)
        )
      `;
      return NextResponse.json({
        success: true,
        message: `สร้างบิลค้างชำระห้อง ${targetRoomNum} (เลยกำหนด 10 วัน) สำเร็จ`,
        redirect: '/owner/billing',
      });
    }

    if (scenario === 'maintenance_charge') {
      const targetRoom = testRoom || (await sql`SELECT id, room_number, dorm_id FROM rooms LIMIT 1`)[0];
      if (!targetRoom) {
        return NextResponse.json({ success: false, message: 'ไม่พบข้อมูลห้องพักในระบบ' }, { status: 404 });
      }
      const activeContract = await sql`
        SELECT id, tenant_id FROM contracts WHERE status = 'Active' ORDER BY id DESC LIMIT 1
      `;
      await sql`
        INSERT INTO maintenance_requests (
          dorm_id, room_id, contract_id, tenant_id, kind, issue_type, description,
          state, status, charge_proposed, charge_note, created_at
        )
        VALUES (
          ${targetRoom.dorm_id || 1},
          ${targetRoom.id},
          ${activeContract[0]?.id || null},
          ${activeContract[0]?.tenant_id || null},
          'repair',
          'แอร์ / เครื่องใช้ไฟฟ้า',
          '[DEMO] เปลี่ยนรีโมทแอร์ชำรุด (รอเจ้าของหอตัดสินค่าใช้จ่าย)',
          'Done',
          'In Progress',
          450,
          '[DEMO] ค่าอะไหล่รีโมทแอร์ 450 บาท',
          NOW()
        )
      `;
      return NextResponse.json({
        success: true,
        message: 'สร้างงานซ่อมสถานะ "รอตรวจสอบค่าใช้จ่าย" (฿450) สำเร็จ',
        redirect: '/owner/maintenance',
      });
    }

    if (scenario === 'reset') {
      await sql`DELETE FROM bills WHERE title LIKE '[DEMO]%'`;
      await sql`DELETE FROM maintenance_requests WHERE description LIKE '[DEMO]%'`;
      return NextResponse.json({
        success: true,
        message: 'ล้างข้อมูลจำลอง [DEMO] เรียบร้อยแล้ว',
      });
    }

    return NextResponse.json({ success: false, message: `ไม่รู้จักสถานการณ์: ${scenario}` }, { status: 400 });
  } catch (error: unknown) {
    const msg = error instanceof Error ? error.message : 'เกิดข้อผิดพลาดในการสร้างสถานการณ์จำลอง';
    console.error('[Demo Scenario API Error]', error);
    return NextResponse.json({ success: false, message: msg }, { status: 500 });
  }
}


import { NextRequest, NextResponse } from 'next/server';
import { getDb } from '@/lib/db';
import { auth } from '@/auth';
import { expireDueBookings } from '@/lib/bookings';
import { expireDueMoveIns } from '@/lib/moveIn';
import { capCheck, depositFor } from '@/lib/billing';
import { isHiddenTestRoom } from '@/lib/test-rooms';
import { badRoomNumber, roomStatusFor } from '@/lib/room-fields';
import { ymdTh } from '@/lib/thai-date';

export async function GET(req: NextRequest) {
  try {
    const { searchParams } = new URL(req.url);
    const dormIdParam = searchParams.get('dormId');
    
    let targetDormId = 1;
    if (dormIdParam) {
      targetDormId = parseInt(dormIdParam, 10) || 1;
    } else {
      const session = await auth();
      const userDormId = (session?.user as any)?.dormId;
      if (userDormId) {
        targetDormId = parseInt(userDormId, 10) || 1;
      }
    }

    const sql = getDb();
    // No scheduler: bookings past their deadline are expired whenever rooms are read
    await expireDueBookings().catch((e) => console.warn('[expire bookings]', e));
    await expireDueMoveIns().catch((e) => console.warn('[expire move-ins]', e));

    // ── Rule 16.4: Auto-recover rooms from Maintenance to Available when ready_to_occupy_date <= CURRENT_DATE ──
    try {
      await sql`
        UPDATE rooms 
        SET status = 'Available', ready_to_occupy_date = NULL, tenant_id = NULL
        WHERE status = 'Maintenance' 
          AND ready_to_occupy_date IS NOT NULL 
          AND ready_to_occupy_date <= CURRENT_DATE()
      `;
    } catch (recoverErr) {
      console.warn('Auto recovery error for maintenance rooms:', recoverErr);
    }

    const isExplore = searchParams.get('explore') === 'true';

    let query;
    if (isExplore) {
      query = sql`
        SELECT 
          r.id, r.room_number, r.room_type, r.price, r.status, r.floor, r.image_url, r.created_at, r.ready_to_occupy_date, r.amenities,
          COALESCE(r.deposit_amount, 3000) as deposit_amount,
          COALESCE(r.booking_fee, 1000) as booking_fee,
          mor.move_out_date,
          mor.status as move_out_status,
          mor.id as move_out_request_id,
          CASE 
            WHEN r.status IN ('Available', 'ว่าง') THEN 'Available'
            WHEN r.status = 'Maintenance' AND (r.ready_to_occupy_date IS NULL OR r.ready_to_occupy_date <= CURRENT_DATE()) THEN 'Available'
            WHEN r.status IN ('MovingOut', 'Moving Out', 'กำลังจะย้ายออก') OR mor.id IS NOT NULL THEN 'MovingOut'
            ELSE r.status
          END as display_status
        FROM rooms r
        LEFT JOIN (
          SELECT room_id, MAX(move_out_date) as move_out_date, MAX(status) as status, MAX(id) as id
          FROM move_out_requests
          WHERE status IN ('Pending', 'Approved')
          GROUP BY room_id
        ) mor ON mor.room_id = r.id
        WHERE (
          r.status IN ('Available', 'ว่าง', 'MovingOut', 'Moving Out', 'กำลังจะย้ายออก') 
          OR (r.status = 'Maintenance' AND r.ready_to_occupy_date <= CURRENT_DATE())
          OR mor.id IS NOT NULL
        )
        ORDER BY 
          r.floor ASC,
          (r.room_number REGEXP '^[0-9]+$') DESC,
          CAST(r.room_number AS UNSIGNED) ASC, 
          r.room_number ASC
      `;
    } else {
      query = sql`
        SELECT 
          r.id, r.room_number, r.room_type, r.price, r.status, r.floor, r.image_url, r.created_at, r.ready_to_occupy_date, r.amenities,
          COALESCE(r.deposit_amount, 3000) as deposit_amount,
          COALESCE(r.booking_fee, 1000) as booking_fee,
          mor.move_out_date,
          mor.status as move_out_status,
          mor.id as move_out_request_id,
          t.id AS tenant_id,
          t.name AS tenant_name,
          t.phone AS tenant_phone,
          t.email AS tenant_email,
          t.status AS tenant_status,
          c.id AS contract_id,
          c.start_date AS contract_start_date,
          c.end_date AS contract_end_date,
          c.deposit_amount AS contract_deposit,
          CASE 
            WHEN r.status IN ('Available', 'ว่าง') THEN 'Available'
            WHEN r.status IN ('MovingOut', 'Moving Out', 'กำลังจะย้ายออก') OR mor.id IS NOT NULL THEN 'MovingOut'
            ELSE r.status
          END as display_status
        FROM rooms r
        LEFT JOIN (
          SELECT room_id, MAX(move_out_date) as move_out_date, MAX(status) as status, MAX(id) as id
          FROM move_out_requests
          WHERE status IN ('Pending', 'Approved')
          GROUP BY room_id
        ) mor ON mor.room_id = r.id
        LEFT JOIN (
          SELECT t1.id, t1.room_id, t1.name, t1.phone, t1.email, t1.status FROM tenants t1
          INNER JOIN (
            SELECT room_id, MAX(id) as max_id FROM tenants WHERE status IN ('active', 'Active') GROUP BY room_id
          ) t2 ON t1.id = t2.max_id
        ) t ON t.room_id = r.id
        LEFT JOIN (
          SELECT c1.id, c1.room_id, c1.start_date, c1.end_date, c1.deposit_amount FROM contracts c1
          INNER JOIN (
            SELECT room_id, MAX(id) as max_id FROM contracts WHERE status IN ('Active', 'active') GROUP BY room_id
          ) c2 ON c1.id = c2.max_id
        ) c ON c.room_id = r.id
        WHERE (r.dorm_id = ${targetDormId} OR r.dorm_id IS NULL)
        ORDER BY 
          r.floor ASC,
          (r.room_number REGEXP '^[0-9]+$') DESC,
          CAST(r.room_number AS UNSIGNED) ASC, 
          r.room_number ASC
      `;
    }

    const rooms = await query;
    // commit 26c: in production test rooms (T01) are listed for the owner / manager only
    const viewerRole = String(((await auth().catch(() => null))?.user as any)?.role || '');
    const staff = viewerRole === 'owner' || viewerRole === 'manager';
    return NextResponse.json({ success: true, data: staff ? rooms : (rooms as any[]).filter((r) => !isHiddenTestRoom(r.room_number)) });

  } catch (error: any) {
    console.error('[API Rooms GET Error]', error);
    return NextResponse.json({ success: false, message: 'Failed to fetch rooms' }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  try {
    const session = await auth();
    const userRole = (session?.user as any)?.role;
    if (!session || userRole !== 'owner') { // commit 29b-2: owner only (24b); manager / researcher read only
      return NextResponse.json({ success: false, message: 'Unauthorized: Only owners can create rooms' }, { status: 401 });
    }

    const body = await req.json();
    const { room_number, room_type, price, status, floor, image_url, deposit_amount, booking_fee, amenities, ready_to_occupy_date } = body;
    const dormId = parseInt(body.dorm_id || (session.user as any)?.dormId || '0', 10) || 1;

    if (!room_number || !room_type || price === undefined) {
      return NextResponse.json({ success: false, message: 'Missing required fields' }, { status: 400 });
    }
    // commit 24: no negative rent / deposit / floor (same rule as the rooms page)
    const bad = badRoomNumber(body);
    if (bad) {
      return NextResponse.json({ success: false, message: bad.message, field: bad.field }, { status: 400 });
    }
    // commit 28a: a new room is "ว่าง" or "ปิดปรับปรุง" only — occupied / booked come from contracts
    const st = roomStatusFor(status);
    if (!st.ok) return NextResponse.json({ success: false, message: st.message, field: 'status' }, { status: 400 });

    const sql = getDb();

    // Check if room number already exists in this dorm
    const existing = await sql`SELECT id FROM rooms WHERE room_number = ${room_number} AND (dorm_id = ${dormId} OR dorm_id IS NULL)`;
    if (existing.length > 0) {
      return NextResponse.json({ success: false, message: 'หมายเลขห้องนี้มีอยู่ในระบบแล้ว' }, { status: 409 });
    }

    const deposit = deposit_amount !== undefined && deposit_amount !== null && deposit_amount !== '' ? parseFloat(deposit_amount) : 3000;
    const fee = booking_fee !== undefined && booking_fee !== null && booking_fee !== '' ? parseFloat(booking_fee) : 1000;
    if (fee < 0) {
      return NextResponse.json({ success: false, message: 'ค่าจองต้องไม่น้อยกว่า 0 บาท' }, { status: 400 });
    }
    if (fee > deposit) {
      return NextResponse.json({ success: false, message: 'ค่าจองต้องไม่เกินเงินประกันสัญญา' }, { status: 400 });
    }

    // Deposit + first month's rent paid in advance may be at most 3 months of rent
    const cap = capCheck(Number(price), depositFor({ room_number, deposit_amount: deposit }));
    if (!cap.ok) {
      return NextResponse.json({ success: false, message: cap.message }, { status: 400 });
    }

    let amenitiesStr: string | null = null;
    if (amenities) {
      amenitiesStr = typeof amenities === 'string' ? amenities : JSON.stringify(amenities);
    }

    const rawReady = ymdTh(ready_to_occupy_date);
    const readyDate = rawReady && /^\d{4}-\d{2}-\d{2}$/.test(rawReady) ? rawReady : null;

    const result = await sql`
      INSERT INTO rooms (room_number, room_type, price, status, floor, image_url, dorm_id, deposit_amount, booking_fee, amenities, ready_to_occupy_date)
      VALUES (${room_number}, ${room_type}, ${price}, ${st.status}, ${floor || 1}, ${image_url || null}, ${dormId}, ${deposit}, ${fee}, ${amenitiesStr}, ${readyDate})
    `;
    
    const newRoomId = (result as any).insertId;

    return NextResponse.json({ 
      success: true, 
      message: 'Room created successfully', 
      data: { id: newRoomId, room_number, room_type, price, status, floor, deposit_amount: deposit, booking_fee: fee, ready_to_occupy_date: readyDate } 
    }, { status: 201 });

  } catch (error: any) {
    console.error('[API Rooms POST Error]', error);
    return NextResponse.json({ success: false, message: 'Failed to create room', error: error.message }, { status: 500 });
  }
}

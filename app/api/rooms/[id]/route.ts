import { NextResponse } from 'next/server';
import { getDb, getPlatformDb, getDormDb, getDormDbFromSession } from '@/lib/db';
import { auth } from '@/auth';
import { expireDueBookings } from '@/lib/bookings';
import { expireDueMoveIns } from '@/lib/moveIn';
import { capCheck, depositFor, ratesForRoom, type Rates } from '@/lib/billing';
import { isTestRoom } from '@/lib/test-rooms';
import { mapEmbedUrl, resolveMapUrl } from '@/lib/maps';
import { badRoomNumber, roomStatusFor } from '@/lib/room-fields';
import { ymdTh } from '@/lib/thai-date';

export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const resolvedParams = await params;
    const id = resolvedParams.id;
    
    const sql = getDb();
    // No scheduler: bookings past their deadline are expired whenever rooms are read
    await expireDueBookings().catch((e) => console.warn('[expire bookings]', e));
    await expireDueMoveIns().catch((e) => console.warn('[expire move-ins]', e));
    
    // Fetch room with dorm info from dormitory_profile and owner from users
    const result = await sql`
      SELECT 
        r.*, 
        COALESCE(dp.name, 'หอพักเกษร 2') as dorm_name, 
        dp.address as dorm_address, 
        dp.phone as dorm_phone,
        u.name as owner_name,
        ku.name as keeper_name, 
        ku.phone as keeper_phone, 
        ku.email as keeper_email,
        mor.move_out_date,
        mor.status as move_out_status,
        dp.water_rate,
        dp.electricity_rate,
        dp.common_fee,
        COALESCE(r.deposit_amount, 3000.00) as deposit_amount,
        COALESCE(r.booking_fee, 1000.00) as booking_fee,
        dp.pet_friendly,
        dp.has_parking,
        dp.has_air_con,
        dp.has_wifi,
        dp.has_lan,
        dp.facilities as dorm_facilities,
        dp.map_url as dorm_map_url,
        dp.description as dorm_description,
        dp.cover_image as dorm_cover_image,
        dp.promptpay_number,
        dp.promptpay_name,
        1 as dorm_id,
        CASE 
          WHEN r.status IN ('Available', 'ว่าง') THEN 'Available'
          WHEN r.status IN ('MovingOut', 'Moving Out', 'กำลังจะย้ายออก') OR mor.id IS NOT NULL THEN 'MovingOut'
          ELSE r.status
        END as display_status
      FROM rooms r
      LEFT JOIN dormitory_profile dp ON 1=1
      LEFT JOIN users u ON u.role = 'owner'
      LEFT JOIN keepers k ON 1=1
      LEFT JOIN users ku ON k.user_id = ku.id
      LEFT JOIN tenants t ON t.room_id = r.id AND t.status = 'active'
      LEFT JOIN move_out_requests mor ON (mor.room_id = r.id OR mor.tenant_id = t.id) AND mor.status IN ('Pending', 'Approved')
      WHERE r.id = ${id}
      LIMIT 1
    `;
    
    if (result.length === 0) {
      return NextResponse.json({ success: false, message: 'Room not found' }, { status: 404 });
    }

    const room = result[0];
    // A test room (T01) opens from a direct link (commit 26c); is_test_room drives the "ห้องทดสอบระบบ" badge.
    // Its demo prices come from lib/billing (the one place) instead of being written in this query.
    room.is_test_room = isTestRoom(room.room_number);
    // commit 27b: embed URL from the server (a short map link is resolved to its coordinates — lib/maps)
    room.dorm_map_embed_url = mapEmbedUrl(await resolveMapUrl(room.dorm_map_url), room.dorm_address, room.dorm_name);
    const rates = ratesForRoom({ electricityPerUnit: Number(room.electricity_rate), waterPerPerson: Number(room.water_rate), commonFee: Number(room.common_fee) } as Rates, room.room_number);
    room.electricity_rate = rates.electricityPerUnit;
    room.water_rate = rates.waterPerPerson;
    room.common_fee = rates.commonFee;
    room.deposit_amount = depositFor(room);

    return NextResponse.json({ success: true, data: room }, { status: 200 });
  } catch (error: any) {
    return NextResponse.json({ success: false, message: 'Failed to fetch room', error: error.message }, { status: 500 });
  }
}

export async function PUT(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const session = await auth();
    const userRole = (session?.user as any)?.role;
    if (!session || userRole !== 'owner') { // commit 29b-2: owner only (24b); manager / researcher read only
      return NextResponse.json({ success: false, message: 'Unauthorized' }, { status: 401 });
    }

    const resolvedParams = await params;
    const id = resolvedParams.id;
    const body = await request.json();
    const { room_number, room_type, price, status, floor, image_url, deposit_amount, booking_fee, amenities, ready_to_occupy_date } = body;

    if (!id || !room_number || !room_type || price === undefined) {
      return NextResponse.json({ success: false, message: 'Missing required fields' }, { status: 400 });
    }
    // commit 24: no negative rent / deposit / floor (same rule as the rooms page)
    const bad = badRoomNumber(body);
    if (bad) {
      return NextResponse.json({ success: false, message: bad.message, field: bad.field }, { status: 400 });
    }

    const sql = getDormDbFromSession(session);

    // commit 28a: status — a free room "ว่าง" / "ปิดปรับปรุง" only; a status from a contract cannot be changed by hand
    const currentRow = await sql`SELECT status, deposit_amount, booking_fee FROM rooms WHERE id = ${id} LIMIT 1`;
    if (currentRow.length === 0) {
      return NextResponse.json({ success: false, message: 'Room not found' }, { status: 404 });
    }
    const st = roomStatusFor(status, currentRow[0].status);
    if (!st.ok) return NextResponse.json({ success: false, message: st.message, field: 'status' }, { status: 400 });

    // Check if room number already exists for a DIFFERENT room IN THE SAME DORMITORY
    const existing = await sql`SELECT id FROM rooms WHERE room_number = ${room_number} AND id != ${id}`;
    if (existing.length > 0) {
      return NextResponse.json({ success: false, message: 'Room number already exists in this dormitory' }, { status: 409 });
    }

    const deposit = deposit_amount !== undefined && deposit_amount !== null && deposit_amount !== '' ? parseFloat(deposit_amount) : 3000;
    const fee = booking_fee !== undefined && booking_fee !== null && booking_fee !== '' ? parseFloat(booking_fee) : (currentRow[0].booking_fee !== null ? parseFloat(currentRow[0].booking_fee) : 1000);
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
    if (amenities !== undefined) {
      amenitiesStr = typeof amenities === 'string' ? amenities : JSON.stringify(amenities);
    }

    const rawReady = ymdTh(ready_to_occupy_date);
    const readyDate = rawReady && /^\d{4}-\d{2}-\d{2}$/.test(rawReady) ? rawReady : null;

    await sql`
      UPDATE rooms 
      SET room_number = ${room_number}, 
          room_type = ${room_type}, 
          price = ${price}, 
          status = ${st.status}, 
          floor = ${floor}, 
          image_url = ${image_url || null},
          deposit_amount = ${deposit},
          booking_fee = ${fee},
          amenities = ${amenitiesStr},
          ready_to_occupy_date = ${readyDate}
      WHERE id = ${id}
    `;

    const updated = await sql`SELECT * FROM rooms WHERE id = ${id} LIMIT 1`;
    if (updated.length === 0) {
      return NextResponse.json({ success: false, message: 'Room not found' }, { status: 404 });
    }

    return NextResponse.json({ success: true, message: 'Room updated successfully', data: updated[0] }, { status: 200 });
  } catch (error: any) {
    console.error('Error updating room:', error);
    return NextResponse.json({ success: false, message: 'Failed to update room', error: error.message }, { status: 500 });
  }
}

export async function DELETE(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const session = await auth();
    const userRole = (session?.user as any)?.role;
    if (!session || userRole !== 'owner') { // commit 29b-2: owner only (24b); manager / researcher read only
      return NextResponse.json({ success: false, message: 'Unauthorized' }, { status: 401 });
    }

    const resolvedParams = await params;
    const id = resolvedParams.id;

    if (!id) {
      return NextResponse.json({ success: false, message: 'Room ID is required' }, { status: 400 });
    }

    const sql = getDormDbFromSession(session);
    
    // Check if room has active contracts, bills, or readings
    const relatedContracts = await sql`SELECT id FROM contracts WHERE room_id = ${id} LIMIT 1`;
    const relatedTenants = await sql`SELECT id FROM tenants WHERE room_id = ${id} LIMIT 1`;
    if (relatedContracts.length > 0 || relatedTenants.length > 0) {
      return NextResponse.json({
        success: false,
        message: 'ไม่สามารถลบห้องพักนี้ได้เนื่องจากมีข้อมูลสัญญาเช่าหรือผู้เช่าผูกอยู่ กรุณาปรับสถานะห้องเป็นปิดปรับปรุง (Maintenance) แทน'
      }, { status: 400 });
    }

    // 31 e3: nor a room with a bill still to pay (bills are linked by room number)
    const room = (await sql`SELECT room_number FROM rooms WHERE id = ${id} LIMIT 1`)[0];
    if (!room) return NextResponse.json({ success: false, message: 'ไม่พบห้องพัก' }, { status: 404 });
    const openBills = await sql`
      SELECT id FROM bills WHERE room_number = ${room.room_number} AND LOWER(status) NOT IN ('paid', 'cancelled', 'canceled') LIMIT 1
    `;
    if (openBills.length > 0) {
      return NextResponse.json({ success: false, message: `ลบห้อง ${room.room_number} ไม่ได้ เพราะยังมีบิลค้างชำระ (บิล #${openBills[0].id})` }, { status: 400 });
    }

    await sql`DELETE FROM rooms WHERE id = ${id}`;

    return NextResponse.json({ success: true, message: `ลบห้อง ${room.room_number} แล้ว` }, { status: 200 });
  } catch (error: any) {
    console.error('Error deleting room:', error);
    return NextResponse.json({ success: false, message: 'Failed to delete room', error: error.message }, { status: 500 });
  }
}

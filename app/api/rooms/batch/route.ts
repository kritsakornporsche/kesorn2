import { NextRequest, NextResponse } from 'next/server';
import { getDb } from '@/lib/db';
import { auth } from '@/auth';
import { capCheck, depositFor } from '@/lib/billing';
import { badRoomNumber, roomStatusFor } from '@/lib/room-fields';

export async function POST(req: NextRequest) {
  try {
    const session = await auth();
    const userRole = (session?.user as any)?.role;
    if (!session || userRole !== 'owner') { // commit 29b-2: owner only (24b); manager / researcher read only
      return NextResponse.json({ success: false, message: 'Unauthorized: Only owners can batch create rooms' }, { status: 401 });
    }

    const body = await req.json();
    const { rooms, dorm_id } = body;

    if (!Array.isArray(rooms) || rooms.length === 0) {
      return NextResponse.json({ success: false, message: 'Invalid or empty rooms array' }, { status: 400 });
    }

    const userDormId = (session.user as any).dormId;
    const targetDormId = dorm_id ? parseInt(dorm_id, 10) : (userDormId ? parseInt(userDormId, 10) : null);

    if (!targetDormId) {
      return NextResponse.json({ success: false, message: 'Missing dormitory context' }, { status: 400 });
    }

    // Deposit + first month's rent paid in advance may be at most 3 months of rent (checked before anything is created)
    for (const room of rooms) {
      // commit 24: no negative rent / deposit / floor — nothing is created if any room has one
      const bad = badRoomNumber(room);
      if (bad) {
        return NextResponse.json({ success: false, message: `ห้อง ${room?.room_number ?? '-'}: ${bad.message}`, field: bad.field }, { status: 400 });
      }
      // commit 28a: new rooms are "ว่าง" or "ปิดปรับปรุง" only
      const st = roomStatusFor(room?.status);
      if (!st.ok) return NextResponse.json({ success: false, message: `ห้อง ${room?.room_number ?? '-'}: ${st.message}`, field: 'status' }, { status: 400 });
      if (!room?.room_number || room.price === undefined) continue;
      const deposit = room.deposit_amount !== undefined && room.deposit_amount !== null && room.deposit_amount !== '' ? parseFloat(room.deposit_amount) : 3000;
      const fee = room.booking_fee !== undefined && room.booking_fee !== null && room.booking_fee !== '' ? parseFloat(room.booking_fee) : 1000;
      if (fee < 0) return NextResponse.json({ success: false, message: `ห้อง ${room.room_number}: ค่าจองต้องไม่น้อยกว่า 0 บาท` }, { status: 400 });
      if (fee > deposit) return NextResponse.json({ success: false, message: `ห้อง ${room.room_number}: ค่าจองต้องไม่เกินเงินประกันสัญญา` }, { status: 400 });
      const cap = capCheck(Number(room.price), depositFor({ room_number: room.room_number, deposit_amount: deposit }));
      if (!cap.ok) {
        return NextResponse.json({ success: false, message: `ห้อง ${room.room_number}: ${cap.message}` }, { status: 400 });
      }
    }

    const sql = getDb();
    let createdCount = 0;
    let skippedCount = 0;
    const errors: string[] = [];

    for (const room of rooms) {
      const { room_number, room_type, price, status, floor, image_url, deposit_amount, booking_fee, amenities } = room;

      if (!room_number || !room_type || price === undefined) {
        skippedCount++;
        continue;
      }

      // Check if room number already exists in this dorm
      // status: checked for every room above (roomStatusFor — Available / Maintenance only)
      const existing = await sql`SELECT id FROM rooms WHERE room_number = ${room_number} AND dorm_id = ${targetDormId}`;
      if (existing && existing.length > 0) {
        skippedCount++;
        continue;
      }

      const deposit = deposit_amount !== undefined && deposit_amount !== null && deposit_amount !== '' ? parseFloat(deposit_amount) : 3000;
      const fee = booking_fee !== undefined && booking_fee !== null && booking_fee !== '' ? parseFloat(booking_fee) : 1000;

      let amenitiesStr: string | null = null;
      if (amenities) {
        amenitiesStr = typeof amenities === 'string' ? amenities : JSON.stringify(amenities);
      }

      await sql`
        INSERT INTO rooms (room_number, room_type, price, status, floor, image_url, dorm_id, deposit_amount, booking_fee, amenities)
        VALUES (${room_number}, ${room_type}, ${price}, ${status || 'Available'}, ${floor || 1}, ${image_url || null}, ${targetDormId}, ${deposit}, ${fee}, ${amenitiesStr})
      `;
      createdCount++;
    }

    return NextResponse.json({
      success: true,
      createdCount,
      skippedCount,
      message: `เพิ่มห้องพักสำเร็จ ${createdCount} ห้อง${skippedCount > 0 ? ` (ข้ามห้องที่มีอยู่แล้ว ${skippedCount} ห้อง)` : ''}`,
    }, { status: 201 });

  } catch (error: any) {
    console.error('[API Rooms Batch POST Error]', error);
    return NextResponse.json({ success: false, message: 'Failed to batch create rooms', error: error.message }, { status: 500 });
  }
}

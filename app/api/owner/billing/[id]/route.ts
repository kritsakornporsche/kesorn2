import { auth } from '@/auth';
import { requireRole } from '@/lib/authz';
import { isStatus } from '@/lib/bill-status';
import { getDb } from '@/lib/db';
import { NextResponse } from 'next/server';

/** 31 e8: the most a single bill may be edited to (same ceiling as a maintenance charge) */
const MAX_BILL_AMOUNT = 1_000_000;

export async function PUT(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const session = await auth();
  if (!session || !session.user) {
    return NextResponse.json({ success: false, message: 'Unauthorized' }, { status: 401 });
  }
  const guard = await requireRole(['owner', 'manager']);
  if ('response' in guard) return guard.response;
  const sql = getDb();

  const { id } = await params;
  const billId = parseInt(id, 10);
  if (isNaN(billId)) {
    return NextResponse.json({ success: false, message: 'Invalid bill ID' }, { status: 400 });
  }

  try {
    const body = await req.json();
    const { status, slip_url, title, amount, due_date } = body;

    if (!status && title === undefined && amount === undefined) {
      return NextResponse.json({ success: false, message: 'No fields to update' }, { status: 400 });
    }

    // 31 e8: the amount is checked on the server too — a number, not negative, whole satang, at most 1,000,000 baht
    if (amount !== undefined) {
      const n = typeof amount === 'number' ? amount : typeof amount === 'string' && amount.trim() !== '' ? Number(amount) : NaN;
      const wholeSatang = Math.abs(n * 100 - Math.round(n * 100)) < 1e-6;
      if (!Number.isFinite(n)) return NextResponse.json({ success: false, message: 'ยอดบิลต้องเป็นตัวเลข' }, { status: 400 });
      if (n < 0) return NextResponse.json({ success: false, message: 'ยอดบิลห้ามติดลบ' }, { status: 400 });
      if (n > MAX_BILL_AMOUNT) return NextResponse.json({ success: false, message: `ยอดบิลต้องไม่เกิน ${MAX_BILL_AMOUNT.toLocaleString('th-TH')} บาท` }, { status: 400 });
      if (!wholeSatang) return NextResponse.json({ success: false, message: 'ยอดบิลมีทศนิยมได้ไม่เกิน 2 ตำแหน่ง' }, { status: 400 });
    }

    let normalizedStatus = status;
    if (typeof status === 'string') {
      const lower = status.toLowerCase();
      if (lower === 'paid') normalizedStatus = 'Paid';
      else if (lower === 'unpaid' || lower === 'pending') normalizedStatus = 'Unpaid';
      else if (lower === 'overdue') normalizedStatus = 'Overdue';
      else if (lower === 'cancelled' || lower === 'canceled') normalizedStatus = 'Cancelled';
    }

    // Payments are recorded only through recordPayment (slip verification / receiving money)
    if (normalizedStatus === 'Paid') {
      return NextResponse.json({ success: false, message: 'บันทึกการชำระผ่านการรับเงินเท่านั้น' }, { status: 400 });
    }

    // Paid bills are locked; the owner can reverse a payment with /api/owner/billing/unpay
    const existing = await sql`SELECT status FROM bills WHERE id = ${billId} LIMIT 1`;
    if (existing.length === 0) {
      return NextResponse.json({ success: false, message: 'ไม่พบบิล' }, { status: 404 });
    }
    if (isStatus(existing[0].status, 'paid') || isStatus(existing[0].status, 'partial')) {
      return NextResponse.json({ success: false, message: 'บิลที่ชำระแล้วแก้ไขไม่ได้' }, { status: 400 });
    }

    if (normalizedStatus) {
      if (slip_url !== undefined) {
        await sql`
          UPDATE bills 
          SET status = ${normalizedStatus}, slip_url = ${slip_url}
          WHERE id = ${billId}
        `;
      } else {
        await sql`
          UPDATE bills 
          SET status = ${normalizedStatus}
          WHERE id = ${billId}
        `;
      }
    }

    if (title !== undefined && amount !== undefined && due_date !== undefined) {
      await sql`
        UPDATE bills 
        SET title = ${title}, amount = ${amount}, due_date = ${due_date}
        WHERE id = ${billId}
      `;
    }

    const updatedBills = await sql`
      SELECT b.*, t.name as tenant_name, COALESCE(t.user_id, u.id) as tenant_user_id, COALESCE(b.room_number, r.room_number) as room_number
      FROM bills b
      LEFT JOIN tenants t ON b.tenant_id = t.id
      LEFT JOIN users u ON LOWER(t.email) = LOWER(u.email)
      LEFT JOIN rooms r ON r.id = t.room_id
      WHERE b.id = ${billId}
      LIMIT 1
    `;

    const currentBill = updatedBills[0];

    // Real-time notification and accounting sync
    if (currentBill && normalizedStatus) {
      const tenantUserId = currentBill.tenant_user_id;

      if (normalizedStatus === 'Cancelled') {
        // Handle bill cancellation: remove accounting transaction & notify tenant
        try {
          await sql`DELETE FROM accounting_transactions WHERE reference_type = 'bill' AND reference_id = ${billId}`;
        } catch (e) {
          console.warn('[Billing Cancel Accounting Sync] Warn:', e);
        }
        try {
          await sql`UPDATE maintenance_requests SET bill_id = NULL WHERE bill_id = ${billId}`;
        } catch (e) {}
        try {
          await sql`UPDATE cleaning_jobs SET bill_id = NULL WHERE bill_id = ${billId}`;
        } catch (e) {}
        if (tenantUserId) {
          try {
            await sql`
              INSERT INTO notifications (user_id, title, message, type, is_read, link, created_at)
              VALUES (
                ${tenantUserId},
                'ใบแจ้งหนี้ถูกยกเลิก',
                ${'ใบแจ้งหนี้รอบ ' + (currentBill.billing_cycle || '-') + ' ถูกยกเลิกเรียบร้อยแล้ว'},
                'bill_cancelled',
                0,
                '/tenant/billing',
                NOW()
              )
            `;
          } catch (e) {
            console.warn('[Billing Cancel Notification] Warn:', e);
          }
        }
      } else if (normalizedStatus === 'Unpaid' && slip_url === null) {
        // Notify tenant about slip rejection
        if (tenantUserId) {
          try {
            await sql`
              INSERT INTO notifications (user_id, title, message, type, is_read, link, created_at)
              VALUES (
                ${tenantUserId},
                'สลิปการชำระเงินถูกปฏิเสธ',
                ${'สลิปการชำระเงินบิลประจำรอบ ' + (currentBill.billing_cycle || '-') + ' ไม่ผ่านการตรวจสอบ กรุณาอัปโหลดสลิปใหม่อีกครั้ง'},
                'payment_rejected',
                0,
                '/tenant/billing',
                NOW()
              )
            `;
          } catch (e) {
            console.warn('[Billing Reject Notification] Warn:', e);
          }
        }
      }
    }

    return NextResponse.json({ success: true, data: currentBill || { id: billId, status: normalizedStatus } });
  } catch (err: any) {
    console.error('[Billing API PUT] Error:', err);
    return NextResponse.json({ success: false, message: err.message }, { status: 500 });
  }
}

export async function DELETE(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const session = await auth();
  if (!session || !session.user) {
    return NextResponse.json({ success: false, message: 'Unauthorized' }, { status: 401 });
  }
  const guard = await requireRole(['owner', 'manager']);
  if ('response' in guard) return guard.response;
  const sql = getDb();

  const { id } = await params;
  const billId = parseInt(id, 10);
  if (isNaN(billId)) {
    return NextResponse.json({ success: false, message: 'Invalid bill ID' }, { status: 400 });
  }

  try {
    const existing = await sql`SELECT status FROM bills WHERE id = ${billId} LIMIT 1`;
    if (existing.length > 0 && (isStatus(existing[0].status, 'paid') || isStatus(existing[0].status, 'partial'))) {
      return NextResponse.json({ success: false, message: 'บิลที่ชำระแล้วลบไม่ได้' }, { status: 400 });
    }

    // Nullify references in maintenance_requests and cleaning_jobs to prevent orphaned keys
    try {
      await sql`UPDATE maintenance_requests SET bill_id = NULL WHERE bill_id = ${billId}`;
    } catch (e) {
      console.warn('[Billing DELETE] maintenance_requests update:', e);
    }
    try {
      await sql`UPDATE cleaning_jobs SET bill_id = NULL WHERE bill_id = ${billId}`;
    } catch (e) {
      console.warn('[Billing DELETE] cleaning_jobs update:', e);
    }
    try {
      await sql`DELETE FROM accounting_transactions WHERE reference_type = 'bill' AND reference_id = ${billId}`;
    } catch (e) {
      console.warn('[Billing DELETE] accounting_transactions delete:', e);
    }

    await sql`DELETE FROM bills WHERE id = ${billId}`;
    return NextResponse.json({ success: true, message: 'Bill deleted successfully' });
  } catch (err: any) {
    console.error('[Billing API DELETE] Error:', err);
    return NextResponse.json({ success: false, message: err.message }, { status: 500 });
  }
}


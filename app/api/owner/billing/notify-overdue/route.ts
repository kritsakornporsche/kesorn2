import { NextResponse } from 'next/server';
import { getDb } from '@/lib/db';
import { requireRole } from '@/lib/authz';
import { daysPastDue, getRates } from '@/lib/billing';
import { getPaymentSummaries, outstandingFor } from '@/lib/payments';
import { createUserNotification } from '@/lib/notifications';
import { formatBaht } from '@/lib/format';
import { isTestRoom } from '@/lib/test-rooms';

type NotifyMode = 'both' | 'notify' | 'announce';

interface OverdueRow {
  id: number;
  dorm_id: number | null;
  title: string | null;
  amount: string | number;
  bill_type: string | null;
  status: string | null;
  due_date: string | Date | null;
  late_fee_rate: string | number | null;
  room_number: string | null;
  tenant_name: string | null;
  tenant_user_id: number | null;
  tenant_email: string | null;
}

export async function POST(req: Request) {
  const guard = await requireRole(['owner', 'manager']);
  if ('response' in guard) return guard.response;

  try {
    const body = await req.json().catch(() => ({}));
    const mode: NotifyMode =
      body.mode === 'notify' || body.mode === 'announce' || body.mode === 'both' ? body.mode : 'both';
    const rawIds: number[] = Array.isArray(body.billIds)
      ? body.billIds.map(Number).filter((n: number) => Number.isInteger(n) && n > 0)
      : [];
    const customTitle = typeof body.title === 'string' ? body.title.trim().slice(0, 200) : '';
    const customMessage = typeof body.message === 'string' ? body.message.trim().slice(0, 2000) : '';

    const sql = getDb();
    const now = new Date();

    const rows = (rawIds.length > 0
      ? await sql(
          `SELECT b.id, b.dorm_id, b.title, b.amount, b.bill_type, b.status, b.due_date, b.late_fee_rate, b.room_number,
                  t.name AS tenant_name, COALESCE(t.user_id, u.id) AS tenant_user_id, COALESCE(t.email, u.email) AS tenant_email
           FROM bills b
           LEFT JOIN tenants t ON t.id = b.tenant_id
           LEFT JOIN users u ON LOWER(t.email) = LOWER(u.email)
           WHERE b.id IN (${rawIds.map(() => '?').join(',')})
             AND LOWER(b.status) IN ('unpaid', 'overdue', 'pending', 'partial')`,
          rawIds
        )
      : await sql`
          SELECT b.id, b.dorm_id, b.title, b.amount, b.bill_type, b.status, b.due_date, b.late_fee_rate, b.room_number,
                 t.name AS tenant_name, COALESCE(t.user_id, u.id) AS tenant_user_id, COALESCE(t.email, u.email) AS tenant_email
          FROM bills b
          LEFT JOIN tenants t ON t.id = b.tenant_id
          LEFT JOIN users u ON LOWER(t.email) = LOWER(u.email)
          WHERE LOWER(b.status) IN ('unpaid', 'overdue', 'pending', 'partial')
            AND b.due_date IS NOT NULL
        `) as OverdueRow[];

    const rates = await getRates(sql);
    const summaries = await getPaymentSummaries(sql, rows.map((r) => Number(r.id)));

    const targets = rows
      .filter((b) => rawIds.length > 0 || (!isTestRoom(String(b.room_number || '')) && daysPastDue(b.due_date as string, now) > 0))
      .map((b) => {
        const s = summaries.get(Number(b.id));
        const owed = outstandingFor(b, s?.paid_total || 0, now, rates);
        const days = b.due_date ? daysPastDue(b.due_date as string, now) : 0;
        return {
          id: Number(b.id),
          dorm_id: Number(b.dorm_id || 1),
          room_number: String(b.room_number || '-'),
          tenant_name: String(b.tenant_name || '-'),
          tenant_user_id: b.tenant_user_id ? Number(b.tenant_user_id) : null,
          tenant_email: b.tenant_email ? String(b.tenant_email) : undefined,
          title: String(b.title || 'บิลค้างชำระ'),
          days_overdue: Math.max(0, days),
          outstanding: owed.outstanding,
        };
      })
      .filter((t) => t.outstanding > 0);

    if (targets.length === 0) {
      return NextResponse.json(
        { success: false, message: 'ไม่พบบิลค้างชำระเกินกำหนดในรายการที่เลือก' },
        { status: 400 }
      );
    }

    let notifiedCount = 0;
    if (mode === 'notify' || mode === 'both') {
      const title = customTitle || '🚨 แจ้งเตือนบิลค้างชำระเกินกำหนด';
      await Promise.all(
        targets.map(async (t) => {
          if (!t.tenant_user_id && !t.tenant_email) return;
          const msg =
            `ห้อง ${t.room_number} ค้างชำระ "${t.title}" เกินกำหนด ${t.days_overdue} วัน ` +
            `ยอดค้าง ฿${formatBaht(t.outstanding)} กรุณาชำระและแนบสลิปที่หน้าบิลของฉัน`;
          await createUserNotification({
            userId: t.tenant_user_id,
            userEmail: t.tenant_email,
            title,
            message: msg,
            type: 'overdue_reminder',
            link: '/tenant/billing',
          });
          notifiedCount++;
        })
      );
    }

    let announcementId: number | null = null;
    if (mode === 'announce' || mode === 'both') {
      const roomList = Array.from(new Set(targets.map((t) => t.room_number))).join(', ');
      const annTitle = customTitle || '📢 แจ้งเตือนผู้เช่าที่มีรายการค้างชำระเกินกำหนด';
      const annContent =
        customMessage ||
        `ขอความร่วมมือผู้เช่าห้อง ${roomList} ที่มีรายการค่าเช่า/ค่าสาธารณูปโภคค้างชำระเกินกำหนด ` +
          `กรุณาตรวจสอบยอดและชำระเงินผ่านระบบได้ที่เมนู "บิลของฉัน" ภายในวันนี้ หากชำระแล้วกรุณาแนบสลิปเพื่อยืนยันยอดครับ`;
      const dormId = targets[0]?.dorm_id || 1;
      const ins = await sql`
        INSERT INTO announcements (dorm_id, title, content, category, is_important, is_active)
        VALUES (${dormId}, ${annTitle}, ${annContent}, 'overdue', 1, 1)
      `;
      announcementId = Number((ins as unknown as { insertId?: number }).insertId || 0) || null;
    }

    const parts: string[] = [];
    if (mode === 'notify' || mode === 'both') parts.push(`แจ้งเตือนตรงถึงผู้เช่า ${notifiedCount} ห้อง`);
    if (mode === 'announce' || mode === 'both') parts.push('โพสต์ประกาศหน้าบอร์ดหอพักแล้ว');

    return NextResponse.json({
      success: true,
      message: parts.join(' และ '),
      data: {
        notifiedCount,
        announced: mode === 'announce' || mode === 'both',
        announcementId,
        targetCount: targets.length,
        rooms: Array.from(new Set(targets.map((t) => t.room_number))),
      },
    });
  } catch (error) {
    console.error('[POST /api/owner/billing/notify-overdue]', error);
    return NextResponse.json({ success: false, message: 'ส่งประกาศและแจ้งเตือนไม่สำเร็จ' }, { status: 500 });
  }
}

import { NextResponse } from 'next/server';
import { auth } from '@/auth';
import { requireRole } from '@/lib/authz';
import { reconcileBillsAndAccounting } from '@/lib/accounting-sync';

export async function POST(req: Request) {
  try {
    const session = await auth();
    if (!session || !session.user) {
      return NextResponse.json({ success: false, message: 'Unauthorized' }, { status: 401 });
    }
    const guard = await requireRole(['owner']);
    if ('response' in guard) return guard.response;

    const body = await req.json().catch(() => ({}));
    const dormId = Number(body.dormId || (session.user as any)?.dormId || 1);

    const result = await reconcileBillsAndAccounting(dormId);

    return NextResponse.json({
      success: true,
      message: result.syncedCount > 0
        ? `กระทบยอดสำเร็จ: ซิงก์เพิ่ม ${result.syncedCount} รายการเข้าสู่ระบบบัญชีเรียบร้อยแล้ว`
        : 'ระบบตรวจสอบแล้ว: ยอดบิลและยอดบัญชีตรงกัน 100% ครบถ้วนแล้ว',
      result,
    });
  } catch (err: any) {
    console.error('[Accounting Reconcile API Error]', err);
    return NextResponse.json({ success: false, message: err.message }, { status: 500 });
  }
}

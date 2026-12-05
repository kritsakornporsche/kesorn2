import { NextRequest, NextResponse } from 'next/server';
import { promises as fs } from 'fs';
import path from 'path';
import mysql from 'mysql2/promise';
import { requireRole } from '@/lib/authz';

const ALLOWED_ROLES = ['owner', 'researcher', 'admin', 'platform_admin'] as const;
const SNAPSHOT_PATH = path.join(process.cwd(), 'storage', 'demo-snapshot.json');

function isSafeDevDb(): { ok: boolean; reason?: string; url?: string } {
  if (process.env.NODE_ENV === 'production' && process.env.NEXT_PUBLIC_DEMO_PANEL !== 'true') {
    return { ok: false, reason: 'ปิดใช้งาน Snapshot ในโหมด Production' };
  }
  const url = process.env.DATABASE_URL || '';
  if (!url) {
    return { ok: false, reason: 'ไม่พบ DATABASE_URL' };
  }
  try {
    const parsed = new URL(url);
    const host = parsed.hostname.toLowerCase();
    const dbName = parsed.pathname.replace(/^\//, '').toLowerCase();
    const isLocal = host === 'localhost' || host === '127.0.0.1';
    const isDevName = dbName.includes('dev') || dbName.includes('test') || dbName.includes('local');
    if (!isLocal && !isDevName) {
      return { ok: false, reason: 'อนุญาตให้ใช้ Snapshot เฉพาะฐานข้อมูล localhost หรือ dev เท่านั้น' };
    }
    return { ok: true, url };
  } catch {
    return { ok: false, reason: 'DATABASE_URL ไม่ถูกต้อง' };
  }
}

interface SnapshotData {
  savedAt: string;
  database: string;
  tables: Record<string, Record<string, unknown>[]>;
}

export async function GET() {
  if (process.env.NODE_ENV === 'production') {
    const authRes = await requireRole([...ALLOWED_ROLES]);
    if ('response' in authRes) return authRes.response;
  }

  const check = isSafeDevDb();
  if (!check.ok) {
    return NextResponse.json({ success: false, message: check.reason }, { status: 403 });
  }

  try {
    const raw = await fs.readFile(SNAPSHOT_PATH, 'utf8');
    const parsed = JSON.parse(raw) as SnapshotData;
    return NextResponse.json({
      success: true,
      exists: true,
      savedAt: parsed.savedAt,
      tableCount: Object.keys(parsed.tables || {}).length,
    });
  } catch {
    return NextResponse.json({ success: true, exists: false, savedAt: null, tableCount: 0 });
  }
}

export async function POST(req: NextRequest) {
  if (process.env.NODE_ENV === 'production') {
    const authRes = await requireRole([...ALLOWED_ROLES]);
    if ('response' in authRes) return authRes.response;
  }

  const check = isSafeDevDb();
  if (!check.ok || !check.url) {
    return NextResponse.json({ success: false, message: check.reason }, { status: 403 });
  }

  const body = await req.json().catch(() => ({}));
  const action = String(body.action || '');
  let conn: mysql.Connection | null = null;

  try {
    conn = await mysql.createConnection(check.url);
    const [dbRows] = await conn.query('SELECT DATABASE() AS db');
    const dbName = (dbRows as { db: string }[])[0]?.db || 'unknown';

    if (action === 'save') {
      const [tableRows] = await conn.query('SHOW FULL TABLES WHERE Table_type = "BASE TABLE"');
      const tableNames = (tableRows as Record<string, string>[]).map((r) => Object.values(r)[0]);

      const tables: Record<string, Record<string, unknown>[]> = {};
      for (const tbl of tableNames) {
        const [rows] = await conn.query(`SELECT * FROM \`${tbl}\``);
        tables[tbl] = rows as Record<string, unknown>[];
      }

      const payload: SnapshotData = {
        savedAt: new Date().toISOString(),
        database: dbName,
        tables,
      };

      await fs.mkdir(path.dirname(SNAPSHOT_PATH), { recursive: true });
      await fs.writeFile(SNAPSHOT_PATH, JSON.stringify(payload), 'utf8');

      return NextResponse.json({
        success: true,
        message: `บันทึก Snapshot สำเร็จ (${tableNames.length} ตาราง)`,
        savedAt: payload.savedAt,
        tableCount: tableNames.length,
      });
    }

    if (action === 'restore') {
      let raw: string;
      try {
        raw = await fs.readFile(SNAPSHOT_PATH, 'utf8');
      } catch {
        return NextResponse.json(
          { success: false, message: 'ยังไม่มีไฟล์ Snapshot กรุณากด "เซฟจุดเริ่มอัด" ก่อน' },
          { status: 404 }
        );
      }

      const snapshot = JSON.parse(raw) as SnapshotData;
      const tableEntries = Object.entries(snapshot.tables || {});

      await conn.query('SET FOREIGN_KEY_CHECKS = 0');
      try {
        for (const [tbl, rows] of tableEntries) {
          await conn.query(`TRUNCATE TABLE \`${tbl}\``);
          if (!rows || rows.length === 0) continue;

          const cols = Object.keys(rows[0]);
          const colList = cols.map((c) => `\`${c}\``).join(', ');
          const placeholders = `(${cols.map(() => '?').join(', ')})`;

          // Insert in batches of 100 rows
          const batchSize = 100;
          for (let i = 0; i < rows.length; i += batchSize) {
            const batch = rows.slice(i, i + batchSize);
            const values: unknown[] = [];
            for (const row of batch) {
              for (const col of cols) {
                const v = row[col];
                if (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}/.test(v)) {
                  values.push(new Date(v));
                } else if (v !== null && typeof v === 'object' && !(v instanceof Date)) {
                  values.push(JSON.stringify(v));
                } else {
                  values.push(v);
                }
              }
            }
            const multiPlaceholders = batch.map(() => placeholders).join(', ');
            await conn.query(`INSERT INTO \`${tbl}\` (${colList}) VALUES ${multiPlaceholders}`, values);
          }
        }
      } finally {
        await conn.query('SET FOREIGN_KEY_CHECKS = 1');
      }

      return NextResponse.json({
        success: true,
        message: 'กู้คืนข้อมูลกลับสู่จุดเริ่มอัดคลิปเรียบร้อยแล้ว',
        savedAt: snapshot.savedAt,
      });
    }

    return NextResponse.json({ success: false, message: 'action ไม่ถูกต้อง (ใช้ save หรือ restore)' }, { status: 400 });
  } catch (error: unknown) {
    const msg = error instanceof Error ? error.message : 'เกิดข้อผิดพลาดในการจัดการ Snapshot';
    console.error('[Demo Snapshot API Error]', error);
    return NextResponse.json({ success: false, message: msg }, { status: 500 });
  } finally {
    if (conn) await conn.end().catch(() => {});
  }
}

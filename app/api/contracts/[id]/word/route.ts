import { NextResponse } from 'next/server';
import { canViewContract } from '@/lib/contract-files';
import { contractPrintData } from '@/lib/contract-print';
import { buildContractText, type FormSegment } from '@/lib/settings-fields';

function escapeHtml(s: string): string {
  return String(s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function renderBlanks(text: string): string {
  return String(text)
    .split(/(\.{3,})/)
    .map((part) => {
      if (/^\.{3,}$/.test(part)) {
        const dots = '.'.repeat(Math.min(Math.max(part.length, 6), 45));
        return `<span style="letter-spacing:0.5pt;">${dots}</span>`;
      }
      return escapeHtml(part);
    })
    .join('');
}

function renderFormLine(segs: FormSegment[]): string {
  return segs
    .map((seg) => {
      if (typeof seg === 'string') return renderBlanks(seg);
      return `<span style="border-bottom:1pt dotted #0f172a;padding:0 6pt;">${escapeHtml(seg.value)}</span>`;
    })
    .join('');
}

// GET — Word (.doc) contract generated from the exact buildContractText() template
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const contractId = Number((await params).id);
    const access = await canViewContract(contractId);
    if (!access.ok) {
      return NextResponse.json(
        { success: false, message: access.status === 401 ? 'กรุณาเข้าสู่ระบบ' : 'ไม่พบสัญญา' },
        { status: access.status }
      );
    }

    const data = await contractPrintData(contractId);
    if (!data) {
      return NextResponse.json({ success: false, message: 'ไม่พบสัญญา' }, { status: 404 });
    }

    const text = buildContractText(data.input);
    const clausesHtml = text.clauses
      .map((c) =>
        c.paragraphs
          .map((p, idx) => `<p style="margin:0 0 4pt 0;${idx === 0 ? 'text-indent:28pt;' : ''}">${renderBlanks(p)}</p>`)
          .join('')
      )
      .join('');

    const partyHtml = text.partyForm
      .map((segs) => `<p style="margin:0 0 3pt 0;">${renderFormLine(segs)}</p>`)
      .join('');

    const signaturesHtml = text.signatures
      .map(
        (row) => `
        <tr>
          ${row
            .map(
              (s) => `
            <td style="width:50%;text-align:center;padding:12pt 8pt;vertical-align:top;">
              <p style="margin:0 0 4pt 0;">ลงชื่อ ........................................ ${escapeHtml(s.role)}</p>
              <p style="margin:0;">( ${/^\.+$/.test(s.name) ? '........................................' : escapeHtml(s.name)} )</p>
            </td>`
            )
            .join('')}
        </tr>`
      )
      .join('');

    const notesHtml = text.notes
      .map((n) => `<p style="margin:0 0 2pt 0;">• ${renderBlanks(n)}</p>`)
      .join('');

    const draftNotice = data.draft
      ? `<p style="text-align:center;color:#b91c1c;font-weight:bold;border:1pt solid #fca5a5;background:#fef2f2;padding:6pt;margin-bottom:10pt;">ร่างสัญญา — หอพักยังไม่ยืนยันข้อมูลสัญญา (ห้ามใช้ลงนาม)</p>`
      : '';

    const html = `<!DOCTYPE html>
<html xmlns:o="urn:schemas-microsoft-com:office:office"
      xmlns:w="urn:schemas-microsoft-com:office:word"
      xmlns="http://www.w3.org/TR/REC-html40">
<head>
  <meta charset="utf-8" />
  <title>${escapeHtml(text.title)} #${contractId}</title>
  <!--[if gte mso 9]>
  <xml>
    <w:WordDocument>
      <w:View>Print</w:View>
      <w:Zoom>100</w:Zoom>
      <w:DoNotOptimizeForBrowser/>
    </w:WordDocument>
  </xml>
  <![endif]-->
  <style>
    @page WordSection1 {
      size: 210mm 297mm;
      margin: 17.6mm 21.2mm 17.6mm 21.2mm;
    }
    div.WordSection1 {
      page: WordSection1;
      font-family: 'TH Sarabun New', 'THSarabunNew', 'Sarabun', sans-serif;
      font-size: 16pt;
      line-height: 1.15;
      color: #0f172a;
    }
  </style>
</head>
<body>
  <div class="WordSection1">
    ${draftNotice}
    <h1 style="text-align:center;font-size:18pt;font-weight:bold;text-decoration:underline;margin:0 0 12pt 0;">
      ${escapeHtml(text.title)}
    </h1>
    <p style="text-align:right;margin:0 0 6pt 0;">${renderBlanks(text.header)}</p>
    <p style="text-align:right;margin:0 0 10pt 0;">${renderBlanks(text.dateLine)}</p>
    <div style="margin:0 0 8pt 0;">${partyHtml}</div>
    <div>${clausesHtml}</div>
    <p style="margin:12pt 0 8pt 0;">${renderBlanks(text.closing)}</p>
    <table style="width:100%;border-collapse:collapse;margin-top:8pt;">
      ${signaturesHtml}
    </table>
    <div style="margin-top:16pt;">
      <p style="font-weight:bold;margin:0 0 4pt 0;">${escapeHtml(text.notesTitle)}</p>
      ${notesHtml}
    </div>
  </div>
</body>
</html>`;

    return new Response('\uFEFF' + html, {
      headers: {
        'Content-Type': 'application/msword; charset=utf-8',
        'Content-Disposition': `attachment; filename="contract_${contractId}.doc"`,
        'Cache-Control': 'private, no-store',
      },
    });
  } catch (error) {
    console.error('[Contract Word GET Error]', error);
    return NextResponse.json({ success: false, message: 'สร้างไฟล์ Word สัญญาไม่สำเร็จ' }, { status: 500 });
  }
}

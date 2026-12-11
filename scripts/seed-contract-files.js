require('dotenv').config({ path: '.env.local' });
const fs = require('fs');
const path = require('path');
const { randomUUID } = require('crypto');
const mysql = require('mysql2/promise');
const puppeteer = require('puppeteer');

const rootDir = path.resolve(__dirname, '..');
const storageContractsDir = path.join(rootDir, 'storage', 'contracts');
const storageWordDir = path.join(rootDir, 'storage', 'contracts', 'word');
fs.mkdirSync(storageContractsDir, { recursive: true });
fs.mkdirSync(storageWordDir, { recursive: true });

const regularFontB64 = fs.readFileSync(path.join(rootDir, 'public', 'fonts', 'THSarabunNew.ttf')).toString('base64');
const boldFontB64 = fs.readFileSync(path.join(rootDir, 'public', 'fonts', 'THSarabunNew-Bold.ttf')).toString('base64');

const escapeHtml = (s) =>
  String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');

const dots = (n) => '.'.repeat(n);
const renderBlanks = (txt) =>
  String(txt ?? '')
    .split(/(\.{3,})/)
    .map((p) => (/^\.{3,}$/.test(p) ? `<span class="blank">${'.'.repeat(Math.min(Math.max(p.length, 6), 45))}</span>` : escapeHtml(p)))
    .join('');

const fmtDate = (v) => {
  if (!v) return null;
  const d = new Date(v);
  if (isNaN(d.getTime())) return null;
  return d.toLocaleDateString('th-TH', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Asia/Bangkok' });
};

const fmtMonthYear = (v) => {
  if (!v) return null;
  const d = new Date(v);
  if (isNaN(d.getTime())) return null;
  return d.toLocaleDateString('th-TH', { month: 'long', year: 'numeric', timeZone: 'Asia/Bangkok' });
};

const fmtMoney = (n) => (n !== null && n !== undefined && Number.isFinite(Number(n)) ? Number(n).toLocaleString('th-TH') : null);

function leaseMonths(startDate, endDate) {
  if (!startDate || !endDate) return null;
  const s = new Date(startDate);
  const e = new Date(endDate);
  if (isNaN(s.getTime()) || isNaN(e.getTime())) return null;
  const months = (e.getFullYear() - s.getFullYear()) * 12 + (e.getMonth() - s.getMonth());
  return months > 0 ? months : null;
}

function buildContractHtml(c, profile, embedFonts = true) {
  const created = c.created_at ? new Date(c.created_at) : new Date();
  const createdLine = `วันที่ ${created.toLocaleDateString('th-TH', { day: 'numeric', timeZone: 'Asia/Bangkok' })} เดือน ${created.toLocaleDateString('th-TH', { month: 'long', timeZone: 'Asia/Bangkok' })} พ.ศ. ${created.toLocaleDateString('th-TH', { year: 'numeric', timeZone: 'Asia/Bangkok' }).replace(/\D/g, '')}`;

  const dormHeader = [profile.name, profile.address, profile.phone ? `โทร ${profile.phone}` : ''].filter(Boolean).join(' ') || dots(60);
  const landlordName = (profile.landlord_name || '').trim();
  const landlordPhone = (profile.landlord_phone || '').trim();

  const fullName = c.tenant_first_name
    ? `${c.tenant_title || ''}${c.tenant_first_name} ${c.tenant_last_name || ''}`.trim()
    : (c.tenant_name || '').trim();

  const fld = (val, n) => (val && String(val).trim() ? `<span class="field">${escapeHtml(String(val).trim())}</span>` : dots(n));

  const partyLines = [
    `สัญญาเช่าฉบับนี้ทำขึ้นระหว่าง ${landlordName ? escapeHtml(landlordName) : dots(40)} ดังที่อยู่ข้างต้น ซึ่งต่อไปในสัญญานี้จะเรียกว่า "ผู้ให้เช่า" ฝ่ายหนึ่งกับ ${fullName ? fld(fullName, 50) : `นาย/นางสาว ${dots(45)}`} อยู่บ้านเลขที่ ${fld(c.addr_house_no, 25)}`,
    `หมู่บ้าน ${fld(c.addr_moo, 16)} ถนน ${fld(c.addr_road, 18)} ตำบล/แขวง ${fld(c.addr_subdistrict, 18)} อำเภอ/เขต ${fld(c.addr_district, 18)} จังหวัด ${fld([c.addr_province, c.addr_postcode].filter(Boolean).join(' '), 18)} เบอร์โทรผู้พัก ${fld(c.tenant_phone, 20)} เบอร์โทรผู้ปกครอง ${fld(c.parent_phone, 20)}`,
    `ข้อมูลห้องพัก: ห้องเลขที่ ${fld(c.room_number, 10)} จำนวนผู้พักอาศัย ${fld(c.occupants || 1, 6)} คน`,
    `ซึ่งต่อไปในสัญญานี้จะเรียกว่า "ผู้เช่า" อีกฝ่ายหนึ่ง คู่สัญญาได้ตกลงกันดังนี้`,
  ];

  const months = leaseMonths(c.start_date, c.end_date);
  const rent = Number(c.price || 0);
  const deposit = Number(c.deposit_amount ?? c.room_deposit_amount ?? 3000);
  const elecRate = Number(profile.electricity_rate || 4.88);
  const waterRate = Number(profile.water_rate || 100);
  const commonFee = Number(profile.common_fee || 150);
  const cleaningFee = Number(profile.cleaning_fee || 300);
  const lateFee = Number(profile.late_fee_per_day || 50);

  const clauses = [
    [
      `ข้อ 1. ผู้ให้เช่าตกลงให้เช่าและผู้เช่าตกลงเช่าห้องพักเลขที่ ${c.room_number || dots(10)} ชั้นที่ ${c.floor || 1} ในอาคารของผู้ให้เช่าเพื่อเป็นที่อยู่อาศัยภายใต้ระเบียบที่ผู้ให้เช่ากำหนด โดยเฉพาะไม่ก่อกวน ต้องสงบในยามวิกาล ไม่ทะเลาะวิวาท ไม่ทำผิดศีลธรรมและกฎหมาย สัญญาเช่านี้มีกำหนด ${months ?? 12} เดือน เริ่มวันที่ ${fmtDate(c.start_date) || dots(18)} สิ้นสุดวันที่ ${fmtDate(c.end_date) || dots(18)}`,
    ],
    [
      'ข้อ 2. ผู้เช่าตกลงชำระเงินให้แก่ผู้ให้เช่า ดังนี้',
      `เงินประกันจำนวน ${fmtMoney(deposit) || dots(10)} บาท (รวมค่าจองห้องที่ชำระไว้แล้ว) ผู้ให้เช่าจะคืนเงินประกันภายใน 7 วันนับแต่วันที่สัญญาสิ้นสุดและผู้เช่าส่งมอบห้องคืน หากห้องและทรัพย์สินไม่เสียหาย กรณีมีความเสียหายหรือค่าใช้จ่ายค้างชำระ ผู้ให้เช่าจะแจ้งรายการหักพร้อมหลักฐานเป็นหนังสือ และคืนเงินส่วนที่เหลือภายใน 14 วันนับแต่วันที่ผู้เช่าส่งมอบห้องคืน`,
      `ค่าเช่าเดือนแรกจำนวน ${fmtMoney(rent) || dots(10)} บาท เป็นค่าเช่าของเดือน ${fmtMonthYear(c.start_date) || dots(18)} ทั้งนี้ เงินประกันและค่าเช่าล่วงหน้ารวมกันไม่เกินสามเดือนของค่าเช่า ค่าเช่าเดือนละ ${fmtMoney(rent) || dots(10)} บาท ชำระภายในวันที่ 5 ของเดือนถัดไป โดยผู้ให้เช่าจะส่งใบแจ้งหนี้ให้ผู้เช่าทราบล่วงหน้าไม่น้อยกว่า 3 วันก่อนถึงกำหนดชำระ หากชำระล่าช้า ผู้ให้เช่ามีสิทธิ์เรียกค่าปรับวันละ ${lateFee} บาท`,
    ],
    ['ข้อ 3. ผู้เช่าตกลงชำระค่าเช่าและค่าใช้จ่ายตามช่องทางที่ระบุในข้อ 5 ภายในวันเวลาที่กำหนด'],
    ['ข้อ 4. ห้ามผู้เช่านำห้องไปให้ผู้อื่นเช่าช่วงเป็นอันขาด เว้นแต่ผู้ให้เช่าตกลงยินยอมด้วยเป็นลายลักษณ์อักษร'],
    [
      `ข้อ 5. ค่าไฟฟ้าคิดตามหน่วยที่ใช้จริงจากมิเตอร์ของห้อง ในอัตราหน่วยละ ${elecRate} บาท ซึ่งคำนวณจากยอดเงินตามใบแจ้งค่าไฟฟ้าของการไฟฟ้าหารด้วยจำนวนหน่วยในใบแจ้งค่าไฟฟ้า ไม่เกินอัตราที่การไฟฟ้าเรียกเก็บ ค่าน้ำประปาเหมาจ่ายคนละ ${waterRate} บาทต่อเดือน เนื่องจากหอพักใช้มิเตอร์น้ำประปารวม ค่าส่วนกลางเดือนละ ${commonFee} บาท ค่าบริการทำความสะอาดห้องครั้งละ ${cleaningFee} บาท (เมื่อผู้เช่าแจ้งขอใช้บริการ) ผู้เช่าชำระค่าใช้จ่ายทั้งหมดผ่านพร้อมเพย์ การโอนเงิน หรือเงินสด ณ ที่ทำการของผู้ให้เช่า`,
    ],
    ['ข้อ 6. ผู้เช่าต้องบำรุงรักษาห้องเช่ารวมถึงอุปกรณ์ไฟฟ้า มุ้งลวด กระจกบานเกล็ด กุญแจห้อง กลอนประตู พัดลม หลอดไฟ เสื่อ ฝาผนัง และอื่น ๆ ให้อยู่ในสภาพที่ดีอยู่เสมอ หากเกิดชำรุดเสียหายจากการกระทำของผู้เช่า ผู้เช่าต้องทำให้กลับคืนสู่สภาพเดิมหรือรับผิดชอบค่าซ่อมแซม เว้นแต่เป็นการเสื่อมสภาพจากการใช้งานตามปกติ'],
    ['ข้อ 7. ผู้เช่ามีหน้าที่รักษาความสะอาดตามกฎหมาย ไม่เก็บวัตถุไวไฟหรือสิ่งอันตรายหรือสิ่งต้องห้ามตามกฎหมายผู้เช่ายินยอมให้ผู้ให้เช่าเข้าตรวจความถูกต้องเรียบร้อยในห้อง'],
    ['ข้อ 8. ผู้เช่าจะดัดแปลงต่อเติมหรือรื้อถอนทรัพย์สินที่เช่าทั้งหมดหรือบางส่วนได้ต่อเมื่อได้รับความยินยอมเป็นหนังสือจากผู้ให้เช่า'],
    ['ข้อ 9. หากผู้เช่าผิดสัญญาข้อใดข้อหนึ่ง ผู้ให้เช่ามีสิทธิ์บอกเลิกสัญญาได้ โดยต้องแจ้งเป็นหนังสือให้ผู้เช่าปฏิบัติตามสัญญาภายในเวลาไม่น้อยกว่า 30 วัน หากผู้เช่าไม่ปฏิบัติตามภายในกำหนด ผู้ให้เช่าจึงบอกเลิกสัญญาได้'],
    ['ข้อ 10. ผู้เช่าบอกเลิกสัญญาก่อนครบกำหนดได้ เมื่อเช่ามาแล้วไม่น้อยกว่ากึ่งหนึ่งของระยะเวลาเช่า โดยต้องแจ้งเป็นหนังสือให้ผู้ให้เช่าทราบล่วงหน้าไม่น้อยกว่า 30 วัน และไม่ค้างชำระค่าเช่าหรือค่าใช้จ่ายอื่น ในกรณีนี้ผู้เช่าจะได้รับเงินประกันคืนตามข้อ 2.'],
    ['ข้อ 11. ในวันทำสัญญานี้ คู่สัญญาได้ตรวจสภาพห้องและทรัพย์สินที่เช่าร่วมกัน ตามบันทึกการตรวจสภาพห้องแนบท้ายสัญญา ซึ่งถือเป็นส่วนหนึ่งของสัญญานี้ และผู้ให้เช่าได้ส่งมอบห้องที่เช่าให้แก่ผู้เช่าแล้ว'],
    ['ข้อ 12. ผู้เช่าได้มอบสำเนาบัตรประจำตัว สำเนาทะเบียนบ้านและเอกสารแสดงตัวตามกฎหมายที่ไม่หมดอายุ พร้อมรูปถ่าย ให้ไว้กับผู้ให้เช่า เพื่อใช้ประกอบสัญญานี้เท่านั้น'],
    ['ข้อ 13. สัญญานี้และบันทึกการตรวจสภาพห้องทำขึ้นสองฉบับมีข้อความตรงกัน คู่สัญญาเก็บไว้ฝ่ายละหนึ่งฉบับ'],
  ];

  const payLine = profile.promptpay_number
    ? `ชำระผ่านพร้อมเพย์ ${profile.promptpay_number} ${profile.promptpay_name || ''}`.trim()
    : `ช่องทางชำระเงิน ${dots(60)}`;

  const fontFaceCss = embedFonts
    ? `
      @font-face { font-family: 'THSarabunNew'; src: url(data:font/truetype;base64,${regularFontB64}) format('truetype'); font-weight: 400; }
      @font-face { font-family: 'THSarabunNew'; src: url(data:font/truetype;base64,${boldFontB64}) format('truetype'); font-weight: 700; }
    `
    : '';

  return `<!DOCTYPE html>
<html xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:w="urn:schemas-microsoft-com:office:word">
<head>
  <meta charset="utf-8" />
  <style>
    ${fontFaceCss}
    @page { size: A4; margin: 17.6mm 21.2mm; }
    body {
      font-family: 'THSarabunNew', 'TH Sarabun New', 'Sarabun', sans-serif;
      font-size: 16pt;
      line-height: 1.3;
      color: #0f172a;
      margin: 0;
    }
    h1 { text-align: center; font-size: 18pt; font-weight: 700; text-decoration: underline; margin: 0 0 10pt 0; }
    p { margin: 0 0 3pt 0; }
    .right { text-align: right; }
    .indent { text-indent: 28pt; }
    .field { border-bottom: 1pt dotted #0f172a; padding: 0 4pt; }
    .blank { letter-spacing: 0.5pt; }
    table.sig { width: 100%; border-collapse: collapse; margin-top: 10pt; page-break-inside: avoid; }
    table.sig td { width: 50%; text-align: center; padding: 10pt 6pt; vertical-align: top; }
    .notes { margin-top: 14pt; page-break-inside: avoid; }
  </style>
</head>
<body>
  <h1>สัญญาเช่าห้องพักหอพักเกษร</h1>
  <p class="right">${renderBlanks(dormHeader)}</p>
  <p class="right" style="margin-bottom:8pt;">${escapeHtml(createdLine)}</p>
  <div style="margin-bottom:6pt;">
    ${partyLines.map((l) => `<p>${l}</p>`).join('')}
  </div>
  <div>
    ${clauses.map((ps) => ps.map((p, i) => `<p class="${i === 0 ? 'indent' : ''}">${renderBlanks(p)}</p>`).join('')).join('')}
  </div>
  <p style="margin-top:10pt;">คู่สัญญาทั้งสองฝ่ายได้อ่านและทำความเข้าใจดีแล้ว จึงลงลายมือชื่อไว้เป็นหลักฐาน</p>
  <table class="sig">
    <tr>
      <td><p>ลงชื่อ ........................................ ผู้เช่า</p><p>( ${fullName ? escapeHtml(fullName) : '........................................'} )</p></td>
      <td><p>ลงชื่อ ........................................ ผู้ให้เช่า</p><p>( ${landlordName ? escapeHtml(landlordName) : '........................................'} )</p></td>
    </tr>
    <tr>
      <td><p>ลงชื่อ ........................................ พยาน</p><p>( ........................................ )</p></td>
      <td><p>ลงชื่อ ........................................ พยาน</p><p>( ........................................ )</p></td>
    </tr>
  </table>
  <div class="notes">
    <p style="font-weight:700;">หมายเหตุ:</p>
    <p>• ค่าน้ำคนละ ${waterRate} บาท • ค่าไฟหน่วยละ ${elecRate} บาท</p>
    <p>• ติดต่อเจ้าของหอพัก ${landlordName || dots(35)} ${landlordPhone || dots(20)}</p>
    <p>• ห้ามทิ้งขยะลงโถชักโครก ห้ามเสียงดัง ห้ามดื่มเหล้า สูบบุหรี่ ให้รักษาความสะอาดห้องพักสม่ำเสมอ</p>
    <p>• โปรดแยกขยะและทิ้งขยะบริเวณที่เตรียมไว้</p>
    <p>• ${escapeHtml(payLine)}</p>
  </div>
</body>
</html>`;
}

(async () => {
  const conn = await mysql.createConnection(process.env.DATABASE_URL);
  const [profRows] = await conn.query('SELECT * FROM dormitory_profile WHERE id = 1 LIMIT 1');
  const profile = profRows[0] || {};

  const [contracts] = await conn.query(
    `SELECT c.*, r.room_number, r.floor, r.price, r.deposit_amount AS room_deposit_amount,
            t.name AS tenant_name, t.phone AS tenant_phone
     FROM contracts c
     LEFT JOIN rooms r ON r.id = c.room_id
     LEFT JOIN tenants t ON t.id = c.tenant_id
     WHERE c.status IN ('Active','MoveOutPending','Renewed','Ended','PendingFirstBill','PendingOwnerSignature')
     ORDER BY c.id DESC`
  );

  const browser = await puppeteer.launch({ headless: true, args: ['--no-sandbox', '--disable-setuid-sandbox'] });
  const page = await browser.newPage();

  let generated = 0;
  for (const c of contracts) {
    const existingVal = String(c.contract_file_url || '');
    const isExistingPaper = existingVal.startsWith('paper:') && fs.existsSync(path.join(storageContractsDir, existingVal.slice(6)));

    // Always write Word .doc copy
    const wordHtml = buildContractHtml(c, profile, false);
    fs.writeFileSync(path.join(storageWordDir, `contract_${c.id}.doc`), '\uFEFF' + wordHtml, 'utf8');

    if (isExistingPaper) continue;

    const pdfHtml = buildContractHtml(c, profile, true);
    await page.setContent(pdfHtml, { waitUntil: 'load' });
    const pdfBytes = await page.pdf({
      format: 'A4',
      margin: { top: '17.6mm', right: '21.2mm', bottom: '17.6mm', left: '21.2mm' },
      printBackground: true,
    });

    const fileName = `${randomUUID()}.pdf`;
    fs.writeFileSync(path.join(storageContractsDir, fileName), pdfBytes);
    const paperRef = `paper:${fileName}`;
    const signedDate = c.paper_signed_date || c.start_date || c.created_at || new Date();

    await conn.query(
      'UPDATE contracts SET contract_file_url = ?, paper_signed_date = COALESCE(paper_signed_date, ?) WHERE id = ?',
      [paperRef, signedDate, c.id]
    );
    generated++;
    console.log(`✓ Contract #${c.id} (Room ${c.room_number || '-'}) -> ${paperRef}`);
  }

  await browser.close();
  await conn.end();
  console.log(`Done! Generated ${generated} contract PDFs + Word files for ${contracts.length} contracts.`);
})();

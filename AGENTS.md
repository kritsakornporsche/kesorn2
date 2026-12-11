<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

## Project Overview
- **Project**: SmartDom - หอพักเกษร 2 (Kesorn 2)
- **Stack**: Next.js 16 (App Router), React 19, TypeScript 5, Tailwind CSS v4
- **Database**: MySQL (`mysql2`), SQL scripts ใน `db/`
- **Auth**: NextAuth v5 (`next-auth`) + `bcryptjs`
- **Directories**: `app/owner/` (เจ้าของหอ/พนักงาน), `app/tenant/` (ผู้เช่า), `app/api/`, `components/`, `lib/`, `db/`, `docs/specs/`

## Working Rules
1. **Execution**: เมื่อผู้ใช้สั่งให้ลงมือทำแล้ว สามารถรันคำสั่งตรวจสอบ (`tsc`, `eslint`, `build`) ได้เลยโดยไม่ต้องถามซ้ำ (ยกเว้นคำสั่งลบข้อมูลฐานข้อมูลจริง หรือ `git commit`/`git push` ที่ต้องรอคำสั่งชัดเจน)
2. **UI Rule**: การทำหน้า UI ไม่ต้องเขียนคำอธิบายกำกับตัวหนังสือยืดยาว เน้นโทนขาวคลีน ตรงประเด็น แสดงเฉพาะสิ่งที่จำเป็น ไม่ใส่ข้อความอธิบายระบบให้รก และ **หลีกเลี่ยงการใช้ Card ซ้อนใน Card (Nested Cards)** ให้มากที่สุด (ใช้เส้นคั่นบางๆ หรือระยะห่างแทน)
3. **Security & Role**: ทุก API และหน้าใน `/owner/*` ต้องตรวจสอบ Session และ Role เสมอ ห้ามปล่อยให้เข้าถึงข้อมูลข้ามสิทธิ์
4. **Database**: ใช้ Parameterized Query (`?`) กับ `mysql2` เสมอ ห้ามต่อ String SQL โดยตรง
5. **Spec-First (เฉพาะงานใหญ่)**: ใช้ไฟล์ Spec ใน `docs/specs/` (ดู `_template.md` และ `README.md`) เฉพาะกรณีฟีเจอร์ใหม่, แก้ไขเกิน 3 ไฟล์, หรือแตะ DB / Auth / การเงิน (งานเล็กๆ เช่น แก้ UI จุดเดียวไม่ต้องเขียน Spec)

## Verification (Definition of Done)
1. รัน `npm run typecheck` (ล้าง stale `.next/types` + `next typegen` + `tsc --noEmit`) ให้ผ่านโดยไม่มี Type error
2. รัน `npx eslint <ไฟล์ที่แก้>` เฉพาะไฟล์ที่แก้ไข (ไม่ต้องไล่แก้ไฟล์เก่าที่ไม่เกี่ยวข้อง)
3. ทดสอบหน้าเว็บจริง (`localhost:3000`) เฉพาะงานที่เกี่ยวกับ Flow สำคัญ (เช่น จองห้อง, บิล/ชำระเงิน, Login/Role)

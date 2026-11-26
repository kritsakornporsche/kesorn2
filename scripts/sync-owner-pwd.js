require('dotenv').config({ path: '.env.local' });
const mysql = require('mysql2/promise');
const bcrypt = require('bcryptjs');

(async () => {
  try {
    const conn = await mysql.createConnection(process.env.DATABASE_URL);
    
    // 1. Get hash from owner@kesorn.com or hash 'owner' directly
    const [rows] = await conn.query('SELECT email, password FROM users WHERE email = ?', ['owner@kesorn.com']);
    let hash = rows[0]?.password;
    if (!hash || !(await bcrypt.compare('owner', hash))) {
      hash = await bcrypt.hash('owner', 10);
    }
    
    // 2. Update owner@kesorn2.com
    const [result] = await conn.query('UPDATE users SET password = ? WHERE email = ?', [hash, 'owner@kesorn2.com']);
    console.log('Affected rows for owner@kesorn2.com:', result.affectedRows);
    
    // 3. Verify both accounts
    const [verify] = await conn.query('SELECT id, email, password FROM users WHERE email IN (?, ?)', ['owner@kesorn.com', 'owner@kesorn2.com']);
    for (const u of verify) {
      const match = await bcrypt.compare('owner', u.password);
      console.log(`User [${u.id}] ${u.email} -> password is "owner": ${match}`);
    }
    
    await conn.end();
  } catch (err) {
    console.error('Error syncing password:', err);
  }
})();

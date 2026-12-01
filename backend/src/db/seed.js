import bcrypt from 'bcryptjs';
import { pool } from './pool.js';

async function seed() {
  const conn = await pool.getConnection();
  try {
    const [existingAdmin] = await conn.execute(
      `SELECT id FROM users WHERE role = 'SUPER_ADMIN' LIMIT 1`
    );
    if (existingAdmin.length > 0) {
      console.log('[db:seed] Super Admin already exists. Skipping.');
      return;
    }

    const adminEmail = (process.env.ADMIN_EMAIL || 'admin@gmail.com').trim().toLowerCase();
    const adminPassword = process.env.ADMIN_PASSWORD || 'admin123';
    const hash = await bcrypt.hash(adminPassword, 10);

    await conn.execute(
      `INSERT INTO users (email, full_name, role, password_hash, is_active)
       VALUES (?, 'Platform Operator', 'SUPER_ADMIN', ?, 1)`,
      [adminEmail, hash]
    );
    await conn.execute(`INSERT IGNORE INTO platform_config (id) VALUES (1)`);

    console.log(`[db:seed] Initialized Super Admin (${adminEmail}) with clean empty workspace.`);
  } finally {
    conn.release();
  }
}

seed()
  .then(() => process.exit(0))
  .catch((err) => {
    console.error('[db:seed] Failed:', err.message);
    process.exit(1);
  });

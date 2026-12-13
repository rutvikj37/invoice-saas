import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import mysql from 'mysql2/promise';
import { env } from '../config/env.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

async function init() {
  const schemaPath = path.join(__dirname, 'schema.sql');
  const rawSql = fs.readFileSync(schemaPath, 'utf8');
  const sql = rawSql.replace(/`techx_invoice_ai`/g, `\`${env.db.database}\``);

  const connection = await mysql.createConnection({
    ...(env.db.socket ? { socketPath: env.db.socket } : { host: env.db.host, port: env.db.port }),
    user: env.db.user,
    password: env.db.password,
    multipleStatements: true,
  });

  try {
    await connection.query(sql);
    console.log(`[db:init] Schema initialized on database "${env.db.database}"`);
  } finally {
    await connection.end();
  }
}

async function initAndMigrate() {
  await init();
  // Bring a fresh schema up to the latest version (same migrations the server runs on boot).
  const { ensureOcrSchema } = await import('./migrate.js');
  const { ensureV2Schema } = await import('./migrateV2.js');
  const { pool } = await import('./pool.js');
  await ensureOcrSchema();
  await ensureV2Schema();
  const { ensureImportSchema } = await import('./migrateImports.js');
  await ensureImportSchema();
  const { ensureModulesSchema } = await import('./migrateModules.js');
  await ensureModulesSchema();
  const { ensureBranchSchema } = await import('./migrateBranches.js');
  await ensureBranchSchema();
  await pool.end();
  console.log('[db:init] Migrations applied');
}

initAndMigrate().catch((err) => {
  console.error('[db:init] Failed:', err.message);
  process.exit(1);
});

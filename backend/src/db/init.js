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
    host: env.db.host,
    port: env.db.port,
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

init().catch((err) => {
  console.error('[db:init] Failed:', err.message);
  process.exit(1);
});

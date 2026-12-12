import app from './app.js';
import { env } from './config/env.js';
import { ensureOcrSchema } from './db/migrate.js';
import { ensureV2Schema } from './db/migrateV2.js';
import { ensureImportSchema } from './db/migrateImports.js';
import { ensureModulesSchema } from './db/migrateModules.js';
import { ensureBranchSchema } from './db/migrateBranches.js';
import { ensureSupportSchema, startSupportAutomation } from './services/supportService.js';
import { startRecurringScheduler } from './services/recurringService.js';
import { initOcrQueue } from './services/ocrQueueService.js';
import { ensureTechxInvoiceSyncSchema, startTechxInvoiceSync } from './services/techxInvoiceSync.js';

async function bootstrap() {
  try {
    await ensureOcrSchema();
    console.log('[DB] Purchase OCR schema verified');
  } catch (err) {
    console.error('[DB] OCR schema migration warning:', err.message);
  }

  try {
    await ensureV2Schema();
    await ensureImportSchema();
    await ensureModulesSchema();
    await ensureBranchSchema();
    await ensureSupportSchema();
    console.log('[DB] Documents, settings & recurring schema verified');
  } catch (err) {
    console.error('[DB] V2 schema migration warning:', err.message);
  }

  try {
    await ensureTechxInvoiceSyncSchema();
  } catch (err) {
    console.error('[DB] TechX invoice sync schema warning:', err.message);
  }

  try {
    await initOcrQueue();
  } catch (err) {
    console.error('[OCR Queue] Initialization warning:', err.message);
  }

  app.listen(env.port, env.host, () => {
    console.log(`TechX Invoice AI backend running at http://${env.host}:${env.port}`);
    startRecurringScheduler();
    startTechxInvoiceSync();
    startSupportAutomation();
  });
}

bootstrap();

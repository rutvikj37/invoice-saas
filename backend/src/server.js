import app from './app.js';
import { env } from './config/env.js';
import { ensureOcrSchema } from './db/migrate.js';
import { initOcrQueue } from './services/ocrQueueService.js';

async function bootstrap() {
  try {
    await ensureOcrSchema();
    console.log('[DB] Purchase OCR schema verified');
  } catch (err) {
    console.error('[DB] OCR schema migration warning:', err.message);
  }

  try {
    await initOcrQueue();
  } catch (err) {
    console.error('[OCR Queue] Initialization warning:', err.message);
  }

  app.listen(env.port, () => {
    console.log(`TechX Invoice AI backend running at http://localhost:${env.port}`);
  });
}

bootstrap();

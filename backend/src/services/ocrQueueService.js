import IORedis from 'ioredis';
import { Queue, Worker } from 'bullmq';
import { env } from '../config/env.js';
import { query, withTransaction } from '../db/pool.js';
import { createNotification } from './auditService.js';
import { readPrivateDocumentBytes } from './documentStorageService.js';
import { extractPurchaseInvoiceWithGemini } from './geminiInvoiceService.js';
import { recordAiUsage } from './aiTelemetryService.js';

const QUEUE_NAME = 'purchase-invoice-ocr';

let redisConn = null;
let bullQueue = null;
let bullWorker = null;
let queueMode = 'MYSQL_WORKER';

const localQueue = [];
let activeWorkers = 0;
const MAX_LOCAL_CONCURRENCY = 5;

async function updateBatchProgress(batchId) {
  if (!batchId) return;
  const [prevBatch] = await query(`SELECT company_id, user_id, status FROM ai_scan_batches WHERE id = ? LIMIT 1`, [batchId]);
  const rows = await query(
    `SELECT
       COUNT(*) AS total,
       SUM(CASE WHEN status IN ('READY_FOR_REVIEW', 'APPROVED', 'REJECTED') THEN 1 ELSE 0 END) AS completed,
       SUM(CASE WHEN status = 'FAILED' THEN 1 ELSE 0 END) AS failed,
       SUM(CASE WHEN status IN ('QUEUED', 'PROCESSING') THEN 1 ELSE 0 END) AS active
     FROM ai_bill_scans WHERE batch_id = ?`,
    [batchId]
  );
  const r = rows[0];
  if (!r || !r.total) return;
  let status = 'PROCESSING';
  if (Number(r.active) === 0) {
    if (Number(r.failed) === Number(r.total)) status = 'FAILED';
    else if (Number(r.failed) > 0) status = 'PARTIAL';
    else status = 'COMPLETED';
  }
  await query(
    `UPDATE ai_scan_batches SET total_files = ?, completed_files = ?, failed_files = ?, status = ? WHERE id = ?`,
    [r.total, r.completed, r.failed, status, batchId]
  );

  // Notify once when all invoices in a bulk batch finish background processing.
  if (prevBatch && !['COMPLETED', 'PARTIAL', 'FAILED'].includes(prevBatch.status) && ['COMPLETED', 'PARTIAL', 'FAILED'].includes(status)) {
    await createNotification({
      companyId: prevBatch.company_id,
      userId: prevBatch.user_id,
      category: 'AI_SCAN',
      title: status === 'COMPLETED' ? 'Bulk AI bill batch complete' : 'Bulk AI bill batch finished',
      message: `${Number(r.completed || 0)} of ${Number(r.total)} bill(s) ready for review${Number(r.failed) > 0 ? ` (${Number(r.failed)} failed — credits refunded)` : ''}.`,
      linkPath: '/purchases/scanner',
    });
  }
}

export async function processScanJob(scanId) {
  // Atomically claim QUEUED scan so cancelled jobs are never executed
  const claim = await query(
    `UPDATE ai_bill_scans SET status = 'PROCESSING', error_message = NULL WHERE id = ? AND status = 'QUEUED'`,
    [scanId]
  );
  if (!claim.affectedRows) return { skipped: true };

  const scans = await query(
    `SELECT s.*, c.owner_user_id, c.gstin AS company_gstin, c.state_code AS company_state_code
     FROM ai_bill_scans s
     JOIN companies c ON c.id = s.company_id
     WHERE s.id = ? LIMIT 1`,
    [scanId]
  );
  if (!scans.length) return { skipped: true };
  const scan = scans[0];
  const governingUserId = scan.owner_user_id || scan.user_id;
  if (scan.batch_id) {
    await updateBatchProgress(scan.batch_id);
  }

  try {
    const fileBuffer = await readPrivateDocumentBytes(scan);
    const result = await extractPurchaseInvoiceWithGemini({
      buffer: fileBuffer,
      fileName: scan.file_name,
      mimeType: scan.file_mime,
      companyGstin: scan.company_gstin || '',
      companyStateCode: scan.company_state_code || '27',
    });

    const extracted = result.extracted_invoice;
    const [vendors, catalogItems] = await Promise.all([
      query(
        `SELECT id, name, gstin, state_code FROM parties WHERE company_id = ? AND type IN ('VENDOR','BOTH')`,
        [scan.company_id]
      ),
      query(
        `SELECT id, name, hsn_sac, unit FROM items WHERE company_id = ?`,
        [scan.company_id]
      ),
    ]);
    const itemByKey = new Map();
    for (const c of catalogItems) {
      const lower = String(c.name || '').trim().toLowerCase();
      if (lower) {
        itemByKey.set(lower, c);
        itemByKey.set(lower.replace(/s$/, ''), c);
      }
    }
    if (Array.isArray(extracted.items)) {
      extracted.items = extracted.items.map((it) => {
        const key = String(it.itemName || '').trim().toLowerCase();
        const match = itemByKey.get(key) || itemByKey.get(key.replace(/s$/, '')) || null;
        return match ? { ...it, itemId: match.id, matchedItemName: match.name } : it;
      });
    }
    const exGstin = (extracted.vendorGstin || '').trim().toUpperCase();
    const exName = (extracted.vendorName || '').trim().toLowerCase();
    const matchedVendor =
      (exGstin && vendors.find((v) => String(v.gstin || '').toUpperCase() === exGstin)) ||
      (exName && vendors.find((v) => v.name.toLowerCase().includes(exName.split(' ')[0]))) ||
      null;

    // Post-extraction duplicate bill detection
    let postDuplicateNote = null;
    if (matchedVendor && extracted.invoiceNumber) {
      const existingBills = await query(
        `SELECT id, bill_number FROM purchase_bills WHERE company_id = ? AND vendor_id = ? AND vendor_invoice_no = ? LIMIT 1`,
        [scan.company_id, matchedVendor.id, extracted.invoiceNumber]
      );
      if (existingBills.length) {
        postDuplicateNote = `Vendor bill ${extracted.invoiceNumber} is already posted as ${existingBills[0].bill_number}.`;
      }
    }

    const warnings = [...(result.warnings || [])];
    if (postDuplicateNote) warnings.push(postDuplicateNote);

    // ITC is only available on a bill made out to one of our own GSTINs
    // (the company's or a branch's). Flag a bill addressed to someone else.
    const buyerGstin = String(extracted.buyerGstin || '').trim().toUpperCase();
    if (buyerGstin) {
      const branchRows = await query(`SELECT gstin FROM branches WHERE company_id = ? AND gstin IS NOT NULL AND gstin <> ''`, [scan.company_id]);
      const own = new Set([scan.company_gstin, ...branchRows.map((b) => b.gstin)].filter(Boolean).map((g) => String(g).trim().toUpperCase()));
      if (own.size && !own.has(buyerGstin)) {
        const gv = result.gst_validation || (result.gst_validation = {});
        gv.issues = [...(gv.issues || []), {
          severity: 'WARNING',
          field: 'buyer_gstin',
          message: `This bill is addressed to GSTIN ${buyerGstin}, which is not one of your GSTINs (${[...own].join(', ')}). Input tax credit can only be claimed on bills made out to you.`,
        }];
        gv.buyer_gstin_mismatch = true;
      }
    }

    const telemetry = result.model_telemetry || {};
    // Strictly enforce 1 credit per single image; multi-page credit scaling applies only to PDFs.
    const isImage = String(scan.file_mime || '').startsWith('image/');
    const actualPages = isImage ? 1 : Math.max(1, Number(result.page_count || scan.page_count || 1));

    await withTransaction(async (conn) => {
      await conn.execute(
        `UPDATE ai_bill_scans SET
           page_count = ?,
           processing_path = ?,
           model_id = ?,
           model_version = ?,
           device_used = ?,
           inference_duration_ms = ?,
           inference_config_json = ?,
           status = 'READY_FOR_REVIEW',
           extracted_json = ?,
           confidence_json = ?,
           gst_validation_json = ?,
           warnings_json = ?,
           raw_markdown = ?,
           matched_vendor_id = ?,
           error_message = NULL
         WHERE id = ?`,
        [
          actualPages,
          result.processing_path || 'TECHX_AI',
          telemetry.model_id || 'TechX AI Engine',
          telemetry.pipeline_version || 'v2.5',
          telemetry.device_used || 'cloud',
          Number(telemetry.inference_duration_ms || 0),
          JSON.stringify(telemetry),
          JSON.stringify(extracted),
          JSON.stringify(result.confidence || {}),
          JSON.stringify(result.gst_validation || {}),
          JSON.stringify(warnings),
          result.raw_markdown || '',
          matchedVendor?.id || null,
          scan.id,
        ]
      );

      await conn.execute(`DELETE FROM ai_scan_pages WHERE scan_id = ?`, [scan.id]);
      await conn.execute(
        `INSERT INTO ai_scan_pages (scan_id, page_number, width, height, processing_path, raw_text, raw_markdown, raw_json, bounding_boxes_json, inference_duration_ms, error_message)
         VALUES (?, 1, 0, 0, ?, ?, ?, ?, '[]', ?, NULL)`,
        [
          scan.id,
          result.processing_path || 'TECHX_AI',
          result.raw_markdown || '',
          result.raw_markdown || '',
          JSON.stringify(result.raw_json || {}),
          Number(telemetry.inference_duration_ms || 0),
        ]
      );

      // Reconcile actual PDF page credits vs estimated page credits on the company's governing subscription
      const creditDelta = actualPages - Number(scan.credits_used || 1);
      if (creditDelta !== 0) {
        await conn.execute(`UPDATE ai_bill_scans SET credits_used = ? WHERE id = ?`, [actualPages, scan.id]);
        await conn.execute(
          `UPDATE subscriptions SET ai_credits_used = GREATEST(0, ai_credits_used + ?)
           WHERE user_id = ? AND status = 'ACTIVE' ORDER BY id DESC LIMIT 1`,
          [creditDelta, governingUserId]
        );
      }
    });

    await recordAiUsage({
      companyId: scan.company_id,
      userId: scan.user_id,
      requestType: 'BILL_SCAN',
      provider: String(result.processing_path || '').includes('OPENAI') ? 'openai' : 'gemini',
      modelId: telemetry.model_id || null,
      creditsUsed: actualPages,
      totalTokens: telemetry.total_tokens || 0,
      status: 'SUCCESS',
      sourceScanId: scan.id,
    });

    if (!scan.batch_id) {
      await createNotification({
        companyId: scan.company_id,
        userId: scan.user_id,
        category: 'AI_SCAN',
        title: 'Purchase bill extracted & ready for review',
        message: `${scan.file_name} (${actualPages} credit${actualPages > 1 ? 's' : ''}) processed via TechX AI Engine.`,
        linkPath: '/purchases/scanner',
      });
    }
  } catch (err) {
    console.error('[TechX AI Scan Error]', err.message);
    const safeMsg =
      err.message && !/gemini|google|openai|mistral|api[_ ]?key|\.env/i.test(err.message)
        ? err.message
        : 'Document extraction could not be completed. Please retry or use Manual Purchase Entry.';
    await withTransaction(async (conn) => {
      await conn.execute(
        `UPDATE ai_bill_scans SET status = 'FAILED', error_message = ? WHERE id = ?`,
        [safeMsg, scan.id]
      );
      if (Number(scan.credits_used || 0) > 0) {
        await conn.execute(
          `UPDATE subscriptions SET ai_credits_used = GREATEST(0, ai_credits_used - ?)
           WHERE user_id = ? AND status = 'ACTIVE' ORDER BY id DESC LIMIT 1`,
          [scan.credits_used, governingUserId]
        );
        await conn.execute(`UPDATE ai_bill_scans SET credits_used = 0 WHERE id = ?`, [scan.id]);
      }
    });
    if (!scan.batch_id) {
      await createNotification({
        companyId: scan.company_id,
        userId: scan.user_id,
        category: 'AI_SCAN',
        title: 'AI bill scan failed (credit refunded)',
        message: `${scan.file_name} could not be processed. Reserved AI credit has been refunded.`,
        linkPath: '/purchases/scanner',
      });
    }
    await recordAiUsage({
      companyId: scan.company_id,
      userId: scan.user_id,
      requestType: 'BILL_SCAN',
      provider: 'ai',
      creditsUsed: 0,
      totalTokens: 0,
      status: 'FAILED',
      sourceScanId: scan.id,
    });
  } finally {
    await updateBatchProgress(scan.batch_id);
  }

  return { ok: true };
}

function drainLocalQueue() {
  while (activeWorkers < MAX_LOCAL_CONCURRENCY && localQueue.length > 0) {
    const scanId = localQueue.shift();
    activeWorkers += 1;
    processScanJob(scanId)
      .catch((e) => console.error('[TechX AI Worker Error]', e))
      .finally(() => {
        activeWorkers -= 1;
        drainLocalQueue();
      });
  }
}

export async function initOcrQueue() {
  const redisUrl = env.redisUrl || '';
  if (redisUrl) {
    try {
      redisConn = new IORedis(redisUrl, { maxRetriesPerRequest: null, lazyConnect: true });
      await redisConn.connect();
      await redisConn.ping();

      bullQueue = new Queue(QUEUE_NAME, { connection: redisConn });
      bullWorker = new Worker(
        QUEUE_NAME,
        async (job) => processScanJob(job.data.scanId),
        { connection: redisConn, concurrency: 2 }
      );
      bullWorker.on('failed', (job, err) => {
        console.error(`[BullMQ] Scan job ${job?.id} failed:`, err.message);
      });
      queueMode = 'REDIS_BULLMQ';
      console.log('[OCR Queue] Connected to Redis + BullMQ');
    } catch (err) {
      console.warn('[OCR Queue] Redis unavailable, falling back to MySQL async worker:', err.message);
      redisConn = null;
      bullQueue = null;
      queueMode = 'MYSQL_WORKER';
    }
  }

  // Recover jobs interrupted mid-processing across server restarts, then drain queued jobs.
  await query(`UPDATE ai_bill_scans SET status = 'QUEUED' WHERE status = 'PROCESSING'`);
  const stale = await query(`SELECT id FROM ai_bill_scans WHERE status = 'QUEUED' ORDER BY id ASC LIMIT 500`);
  for (const row of stale) {
    await enqueueScanJob(row.id);
  }
}

export async function enqueueScanJob(scanId) {
  if (queueMode === 'REDIS_BULLMQ' && bullQueue) {
    await bullQueue.add('extract-purchase-invoice', { scanId }, { jobId: `scan-${scanId}`, removeOnComplete: 100 });
    return { mode: queueMode };
  }
  if (!localQueue.includes(scanId)) {
    localQueue.push(scanId);
  }
  setImmediate(drainLocalQueue);
  return { mode: queueMode };
}

export function getQueueStatus() {
  return {
    mode: queueMode,
    pendingLocalJobs: localQueue.length,
    activeLocalWorkers: activeWorkers,
  };
}

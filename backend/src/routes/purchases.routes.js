import fs from 'fs';
import multer from 'multer';
import { Router } from 'express';
import { insertPurchaseBill } from '../services/purchaseBillService.js';
import { sanitizeCustomFields } from '../services/customFields.js';
import { env } from '../config/env.js';
import { query, withTransaction } from '../db/pool.js';
import { requireActiveSubscription, requireAuth, requireCompany, requirePermission, requireRecordPermission } from '../middleware/auth.js';
import { calculateInvoiceTotals, getStateName } from '../services/gstEngine.js';
import { createNotification, logAudit } from '../services/auditService.js';
import {
  findDuplicateScanByHash,
  UploadValidationError,
  validateUploadedFile,
} from '../services/documentValidationService.js';
import {
  createShortLivedDocumentUrl,
  resolveLocalPrivatePath,
  storePrivateDocument,
  verifyLocalFileAccess,
} from '../services/documentStorageService.js';
import { getGeminiHealth } from '../services/geminiInvoiceService.js';
import { enqueueScanJob, getQueueStatus } from '../services/ocrQueueService.js';

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: env.maxUploadSizeBytes, files: 50 },
});

export function activeCreditsRemaining(sub, now = new Date()) {
  if (!sub || sub.status !== 'ACTIVE') return 0;
  if (sub.expires_at && new Date(sub.expires_at) < now) return 0;
  return Math.max(0, Number(sub.ai_credits_total || 0) - Number(sub.ai_credits_used || 0));
}

import { releaseAllocations } from '../services/settlementService.js';
import { branchFilter, branchScope, companyForBranch, guardDocs, resolveBranch } from '../services/branchService.js';
import { moveBranchStock } from '../services/branchStockService.js';
const router = Router();

// Short-lived HMAC pre-signed private file streaming (never public permanent URLs)
router.get('/scans/:id/file', async (req, res, next) => {
  try {
    const { exp, sig } = req.query;
    const rows = await query(`SELECT * FROM ai_bill_scans WHERE id = ? LIMIT 1`, [req.params.id]);
    if (!rows.length) return res.status(404).json({ error: 'Document not found.' });
    const scan = rows[0];

    if (!verifyLocalFileAccess({ scanId: scan.id, companyId: scan.company_id, exp, sig })) {
      return res.status(403).json({ error: 'Signed document URL is invalid or expired.' });
    }

    if (scan.storage_provider === 'S3') {
      const signed = await createShortLivedDocumentUrl(scan, 60);
      return res.redirect(signed);
    }

    const filePath = resolveLocalPrivatePath(scan.storage_key) || scan.file_path;
    if (!filePath || !fs.existsSync(filePath)) {
      return res.status(404).json({ error: 'Stored document file not found.' });
    }

    res.setHeader('Content-Type', scan.file_mime || 'application/octet-stream');
    res.setHeader('Content-Disposition', `inline; filename="${scan.file_name.replace(/"/g, '')}"`);
    res.setHeader('Cache-Control', 'no-store, private');
    fs.createReadStream(filePath).pipe(res);
  } catch (err) {
    next(err);
  }
});

router.use(requireAuth, requireCompany);
router.use(branchScope(), guardDocs([[/^\/bills\/(\d+)(?:\/|$)/, 'purchase_bills']]));
router.use(requireRecordPermission('purchases.write'));
router.use((req, res, next) => {
  if (['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method)) {
    return requireActiveSubscription(req, res, next);
  }
  next();
});

router.get('/ocr-health', async (_req, res, next) => {
  try {
    const ocrHealth = getGeminiHealth();
    const q = getQueueStatus();
    res.json({
      ocrService: ocrHealth,
      queue: {
        mode: 'TECHX_QUEUE',
        pendingJobs: q.pendingLocalJobs,
        activeWorkers: q.activeLocalWorkers,
      },
      limits: {
        maxFileSizeBytes: env.maxUploadSizeBytes,
        maxPdfPages: env.maxPdfPages,
        presignExpirySeconds: env.presignExpirySeconds,
      },
    });
  } catch (err) {
    next(err);
  }
});

router.get('/bills', async (req, res, next) => {
  try {
    const { status, paymentStatus, search } = req.query;
    let sql = `
      SELECT pb.*, p.name AS vendor_name, p.gstin AS vendor_gstin
      FROM purchase_bills pb
      JOIN parties p ON p.id = pb.vendor_id
      WHERE pb.company_id = ?
    `;
    const params = [req.company.id];
    const bf = await branchFilter(req, 'pb');
    sql += bf.sql;
    params.push(...bf.params);
    if (status && status !== 'ALL') {
      sql += ` AND pb.status = ?`;
      params.push(status);
    }
    if (paymentStatus && paymentStatus !== 'ALL') {
      sql += ` AND pb.payment_status = ?`;
      params.push(paymentStatus);
    }
    if (search) {
      sql += ` AND (pb.bill_number LIKE ? OR pb.vendor_invoice_no LIKE ? OR p.name LIKE ?)`;
      const term = `%${search}%`;
      params.push(term, term, term);
    }
    sql += ` ORDER BY pb.bill_date DESC, pb.id DESC`;
    const bills = await query(sql, params);
    res.json({ bills });
  } catch (err) {
    next(err);
  }
});

router.get('/bills/:id', async (req, res, next) => {
  try {
    const rows = await query(
      `SELECT pb.*, p.name AS vendor_name, p.gstin AS vendor_gstin, p.billing_address AS vendor_address
       FROM purchase_bills pb JOIN parties p ON p.id = pb.vendor_id
       WHERE pb.id = ? AND pb.company_id = ? LIMIT 1`,
      [req.params.id, req.company.id]
    );
    if (!rows.length) return res.status(404).json({ error: 'Purchase bill not found.' });
    const bill = rows[0];
    const [items, billPayments, scanRows] = await Promise.all([
      query(`SELECT * FROM purchase_bill_items WHERE bill_id = ? ORDER BY id ASC`, [bill.id]),
      Promise.all([
        query(`SELECT * FROM payments WHERE company_id = ? AND purchase_bill_id = ? ORDER BY payment_date DESC, id DESC`, [req.company.id, bill.id]),
        query(
          `SELECT a.id AS allocation_id, a.amount, a.allocated_on, p.id, p.payment_date AS paid_on, p.payment_mode, p.reference_no
           FROM payment_allocations a JOIN payments p ON p.id = a.payment_id WHERE a.company_id = ? AND a.purchase_bill_id = ? ORDER BY a.id DESC`,
          [req.company.id, bill.id]
        ),
      ]).then(([direct, applied]) => [
        ...direct,
        ...applied.map((a) => ({
          id: a.id, allocation_id: a.allocation_id, via_advance: true, amount: a.amount, payment_date: a.allocated_on, payment_mode: a.payment_mode,
          reference_no: a.reference_no, notes: `Adjusted from advance paid on ${new Date(a.paid_on).toISOString().slice(0, 10)}`,
        })),
      ]),
      bill.ai_scan_id
        ? query(`SELECT id, company_id, file_name, file_mime, storage_provider, storage_key FROM ai_bill_scans WHERE id = ? AND company_id = ? LIMIT 1`, [bill.ai_scan_id, req.company.id])
        : Promise.resolve([]),
    ]);
    const scanDoc = scanRows.length
      ? {
          id: scanRows[0].id,
          file_name: scanRows[0].file_name,
          file_mime: scanRows[0].file_mime,
          signed_file_url: await createShortLivedDocumentUrl(scanRows[0]),
        }
      : null;
    const adv = await query(
      `SELECT ROUND(COALESCE(SUM(pay.amount - COALESCE((SELECT SUM(x.amount) FROM payment_allocations x WHERE x.payment_id = pay.id), 0)), 0), 2) AS amt
       FROM payments pay WHERE pay.company_id = ? AND pay.party_id = ? AND pay.direction = 'OUTGOING' AND pay.sales_invoice_id IS NULL AND pay.purchase_bill_id IS NULL`,
      [req.company.id, bill.vendor_id]
    );
    res.json({ bill, items, payments: billPayments, scanDoc, partyAdvance: Number(adv[0]?.amt || 0) });
  } catch (err) {
    next(err);
  }
});

router.delete('/bills/:id', async (req, res, next) => {
  try {
    const deleted = await withTransaction(async (conn) => {
      const [rows] = await conn.execute(
        `SELECT * FROM purchase_bills WHERE id = ? AND company_id = ? LIMIT 1`,
        [req.params.id, req.company.id]
      );
      if (!rows.length) return null;
      const bill = rows[0];
      const [rets] = await conn.execute(`SELECT return_number FROM purchase_returns WHERE company_id = ? AND bill_id = ? AND status = 'APPROVED'`, [req.company.id, bill.id]);
      if (rets.length) {
        throw Object.assign(new Error(`Cancel the purchase returns against this bill first (${rets.map((r) => r.return_number).join(', ')}).`), { status: 409 });
      }
      if (bill.status === 'APPROVED') {
        const [items] = await conn.execute(`SELECT item_id, qty FROM purchase_bill_items WHERE bill_id = ?`, [bill.id]);
        for (const it of items) {
          if (it.item_id) {
            await conn.execute(
              `UPDATE items SET stock_qty = GREATEST(0, stock_qty - ?) WHERE id = ? AND company_id = ? AND item_type = 'GOODS'`,
              [it.qty, it.item_id, req.company.id]
            );
            await moveBranchStock(conn, req.company.id, bill.branch_id, it.item_id, -Number(it.qty || 0));
          }
        }
      }
      await releaseAllocations(conn, req.company.id, { billId: bill.id });
      await conn.execute(`DELETE FROM payments WHERE company_id = ? AND purchase_bill_id = ?`, [req.company.id, bill.id]);
      if (bill.ai_scan_id) {
        await conn.execute(
          `UPDATE ai_bill_scans SET status = 'READY_FOR_REVIEW', linked_bill_id = NULL WHERE id = ? AND company_id = ?`,
          [bill.ai_scan_id, req.company.id]
        );
      }
      await conn.execute(`DELETE FROM purchase_bills WHERE id = ? AND company_id = ?`, [bill.id, req.company.id]);
      return bill;
    });

    if (!deleted) return res.status(404).json({ error: 'Purchase bill not found.' });

    await logAudit({
      companyId: req.company.id,
      userId: req.user.id,
      actorName: req.user.full_name,
      entityType: 'PURCHASE_BILL',
      entityId: deleted.id,
      action: 'PURCHASE_BILL_DELETED',
      details: { billNumber: deleted.bill_number, vendorInvoiceNo: deleted.vendor_invoice_no },
    });

    res.json({ success: true });
  } catch (err) {
    next(err);
  }
});

/** A scan as sent to the browser: without where the file sits on the server. */
function publicScan(scan) {
  if (!scan) return scan;
  const { file_path, storage_key, ...rest } = scan; // eslint-disable-line no-unused-vars
  return rest;
}

function safeJsonParse(val, fallback) {
  if (!val) return fallback;
  if (typeof val === 'object') return val;
  try {
    return JSON.parse(val);
  } catch {
    return fallback;
  }
}

async function resolveCatalogItems(companyId, rawItems, { autoCreateItems = false } = {}) {
  const existing = await query(`SELECT id, name, hsn_sac, unit FROM items WHERE company_id = ?`, [companyId]);
  const byId = new Map(existing.map((c) => [Number(c.id), c]));
  const byKey = new Map();
  for (const c of existing) {
    const lower = String(c.name || '').trim().toLowerCase();
    if (lower) {
      byKey.set(lower, c);
      byKey.set(lower.replace(/s$/, ''), c);
    }
  }

  const resolved = [];
  for (const it of rawItems || []) {
    const rawId = Number(it.itemId || it.item_id || 0);
    let matched = rawId && byId.get(rawId) ? byId.get(rawId) : null;
    const providedName = String(it.itemName || it.item_name || '').trim();
    if (!providedName) {
      const err = new Error('Item / product name is required for every line.');
      err.status = 400;
      throw err;
    }
    const rawName = providedName;
    const key = rawName.toLowerCase();
    if (!matched && key) {
      matched = byKey.get(key) || byKey.get(key.replace(/s$/, '')) || null;
    }
    if (!matched && autoCreateItems && rawName) {
      const rateNum = Number(it.rate || 0);
      const gstNum = Number(it.gstRate ?? 18);
      const unitStr = String(it.unit || 'Nos').trim().slice(0, 24) || 'Nos';
      const hsnStr = String(it.hsnSac || '').trim().slice(0, 20);
      const ins = await query(
        `INSERT INTO items (company_id, item_type, name, hsn_sac, unit, purchase_price, sale_price, gst_rate, stock_qty)
         VALUES (?, 'GOODS', ?, ?, ?, ?, ?, ?, 0)`,
        [companyId, rawName.slice(0, 190), hsnStr || null, unitStr, rateNum, rateNum, gstNum]
      );
      matched = { id: ins.insertId, name: rawName.slice(0, 190), hsn_sac: hsnStr, unit: unitStr };
      byId.set(Number(matched.id), matched);
      byKey.set(key, matched);
      byKey.set(key.replace(/s$/, ''), matched);
    }
    resolved.push({
      ...it,
      itemId: matched?.id || null,
      itemName: rawName,
    });
  }
  return resolved;
}

async function createPurchaseBillFromPayload({
  company,
  user,
  vendor,
  vendorInvoiceNo,
  billDate,
  dueDate,
  placeOfSupplyCode,
  status = 'APPROVED',
  entrySource = 'MANUAL',
  aiScanId = null,
  notes = '',
  discountTotal = 0,
  tdsSection = null,
  tdsRate = 0,
  tcsRate = 0,
  autoCreateItems = false,
  items = [],
}) {
  const posCode = String(placeOfSupplyCode || vendor.state_code || company.state_code || '27').padStart(2, '0');
  const posName = getStateName(posCode);
  const resolvedItems = await resolveCatalogItems(company.id, items, { autoCreateItems });
  const discAmt = Math.abs(Number(discountTotal || 0));

  const calc = calculateInvoiceTotals({
    companyStateCode: company.state_code || '27',
    placeOfSupplyCode: posCode,
    priceMode: 'EXCLUSIVE',
    autoRoundOff: Boolean(company.auto_round_off),
    invoiceDiscountType: 'AMOUNT',
    invoiceDiscountValue: discAmt,
    discountBeforeTax: false,
    tdsRate,
    tcsRate,
    items: resolvedItems,
  });
  if (status === 'APPROVED' && !(Number(calc.grandTotal) > 0)) {
    const err = new Error('This bill adds up to ₹0. Enter the qty and rate of each line before posting it.');
    err.status = 400;
    throw err;
  }

  const dueFallback = new Date(
    Date.parse(`${billDate || new Date().toISOString().slice(0, 10)}T00:00:00Z`) +
      Number(company.purchase_due_days ?? 30) * 86400000
  )
    .toISOString()
    .slice(0, 10);

  const { billId, billNumber } = await withTransaction((conn) =>
    insertPurchaseBill(conn, company, {
      vendorId: vendor.id,
      vendorInvoiceNo,
      billDate,
      dueDate: dueDate || dueFallback,
      posCode,
      posName,
      calc,
      tdsSection: tdsSection ? String(tdsSection).slice(0, 20) : null,
      status,
      entrySource,
      aiScanId,
      notes,
      userId: user.id,
    })
  );

  await logAudit({
    companyId: company.id,
    userId: user.id,
    actorName: user.full_name,
    entityType: 'PURCHASE_BILL',
    entityId: billId,
    action: entrySource === 'AI_SCAN' ? 'AI_BILL_APPROVED' : 'PURCHASE_BILL_CREATED',
    details: { billNumber, vendorInvoiceNo, grandTotal: calc.grandTotal },
  });

  return { billId, billNumber, grandTotal: calc.grandTotal };
}

router.post('/bills', async (req, res, next) => {
  try {
    const {
      vendorId,
      vendorInvoiceNo,
      billDate,
      dueDate,
      placeOfSupplyCode,
      status = 'APPROVED',
      entrySource = 'MANUAL',
      aiScanId = null,
      notes = '',
      discountTotal = 0,
      tdsSection = null,
      tdsRate = 0,
      tcsRate = 0,
      autoCreateItems = false,
      items = [],
    } = req.body;

    const cleanVendorInvoiceNo = String(vendorInvoiceNo || '').trim();
    if (!vendorId || !cleanVendorInvoiceNo || !items.length) {
      return res.status(400).json({ error: 'Vendor, vendor invoice number, and at least one item are required.' });
    }
    if (cleanVendorInvoiceNo.length < 2 || cleanVendorInvoiceNo.length > 50 || !/^[A-Za-z0-9][A-Za-z0-9/\-. #]*$/.test(cleanVendorInvoiceNo)) {
      return res.status(400).json({
        error: 'Vendor invoice number must be 2–50 characters and use letters, numbers, spaces, or / - . # only.',
      });
    }

    const dup = await query(
      `SELECT id FROM purchase_bills WHERE company_id = ? AND vendor_id = ? AND vendor_invoice_no = ? LIMIT 1`,
      [req.company.id, vendorId, cleanVendorInvoiceNo]
    );
    if (dup.length) {
      return res.status(409).json({ error: `Duplicate vendor bill ${cleanVendorInvoiceNo} already exists.` });
    }

    // Manual entry screen: every line needs a real name, quantity and rate (scanned / imported bills may carry free lines).
    if (req.body.entryMode === 'MANUAL') {
      for (let i = 0; i < items.length; i++) {
        const name = String(items[i]?.itemName || '').trim();
        if (name.length < 2 || !/[A-Za-z\u0900-\u0D7F]/.test(name)) return res.status(400).json({ error: `Line ${i + 1}: enter a proper item name (it cannot be only numbers).` });
        if (!(Number(items[i]?.qty) > 0)) return res.status(400).json({ error: `Line ${i + 1}: quantity must be more than 0.` });
        if (!(Number(items[i]?.rate) > 0)) return res.status(400).json({ error: `Line ${i + 1}: rate must be more than 0.` });
      }
    }
    const vendors = await query(`SELECT * FROM parties WHERE id = ? AND company_id = ? LIMIT 1`, [vendorId, req.company.id]);
    if (!vendors.length) return res.status(404).json({ error: 'Vendor not found.' });
    const cf = await sanitizeCustomFields(req.company.id, 'PURCHASE_BILL', req.body.customFields, { enforceRequired: status === 'APPROVED' });
    if (!cf.ok) return res.status(cf.statusCode).json({ error: cf.error });

    const branchCompany = await companyForBranch(req.company, await resolveBranch(req));
    const { billId } = await createPurchaseBillFromPayload({
      company: branchCompany,
      user: req.user,
      vendor: vendors[0],
      vendorInvoiceNo: cleanVendorInvoiceNo,
      billDate,
      dueDate,
      placeOfSupplyCode,
      status,
      entrySource,
      aiScanId,
      notes,
      discountTotal,
      tdsSection,
      tdsRate,
      tcsRate,
      autoCreateItems: Boolean(autoCreateItems),
      items,
    });

    if (cf.json) await query(`UPDATE purchase_bills SET custom_fields_json = ? WHERE id = ?`, [cf.json, billId]);
    const rows = await query(`SELECT pb.*, p.name AS vendor_name FROM purchase_bills pb JOIN parties p ON p.id = pb.vendor_id WHERE pb.id = ?`, [billId]);
    res.status(201).json({ bill: rows[0] });
  } catch (err) {
    next(err);
  }
});

// AI Purchase Bill Scanner (Gemini 2.5 Flash Pipeline)
router.get('/scans', async (req, res, next) => {
  try {
    const scans = await query(
      `SELECT s.*, p.name AS matched_vendor_name, pb.bill_number AS linked_bill_number
       FROM ai_bill_scans s
       LEFT JOIN parties p ON p.id = s.matched_vendor_id
       LEFT JOIN purchase_bills pb ON pb.id = s.linked_bill_id
       WHERE s.company_id = ?
       ORDER BY s.id DESC
       LIMIT 120`,
      [req.company.id]
    );
    const enriched = await Promise.all(
      scans.map(async (s) => ({
        ...publicScan(s),
        signed_file_url: await createShortLivedDocumentUrl(s),
      }))
    );
    const batches = await query(
      `SELECT * FROM ai_scan_batches WHERE company_id = ? ORDER BY id DESC LIMIT 15`,
      [req.company.id]
    );
    res.json({ scans: enriched, batches });
  } catch (err) {
    next(err);
  }
});

router.get('/scans/:id', async (req, res, next) => {
  try {
    const rows = await query(
      `SELECT s.*, p.name AS matched_vendor_name, pb.bill_number AS linked_bill_number
       FROM ai_bill_scans s
       LEFT JOIN parties p ON p.id = s.matched_vendor_id
       LEFT JOIN purchase_bills pb ON pb.id = s.linked_bill_id
       WHERE s.id = ? AND s.company_id = ? LIMIT 1`,
      [req.params.id, req.company.id]
    );
    if (!rows.length) return res.status(404).json({ error: 'Scan record not found.' });
    const pages = await query(
      `SELECT * FROM ai_scan_pages WHERE scan_id = ? ORDER BY page_number ASC`,
      [rows[0].id]
    );
    const signed_file_url = await createShortLivedDocumentUrl(rows[0]);
    res.json({ scan: { ...publicScan(rows[0]), signed_file_url }, pages });
  } catch (err) {
    next(err);
  }
});

router.post(
  '/scans/upload',
  upload.fields([
    { name: 'files', maxCount: 50 },
    { name: 'file', maxCount: 1 },
  ]),
  async (req, res, next) => {
    try {
      const files = [...(req.files?.files || []), ...(req.files?.file || [])];
      if (!files.length) {
        return res.status(400).json({ error: 'Please select at least one PDF, PNG, JPG, or JPEG purchase invoice.' });
      }

      const allowDuplicate = String(req.body.allowDuplicate || '').toLowerCase() === 'true';
      const sub = req.subscription;
      let creditsRemaining = activeCreditsRemaining(sub);

      const uploadedScans = [];
      const duplicates = [];
      const rejected = [];

      let batchId = null;
      if (files.length > 1) {
        const batchIns = await query(
          `INSERT INTO ai_scan_batches (company_id, user_id, total_files, status) VALUES (?, ?, ?, 'QUEUED')`,
          [req.company.id, req.user.id, files.length]
        );
        batchId = batchIns.insertId;
      }

      const seenBatchHashes = new Set();

      for (const file of files) {
        try {
          const validated = validateUploadedFile(file);

          if (seenBatchHashes.has(validated.sha256Hash)) {
            duplicates.push({
              fileName: file.originalname,
              sha256Hash: validated.sha256Hash,
              reason: 'Duplicate file within the same upload batch.',
            });
            continue;
          }
          seenBatchHashes.add(validated.sha256Hash);

          const existingDup = await findDuplicateScanByHash(req.company.id, validated.sha256Hash);
          if (existingDup && !allowDuplicate) {
            duplicates.push({
              fileName: file.originalname,
              sha256Hash: validated.sha256Hash,
              existingScanId: existingDup.id,
              existingFileName: existingDup.file_name,
              existingStatus: existingDup.status,
              reason: `Identical document (${existingDup.file_name}, scan #${existingDup.id}) was already uploaded.`,
            });
            continue;
          }

          if (creditsRemaining < validated.estimatedPages) {
            rejected.push({
              fileName: file.originalname,
              code: 'NO_AI_CREDITS',
              error: `Insufficient AI scan credits (${creditsRemaining} remaining, ${validated.estimatedPages} page(s) estimated).`,
            });
            continue;
          }

          const stored = await storePrivateDocument({
            companyId: req.company.id,
            originalName: file.originalname,
            mimeType: validated.canonicalMime,
            buffer: file.buffer,
          });

          const scanId = await withTransaction(async (conn) => {
            const [ins] = await conn.execute(
              `INSERT INTO ai_bill_scans (
                 company_id, user_id, batch_id, file_name, file_mime, file_size, file_path,
                 sha256_hash, storage_provider, storage_key, is_duplicate, duplicate_of_scan_id,
                 page_count, credits_used, status
               ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'QUEUED')`,
              [
                req.company.id,
                req.user.id,
                batchId,
                file.originalname,
                validated.canonicalMime,
                validated.fileSize,
                stored.localPath || '',
                validated.sha256Hash,
                stored.storageProvider,
                stored.storageKey,
                existingDup ? 1 : 0,
                existingDup?.id || null,
                validated.estimatedPages,
                validated.estimatedPages,
              ]
            );
            if (sub) {
              await conn.execute(`UPDATE subscriptions SET ai_credits_used = ai_credits_used + ? WHERE id = ?`, [
                validated.estimatedPages,
                sub.id,
              ]);
              creditsRemaining -= validated.estimatedPages;
            }
            return ins.insertId;
          });

          await enqueueScanJob(scanId);
          const rows = await query(`SELECT * FROM ai_bill_scans WHERE id = ?`, [scanId]);
          const scanRow = {
            ...rows[0],
            signed_file_url: await createShortLivedDocumentUrl(rows[0]),
          };
          uploadedScans.push(scanRow);
        } catch (err) {
          if (err instanceof UploadValidationError) {
            rejected.push({
              fileName: file.originalname,
              code: err.code,
              error: err.message,
              status: err.status,
            });
          } else {
            rejected.push({
              fileName: file.originalname,
              code: 'UPLOAD_FAILED',
              error: err.message,
              status: 500,
            });
          }
        }
      }

      if (batchId) {
        const failedCnt = rejected.length;
        const batchStatus = uploadedScans.length === 0 ? 'FAILED' : 'PROCESSING';
        await query(`UPDATE ai_scan_batches SET failed_files = ?, status = ? WHERE id = ?`, [
          failedCnt,
          batchStatus,
          batchId,
        ]);
      }

      // If single file upload failed validation or was a duplicate, surface clear HTTP status
      if (files.length === 1 && uploadedScans.length === 0) {
        if (duplicates.length > 0) {
          return res.status(409).json({
            error: duplicates[0].reason,
            code: 'DUPLICATE_DOCUMENT',
            duplicates,
          });
        }
        if (rejected.length > 0) {
          const st = rejected[0].code === 'NO_AI_CREDITS' ? 402 : rejected[0].status || 400;
          return res.status(st).json({
            error: rejected[0].error,
            code: rejected[0].code,
            rejected,
          });
        }
      }

      res.status(202).json({
        batchId,
        scan: publicScan(uploadedScans[0]) || null,
        scans: uploadedScans.map(publicScan),
        duplicates,
        rejected,
      });
    } catch (err) {
      next(err);
    }
  }
);

router.post('/scans/:id/cancel', async (req, res, next) => {
  try {
    const result = await withTransaction(async (conn) => {
      const [rows] = await conn.execute(
        `SELECT * FROM ai_bill_scans WHERE id = ? AND company_id = ? LIMIT 1`,
        [req.params.id, req.company.id]
      );
      if (!rows.length) return { notFound: true };
      const scan = rows[0];
      const [upd] = await conn.execute(
        `UPDATE ai_bill_scans SET status = 'CANCELLED' WHERE id = ? AND company_id = ? AND status = 'QUEUED'`,
        [scan.id, req.company.id]
      );
      if (!upd.affectedRows) {
        return { conflict: true, currentStatus: scan.status };
      }
      if (Number(scan.credits_used || 0) > 0) {
        if (req.subscription?.id) {
          await conn.execute(
            `UPDATE subscriptions SET ai_credits_used = GREATEST(0, ai_credits_used - ?) WHERE id = ?`,
            [scan.credits_used, req.subscription.id]
          );
        } else {
          await conn.execute(
            `UPDATE subscriptions SET ai_credits_used = GREATEST(0, ai_credits_used - ?) WHERE user_id = ? AND status = 'ACTIVE'`,
            [scan.credits_used, req.company.owner_user_id || req.user.id]
          );
        }
        await conn.execute(`UPDATE ai_bill_scans SET credits_used = 0 WHERE id = ?`, [scan.id]);
      }
      return { cancelled: true };
    });

    if (result.notFound) return res.status(404).json({ error: 'Scan not found.' });
    if (result.conflict) {
      return res.status(409).json({
        error: `Cannot cancel scan because it is already ${result.currentStatus}. Only QUEUED jobs can be cancelled.`,
      });
    }
    res.json({ success: true });
  } catch (err) {
    next(err);
  }
});

router.post('/scans/:id/retry', async (req, res, next) => {
  try {
    const rows = await query(`SELECT * FROM ai_bill_scans WHERE id = ? AND company_id = ? LIMIT 1`, [
      req.params.id,
      req.company.id,
    ]);
    if (!rows.length) return res.status(404).json({ error: 'Scan not found.' });
    const scan = rows[0];
    if (!['FAILED', 'CANCELLED'].includes(scan.status)) {
      return res.status(409).json({ error: `Cannot retry scan in status ${scan.status}.` });
    }

    const isImage = String(scan.file_mime || '').startsWith('image/');
    const pages = isImage ? 1 : Math.max(1, Number(scan.page_count || 1));
    const sub = req.subscription;
    const creditsRemaining = activeCreditsRemaining(sub);
    if (creditsRemaining < pages) {
      return res.status(402).json({ error: 'Insufficient AI scan credits to retry.', code: 'NO_AI_CREDITS' });
    }

    await withTransaction(async (conn) => {
      await conn.execute(
        `UPDATE ai_bill_scans SET status = 'QUEUED', credits_used = ?, error_message = NULL WHERE id = ?`,
        [pages, scan.id]
      );
      if (sub) {
        await conn.execute(`UPDATE subscriptions SET ai_credits_used = ai_credits_used + ? WHERE id = ?`, [
          pages,
          sub.id,
        ]);
      }
    });

    await enqueueScanJob(scan.id);
    res.json({ success: true, status: 'QUEUED' });
  } catch (err) {
    next(err);
  }
});

router.post('/scans/retry-failed', async (req, res, next) => {
  try {
    const targets = await query(
      `SELECT id, file_mime, page_count FROM ai_bill_scans WHERE company_id = ? AND status IN ('FAILED', 'CANCELLED') ORDER BY id ASC`,
      [req.company.id]
    );
    if (!targets.length) {
      return res.json({ success: true, retriedCount: 0 });
    }

    const withCosts = targets.map((s) => ({
      id: s.id,
      pages: String(s.file_mime || '').startsWith('image/') ? 1 : Math.max(1, Number(s.page_count || 1)),
    }));
    const neededCredits = withCosts.reduce((sum, x) => sum + x.pages, 0);
    const sub = req.subscription;
    const creditsRemaining = activeCreditsRemaining(sub);
    if (creditsRemaining < neededCredits) {
      return res.status(402).json({
        error: `Need ${neededCredits} AI credits to retry ${targets.length} scan(s), but only ${creditsRemaining} remain.`,
        code: 'NO_AI_CREDITS',
      });
    }

    await withTransaction(async (conn) => {
      for (const t of withCosts) {
        await conn.execute(
          `UPDATE ai_bill_scans SET status = 'QUEUED', credits_used = ?, error_message = NULL WHERE id = ? AND company_id = ?`,
          [t.pages, t.id, req.company.id]
        );
      }
      if (sub && neededCredits > 0) {
        await conn.execute(`UPDATE subscriptions SET ai_credits_used = ai_credits_used + ? WHERE id = ?`, [
          neededCredits,
          sub.id,
        ]);
      }
    });

    for (const t of withCosts) {
      await enqueueScanJob(t.id);
    }
    res.json({ success: true, retriedCount: withCosts.length, creditsUsed: neededCredits });
  } catch (err) {
    next(err);
  }
});

router.post('/scans/:id/reject', async (req, res, next) => {
  try {
    await query(`UPDATE ai_bill_scans SET status = 'REJECTED' WHERE id = ? AND company_id = ?`, [
      req.params.id,
      req.company.id,
    ]);
    res.json({ success: true });
  } catch (err) {
    next(err);
  }
});

// The scanner spends AI credits and is only shown to roles that enter purchases.
router.delete('/scans/:id', requirePermission('purchases.write'), async (req, res, next) => {
  try {
    const result = await withTransaction(async (conn) => {
      const [rows] = await conn.execute(
        `SELECT * FROM ai_bill_scans WHERE id = ? AND company_id = ? LIMIT 1`,
        [req.params.id, req.company.id]
      );
      if (!rows.length) return { notFound: true };
      const scan = rows[0];
      if (scan.status === 'PROCESSING') {
        return { conflict: 'Scan is currently processing. Wait a moment or refresh.' };
      }
      if (scan.status === 'QUEUED' && Number(scan.credits_used || 0) > 0) {
        if (req.subscription?.id) {
          await conn.execute(
            `UPDATE subscriptions SET ai_credits_used = GREATEST(0, ai_credits_used - ?) WHERE id = ?`,
            [scan.credits_used, req.subscription.id]
          );
        } else {
          await conn.execute(
            `UPDATE subscriptions SET ai_credits_used = GREATEST(0, ai_credits_used - ?) WHERE user_id = ? AND status = 'ACTIVE'`,
            [scan.credits_used, req.company.owner_user_id || req.user.id]
          );
        }
      }
      await conn.execute(`UPDATE purchase_bills SET ai_scan_id = NULL WHERE company_id = ? AND ai_scan_id = ?`, [
        req.company.id,
        scan.id,
      ]);
      await conn.execute(`DELETE FROM ai_bill_scans WHERE id = ? AND company_id = ?`, [scan.id, req.company.id]);
      return { deleted: true, batchId: scan.batch_id };
    });

    if (result.notFound) return res.status(404).json({ error: 'Scan record not found.' });
    if (result.conflict) return res.status(409).json({ error: result.conflict });
    if (result.batchId) {
      const [rem] = await query(`SELECT COUNT(*) AS cnt FROM ai_bill_scans WHERE batch_id = ?`, [result.batchId]);
      if (Number(rem.cnt || 0) === 0) {
        await query(`DELETE FROM ai_scan_batches WHERE id = ? AND company_id = ?`, [result.batchId, req.company.id]);
      }
    }
    res.json({ success: true });
  } catch (err) {
    next(err);
  }
});

router.post('/scans/clear', async (req, res, next) => {
  try {
    const scope = String(req.body?.scope || 'finished').toLowerCase();
    const statuses =
      scope === 'all'
        ? ['READY_FOR_REVIEW', 'APPROVED', 'REJECTED', 'FAILED', 'CANCELLED', 'QUEUED']
        : ['APPROVED', 'REJECTED', 'FAILED', 'CANCELLED'];

    const clearedCount = await withTransaction(async (conn) => {
      const placeholders = statuses.map(() => '?').join(',');
      const [targets] = await conn.execute(
        `SELECT id, status, credits_used FROM ai_bill_scans WHERE company_id = ? AND status IN (${placeholders})`,
        [req.company.id, ...statuses]
      );
      if (!targets.length) return 0;

      const refundCredits = targets
        .filter((s) => s.status === 'QUEUED')
        .reduce((acc, s) => acc + Number(s.credits_used || 0), 0);
      if (refundCredits > 0) {
        if (req.subscription?.id) {
          await conn.execute(
            `UPDATE subscriptions SET ai_credits_used = GREATEST(0, ai_credits_used - ?) WHERE id = ?`,
            [refundCredits, req.subscription.id]
          );
        } else {
          await conn.execute(
            `UPDATE subscriptions SET ai_credits_used = GREATEST(0, ai_credits_used - ?) WHERE user_id = ? AND status = 'ACTIVE'`,
            [refundCredits, req.company.owner_user_id || req.user.id]
          );
        }
      }

      const ids = targets.map((t) => t.id);
      const idPh = ids.map(() => '?').join(',');
      await conn.execute(
        `UPDATE purchase_bills SET ai_scan_id = NULL WHERE company_id = ? AND ai_scan_id IN (${idPh})`,
        [req.company.id, ...ids]
      );
      await conn.execute(
        `DELETE FROM ai_bill_scans WHERE company_id = ? AND id IN (${idPh})`,
        [req.company.id, ...ids]
      );
      await conn.execute(
        `DELETE FROM ai_scan_batches WHERE company_id = ? AND id NOT IN (SELECT DISTINCT batch_id FROM ai_bill_scans WHERE batch_id IS NOT NULL AND company_id = ?)`,
        [req.company.id, req.company.id]
      );
      return ids.length;
    });

    res.json({ success: true, clearedCount });
  } catch (err) {
    next(err);
  }
});

router.post('/scans/bulk-approve', async (req, res, next) => {
  try {
    const rawIds = Array.isArray(req.body?.scanIds) ? req.body.scanIds : [];
    const scanIds = [...new Set(rawIds.map((id) => Number(id)).filter((id) => Number.isInteger(id) && id > 0))];
    if (!scanIds.length) {
      return res.status(400).json({ error: 'Select at least one ready invoice scan to approve.' });
    }
    const scanCompany = await companyForBranch(req.company, await resolveBranch(req));
    const autoCreateVendors = req.body?.autoCreateVendors !== false;
    const autoCreateItems = Boolean(req.body?.autoCreateItems);
    const onlyMathVerified = Boolean(req.body?.onlyMathVerified);

    const placeholders = scanIds.map(() => '?').join(',');
    const scans = await query(
      `SELECT * FROM ai_bill_scans WHERE company_id = ? AND id IN (${placeholders}) ORDER BY id ASC`,
      [req.company.id, ...scanIds]
    );
    const vendors = await query(
      `SELECT * FROM parties WHERE company_id = ? AND type IN ('VENDOR', 'BOTH')`,
      [req.company.id]
    );

    const vendorById = new Map(vendors.map((v) => [Number(v.id), v]));
    const vendorByGstin = new Map(
      vendors.filter((v) => v.gstin).map((v) => [String(v.gstin).trim().toUpperCase(), v])
    );
    const vendorByName = new Map(
      vendors.filter((v) => v.name).map((v) => [String(v.name).trim().toLowerCase(), v])
    );

    const approved = [];
    const skipped = [];

    for (const scan of scans) {
      if (scan.status !== 'READY_FOR_REVIEW') {
        skipped.push({ scanId: scan.id, fileName: scan.file_name, reason: `Status is ${scan.status}` });
        continue;
      }

      const ex = safeJsonParse(scan.extracted_json, {});
      const gstVal = safeJsonParse(scan.gst_validation_json, {});
      if (onlyMathVerified && !gstVal.math_verified) {
        skipped.push({ scanId: scan.id, fileName: scan.file_name, reason: 'Math verification requires human review' });
        continue;
      }

      const vendorInvoiceNo = String(ex.invoiceNumber || '').trim();
      const items = Array.isArray(ex.items) ? ex.items : [];
      if (!vendorInvoiceNo || !items.length) {
        skipped.push({ scanId: scan.id, fileName: scan.file_name, reason: 'Missing invoice number or line items' });
        continue;
      }

      const vGstin = String(ex.vendorGstin || '').trim().toUpperCase();
      const vName = String(ex.vendorName || '').trim();
      let vendor =
        (scan.matched_vendor_id && vendorById.get(Number(scan.matched_vendor_id))) ||
        (vGstin && vendorByGstin.get(vGstin)) ||
        (vName && vendorByName.get(vName.toLowerCase())) ||
        null;

      if (!vendor) {
        if (!autoCreateVendors || !vName) {
          skipped.push({ scanId: scan.id, fileName: scan.file_name, reason: 'No matching vendor found' });
          continue;
        }
        const stateCode = String((vGstin.length >= 2 ? vGstin.slice(0, 2) : ex.placeOfSupplyCode) || req.company.state_code || '27').padStart(2, '0');
        const stateName = getStateName(stateCode);
        const insVendor = await query(
          `INSERT INTO parties (company_id, type, name, gstin, state_code, state_name) VALUES (?, 'VENDOR', ?, ?, ?, ?)`,
          [req.company.id, vName.slice(0, 190), vGstin || null, stateCode, stateName]
        );
        vendor = {
          id: insVendor.insertId,
          company_id: req.company.id,
          type: 'VENDOR',
          name: vName.slice(0, 190),
          gstin: vGstin || null,
          state_code: stateCode,
          state_name: stateName,
        };
        vendorById.set(Number(vendor.id), vendor);
        if (vGstin) vendorByGstin.set(vGstin, vendor);
        vendorByName.set(vName.toLowerCase(), vendor);
      }

      const dup = await query(
        `SELECT id FROM purchase_bills WHERE company_id = ? AND vendor_id = ? AND vendor_invoice_no = ? LIMIT 1`,
        [req.company.id, vendor.id, vendorInvoiceNo]
      );
      if (dup.length) {
        skipped.push({
          scanId: scan.id,
          fileName: scan.file_name,
          reason: `Duplicate bill ${vendorInvoiceNo} already exists for ${vendor.name}`,
        });
        continue;
      }

      let posted;
      try {
        posted = await createPurchaseBillFromPayload({
        company: scanCompany,
        user: req.user,
        vendor,
        vendorInvoiceNo,
        billDate: ex.invoiceDate,
        dueDate: ex.dueDate,
        placeOfSupplyCode: ex.placeOfSupplyCode || ex.stateCode || vendor.state_code,
        status: 'APPROVED',
        entrySource: 'AI_SCAN',
        aiScanId: scan.id,
        notes: 'Posted via AI Bulk Approve',
        discountTotal: Math.abs(Number(ex.discountTotal || 0)),
        autoCreateItems,
        items: items.map((it) => ({
          itemId: it.itemId || null,
          itemName: it.itemName || 'Scanned Line Item',
          hsnSac: it.hsnSac || '',
          qty: Number(it.qty || 1),
          unit: it.unit || 'Nos',
          rate: Number(it.rate || 0),
          // The scanner expresses scheme / cash discounts as a line discount % so the bill matches its printed total.
          discountPct: Number(it.discountPct || 0),
          gstRate: Number(it.gstRate ?? 18),
        })),
        });
      } catch (postErr) {
        if (!postErr.status) throw postErr;
        skipped.push({ scanId: scan.id, fileName: scan.file_name, reason: postErr.message });
        continue;
      }

      approved.push({
        scanId: scan.id,
        fileName: scan.file_name,
        billId: posted.billId,
        billNumber: posted.billNumber,
        vendorName: vendor.name,
        vendorInvoiceNo,
        grandTotal: posted.grandTotal,
      });
    }

    res.json({
      success: true,
      approvedCount: approved.length,
      skippedCount: skipped.length,
      approved,
      skipped,
    });
  } catch (err) {
    next(err);
  }
});

export default router;

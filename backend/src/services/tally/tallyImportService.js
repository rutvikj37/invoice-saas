import crypto from 'crypto';
import { query, withTransaction } from '../../db/pool.js';
import { calculateInvoiceTotals, getStateName, round2 } from '../gstEngine.js';
import { SALES_DOC_TYPES } from '../docTypes.js';
import { financialYearForDate, insertSalesDocument, prepareSalesDocument } from '../salesDocumentService.js';
import { applyReturnToBill, insertPurchaseBill } from '../purchaseBillService.js';
import { createNotification, logAudit } from '../auditService.js';
import { parseTallyFiles } from './tallyXmlParser.js';
import { buildMigrationPlan } from './tallyMapper.js';

const SOURCE = 'TALLY';

function addDays(ymd, days) {
  return new Date(Date.parse(`${ymd}T00:00:00Z`) + Number(days || 0) * 86400000).toISOString().slice(0, 10);
}

function chunk(arr, n) {
  const out = [];
  for (let i = 0; i < arr.length; i += n) out.push(arr.slice(i, i + n));
  return out;
}

/** Returns the subset of `refs` already stored in `table` for this company. */
async function existingRefs(table, companyId, refs) {
  const found = new Set();
  for (const part of chunk([...new Set(refs.filter(Boolean))], 500)) {
    const rows = await query(
      `SELECT external_ref FROM ${table} WHERE company_id = ? AND external_ref IN (${part.map(() => '?').join(',')})`,
      [companyId, ...part]
    );
    rows.forEach((r) => found.add(r.external_ref));
  }
  return found;
}

/** Maps plan parties/items to rows that already exist (by ref, then name, then GSTIN). */
async function matchMasters(company, plan) {
  const parties = await query(`SELECT id, name, gstin, external_ref FROM parties WHERE company_id = ?`, [company.id]);
  const byRef = new Map(parties.filter((p) => p.external_ref).map((p) => [p.external_ref, p]));
  const byName = new Map(parties.map((p) => [p.name.trim().toLowerCase(), p]));
  const byGstin = new Map(parties.filter((p) => p.gstin).map((p) => [p.gstin.toUpperCase(), p]));
  const partyMatch = new Map();
  for (const p of plan.parties) {
    const hit = byRef.get(p.ref) || byName.get(p.name.toLowerCase()) || (p.gstin && byGstin.get(p.gstin));
    if (hit) partyMatch.set(p.name.toLowerCase(), hit.id);
  }

  const items = await query(`SELECT id, name, external_ref FROM items WHERE company_id = ?`, [company.id]);
  const itemByRef = new Map(items.filter((i) => i.external_ref).map((i) => [i.external_ref, i]));
  const itemByName = new Map(items.map((i) => [i.name.trim().toLowerCase(), i]));
  const itemMatch = new Map();
  for (const it of plan.items) {
    const hit = itemByRef.get(it.ref) || itemByName.get(it.name.toLowerCase());
    if (hit) itemMatch.set(it.name.toLowerCase(), hit.id);
  }
  return { partyMatch, itemMatch };
}

function normalizeOptions(raw = {}) {
  let o = raw;
  if (typeof raw === 'string') {
    try {
      o = JSON.parse(raw);
    } catch {
      o = {};
    }
  }
  const ymd = (v) => (/^\d{4}-\d{2}-\d{2}$/.test(String(v || '')) ? String(v) : '');
  return {
    from: ymd(o.from),
    to: ymd(o.to),
    stockMode: ['OPENING', 'CLOSING', 'NONE'].includes(o.stockMode) ? o.stockMode : 'OPENING',
    include: {
      masters: o.include?.masters !== false,
      sales: o.include?.sales !== false,
      purchases: o.include?.purchases !== false,
      notes: o.include?.notes !== false,
      payments: o.include?.payments !== false,
    },
  };
}

function buildPlan(company, files, options) {
  if (!files?.length) throw Object.assign(new Error('Upload at least one Tally XML file.'), { status: 400 });
  const dataset = parseTallyFiles(files);
  if (!dataset.ledgers.length && !dataset.vouchers.length && !dataset.stockItems.length) {
    throw Object.assign(new Error('No ledgers, stock items or vouchers were found in the uploaded file(s).'), { status: 400 });
  }
  return { dataset, plan: buildMigrationPlan(dataset, company, options) };
}

/** Dry run: what would be created, matched or skipped. Writes nothing. */
export async function previewTallyImport(company, files, rawOptions) {
  const options = normalizeOptions(rawOptions);
  const { dataset, plan } = buildPlan(company, files, options);
  const { partyMatch, itemMatch } = await matchMasters(company, plan);
  const salesDup = await existingRefs('sales_invoices', company.id, plan.sales.map((d) => d.ref));
  const billDup = await existingRefs('purchase_bills', company.id, plan.purchases.map((d) => d.ref));
  const payDup = await existingRefs('payments', company.id, plan.payments.map((p) => p.ref));
  const retDup = await existingRefs('purchase_returns', company.id, plan.purchaseReturns.map((d) => d.ref));

  const salesDocs = plan.sales.filter((d) => d.docType !== 'CREDIT_NOTE' && d.docType !== 'DEBIT_NOTE');
  const notes = plan.sales.filter((d) => d.docType === 'CREDIT_NOTE' || d.docType === 'DEBIT_NOTE');
  const partyName = (key) => plan.parties.find((p) => p.name.toLowerCase() === key)?.name || key;
  const sample = [...plan.sales, ...plan.purchases, ...plan.purchaseReturns]
    .sort((a, b) => a.date.localeCompare(b.date))
    .slice(0, 25)
    .map((d) => ({
      type: d.docType,
      number: d.number,
      date: d.date,
      party: partyName(d.partyKey),
      total: d.grandTotal,
      tallyTotal: d.tallyTotal,
      reconciled: d.reconciled,
      lines: d.lines.length,
      duplicate: salesDup.has(d.ref) || billDup.has(d.ref) || retDup.has(d.ref),
    }));

  return {
    companyInFile: dataset.companyName,
    files: dataset.files,
    period: plan.period,
    options,
    counts: {
      customers: { create: plan.parties.filter((p) => p.type !== 'VENDOR' && !partyMatch.has(p.name.toLowerCase())).length, existing: plan.parties.filter((p) => p.type !== 'VENDOR' && partyMatch.has(p.name.toLowerCase())).length },
      suppliers: { create: plan.parties.filter((p) => p.type === 'VENDOR' && !partyMatch.has(p.name.toLowerCase())).length, existing: plan.parties.filter((p) => p.type === 'VENDOR' && partyMatch.has(p.name.toLowerCase())).length },
      items: { create: plan.items.filter((i) => !itemMatch.has(i.name.toLowerCase())).length, existing: plan.items.filter((i) => itemMatch.has(i.name.toLowerCase())).length },
      invoices: { create: salesDocs.filter((d) => !salesDup.has(d.ref)).length, alreadyImported: salesDocs.filter((d) => salesDup.has(d.ref)).length },
      notes: { create: notes.filter((d) => !salesDup.has(d.ref)).length, alreadyImported: notes.filter((d) => salesDup.has(d.ref)).length },
      bills: { create: plan.purchases.filter((d) => !billDup.has(d.ref)).length, alreadyImported: plan.purchases.filter((d) => billDup.has(d.ref)).length },
      purchaseReturns: { create: plan.purchaseReturns.filter((d) => !retDup.has(d.ref)).length, alreadyImported: plan.purchaseReturns.filter((d) => retDup.has(d.ref)).length },
      payments: {
        create: plan.payments.filter((p) => !payDup.has(p.ref)).length,
        alreadyImported: plan.payments.filter((p) => payDup.has(p.ref)).length,
        linked: plan.payments.filter((p) => p.billName).length,
      },
    },
    totals: plan.totals,
    mismatches: [...plan.sales, ...plan.purchases, ...plan.purchaseReturns].filter((d) => !d.reconciled).length,
    skipped: plan.skipped,
    warnings: plan.warnings.slice(0, 200),
    warningCount: plan.warnings.length,
    sample,
  };
}

// ---------------------------------------------------------------- background jobs

const jobs = new Map();

function pruneJobs() {
  const cutoff = Date.now() - 3 * 3600 * 1000;
  for (const [id, j] of jobs) if (j.createdAt < cutoff) jobs.delete(id);
}

export function getTallyJob(jobId, companyId) {
  const j = jobs.get(jobId);
  if (!j || j.companyId !== companyId) return null;
  const { companyId: _c, ...rest } = j;
  return rest;
}

export function startTallyImport({ company, user, files, options: rawOptions }) {
  pruneJobs();
  for (const j of jobs.values()) {
    if (j.companyId === company.id && j.status === 'RUNNING') {
      throw Object.assign(new Error('A Tally import is already running for this company. Wait for it to finish.'), { status: 409 });
    }
  }
  const options = normalizeOptions(rawOptions);
  const { plan } = buildPlan(company, files, options); // validate synchronously so bad files fail fast
  const id = crypto.randomBytes(10).toString('hex');
  const job = {
    id,
    companyId: company.id,
    status: 'RUNNING',
    phase: 'Starting',
    done: 0,
    total: plan.parties.length + plan.items.length + plan.sales.length + plan.purchases.length + plan.purchaseReturns.length + plan.payments.length,
    created: { customers: 0, suppliers: 0, items: 0, invoices: 0, notes: 0, bills: 0, purchaseReturns: 0, payments: 0 },
    skipped: { duplicates: 0, failed: 0 },
    errors: [],
    createdAt: Date.now(),
    finishedAt: null,
  };
  jobs.set(id, job);
  setImmediate(() => {
    runImport(job, company, user, plan, options).catch((err) => {
      job.status = 'FAILED';
      job.phase = 'Failed';
      job.errors.push({ ref: 'import', message: err.message });
      job.finishedAt = Date.now();
    });
  });
  return { jobId: id, total: job.total };
}

async function runImport(job, company, user, plan, options) {
  const fail = (ref, message) => {
    job.skipped.failed += 1;
    if (job.errors.length < 300) job.errors.push({ ref, message });
  };
  const fresh = (await query(`SELECT * FROM companies WHERE id = ?`, [company.id]))[0] || company;
  const { partyMatch, itemMatch } = await matchMasters(fresh, plan);
  const partyIds = new Map(partyMatch);
  const itemIds = new Map(itemMatch);

  // 1. Customers & suppliers
  job.phase = 'Customers & suppliers';
  for (const p of plan.parties) {
    const key = p.name.toLowerCase();
    if (!partyIds.has(key)) {
      try {
        const ins = await query(
          `INSERT INTO parties (company_id, type, name, gstin, state_code, state_name, email, phone, billing_address, shipping_address, opening_balance, external_ref, import_source)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [fresh.id, p.type, p.name.slice(0, 200), p.gstin, p.stateCode, getStateName(p.stateCode), p.email.slice(0, 190), p.phone.slice(0, 30), p.address, p.address, p.openingBalance, p.ref, SOURCE]
        );
        partyIds.set(key, ins.insertId);
        job.created[p.type === 'VENDOR' ? 'suppliers' : 'customers'] += 1;
      } catch (err) {
        fail(p.name, `Customer/supplier: ${err.message}`);
      }
    }
    job.done += 1;
  }

  // 2. Items (existing items are never changed)
  job.phase = 'Items';
  for (const it of plan.items) {
    const key = it.name.toLowerCase();
    if (!itemIds.has(key)) {
      try {
        const ins = await query(
          `INSERT INTO items (company_id, item_type, name, hsn_sac, unit, sale_price, purchase_price, gst_rate, stock_qty, low_stock_alert, description, category, external_ref, import_source)
           VALUES (?, 'GOODS', ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?)`,
          [fresh.id, it.name.slice(0, 200), it.hsn || '', (it.unit || 'Nos').slice(0, 30), it.salePrice || 0, it.purchasePrice || it.openingRate || 0,
            Number.isFinite(it.gstRate) ? it.gstRate : Number(fresh.default_gst_rate ?? 18), options.stockMode === 'NONE' ? 0 : it.stockQty, it.description || '', it.category, it.ref, SOURCE]
        );
        itemIds.set(key, ins.insertId);
        job.created.items += 1;
      } catch (err) {
        fail(it.name, `Item: ${err.message}`);
      }
    }
    job.done += 1;
  }

  const lineItems = (d) => d.lines.map((l) => ({
    itemId: l.itemKey ? itemIds.get(l.itemKey) || null : null,
    itemName: l.itemName,
    description: l.description,
    hsnSac: l.hsnSac,
    lineType: l.lineType,
    qty: l.qty,
    unit: l.unit,
    rate: l.rate,
    discountPct: l.discountPct,
    gstRate: l.gstRate,
  }));

  const reconcile = (calc, d) => {
    const cess = round2(d.cess || 0);
    if (cess) {
      // Cess sits outside GST but inside what the party owes.
      calc.grandTotal = round2(calc.grandTotal + cess);
      if (calc.netPayable !== undefined) calc.netPayable = round2(calc.netPayable + cess);
      if (calc.amountDue !== undefined) calc.amountDue = round2(calc.amountDue + cess);
    }
    const diff = round2(d.tallyTotal - calc.grandTotal);
    if (Math.abs(diff) > 1) return;
    calc.roundOff = round2(calc.roundOff + diff);
    calc.grandTotal = round2(calc.grandTotal + diff);
    if (calc.netPayable !== undefined) calc.netPayable = round2(calc.netPayable + diff);
    if (calc.amountDue !== undefined) calc.amountDue = round2(calc.amountDue + diff);
  };

  // 3. Sales documents (invoices, credit & debit notes) — oldest first
  job.phase = 'Invoices & notes';
  const salesDup = await existingRefs('sales_invoices', fresh.id, plan.sales.map((d) => d.ref));
  const sorted = [...plan.sales].sort((a, b) => a.date.localeCompare(b.date));
  let autoNo = 0;
  for (const d of sorted) {
    job.done += 1;
    if (salesDup.has(d.ref)) { job.skipped.duplicates += 1; continue; }
    const partyId = partyIds.get(d.partyKey);
    if (!partyId) { fail(d.label, 'Customer could not be created.'); continue; }
    try {
      const fy = financialYearForDate(d.date);
      const prep = await prepareSalesDocument(
        fresh,
        {
          docType: d.docType,
          partyId,
          invoiceNumber: d.number || `TALLY-${d.date.replace(/-/g, '')}-${(autoNo += 1)}`,
          invoiceDate: d.date,
          dueDate: addDays(d.date, fresh.invoice_due_days ?? 15),
          placeOfSupplyCode: d.posCode,
          priceMode: 'EXCLUSIVE',
          status: 'FINALIZED',
          notes: d.notes,
          terms: '',
          internalNotes: `Imported from Tally (${d.label})`,
          invoiceDiscountType: 'AMOUNT',
          invoiceDiscountValue: d.discount || 0,
          discountBeforeTax: true,
          items: lineItems(d),
        },
        { requireNumber: false, financialYear: fy, skipGstinCheck: true, enforceGstStatus: false }
      );
      if (!prep.ok) {
        if (prep.duplicate) { job.skipped.duplicates += 1; continue; }
        throw new Error(prep.error);
      }
      reconcile(prep.calc, d);
      await withTransaction(async (conn) => {
        const saved = await insertSalesDocument(conn, fresh, prep, user.id, {
        financialYear: fy,
        moveStock: false,
        advanceSeries: false,
        externalRef: d.ref,
        importSource: SOURCE,
        billRef: d.billRef || d.number,
        });
        if (d.cess) await conn.execute(`UPDATE sales_invoices SET cess_total = ? WHERE company_id = ? AND external_ref = ?`, [d.cess, fresh.id, d.ref]);
        return saved;
      });
      job.created[d.docType === 'CREDIT_NOTE' || d.docType === 'DEBIT_NOTE' ? 'notes' : 'invoices'] += 1;
    } catch (err) {
      fail(d.label, err.message);
    }
  }

  // 4. Purchase bills
  job.phase = 'Purchase bills';
  const billDup = await existingRefs('purchase_bills', fresh.id, plan.purchases.map((d) => d.ref));
  for (const d of [...plan.purchases].sort((a, b) => a.date.localeCompare(b.date))) {
    job.done += 1;
    if (billDup.has(d.ref)) { job.skipped.duplicates += 1; continue; }
    const vendorId = partyIds.get(d.partyKey);
    if (!vendorId) { fail(d.label, 'Supplier could not be created.'); continue; }
    try {
      const sameBill = await query(`SELECT id FROM purchase_bills WHERE company_id = ? AND vendor_id = ? AND vendor_invoice_no = ? LIMIT 1`, [fresh.id, vendorId, d.vendorInvoiceNo]);
      if (sameBill.length) { job.skipped.duplicates += 1; continue; }
      const calc = calculateInvoiceTotals({
        companyStateCode: fresh.state_code || '27',
        placeOfSupplyCode: d.posCode,
        priceMode: 'EXCLUSIVE',
        autoRoundOff: false,
        invoiceDiscountType: 'AMOUNT',
        invoiceDiscountValue: d.discount || 0,
        discountBeforeTax: true,
        items: lineItems(d),
      });
      reconcile(calc, d);
      await withTransaction(async (conn) => {
        const saved = await insertPurchaseBill(conn, fresh, {
        vendorId,
        vendorInvoiceNo: d.vendorInvoiceNo || d.number,
        billDate: d.date,
        dueDate: addDays(d.date, fresh.purchase_due_days ?? 30),
        posCode: d.posCode,
        posName: getStateName(d.posCode),
        calc,
        status: 'APPROVED',
        entrySource: 'MANUAL',
        notes: [d.notes, `Imported from Tally (${d.label})`].filter(Boolean).join(' · ').slice(0, 1000),
        userId: user.id,
        billNumber: (d.number || d.vendorInvoiceNo).slice(0, 60),
        financialYear: financialYearForDate(d.date),
        moveStock: false,
        advanceSeries: false,
        externalRef: d.ref,
        importSource: SOURCE,
        billRef: d.billRef || d.vendorInvoiceNo,
        });
        if (d.cess) await conn.execute(`UPDATE purchase_bills SET cess_total = ? WHERE id = ?`, [d.cess, saved.billId]);
        return saved;
      });
      job.created.bills += 1;
    } catch (err) {
      fail(d.label, err.message);
    }
  }

  // 4b. Purchase returns (credit / debit notes against suppliers)
  job.phase = 'Purchase returns';
  const retDup = await existingRefs('purchase_returns', fresh.id, plan.purchaseReturns.map((d) => d.ref));
  for (const d of [...plan.purchaseReturns].sort((a, b) => a.date.localeCompare(b.date))) {
    job.done += 1;
    if (retDup.has(d.ref)) { job.skipped.duplicates += 1; continue; }
    const vendorId = partyIds.get(d.partyKey);
    if (!vendorId) { fail(d.label, 'Supplier could not be created.'); continue; }
    try {
      const calc = calculateInvoiceTotals({
        companyStateCode: fresh.state_code || '27',
        placeOfSupplyCode: d.posCode,
        priceMode: 'EXCLUSIVE',
        autoRoundOff: false,
        invoiceDiscountType: 'AMOUNT',
        invoiceDiscountValue: d.discount || 0,
        discountBeforeTax: true,
        items: lineItems(d),
      });
      reconcile(calc, d);
      await withTransaction(async (conn) => {
        const bill = d.againstBill
          ? (await conn.execute(`SELECT id FROM purchase_bills WHERE company_id = ? AND vendor_id = ? AND (bill_ref = ? OR vendor_invoice_no = ?) AND status = 'APPROVED' LIMIT 1`, [fresh.id, vendorId, d.againstBill, d.againstBill]))[0][0]
          : null;
        const [ins] = await conn.execute(
          `INSERT INTO purchase_returns (company_id, vendor_id, bill_id, return_number, financial_year, return_date,
             place_of_supply_code, place_of_supply_name, supply_type, taxable_total, cgst_total, sgst_total, igst_total,
             round_off, grand_total, cess_total, reason, notes, status, created_by, external_ref, import_source)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'APPROVED', ?, ?, ?)`,
          [fresh.id, vendorId, bill?.id || null, (d.number || `TALLY-PR-${d.date.replace(/-/g, '')}`).slice(0, 60), financialYearForDate(d.date), d.date,
            d.posCode, getStateName(d.posCode), calc.supplyType, calc.taxableTotal, calc.cgstTotal, calc.sgstTotal, calc.igstTotal,
            calc.roundOff, calc.grandTotal, d.cess || 0, 'Imported from Tally', [d.notes, `Imported from Tally (${d.label})`].filter(Boolean).join(' · ').slice(0, 1000),
            user.id, d.ref, SOURCE]
        );
        for (const l of calc.items) {
          await conn.execute(
            `INSERT INTO purchase_return_items (return_id, item_id, item_name, hsn_sac, qty, unit, rate, gst_rate, taxable_amount, cgst_amount, sgst_amount, igst_amount, line_total)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
            [ins.insertId, l.itemId || null, l.itemName, l.hsnSac || null, l.qty, l.unit, l.rate, l.gstRate, l.taxableAmount, l.cgstAmount, l.sgstAmount, l.igstAmount, l.lineTotal]
          );
        }
        if (bill) await applyReturnToBill(conn, fresh.id, bill.id, calc.grandTotal, 1);
      });
      job.created.purchaseReturns += 1;
    } catch (err) {
      fail(d.label, err.message);
    }
  }

  // 5. Payments received / made, linked bill-wise
  job.phase = 'Payments';
  const payDup = await existingRefs('payments', fresh.id, plan.payments.map((p) => p.ref));
  const salesTypes = SALES_DOC_TYPES.map(() => '?').join(',');
  for (const p of [...plan.payments].sort((a, b) => a.date.localeCompare(b.date))) {
    job.done += 1;
    if (payDup.has(p.ref)) { job.skipped.duplicates += 1; continue; }
    const partyId = partyIds.get(p.partyKey);
    if (!partyId) { fail(p.label, 'Party could not be created.'); continue; }
    try {
      await withTransaction(async (conn) => {
        let salesInvoiceId = null;
        let purchaseBillId = null;
        if (p.billName && p.direction === 'INCOMING') {
          const [rows] = await conn.execute(
            `SELECT id, paid_amount, grand_total FROM sales_invoices
             WHERE company_id = ? AND party_id = ? AND (bill_ref = ? OR invoice_number = ?) AND doc_type IN (${salesTypes}) AND status <> 'CANCELLED'
             ORDER BY invoice_date DESC LIMIT 1 FOR UPDATE`,
            [fresh.id, partyId, p.billName, p.billName, ...SALES_DOC_TYPES]
          );
          if (rows.length) {
            salesInvoiceId = rows[0].id;
            const paid = round2(Number(rows[0].paid_amount) + p.amount);
            const bal = Math.max(0, round2(Number(rows[0].grand_total) - paid));
            await conn.execute(`UPDATE sales_invoices SET paid_amount = ?, balance_due = ?, payment_status = ? WHERE id = ?`, [paid, bal, bal <= 0.01 ? 'PAID' : 'PARTIAL', salesInvoiceId]);
          }
        } else if (p.billName && p.direction === 'OUTGOING') {
          const [rows] = await conn.execute(
            `SELECT id, paid_amount, grand_total, tds_amount FROM purchase_bills
             WHERE company_id = ? AND vendor_id = ? AND (bill_ref = ? OR vendor_invoice_no = ? OR bill_number = ?) AND status <> 'CANCELLED'
             ORDER BY bill_date DESC LIMIT 1 FOR UPDATE`,
            [fresh.id, partyId, p.billName, p.billName, p.billName]
          );
          if (rows.length) {
            purchaseBillId = rows[0].id;
            const payable = round2(Number(rows[0].grand_total) - Number(rows[0].tds_amount || 0));
            const paid = round2(Number(rows[0].paid_amount) + p.amount);
            const bal = Math.max(0, round2(payable - paid));
            await conn.execute(`UPDATE purchase_bills SET paid_amount = ?, balance_due = ?, payment_status = ? WHERE id = ?`, [paid, bal, bal <= 0.01 ? 'PAID' : 'PARTIAL', purchaseBillId]);
          }
        }
        await conn.execute(
          `INSERT INTO payments (company_id, direction, party_id, sales_invoice_id, purchase_bill_id, payment_date, amount, payment_mode, reference_no, notes, created_by, external_ref, import_source)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [fresh.id, p.direction, partyId, salesInvoiceId, purchaseBillId, p.date, p.amount, p.mode, String(p.referenceNo).slice(0, 120),
            [p.notes, p.billName && !salesInvoiceId && !purchaseBillId ? `Against ${p.billName} (not found)` : ''].filter(Boolean).join(' · ').slice(0, 1000) || 'Imported from Tally',
            user.id, p.ref, SOURCE]
        );
      });
      job.created.payments += 1;
    } catch (err) {
      fail(p.label, err.message);
    }
  }

  job.status = 'COMPLETED';
  job.phase = 'Done';
  job.finishedAt = Date.now();

  await logAudit({
    companyId: fresh.id,
    userId: user.id,
    actorName: user.full_name,
    entityType: 'TALLY_IMPORT',
    entityId: job.id,
    action: 'TALLY_IMPORT_COMPLETED',
    details: { created: job.created, skipped: job.skipped, period: plan.period, options },
  });
  const c = job.created;
  await createNotification({
    companyId: fresh.id,
    userId: user.id,
    category: 'SYSTEM',
    title: 'Tally import finished',
    message: `${c.invoices} invoices, ${c.notes} notes, ${c.bills} bills, ${c.payments} payments, ${c.customers + c.suppliers} parties and ${c.items} items imported${job.skipped.failed ? ` · ${job.skipped.failed} failed` : ''}.`,
    linkPath: '/settings/migrate-tally',
  });
}

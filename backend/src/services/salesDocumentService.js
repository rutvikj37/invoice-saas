import { advanceSeries as bumpSeries, lockedNumbering, overlayRenderable, stampBranch } from './branchService.js';
import { moveBranchStock } from './branchStockService.js';
import crypto from 'crypto';
import { query } from '../db/pool.js';
import { calculateInvoiceTotals, getStateName, round2, validateGstin } from './gstEngine.js';
import {
  ALL_DOC_TYPES,
  DOC_SERIES,
  GST_ONLY_DOC_TYPES,
  SALES_DOC_TYPES,
  ZERO_TAX_DOC_TYPES,
  companyGstStatus,
  formatDocNumber,
} from './docTypes.js';
import { printableCustomFields, sanitizeCustomFields } from './customFields.js';
import { fyStartYear, maxSeqUsed, todayIST } from './financialYearService.js';
import { RECEIVABLE_DOC_SQL as RECEIVABLE_SQL } from './settlementService.js';

const PAYMENT_MODES = ['UPI', 'NEFT_RTGS', 'BANK_TRANSFER', 'CASH', 'CARD', 'CHEQUE'];

function str(v, max = 255) {
  if (v === undefined || v === null) return null;
  const s = String(v).trim();
  if (/^(undefined|null)$/i.test(s)) return null;
  return s ? s.slice(0, max) : null;
}

/** Indian financial year label (April–March) for a YYYY-MM-DD date, e.g. 'FY 2025-26'. */
export function financialYearForDate(ymd) {
  const m = /^(\d{4})-(\d{2})/.exec(String(ymd || ''));
  if (!m) return null;
  const y = Number(m[1]);
  const start = Number(m[2]) >= 4 ? y : y - 1;
  return `FY ${start}-${String((start + 1) % 100).padStart(2, '0')}`;
}

function dateOrNull(v) {
  if (v instanceof Date) return Number.isNaN(v.getTime()) ? null : v.toISOString().slice(0, 10);
  const s = String(v || '').slice(0, 10);
  return /^\d{4}-\d{2}-\d{2}$/.test(s) ? s : null;
}

/**
 * Validates a sales document payload and computes GST totals.
 * Returns `{ ok: true, ...fields, calc }` or `{ ok: false, statusCode, error }`.
 */
export async function prepareSalesDocument(
  company,
  body,
  { excludeInvoiceId = null, requireNumber = true, financialYear = null, skipGstinCheck = false, enforceGstStatus = true } = {}
) {
  let docType = ALL_DOC_TYPES.includes(body.docType) ? body.docType : 'TAX_INVOICE';
  // Unregistered businesses and composition dealers cannot charge GST: every document
  // is tax-free and invoices are Bills of Supply. Imports of past records keep their tax.
  const nonGst = enforceGstStatus && companyGstStatus(company) !== 'REGULAR';
  if (nonGst && GST_ONLY_DOC_TYPES.includes(docType)) {
    if (body.invoiceNumber) {
      const who = companyGstStatus(company) === 'COMPOSITION' ? 'a composition dealer' : 'not GST-registered';
      return { ok: false, statusCode: 400, error: `Your business is ${who}, so it cannot issue a GST tax invoice. Issue a Bill of Supply instead.` };
    }
    docType = 'BILL_OF_SUPPLY';
  }
  const {
    partyId,
    invoiceNumber,
    priceMode = company.price_mode || 'EXCLUSIVE',
    status = 'FINALIZED',
    items = [],
  } = body;

  if (!partyId) return { ok: false, statusCode: 400, error: 'Customer / Party is required.' };
  if (requireNumber && !invoiceNumber) return { ok: false, statusCode: 400, error: 'Document number is required.' };
  if (!Array.isArray(items) || !items.length) return { ok: false, statusCode: 400, error: 'At least one line item is required.' };
  if (items.some((l) => !String(l.itemName || l.item_name || '').trim())) {
    return { ok: false, statusCode: 400, error: 'Every line item needs a name / description.' };
  }

  const parties = await query(`SELECT * FROM parties WHERE id = ? AND company_id = ? LIMIT 1`, [partyId, company.id]);
  if (!parties.length) return { ok: false, statusCode: 404, error: 'Selected customer not found.' };
  const party = parties[0];

  if (!skipGstinCheck && status === 'FINALIZED' && docType === 'TAX_INVOICE' && party.gstin) {
    const g = validateGstin(party.gstin);
    if (!g.valid) return { ok: false, statusCode: 400, error: g.error };
  }

  // A document belongs to the financial year of its own date (a 28 March invoice
  // entered on 2 April is still last year's), so duplicates are checked there.
  const dupYear = financialYear || financialYearForDate(dateOrNull(body.invoiceDate) || todayIST()) || company.financial_year;
  if (invoiceNumber) {
    const dupParams = [company.id, dupYear, invoiceNumber];
    let dupSql = `SELECT id FROM sales_invoices WHERE company_id = ? AND financial_year = ? AND invoice_number = ?`;
    if (excludeInvoiceId) {
      dupSql += ` AND id != ?`;
      dupParams.push(excludeInvoiceId);
    }
    const dup = await query(`${dupSql} LIMIT 1`, dupParams);
    if (dup.length) {
      return { ok: false, statusCode: 400, error: `Document number ${invoiceNumber} already exists in ${dupYear}.`, duplicate: true };
    }
  }

  const posCode = String(body.placeOfSupplyCode || party.state_code || company.state_code || '27').padStart(2, '0');
  const calc = calculateInvoiceTotals({
    companyStateCode: company.state_code || '27',
    placeOfSupplyCode: posCode,
    priceMode,
    autoRoundOff: Boolean(company.auto_round_off),
    isExport: docType === 'EXPORT',
    zeroTax: nonGst || ZERO_TAX_DOC_TYPES.includes(docType),
    invoiceDiscountType: body.invoiceDiscountType === 'AMOUNT' ? 'AMOUNT' : 'PERCENT',
    invoiceDiscountValue: Number(body.invoiceDiscountValue || 0),
    discountBeforeTax: body.discountBeforeTax !== false && body.discountBeforeTax !== 0,
    shippingCost: Number(body.shippingCost || 0),
    shippingTaxRate: Number(body.shippingTaxRate || 0),
    depositAmount: Number(body.depositAmount || 0),
    tdsRate: Number(body.tdsRate || 0),
    tcsRate: Number(body.tcsRate || 0),
    items,
  });

  // Credit / debit notes can be raised against a specific revenue invoice of the same customer.
  let againstInvoiceId = null;
  if (['CREDIT_NOTE', 'DEBIT_NOTE'].includes(docType) && body.againstInvoiceId) {
    const ref = await query(
      `SELECT id, party_id, doc_type, status FROM sales_invoices WHERE id = ? AND company_id = ? LIMIT 1`,
      [body.againstInvoiceId, company.id]
    );
    if (!ref.length || !SALES_DOC_TYPES.includes(ref[0].doc_type)) {
      return { ok: false, statusCode: 400, error: 'The original invoice was not found.' };
    }
    if (Number(ref[0].party_id) !== Number(party.id)) {
      return { ok: false, statusCode: 400, error: 'The original invoice belongs to a different customer.' };
    }
    if (ref[0].status === 'CANCELLED') return { ok: false, statusCode: 400, error: 'The original invoice is cancelled.' };
    againstInvoiceId = ref[0].id;
  }

  const cf = await sanitizeCustomFields(company.id, 'SALES', body.customFields, { enforceRequired: status === 'FINALIZED' || docType === 'SALES_RECEIPT' });
  if (!cf.ok) return cf;

  const today = todayIST();
  const invoiceDate = dateOrNull(body.invoiceDate) || today;
  const receiptPaymentMode = PAYMENT_MODES.includes(body.receiptPaymentMode) ? body.receiptPaymentMode : 'CASH';
  const currencyCode = String(body.currencyCode || company.currency_code || 'INR').toUpperCase().slice(0, 8);

  return {
    ok: true,
    party,
    partyId: party.id,
    docType,
    invoiceNumber: invoiceNumber || null,
    invoiceDate,
    dueDate: dateOrNull(body.dueDate) || invoiceDate,
    posCode,
    posName: getStateName(posCode),
    priceMode: priceMode === 'INCLUSIVE' ? 'INCLUSIVE' : 'EXCLUSIVE',
    // A sales receipt is a paid, final document by definition.
    status: docType === 'SALES_RECEIPT' || status === 'FINALIZED' ? 'FINALIZED' : 'DRAFT',
    notes: body.notes ?? '',
    terms: body.terms ?? '',
    internalNotes: str(body.internalNotes, 5000),
    subTitle: str(body.subTitle, 200),
    poNumber: str(body.poNumber, 80),
    poDate: dateOrNull(body.poDate),
    shippingMethod: str(body.shippingMethod, 120),
    salesperson: str(body.salesperson, 160),
    recipientName: str(body.recipientName, 160),
    shippingAddress: body.shippingAddress !== undefined ? str(body.shippingAddress, 2000) : party.shipping_address || null,
    invoiceDiscountType: body.invoiceDiscountType === 'AMOUNT' ? 'AMOUNT' : 'PERCENT',
    invoiceDiscountValue: round2(Number(body.invoiceDiscountValue || 0)),
    discountBeforeTax: body.discountBeforeTax !== false && body.discountBeforeTax !== 0 ? 1 : 0,
    currencyCode,
    exchangeRate: currencyCode === (company.currency_code || 'INR') ? 1 : Math.max(0.000001, Number(body.exchangeRate || 1)),
    receiptPaymentMode: docType === 'SALES_RECEIPT' ? receiptPaymentMode : null,
    tdsSection: Number(calc.tdsRate || 0) > 0 && body.tdsSection ? String(body.tdsSection).trim().slice(0, 20) : null,
    templateStyle: body.templateStyle || company.invoice_template || 'MODERN',
    pdfSettingsJson:
      body.pdfSettingsJson !== undefined && body.pdfSettingsJson !== null
        ? JSON.stringify(typeof body.pdfSettingsJson === 'string' ? JSON.parse(body.pdfSettingsJson) : body.pdfSettingsJson)
        : null,
    sourceDocId: body.sourceDocId || null,
    returnsStock: docType === 'CREDIT_NOTE' && (body.returnsStock === true || body.returnsStock === 1 || body.returnsStock === '1') ? 1 : 0,
    againstInvoiceId,
    customFieldsJson: cf.json,
    recurringScheduleId: body.recurringScheduleId || null,
    calc,
  };
}

function paymentState(grandTotal, paid) {
  const balance = Math.max(0, round2(grandTotal - paid));
  const status = paid <= 0 ? 'UNPAID' : balance <= 0.01 ? 'PAID' : 'PARTIAL';
  return { balance, status };
}

const HEADER_COLUMNS = `
  party_id, doc_type, invoice_number, invoice_date, due_date,
  place_of_supply_code, place_of_supply_name, supply_type, price_mode,
  subtotal, discount_total, taxable_total, cgst_total, sgst_total, igst_total,
  round_off, grand_total, status, notes, terms, template_style,
  sub_title, po_number, po_date, shipping_method, salesperson, recipient_name, shipping_address, internal_notes,
  invoice_discount_type, invoice_discount_value, discount_before_tax, invoice_discount_amount,
  shipping_cost, shipping_tax_rate, shipping_tax_amount, deposit_amount, currency_code, exchange_rate, receipt_payment_mode, pdf_settings_json,
  tds_section, tds_rate, tds_amount, tcs_rate, tcs_amount,
  returns_stock, against_invoice_id, custom_fields_json`;

function headerValues(prep, invoiceNumber) {
  const c = prep.calc;
  return [
    prep.partyId, prep.docType, invoiceNumber, prep.invoiceDate, prep.dueDate,
    prep.posCode, prep.posName, c.supplyType, prep.priceMode,
    c.subtotal, c.discountTotal, c.taxableTotal, c.cgstTotal, c.sgstTotal, c.igstTotal,
    c.roundOff, c.grandTotal, prep.status, prep.notes, prep.terms, prep.templateStyle,
    prep.subTitle, prep.poNumber, prep.poDate, prep.shippingMethod, prep.salesperson, prep.recipientName, prep.shippingAddress, prep.internalNotes,
    prep.invoiceDiscountType, prep.invoiceDiscountValue, prep.discountBeforeTax, c.invoiceDiscountAmount,
    c.shippingCost, c.shippingTaxRate, c.shippingTaxAmount, c.depositAmount, prep.currencyCode, prep.exchangeRate, prep.receiptPaymentMode, prep.pdfSettingsJson,
    prep.tdsSection, c.tdsRate, c.tdsAmount, c.tcsRate, c.tcsAmount,
    prep.returnsStock || 0, prep.againstInvoiceId || null, prep.customFieldsJson || null,
  ];
}

async function insertLines(conn, invoiceId, lines) {
  for (const l of lines) {
    await conn.execute(
      `INSERT INTO sales_invoice_items (
        invoice_id, item_id, item_name, hsn_sac, line_type, description, mrp, sort_order, qty, unit, rate, discount_pct, gst_rate,
        taxable_amount, cgst_rate, cgst_amount, sgst_rate, sgst_amount, igst_rate, igst_amount, line_total
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        invoiceId, l.itemId || null, l.itemName, l.hsnSac, l.lineType, l.description || null, l.mrp, l.sortOrder,
        l.qty, l.unit, l.rate, l.discountPct, l.gstRate,
        l.taxableAmount, l.cgstRate, l.cgstAmount, l.sgstRate, l.sgstAmount, l.igstRate, l.igstAmount, l.lineTotal,
      ]
    );
  }
}

/**
 * Moves stock for a finalized document. direction -1 = finalize, +1 = cancel (reverse).
 * Revenue documents move stock out; a credit note marked "goods returned" (sales return)
 * moves it back in, so its effect is the mirror image.
 */
export async function applyStock(conn, companyId, docType, lines, direction = -1, { returnsStock = false, branchId = null } = {}) {
  if (docType === 'CREDIT_NOTE' && returnsStock) direction = -direction;
  else if (!SALES_DOC_TYPES.includes(docType)) return;
  for (const l of lines) {
    const itemId = l.itemId ?? l.item_id;
    if (!itemId) continue;
    const qty = Number(l.qty || 0);
    await conn.execute(
      `UPDATE items SET stock_qty = GREATEST(0, stock_qty + ?) WHERE id = ? AND company_id = ? AND item_type = 'GOODS'`,
      [direction * qty, itemId, companyId]
    );
    await moveBranchStock(conn, companyId, branchId, itemId, direction * qty);
  }
}

/**
 * Applies (sign +1) or reverses (sign -1) a credit note's value against the invoice it was raised for,
 * lowering that invoice's balance due.
 */
export async function applyCreditToInvoice(conn, companyId, invoiceId, amount, sign = 1) {
  if (!invoiceId || !(Number(amount) > 0)) return;
  const [rows] = await conn.execute(`SELECT * FROM sales_invoices WHERE id = ? AND company_id = ? FOR UPDATE`, [invoiceId, companyId]);
  if (!rows.length) return;
  const inv = rows[0];
  const credited = Math.max(0, round2(Number(inv.credited_amount || 0) + sign * Number(amount)));
  const net = Math.max(0, round2(Number(inv.grand_total || 0) + Number(inv.tcs_amount || 0) - Number(inv.tds_amount || 0)));
  const paid = Number(inv.paid_amount || 0);
  const balance = Math.max(0, round2(net - paid - credited));
  const status = balance <= 0.01 ? 'PAID' : paid + credited > 0.01 ? 'PARTIAL' : 'UNPAID';
  await conn.execute(`UPDATE sales_invoices SET credited_amount = ?, balance_due = ?, payment_status = ? WHERE id = ?`, [credited, balance, status, inv.id]);
}

/**
 * A credit note issued without a linked invoice settles that customer's open
 * invoices, oldest first. What is left stays as credit in the party ledger.
 */
export async function applyUnlinkedCreditNote(conn, companyId, creditNoteId, partyId, amount) {
  let left = round2(Number(amount));
  if (!partyId || !(left > 0)) return [];
  const [open] = await conn.execute(
    `SELECT id, balance_due FROM sales_invoices
     WHERE company_id = ? AND party_id = ? AND status = 'FINALIZED' AND doc_type IN (${RECEIVABLE_SQL}) AND balance_due > 0.009 AND id <> ?
     ORDER BY COALESCE(due_date, invoice_date) ASC, invoice_date ASC, id ASC`,
    [companyId, partyId, creditNoteId]
  );
  const made = [];
  for (const inv of open) {
    if (left <= 0.009) break;
    const amt = round2(Math.min(left, Number(inv.balance_due)));
    await applyCreditToInvoice(conn, companyId, inv.id, amt, 1);
    await conn.execute(`INSERT INTO credit_note_applications (company_id, credit_note_id, sales_invoice_id, amount) VALUES (?, ?, ?, ?)`, [companyId, creditNoteId, inv.id, amt]);
    made.push({ invoiceId: inv.id, amount: amt });
    left = round2(left - amt);
  }
  return made;
}

/** Undo applyUnlinkedCreditNote (credit note cancelled). */
export async function releaseUnlinkedCreditNote(conn, companyId, creditNoteId) {
  const [rows] = await conn.execute(`SELECT * FROM credit_note_applications WHERE company_id = ? AND credit_note_id = ?`, [companyId, creditNoteId]);
  for (const r of rows) await applyCreditToInvoice(conn, companyId, r.sales_invoice_id, Number(r.amount), -1);
  await conn.execute(`DELETE FROM credit_note_applications WHERE company_id = ? AND credit_note_id = ?`, [companyId, creditNoteId]);
  return rows;
}

/** Records the automatic full payment that makes a sales receipt "paid". */
async function recordReceiptPayment(conn, companyId, invoiceId, prep, userId, invoiceNumber) {
  const netPayable = prep.calc.netPayable ?? prep.calc.grandTotal;
  const amount = round2(netPayable - prep.calc.depositAmount);
  if (amount <= 0) return 0;
  await conn.execute(
    `INSERT INTO payments (company_id, direction, party_id, sales_invoice_id, payment_date, amount, payment_mode, reference_no, notes, created_by)
     VALUES (?, 'INCOMING', ?, ?, ?, ?, ?, ?, ?, ?)`,
    [companyId, prep.partyId, invoiceId, prep.invoiceDate, amount, prep.receiptPaymentMode || 'CASH', invoiceNumber, 'Sales receipt — paid at sale', userId]
  );
  return amount;
}

/**
 * Next document number for a document dated `ymd`. Dates in the company's
 * current FY use the running counter; other years continue after the highest
 * number already used in that year (e.g. a back-dated March invoice in April).
 */
export async function nextNumberForDate(company, docType, ymd) {
  const series = DOC_SERIES[docType] || DOC_SERIES.TAX_INVOICE;
  const prefix = company[series.prefixCol] || series.defaultPrefix;
  const docFy = financialYearForDate(ymd) || company.financial_year;
  if (fyStartYear(docFy) === fyStartYear(company.financial_year)) {
    return { invoiceNumber: formatDocNumber(prefix, company[series.seqCol] || 1, company.financial_year, company.number_digits ?? 3), financialYear: company.financial_year };
  }
  const seq = (await maxSeqUsed(null, company.id, series.prefixCol, prefix, docFy)) + 1;
  return { invoiceNumber: formatDocNumber(prefix, seq, docFy, company.number_digits ?? 3), financialYear: docFy };
}

/**
 * Inserts a prepared sales document inside an open transaction.
 * When prep.invoiceNumber is empty the next number in the series is allocated
 * (company row locked FOR UPDATE so concurrent generators never collide).
 *
 * Migration options (used by Tally / historical Excel imports):
 * - financialYear: store under this FY instead of the company's current FY
 * - moveStock:     false = do not deduct stock (past sales already happened)
 * - advanceSeries: false = leave the company's numbering counter untouched
 * - externalRef / importSource / billRef: traceability for re-imports & payment linking
 */
export async function insertSalesDocument(conn, company, prep, userId, opts = {}) {
  const { financialYear = null, moveStock = true, advanceSeries = true, externalRef = null, importSource = null, billRef = null } = opts;
  const series = DOC_SERIES[prep.docType] || DOC_SERIES.TAX_INVOICE;
  const fresh = await lockedNumbering(conn, company);
  // The document's FY follows its date; only documents in the company's
  // current FY use (and advance) the running counter.
  const docFy = financialYear || financialYearForDate(prep.invoiceDate) || fresh.financial_year;
  const inCurrentFy = fyStartYear(docFy) === fyStartYear(fresh.financial_year);
  const prefix = fresh[series.prefixCol] || series.defaultPrefix;
  let invoiceNumber = prep.invoiceNumber;
  if (!invoiceNumber) {
    const seq = inCurrentFy ? fresh[series.seqCol] || 1 : (await maxSeqUsed(conn, company.id, series.prefixCol, prefix, docFy)) + 1;
    invoiceNumber = formatDocNumber(prefix, seq, docFy, fresh.number_digits ?? 3);
  }

  const token = crypto.randomBytes(12).toString('hex');
  const finalized = prep.status === 'FINALIZED';
  const netPayable = prep.calc.netPayable ?? prep.calc.grandTotal;
  const [ins] = await conn.execute(
    `INSERT INTO sales_invoices (company_id, financial_year, ${HEADER_COLUMNS},
       paid_amount, balance_due, payment_status, source_doc_id, recurring_schedule_id, public_token, created_by, finalized_at)
     VALUES (?, ?, ${HEADER_COLUMNS.split(',').map(() => '?').join(', ')}, 0, ?, 'UNPAID', ?, ?, ?, ?, ?)`,
    [
      company.id, docFy, ...headerValues(prep, invoiceNumber),
      netPayable, prep.sourceDocId, prep.recurringScheduleId, token, userId, finalized ? new Date() : null,
    ]
  );
  const invoiceId = ins.insertId;
  await insertLines(conn, invoiceId, prep.calc.items);
  await stampBranch(conn, 'sales_invoices', invoiceId, company);
  if (externalRef || importSource || billRef) {
    await conn.execute(`UPDATE sales_invoices SET external_ref = ?, import_source = ?, bill_ref = ? WHERE id = ?`, [externalRef, importSource, billRef, invoiceId]);
  }

  if (finalized) {
    if (moveStock) await applyStock(conn, company.id, prep.docType, prep.calc.items, -1, { returnsStock: prep.returnsStock, branchId: company.__branch?.id || null });
    if (prep.docType === 'CREDIT_NOTE') {
      if (prep.againstInvoiceId) await applyCreditToInvoice(conn, company.id, prep.againstInvoiceId, prep.calc.grandTotal, 1);
      else await applyUnlinkedCreditNote(conn, company.id, invoiceId, prep.partyId, prep.calc.grandTotal);
    }
    let paid = prep.calc.depositAmount;
    if (prep.docType === 'SALES_RECEIPT') {
      paid = round2(paid + (await recordReceiptPayment(conn, company.id, invoiceId, prep, userId, invoiceNumber)));
    }
    const ps = paymentState(netPayable, paid);
    await conn.execute(`UPDATE sales_invoices SET paid_amount = ?, balance_due = ?, payment_status = ? WHERE id = ?`, [paid, ps.balance, ps.status, invoiceId]);
  } else if (prep.calc.depositAmount > 0) {
    const ps = paymentState(netPayable, prep.calc.depositAmount);
    await conn.execute(`UPDATE sales_invoices SET paid_amount = ?, balance_due = ?, payment_status = ? WHERE id = ?`, [prep.calc.depositAmount, ps.balance, ps.status, invoiceId]);
  }

  if (advanceSeries && inCurrentFy) {
    await bumpSeries(conn, company, series.seqCol);
  }
  return { invoiceId, invoiceNumber };
}

/** Replaces header + lines of a DRAFT document (and applies finalize side effects if requested). */
export async function updateSalesDocument(conn, company, existing, prep, userId) {
  const invoiceNumber = prep.invoiceNumber || existing.invoice_number;
  const cols = HEADER_COLUMNS.split(',').map((c) => `${c.trim()} = ?`).join(', ');
  await conn.execute(
    `UPDATE sales_invoices SET ${cols}, financial_year = ?, finalized_at = ? WHERE id = ? AND company_id = ?`,
    [...headerValues(prep, invoiceNumber), financialYearForDate(prep.invoiceDate) || existing.financial_year, prep.status === 'FINALIZED' ? new Date() : null, existing.id, company.id]
  );
  await conn.execute(`DELETE FROM sales_invoice_items WHERE invoice_id = ?`, [existing.id]);
  await insertLines(conn, existing.id, prep.calc.items);

  const [payRows] = await conn.execute(`SELECT COALESCE(SUM(amount), 0) AS total FROM payments WHERE sales_invoice_id = ?`, [existing.id]);
  let paid = round2(Number(payRows[0].total || 0) + prep.calc.depositAmount);
  if (prep.status === 'FINALIZED') {
    await applyStock(conn, company.id, prep.docType, prep.calc.items, -1, { returnsStock: prep.returnsStock, branchId: company.__branch?.id || null });
    if (prep.docType === 'CREDIT_NOTE') {
      if (prep.againstInvoiceId) await applyCreditToInvoice(conn, company.id, prep.againstInvoiceId, prep.calc.grandTotal, 1);
      else await applyUnlinkedCreditNote(conn, company.id, existing.id, prep.partyId, prep.calc.grandTotal);
    }
    if (prep.docType === 'SALES_RECEIPT') {
      paid = round2(paid + (await recordReceiptPayment(conn, company.id, existing.id, prep, userId, invoiceNumber)));
    }
  }
  const ps = paymentState(prep.calc.netPayable ?? prep.calc.grandTotal, paid);
  await conn.execute(`UPDATE sales_invoices SET paid_amount = ?, balance_due = ?, payment_status = ? WHERE id = ?`, [paid, ps.balance, ps.status, existing.id]);
  return { invoiceId: existing.id, invoiceNumber };
}

/** Rebuilds a prep-compatible payload from a stored document (used for conversions & recurring copies). */
export function payloadFromStored(inv, items, overrides = {}) {
  return {
    partyId: inv.party_id,
    docType: inv.doc_type,
    placeOfSupplyCode: inv.place_of_supply_code,
    priceMode: inv.price_mode,
    notes: inv.notes,
    terms: inv.terms,
    internalNotes: inv.internal_notes,
    subTitle: inv.sub_title,
    poNumber: inv.po_number,
    poDate: inv.po_date ? String(inv.po_date instanceof Date ? inv.po_date.toISOString() : inv.po_date).slice(0, 10) : null,
    shippingMethod: inv.shipping_method,
    salesperson: inv.salesperson,
    recipientName: inv.recipient_name,
    shippingAddress: inv.shipping_address,
    invoiceDiscountType: inv.invoice_discount_type,
    invoiceDiscountValue: inv.invoice_discount_value,
    discountBeforeTax: Boolean(inv.discount_before_tax),
    shippingCost: inv.shipping_cost,
    shippingTaxRate: inv.shipping_tax_rate,
    depositAmount: 0,
    tdsSection: inv.tds_section || null,
    tdsRate: Number(inv.tds_rate || 0),
    tcsRate: Number(inv.tcs_rate || 0),
    currencyCode: inv.currency_code,
    exchangeRate: inv.exchange_rate,
    templateStyle: inv.template_style,
    returnsStock: Boolean(inv.returns_stock),
    againstInvoiceId: inv.against_invoice_id || null,
    customFields: inv.custom_fields_json || null,
    items: items.map((it) => ({
      itemId: it.item_id,
      itemName: it.item_name,
      hsnSac: it.hsn_sac,
      lineType: it.line_type,
      description: it.description,
      mrp: it.mrp,
      qty: it.qty,
      unit: it.unit,
      rate: it.rate,
      discountPct: it.discount_pct,
      gstRate: it.gst_rate,
    })),
    ...overrides,
  };
}

/** Full invoice row + company + party fields, as needed by the print sheet, PDF and emails. */
export async function loadRenderableInvoice({ id = null, token = null, companyId = null }) {
  const where = token ? 'si.public_token = ?' : 'si.id = ? AND si.company_id = ?';
  const params = token ? [token] : [id, companyId];
  const rows = await query(
    `SELECT si.*, p.name AS party_name, p.gstin AS party_gstin, p.billing_address AS party_address,
            p.shipping_address AS party_shipping_address,
            p.state_code AS party_state_code, p.state_name AS party_state_name,
            p.email AS party_email, p.phone AS party_phone,
            c.legal_name AS company_name, c.gstin AS company_gstin, c.gst_registered AS company_gst_registered, c.gst_reg_type AS company_gst_reg_type, c.address AS company_address,
            c.address_line2 AS company_address_line2, c.city AS company_city, c.website AS company_website,
            c.pincode AS company_pincode, c.state_code AS company_state_code, c.state_name AS company_state_name,
            c.bank_name, c.bank_branch, c.bank_account_no, c.bank_ifsc, c.bank_account_type, c.upi_id, c.payment_link_url,
            c.logo_url, c.tagline, c.default_payment_terms, c.invoice_terms, c.quotation_terms,
            c.phone AS company_phone, c.email AS company_email,
            c.signature_image, c.signatory_name, c.show_signature,
            COALESCE(si.pdf_settings_json, c.pdf_settings_json) AS pdf_settings_json,
            c.invoice_field_settings_json,
            c.currency_code AS company_currency_code, c.decimal_places, c.number_system, c.date_format, c.document_language,
            c.show_currency_symbol, c.show_currency_code,
            u.full_name AS created_by_name,
            (SELECT ai.invoice_number FROM sales_invoices ai WHERE ai.id = si.against_invoice_id) AS against_invoice_number
     FROM sales_invoices si
     JOIN parties p ON p.id = si.party_id
     JOIN companies c ON c.id = si.company_id
     LEFT JOIN users u ON u.id = si.created_by
     WHERE ${where} LIMIT 1`,
    params
  );
  if (!rows.length) return null;
  const items = await query(
    `SELECT sii.*, it.sku AS item_sku
     FROM sales_invoice_items sii
     LEFT JOIN items it ON it.id = sii.item_id
     WHERE sii.invoice_id = ? ORDER BY sii.sort_order ASC, sii.id ASC`,
    [rows[0].id]
  );
  if (rows[0].branch_id) {
    const br = await query(`SELECT * FROM branches WHERE id = ? AND company_id = ? LIMIT 1`, [rows[0].branch_id, rows[0].company_id]);
    if (br[0]) rows[0] = overlayRenderable(rows[0], br[0]);
  }
  rows[0].custom_fields_print = await printableCustomFields(rows[0].company_id, 'SALES', rows[0].custom_fields_json);
  return { invoice: rows[0], items };
}

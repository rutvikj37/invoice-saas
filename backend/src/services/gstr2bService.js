import ExcelJS from 'exceljs';
import { round2 } from './gstEngine.js';

function normalizeInv(s) {
  return String(s || '')
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '');
}

function normalizeHeader(h) {
  return String(h || '')
    .replace(/^\uFEFF/, '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
}

function parseDateFlexible(raw) {
  const s = String(raw || '').trim();
  if (!s) return '';
  if (/^\d{4}-\d{2}-\d{2}/.test(s)) return s.slice(0, 10);
  const dmy = s.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{2,4})$/);
  if (dmy) {
    const y = dmy[3].length === 2 ? `20${dmy[3]}` : dmy[3];
    return `${y}-${dmy[2].padStart(2, '0')}-${dmy[1].padStart(2, '0')}`;
  }
  return s;
}

function parseCsvLines(text) {
  const rows = [];
  let row = [];
  let cell = '';
  let inQuotes = false;
  const s = String(text || '').replace(/^\uFEFF/, '');
  for (let i = 0; i < s.length; i += 1) {
    const ch = s[i];
    if (inQuotes) {
      if (ch === '"' && s[i + 1] === '"') {
        cell += '"';
        i += 1;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        cell += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      row.push(cell.trim());
      cell = '';
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && s[i + 1] === '\n') i += 1;
      row.push(cell.trim());
      if (row.some((c) => c !== '')) rows.push(row);
      row = [];
      cell = '';
    } else {
      cell += ch;
    }
  }
  if (cell !== '' || row.length > 0) {
    row.push(cell.trim());
    if (row.some((c) => c !== '')) rows.push(row);
  }
  return rows;
}

function mapTabularRecords(rawObjects) {
  return rawObjects
    .map((obj) => {
      const n = {};
      for (const [k, v] of Object.entries(obj || {})) {
        n[normalizeHeader(k)] = v;
      }
      const gstin = String(n.gstin || n.supplier_gstin || n.gstin_of_supplier || n.ctin || '').trim().toUpperCase();
      const supplierName = String(n.supplier_name || n.trade_name || n.vendor_name || n.trdnm || n.party_name || '').trim();
      const invoiceNumber = String(n.invoice_number || n.invoice_no || n.inum || n.inv_no || n.bill_no || '').trim();
      if (!gstin && !invoiceNumber) return null;
      const taxable = round2(Number(n.taxable_value || n.taxable || n.txval || 0));
      const cgst = round2(Number(n.cgst || n.central_tax || n.cgst_amount || 0));
      const sgst = round2(Number(n.sgst || n.state_ut_tax || n.sgst_amount || 0));
      const igst = round2(Number(n.igst || n.integrated_tax || n.igst_amount || 0));
      const grandTotal = round2(Number(n.invoice_value || n.grand_total || n.total || n.val || taxable + cgst + sgst + igst));
      return {
        gstin,
        supplierName: supplierName || gstin || 'Unknown Supplier',
        invoiceNumber,
        invoiceDate: parseDateFlexible(n.invoice_date || n.dt || n.date || ''),
        taxable,
        cgst,
        sgst,
        igst,
        grandTotal,
      };
    })
    .filter(Boolean);
}

/**
 * Extracts normalized supplier invoice entries from official GSTN GSTR-2B JSON,
 * flat JSON arrays, CSV, or XLSX workbooks.
 */
export async function parseGstr2bInput({ buffer, fileName = '', jsonPayload = null, csvText = '' }) {
  if (jsonPayload) {
    return parseGstr2bJsonObject(jsonPayload);
  }
  const lower = String(fileName || '').toLowerCase();
  if (csvText || lower.endsWith('.csv')) {
    const raw = csvText || buffer.toString('utf8');
    const matrix = parseCsvLines(raw);
    if (matrix.length < 2) return [];
    const headers = matrix[0];
    const objs = matrix.slice(1).map((vals) => {
      const o = {};
      headers.forEach((h, i) => {
        o[h] = vals[i] ?? '';
      });
      return o;
    });
    return mapTabularRecords(objs);
  }
  if (lower.endsWith('.xlsx') || lower.endsWith('.xls')) {
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(buffer);
    const ws = wb.worksheets[0];
    if (!ws) return [];
    const matrix = [];
    ws.eachRow((r) => {
      const vals = r.values.slice(1).map((v) => (v && typeof v === 'object' && 'text' in v ? v.text : v ?? ''));
      if (vals.some((x) => String(x).trim() !== '')) matrix.push(vals);
    });
    if (matrix.length < 2) return [];
    const headers = matrix[0];
    const objs = matrix.slice(1).map((vals) => {
      const o = {};
      headers.forEach((h, i) => {
        o[h] = vals[i] ?? '';
      });
      return o;
    });
    return mapTabularRecords(objs);
  }

  // Default: JSON file buffer
  const parsed = JSON.parse(buffer.toString('utf8'));
  return parseGstr2bJsonObject(parsed);
}

export function parseGstr2bJsonObject(parsed) {
  if (Array.isArray(parsed)) {
    return mapTabularRecords(parsed);
  }
  const b2bList = parsed?.data?.docdata?.b2b || parsed?.docdata?.b2b || parsed?.b2b || null;
  if (!Array.isArray(b2bList)) {
    if (Array.isArray(parsed?.rows)) return mapTabularRecords(parsed.rows);
    return [];
  }

  const out = [];
  for (const sup of b2bList) {
    const gstin = String(sup.ctin || sup.gstin || '').trim().toUpperCase();
    const supplierName = String(sup.trdnm || sup.supplierName || gstin || 'Supplier').trim();
    const invoices = Array.isArray(sup.inv) ? sup.inv : [];
    for (const inv of invoices) {
      const items = Array.isArray(inv.items) ? inv.items : Array.isArray(inv.itms) ? inv.itms : null;
      let taxable = 0;
      let cgst = 0;
      let sgst = 0;
      let igst = 0;
      if (items && items.length) {
        for (const it of items) {
          const d = it.itm_det || it;
          taxable = round2(taxable + Number(d.txval || 0));
          cgst = round2(cgst + Number(d.cgst || d.camt || 0));
          sgst = round2(sgst + Number(d.sgst || d.samt || 0));
          igst = round2(igst + Number(d.igst || d.iamt || 0));
        }
      } else {
        taxable = round2(Number(inv.txval || 0));
        cgst = round2(Number(inv.cgst || inv.camt || 0));
        sgst = round2(Number(inv.sgst || inv.samt || 0));
        igst = round2(Number(inv.igst || inv.iamt || 0));
      }
      out.push({
        gstin,
        supplierName,
        invoiceNumber: String(inv.inum || '').trim(),
        invoiceDate: parseDateFlexible(inv.dt || ''),
        taxable,
        cgst,
        sgst,
        igst,
        grandTotal: round2(Number(inv.val || taxable + cgst + sgst + igst)),
      });
    }
  }
  return out;
}

/**
 * Reconciles GSTR-2B supplier invoices against approved company purchase_bills.
 */
export function reconcileGstr2bWithPurchases(gstr2bRows = [], purchaseBills = []) {
  const booksByKey = new Map();
  const matchedBookIds = new Set();

  for (const b of purchaseBills) {
    const gstin = String(b.vendor_gstin || '').trim().toUpperCase();
    const invKey = normalizeInv(b.vendor_invoice_no || '');
    if (!gstin || !invKey) continue;
    const key = `${gstin}|${invKey}`;
    if (!booksByKey.has(key)) booksByKey.set(key, []);
    booksByKey.get(key).push(b);
  }

  const results = [];
  let itcIn2b = 0;
  let itcInBooks = 0;
  let itcAtRisk = 0;

  for (const r of gstr2bRows) {
    const gstin = String(r.gstin || '').trim().toUpperCase();
    const invKey = normalizeInv(r.invoiceNumber || '');
    const key = `${gstin}|${invKey}`;
    const candidates = booksByKey.get(key) || [];
    const book = candidates.find((c) => !matchedBookIds.has(c.id)) || null;

    const rItc = round2(Number(r.cgst || 0) + Number(r.sgst || 0) + Number(r.igst || 0));
    itcIn2b = round2(itcIn2b + rItc);

    if (!book) {
      itcAtRisk = round2(itcAtRisk + rItc);
      results.push({
        status: 'MISSING_IN_BOOKS',
        gstin,
        supplierName: r.supplierName,
        invoiceNumber: r.invoiceNumber,
        invoiceDate: r.invoiceDate || '',
        twoBTaxable: round2(r.taxable),
        twoBItc: rItc,
        twoBTotal: round2(r.grandTotal),
        bookBillNumber: null,
        bookTaxable: 0,
        bookItc: 0,
        bookTotal: 0,
        itcVariance: rItc,
      });
      continue;
    }

    matchedBookIds.add(book.id);
    const bItc = round2(Number(book.cgst_total || 0) + Number(book.sgst_total || 0) + Number(book.igst_total || 0));
    const bTaxable = round2(Number(book.taxable_total || 0));
    const bTotal = round2(Number(book.grand_total || 0));
    const itcDiff = round2(Math.abs(rItc - bItc));
    const taxableDiff = round2(Math.abs(Number(r.taxable || 0) - bTaxable));
    const status = itcDiff <= 2.0 && taxableDiff <= 2.0 ? 'MATCHED' : 'AMOUNT_MISMATCH';

    if (status === 'AMOUNT_MISMATCH') {
      itcAtRisk = round2(itcAtRisk + itcDiff);
    }

    results.push({
      status,
      gstin,
      supplierName: r.supplierName || book.vendor_name,
      invoiceNumber: r.invoiceNumber || book.vendor_invoice_no,
      invoiceDate: r.invoiceDate || String(book.bill_date || '').slice(0, 10),
      twoBTaxable: round2(r.taxable),
      twoBItc: rItc,
      twoBTotal: round2(r.grandTotal),
      bookBillNumber: book.bill_number,
      bookTaxable: bTaxable,
      bookItc: bItc,
      bookTotal: bTotal,
      itcVariance: round2(bItc - rItc),
    });
  }

  for (const b of purchaseBills) {
    const bItc = round2(Number(b.cgst_total || 0) + Number(b.sgst_total || 0) + Number(b.igst_total || 0));
    itcInBooks = round2(itcInBooks + bItc);
    if (matchedBookIds.has(b.id)) continue;
    itcAtRisk = round2(itcAtRisk + bItc);
    results.push({
      status: 'MISSING_IN_2B',
      gstin: String(b.vendor_gstin || '').trim().toUpperCase(),
      supplierName: b.vendor_name,
      invoiceNumber: b.vendor_invoice_no,
      invoiceDate: String(b.bill_date || '').slice(0, 10),
      twoBTaxable: 0,
      twoBItc: 0,
      twoBTotal: 0,
      bookBillNumber: b.bill_number,
      bookTaxable: round2(Number(b.taxable_total || 0)),
      bookItc: bItc,
      bookTotal: round2(Number(b.grand_total || 0)),
      itcVariance: bItc,
    });
  }

  const summary = {
    total2bCount: gstr2bRows.length,
    totalBooksCount: purchaseBills.length,
    matchedCount: results.filter((r) => r.status === 'MATCHED').length,
    mismatchCount: results.filter((r) => r.status === 'AMOUNT_MISMATCH').length,
    missingInBooksCount: results.filter((r) => r.status === 'MISSING_IN_BOOKS').length,
    missingIn2bCount: results.filter((r) => r.status === 'MISSING_IN_2B').length,
    itcIn2b,
    itcInBooks,
    itcAtRisk,
  };

  return { summary, rows: results };
}

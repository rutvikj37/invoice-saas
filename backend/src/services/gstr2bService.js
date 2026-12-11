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
      const invoiceNumber = String(n.invoice_number || n.invoice_no || n.inum || n.inv_no || n.bill_no || n.note_number || n.note_no || n.ntnum || '').trim();
      if (!gstin && !invoiceNumber) return null;
      const taxable = round2(Number(n.taxable_value || n.taxable || n.txval || 0));
      const cgst = round2(Number(n.cgst || n.central_tax || n.cgst_amount || 0));
      const sgst = round2(Number(n.sgst || n.state_ut_tax || n.sgst_amount || 0));
      const igst = round2(Number(n.igst || n.integrated_tax || n.igst_amount || 0));
      const grandTotal = round2(Number(n.invoice_value || n.note_value || n.grand_total || n.total || n.val || taxable + cgst + sgst + igst));
      const typeText = String(n.document_type || n.doc_type || n.note_type || n.invoice_type || n.type || n.typ || '').trim().toLowerCase();
      const docKind = typeText === 'c' || typeText.includes('credit') ? 'CREDIT_NOTE' : typeText === 'd' || typeText.includes('debit') ? 'DEBIT_NOTE' : 'INVOICE';
      return {
        docKind,
        gstin,
        supplierName: supplierName || gstin || 'Unknown Supplier',
        invoiceNumber,
        invoiceDate: parseDateFlexible(n.invoice_date || n.note_date || n.dt || n.date || ''),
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
  const docdata = parsed?.data?.docdata || parsed?.docdata || parsed || {};
  const b2bList = Array.isArray(docdata.b2b) ? docdata.b2b : null;
  const cdnrList = Array.isArray(docdata.cdnr) ? docdata.cdnr : null;
  if (!b2bList && !cdnrList) {
    if (Array.isArray(parsed?.rows)) return mapTabularRecords(parsed.rows);
    return [];
  }

  const out = [];
  const suppliers = [
    ...(b2bList || []).map((sup) => ({ sup, docs: Array.isArray(sup.inv) ? sup.inv : [], notes: false })),
    ...(cdnrList || []).map((sup) => ({ sup, docs: Array.isArray(sup.nt) ? sup.nt : [], notes: true })),
  ];
  for (const { sup, docs, notes } of suppliers) {
    const gstin = String(sup.ctin || sup.gstin || '').trim().toUpperCase();
    const supplierName = String(sup.trdnm || sup.supplierName || gstin || 'Supplier').trim();
    for (const inv of docs) {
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
      const typ = String(inv.typ || inv.ntty || '').toUpperCase();
      out.push({
        docKind: notes ? (typ === 'D' ? 'DEBIT_NOTE' : 'CREDIT_NOTE') : 'INVOICE',
        gstin,
        supplierName,
        invoiceNumber: String(inv.inum || inv.ntnum || '').trim(),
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

const itcOf = (cg, sg, ig) => round2(Number(cg || 0) + Number(sg || 0) + Number(ig || 0));
/** "INV-0012", "inv/12", "12" all become "12". */
const digitsKey = (s) => String(s || '').replace(/\D/g, '').replace(/^0+/, '');
const dayDiff = (a, b) => {
  const da = Date.parse(String(a || '').slice(0, 10));
  const db = Date.parse(String(b || '').slice(0, 10));
  return Number.isNaN(da) || Number.isNaN(db) ? Infinity : Math.abs(da - db) / 86400000;
};
const inr = (n) => `₹${Number(n || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

/** Plain-language next step (and a safe one-click fix where there is one) for each row. */
function suggestionFor(row, { r, book, periodTo }) {
  switch (row.status) {
    case 'MATCHED':
      return { text: 'Matches. ITC can be claimed.' };
    case 'PROBABLE_MATCH':
      if (row.matchReason === 'GSTIN_DIFFERENT') {
        return {
          text: `Same invoice, but your supplier's GSTIN in books is ${book.vendor_gstin || 'blank'} and the supplier filed under ${row.gstin}. Update the supplier GSTIN so ITC matches.`,
          action: book.vendor_id ? { type: 'SET_VENDOR_GSTIN', partyId: book.vendor_id, value: row.gstin, label: 'Update supplier GSTIN' } : null,
        };
      }
      return {
        text:
          row.matchReason === 'INVOICE_NO_FORMAT'
            ? `Same bill, number typed differently: books "${book.vendor_invoice_no}", supplier filed "${r.invoiceNumber}".`
            : `Same supplier, amount and date, but a different number: books "${book.vendor_invoice_no}", supplier filed "${r.invoiceNumber}". Check it is the same bill.`,
        action: { type: 'SET_INVOICE_NO', billId: book.id, value: r.invoiceNumber, label: 'Use 2B invoice number' },
      };
    case 'AMOUNT_MISMATCH': {
      const headClash = (row.twoBIgst > 0) !== (row.bookIgst > 0) && (row.twoBIgst > 0 || row.bookIgst > 0);
      if (headClash) {
        return { text: `Supplier charged ${row.twoBIgst > 0 ? 'IGST' : 'CGST + SGST'} but your bill has ${row.bookIgst > 0 ? 'IGST' : 'CGST + SGST'}. The place of supply differs; correct your bill or ask the supplier to amend.` };
      }
      if (row.bookItc > row.twoBItc) {
        return { text: `Supplier reported ${inr(row.bookItc - row.twoBItc)} less tax than your bill. Claim only ${inr(row.twoBItc)} this month, or ask the supplier to amend their GSTR-1.` };
      }
      return { text: `Supplier filed ${inr(row.twoBItc - row.bookItc)} more tax than your bill. Check the bill entry (rate, quantity, missing line) and edit it.` };
    }
    case 'MISSING_IN_BOOKS':
      if (row.docKind === 'DEBIT_NOTE') {
        return {
          text: `Supplier raised debit note ${row.invoiceNumber || ''} (extra charge on an earlier bill) but it is not in your purchases. Record it as a purchase bill with this number to claim ${inr(row.twoBItc)} more ITC.`.replace('  ', ' '),
          action: { type: 'RECORD_BILL', link: '/purchases/manual', label: 'Record debit note' },
        };
      }
      return {
        text: `Supplier filed this bill but it is not in your purchases. Record it to claim ${inr(row.twoBItc)} ITC (or ignore if it is not your purchase).`,
        action: { type: 'RECORD_BILL', link: '/purchases/manual', label: 'Record bill' },
      };
    case 'MISSING_IN_2B': {
      const late = periodTo && dayDiff(row.invoiceDate, periodTo) <= 20;
      return {
        text: late
          ? `Dated near the period end; the supplier may report it next month. Check next month's 2B before claiming ${inr(row.bookItc)}.`
          : `Supplier has not reported this bill. Hold ${inr(row.bookItc)} ITC and follow up with ${row.supplierName || 'the supplier'} to file their GSTR-1.`,
      };
    }
    default:
      return null;
  }
}

/**
 * Reconciles GSTR-2B supplier invoices against approved company purchase_bills.
 * Exact match on GSTIN + invoice number, then a second pass for probable matches
 * (number typed differently, same amount and date, or a wrong supplier GSTIN).
 */
export function reconcileGstr2bWithPurchases(allRows = [], purchaseBills = [], { periodTo = null, purchaseReturns = [] } = {}) {
  const gstr2bRows = allRows.filter((r) => r.docKind !== 'CREDIT_NOTE');
  const creditNotes = allRows.filter((r) => r.docKind === 'CREDIT_NOTE');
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
  const unmatched2b = [];
  let itcIn2b = 0;
  let itcInBooks = 0;
  let itcAtRisk = 0;

  const pairRow = (r, book, status, extra = {}) => {
    const rItc = itcOf(r.cgst, r.sgst, r.igst);
    const bItc = itcOf(book.cgst_total, book.sgst_total, book.igst_total);
    const row = {
      status,
      docKind: r.docKind || 'INVOICE',
      ...extra,
      gstin: String(r.gstin || '').trim().toUpperCase(),
      supplierName: r.supplierName || book.vendor_name,
      invoiceNumber: r.invoiceNumber || book.vendor_invoice_no,
      invoiceDate: r.invoiceDate || String(book.bill_date || '').slice(0, 10),
      twoBTaxable: round2(r.taxable),
      twoBItc: rItc,
      twoBIgst: round2(r.igst),
      twoBTotal: round2(r.grandTotal),
      bookBillId: book.id,
      bookBillNumber: book.bill_number,
      bookInvoiceNumber: book.vendor_invoice_no,
      bookTaxable: round2(Number(book.taxable_total || 0)),
      bookItc: bItc,
      bookIgst: round2(book.igst_total),
      bookTotal: round2(Number(book.grand_total || 0)),
      itcVariance: round2(bItc - rItc),
    };
    row.suggestion = suggestionFor(row, { r, book, periodTo });
    results.push(row);
    return row;
  };

  // Pass 1: exact GSTIN + invoice number.
  for (const r of gstr2bRows) {
    const gstin = String(r.gstin || '').trim().toUpperCase();
    const key = `${gstin}|${normalizeInv(r.invoiceNumber || '')}`;
    const book = (booksByKey.get(key) || []).find((c) => !matchedBookIds.has(c.id)) || null;
    const rItc = itcOf(r.cgst, r.sgst, r.igst);
    itcIn2b = round2(itcIn2b + rItc);
    if (!book) {
      unmatched2b.push(r);
      continue;
    }
    matchedBookIds.add(book.id);
    const bItc = itcOf(book.cgst_total, book.sgst_total, book.igst_total);
    const itcDiff = round2(Math.abs(rItc - bItc));
    const taxableDiff = round2(Math.abs(Number(r.taxable || 0) - Number(book.taxable_total || 0)));
    const headSame = (Number(r.igst || 0) > 0) === (Number(book.igst_total || 0) > 0) || (rItc === 0 && bItc === 0);
    const status = itcDiff <= 2.0 && taxableDiff <= 2.0 && headSame ? 'MATCHED' : 'AMOUNT_MISMATCH';
    if (status === 'AMOUNT_MISMATCH') itcAtRisk = round2(itcAtRisk + (itcDiff || rItc));
    pairRow(r, book, status);
  }

  // Pass 2: probable matches among what is left.
  const leftBooks = () => purchaseBills.filter((b) => !matchedBookIds.has(b.id));
  const stillMissing = [];
  for (const r of unmatched2b) {
    // A supplier debit note has its own number and amount, so guessing it onto a bill by
    // amount/date or digits would pair it with the wrong bill: exact number match only.
    if (r.docKind === 'DEBIT_NOTE') {
      stillMissing.push(r);
      continue;
    }
    const gstin = String(r.gstin || '').trim().toUpperCase();
    const rItc = itcOf(r.cgst, r.sgst, r.igst);
    const sameAmount = (b) => Math.abs(Number(r.taxable || 0) - Number(b.taxable_total || 0)) <= 2 && Math.abs(rItc - itcOf(b.cgst_total, b.sgst_total, b.igst_total)) <= 2;
    const pool = leftBooks();
    const sameGstin = pool.filter((b) => String(b.vendor_gstin || '').trim().toUpperCase() === gstin);
    const dk = digitsKey(r.invoiceNumber);
    let book = null;
    let reason = null;
    if (dk) {
      book = sameGstin.find((b) => digitsKey(b.vendor_invoice_no) === dk) || null;
      if (book) reason = 'INVOICE_NO_FORMAT';
    }
    if (!book) {
      book = sameGstin.find((b) => sameAmount(b) && dayDiff(b.bill_date, r.invoiceDate) <= 5) || null;
      if (book) reason = 'INVOICE_NO_DIFFERENT';
    }
    if (!book) {
      const ik = normalizeInv(r.invoiceNumber);
      book = pool.find((b) => ik && normalizeInv(b.vendor_invoice_no) === ik && sameAmount(b)) || null;
      if (book) reason = 'GSTIN_DIFFERENT';
    }
    if (!book) {
      stillMissing.push(r);
      continue;
    }
    matchedBookIds.add(book.id);
    const row = pairRow(r, book, 'PROBABLE_MATCH', { matchReason: reason });
    itcAtRisk = round2(itcAtRisk + Math.abs(row.itcVariance));
  }

  for (const r of stillMissing) {
    const rItc = itcOf(r.cgst, r.sgst, r.igst);
    itcAtRisk = round2(itcAtRisk + rItc);
    const row = {
      status: 'MISSING_IN_BOOKS',
      docKind: r.docKind || 'INVOICE',
      gstin: String(r.gstin || '').trim().toUpperCase(),
      supplierName: r.supplierName,
      invoiceNumber: r.invoiceNumber,
      invoiceDate: r.invoiceDate || '',
      twoBTaxable: round2(r.taxable),
      twoBItc: rItc,
      twoBIgst: round2(r.igst),
      twoBTotal: round2(r.grandTotal),
      bookBillNumber: null,
      bookTaxable: 0,
      bookItc: 0,
      bookTotal: 0,
      itcVariance: rItc,
    };
    row.suggestion = suggestionFor(row, { r, periodTo });
    results.push(row);
  }

  for (const b of purchaseBills) {
    const bItc = itcOf(b.cgst_total, b.sgst_total, b.igst_total);
    itcInBooks = round2(itcInBooks + bItc);
    if (matchedBookIds.has(b.id)) continue;
    itcAtRisk = round2(itcAtRisk + bItc);
    const row = {
      status: 'MISSING_IN_2B',
      gstin: String(b.vendor_gstin || '').trim().toUpperCase(),
      supplierName: b.vendor_name,
      invoiceNumber: b.vendor_invoice_no,
      invoiceDate: String(b.bill_date || '').slice(0, 10),
      twoBTaxable: 0,
      twoBItc: 0,
      twoBTotal: 0,
      bookBillId: b.id,
      bookBillNumber: b.bill_number,
      bookTaxable: round2(Number(b.taxable_total || 0)),
      bookItc: bItc,
      bookTotal: round2(Number(b.grand_total || 0)),
      itcVariance: bItc,
    };
    row.suggestion = suggestionFor(row, { book: b, periodTo });
    results.push(row);
  }

  // Supplier credit notes (2B CDNR) against purchase returns: both reduce ITC.
  const notes = matchCreditNotes(creditNotes, purchaseReturns, { periodTo });
  for (const n of notes.rows) results.push(n);
  itcIn2b = round2(itcIn2b - notes.itcIn2b);
  itcInBooks = round2(itcInBooks - notes.itcInBooks);
  itcAtRisk = round2(itcAtRisk + notes.itcAtRisk);

  const count = (st) => results.filter((r) => r.status === st).length;
  const summary = {
    creditNotesIn2bCount: creditNotes.length,
    purchaseReturnsCount: purchaseReturns.length,
    total2bCount: allRows.length,
    totalBooksCount: purchaseBills.length,
    matchedCount: count('MATCHED'),
    probableCount: count('PROBABLE_MATCH'),
    mismatchCount: count('AMOUNT_MISMATCH'),
    missingInBooksCount: count('MISSING_IN_BOOKS'),
    missingIn2bCount: count('MISSING_IN_2B'),
    itcIn2b,
    itcInBooks,
    itcAtRisk,
  };

  return { summary, rows: results };
}

/**
 * Pairs supplier credit notes in GSTR-2B with purchase returns in books.
 * A purchase return carries our own number, so the pairing is by supplier GSTIN and
 * amount (±₹2), preferring the closest date. Rows use the same statuses as bills,
 * with docKind 'CREDIT_NOTE'; their ITC is a reduction.
 */
export function matchCreditNotes(creditNotes = [], purchaseReturns = [], { periodTo = null } = {}) {
  const used = new Set();
  const rows = [];
  let itcIn2b = 0;
  let itcInBooks = 0;
  let itcAtRisk = 0;
  const itcOfReturn = (p) => itcOf(p.cgst_total, p.sgst_total, p.igst_total);
  for (const p of purchaseReturns) itcInBooks = round2(itcInBooks + itcOfReturn(p));

  for (const r of creditNotes) {
    const gstin = String(r.gstin || '').trim().toUpperCase();
    const rItc = itcOf(r.cgst, r.sgst, r.igst);
    itcIn2b = round2(itcIn2b + rItc);
    const candidates = purchaseReturns
      .filter((p) => !used.has(p.id) && String(p.vendor_gstin || '').trim().toUpperCase() === gstin)
      .filter((p) => Math.abs(Number(p.taxable_total || 0) - Number(r.taxable || 0)) <= 2 && Math.abs(itcOfReturn(p) - rItc) <= 2)
      .sort((a, b) => dayDiff(a.return_date, r.invoiceDate) - dayDiff(b.return_date, r.invoiceDate));
    const p = candidates[0];
    const base = {
      docKind: 'CREDIT_NOTE',
      gstin,
      supplierName: r.supplierName || p?.vendor_name,
      invoiceNumber: r.invoiceNumber,
      invoiceDate: r.invoiceDate || '',
      twoBTaxable: round2(r.taxable),
      twoBItc: rItc,
      twoBIgst: round2(r.igst),
      twoBTotal: round2(r.grandTotal),
    };
    if (p) {
      used.add(p.id);
      rows.push({
        ...base,
        status: 'MATCHED',
        bookReturnId: p.id,
        bookBillNumber: p.return_number,
        bookTaxable: round2(p.taxable_total),
        bookItc: itcOfReturn(p),
        bookIgst: round2(p.igst_total),
        bookTotal: round2(p.grand_total),
        itcVariance: round2(itcOfReturn(p) - rItc),
        suggestion: { text: `Supplier credit note matches purchase return ${p.return_number}. ITC of ${inr(rItc)} is reversed.` },
      });
      continue;
    }
    itcAtRisk = round2(itcAtRisk + rItc);
    rows.push({
      ...base,
      status: 'MISSING_IN_BOOKS',
      bookBillNumber: null,
      bookTaxable: 0,
      bookItc: 0,
      bookTotal: 0,
      itcVariance: rItc,
      suggestion: {
        text: `Supplier issued credit note ${r.invoiceNumber || ''} but no purchase return is recorded. Record it: ${inr(rItc)} ITC must be reduced.`.replace('  ', ' '),
        action: { type: 'RECORD_RETURN', link: '/purchases/returns', label: 'Record purchase return' },
      },
    });
  }

  for (const p of purchaseReturns) {
    if (used.has(p.id)) continue;
    const bItc = itcOfReturn(p);
    const late = periodTo && dayDiff(p.return_date, periodTo) <= 20;
    rows.push({
      docKind: 'CREDIT_NOTE',
      status: 'MISSING_IN_2B',
      gstin: String(p.vendor_gstin || '').trim().toUpperCase(),
      supplierName: p.vendor_name,
      invoiceNumber: p.return_number,
      invoiceDate: String(p.return_date || '').slice(0, 10),
      twoBTaxable: 0,
      twoBItc: 0,
      twoBTotal: 0,
      bookReturnId: p.id,
      bookBillNumber: p.return_number,
      bookTaxable: round2(p.taxable_total),
      bookItc: bItc,
      bookTotal: round2(p.grand_total),
      itcVariance: bItc,
      suggestion: {
        text: late
          ? `Return dated near the period end; the supplier's credit note may appear next month. Reverse ${inr(bItc)} ITC anyway.`
          : `Supplier has not reported a credit note for return ${p.return_number}. Reverse ${inr(bItc)} ITC in your return regardless, and ask ${p.vendor_name || 'the supplier'} to file it.`,
      },
    });
  }
  return { rows, itcIn2b, itcInBooks, itcAtRisk };
}

/**
 * GSTR-1 in the GST portal / offline-tool JSON format, plus a pre-filing check that
 * lists what the portal would reject (with where to fix it) before the file is uploaded.
 */
import { validateGstin } from './gstEngine.js';
import { verifyGstinChecksum } from './gstValidationService.js';

export const B2CL_LIMIT = 100000; // inter-state B2C invoices above ₹1 lakh go to B2CL (from Aug 2024)
const VALID_RATES = new Set([0, 0.1, 0.25, 1, 1.5, 3, 5, 6, 7.5, 12, 18, 28, 40]);
const OUTWARD_DOCS = new Set(['TAX_INVOICE', 'BILL_OF_SUPPLY', 'EXPORT']);

const r2 = (n) => Math.round(Number(n || 0) * 100) / 100;
const r3 = (n) => Math.round(Number(n || 0) * 1000) / 1000;
const pos2 = (v, fallback = '') => (v ? String(v).padStart(2, '0') : fallback);

export function fmtGstDate(dateStr) {
  const s = dateStr instanceof Date ? dateStr.toISOString().slice(0, 10) : String(dateStr || '').slice(0, 10);
  const parts = s.split('-');
  return parts.length === 3 ? `${parts[2]}-${parts[1]}-${parts[0]}` : s;
}

/** Unit name → GST Unit Quantity Code. Unknown units become OTH (the portal accepts it). */
const UQC = {
  NOS: 'NOS', NO: 'NOS', NUMBER: 'NOS', NUMBERS: 'NOS', PCS: 'PCS', PC: 'PCS', PIECE: 'PCS', PIECES: 'PCS',
  KG: 'KGS', KGS: 'KGS', KILOGRAM: 'KGS', G: 'GMS', GM: 'GMS', GMS: 'GMS', GRAM: 'GMS', GRAMS: 'GMS',
  L: 'LTR', LTR: 'LTR', LTRS: 'LTR', LITRE: 'LTR', LITER: 'LTR', ML: 'MLT', MLT: 'MLT',
  M: 'MTR', MTR: 'MTR', MTRS: 'MTR', METER: 'MTR', METRE: 'MTR', CM: 'CMS', CMS: 'CMS', KM: 'KME',
  BOX: 'BOX', BOXES: 'BOX', SET: 'SET', SETS: 'SET', PACK: 'PAC', PKT: 'PAC', PAC: 'PAC', PACKET: 'PAC',
  DOZ: 'DOZ', DOZEN: 'DOZ', TON: 'TON', TONNE: 'MTS', MT: 'MTS', MTS: 'MTS', QTL: 'QTL', QUINTAL: 'QTL',
  SQFT: 'SQF', SQF: 'SQF', SQM: 'SQM', SQMTR: 'SQM', BAG: 'BAG', BAGS: 'BAG', BTL: 'BTL', BOTTLE: 'BTL',
  CTN: 'CTN', CARTON: 'CTN', PAIR: 'PRS', PRS: 'PRS', ROLL: 'ROL', ROL: 'ROL', BUNDLE: 'BDL', BDL: 'BDL',
  UNIT: 'UNT', UNITS: 'UNT', UNT: 'UNT', CAN: 'CAN', DRUM: 'DRM', TUBE: 'TUB', TBS: 'TBS', TABLET: 'TBS',
};
export function toUqc(unit, hsn) {
  if (String(hsn || '').startsWith('99')) return 'NA'; // services (SAC)
  const k = String(unit || '').toUpperCase().replace(/[^A-Z]/g, '');
  return UQC[k] || 'OTH';
}

const isInter = (inv) => inv.supply_type === 'INTER_STATE';
const docKind = (inv) => (inv.doc_type === 'CREDIT_NOTE' ? 'C' : inv.doc_type === 'DEBIT_NOTE' ? 'D' : 'I');

/** Splits a document's compensation cess over its rows by taxable value (last row takes the rounding). */
function cessShares(inv, taxables) {
  const cess = r2(inv.cess_total || 0);
  const total = taxables.reduce((a, b) => a + Number(b || 0), 0);
  if (!cess || !total) return taxables.map(() => 0);
  let left = cess;
  return taxables.map((t, i) => {
    if (i === taxables.length - 1) return r2(left);
    const part = r2((cess * Number(t || 0)) / total);
    left = r2(left - part);
    return part;
  });
}

/** One item row per tax rate, as the portal rejects an invoice that repeats a rate. */
function rateItems(inv, lines, { flat = false } = {}) {
  const byRate = new Map();
  for (const it of lines) {
    const rt = Number(it.gst_rate || 0);
    const prev = byRate.get(rt) || { txval: 0, iamt: 0, camt: 0, samt: 0 };
    prev.txval += Number(it.taxable_amount || 0);
    prev.iamt += Number(it.igst_amount || 0);
    prev.camt += Number(it.cgst_amount || 0);
    prev.samt += Number(it.sgst_amount || 0);
    byRate.set(rt, prev);
  }
  const inter = isInter(inv);
  const entries = [...byRate.entries()];
  const shares = cessShares(inv, entries.map(([, v]) => v.txval));
  return entries.map(([rt, v], i) => {
    const csamt = shares[i];
    const det = inter
      ? { txval: r2(v.txval), rt, iamt: r2(v.iamt), csamt }
      : { txval: r2(v.txval), rt, camt: r2(v.camt), samt: r2(v.samt), csamt };
    return flat ? det : { num: i + 1, itm_det: det };
  });
}

/** Splits an invoice number into series prefix + running number, e.g. "SGE/2026-27/016" → ["SGE/2026-27/", 16]. */
function seriesOf(num) {
  const m = /^(.*?)(\d+)$/.exec(String(num || ''));
  return m ? [m[1], Number(m[2])] : [String(num || ''), 0];
}

/** Table 13: documents issued in the period, per type and number series (cancelled ones counted). */
function docIssue(allDocs) {
  const types = [
    [1, 'Invoices for outward supply', (d) => OUTWARD_DOCS.has(d.doc_type)],
    [4, 'Debit Note', (d) => d.doc_type === 'DEBIT_NOTE'],
    [5, 'Credit Note', (d) => d.doc_type === 'CREDIT_NOTE'],
  ];
  const doc_det = [];
  for (const [doc_num, doc_typ, match] of types) {
    const series = new Map();
    for (const d of allDocs.filter(match)) {
      const [prefix, n] = seriesOf(d.invoice_number);
      if (!series.has(prefix)) series.set(prefix, []);
      series.get(prefix).push({ ...d, n });
    }
    const docs = [...series.values()].map((list, i) => {
      list.sort((a, b) => a.n - b.n);
      const cancel = list.filter((d) => d.status === 'CANCELLED').length;
      return { num: i + 1, from: list[0].invoice_number, to: list[list.length - 1].invoice_number, totnum: list.length, cancel, net_issue: list.length - cancel };
    });
    if (docs.length) doc_det.push({ doc_num, doc_typ, docs });
  }
  return { doc_det };
}

/**
 * @param invoices finalized GST documents of the period (with party_gstin)
 * @param items their line items (invoice_id, item_name, hsn_sc, qty, unit, gst_rate, amounts)
 * @param allDocs every finalized or cancelled document of the period (for Table 13)
 */
export function buildGstr1Json({ gstin, fp, invoices = [], items = [], allDocs = [] }) {
  const linesByInv = new Map();
  for (const it of items) {
    if (!linesByInv.has(it.invoice_id)) linesByInv.set(it.invoice_id, []);
    linesByInv.get(it.invoice_id).push(it);
  }

  const b2b = new Map();
  const b2cl = new Map();
  const b2cs = new Map();
  const cdnr = new Map();
  const exp = new Map();
  const nil = new Map();
  const hsn = { b2b: new Map(), b2c: new Map() };

  for (const inv of invoices) {
    const lines = linesByInv.get(inv.id) || [];
    const pos = pos2(inv.place_of_supply_code, '27');
    const sign = inv.doc_type === 'CREDIT_NOTE' ? -1 : 1;

    // Table 12 HSN summary, split into B2B and B2C tabs.
    const bucket = inv.party_gstin ? hsn.b2b : hsn.b2c;
    for (const it of lines) {
      const hsnSc = String(it.hsn_sac || '').trim();
      const rt = Number(it.gst_rate || 0);
      const uqc = toUqc(it.unit, hsnSc);
      const key = `${hsnSc}::${uqc}::${rt}`;
      const prev = bucket.get(key) || { hsn_sc: hsnSc, desc: String(it.item_name || '').slice(0, 30), uqc, qty: 0, rt, txval: 0, iamt: 0, camt: 0, samt: 0, csamt: 0 };
      if (uqc !== 'NA') prev.qty += sign * Number(it.qty || 0);
      prev.txval += sign * Number(it.taxable_amount || 0);
      prev.iamt += sign * Number(it.igst_amount || 0);
      prev.camt += sign * Number(it.cgst_amount || 0);
      prev.samt += sign * Number(it.sgst_amount || 0);
      bucket.set(key, prev);
    }

    if (inv.doc_type === 'BILL_OF_SUPPLY') {
      const sply = `${isInter(inv) ? 'INTR' : 'INTRA'}${inv.party_gstin ? 'B2B' : 'B2C'}`;
      const prev = nil.get(sply) || { sply_ty: sply, expt_amt: 0, nil_amt: 0, ngsup_amt: 0 };
      prev.expt_amt += Number(inv.grand_total || 0);
      nil.set(sply, prev);
    } else if (inv.doc_type === 'EXPORT') {
      const typ = Number(inv.igst_total || 0) > 0 ? 'WPAY' : 'WOPAY';
      if (!exp.has(typ)) exp.set(typ, []);
      exp.get(typ).push({ inum: inv.invoice_number, idt: fmtGstDate(inv.invoice_date), val: r2(inv.grand_total), itms: rateItems({ supply_type: 'INTER_STATE' }, lines, { flat: true }) });
    } else if (docKind(inv) !== 'I' && inv.party_gstin) {
      if (!cdnr.has(inv.party_gstin)) cdnr.set(inv.party_gstin, []);
      cdnr.get(inv.party_gstin).push({
        ntty: docKind(inv), nt_num: inv.invoice_number, nt_dt: fmtGstDate(inv.invoice_date), val: r2(inv.grand_total),
        pos, rchrg: 'N', inv_typ: 'R', itms: rateItems(inv, lines),
      });
    } else if (docKind(inv) === 'I' && !inv.party_gstin && isInter(inv) && Number(inv.grand_total || 0) > B2CL_LIMIT) {
      if (!b2cl.has(pos)) b2cl.set(pos, []);
      b2cl.get(pos).push({ inum: inv.invoice_number, idt: fmtGstDate(inv.invoice_date), val: r2(inv.grand_total), itms: rateItems(inv, lines) });
    } else if (docKind(inv) === 'I' && inv.party_gstin) {
      if (!b2b.has(inv.party_gstin)) b2b.set(inv.party_gstin, []);
      b2b.get(inv.party_gstin).push({
        inum: inv.invoice_number, idt: fmtGstDate(inv.invoice_date), val: r2(inv.grand_total), pos, rchrg: 'N', inv_typ: 'R', itms: rateItems(inv, lines),
      });
    } else {
      // B2C small, and notes to unregistered customers, net into the B2CS rate rows.
      const lineCess = cessShares(inv, lines.map((it) => it.taxable_amount));
      for (const [li, it] of lines.entries()) {
        const rt = Number(it.gst_rate || 0);
        const k = `${pos}::${rt}::${isInter(inv) ? 'INTER' : 'INTRA'}`;
        const prev = b2cs.get(k) || { sply_ty: isInter(inv) ? 'INTER' : 'INTRA', pos, typ: 'OE', rt, txval: 0, iamt: 0, camt: 0, samt: 0, csamt: 0 };
        prev.txval += sign * Number(it.taxable_amount || 0);
        prev.iamt += sign * Number(it.igst_amount || 0);
        prev.camt += sign * Number(it.cgst_amount || 0);
        prev.samt += sign * Number(it.sgst_amount || 0);
        prev.csamt += sign * lineCess[li];
        b2cs.set(k, prev);
      }
    }
  }

  const hsnRows = (m) =>
    [...m.values()].map((h, i) => ({
      num: i + 1, hsn_sc: h.hsn_sc, desc: h.desc, uqc: h.uqc, qty: Math.max(0, r3(h.qty)), rt: h.rt,
      txval: r2(h.txval), iamt: r2(h.iamt), camt: r2(h.camt), samt: r2(h.samt), csamt: 0,
    }));
  const b2csRows = [...b2cs.values()].map((r) =>
    r.sply_ty === 'INTER'
      ? { sply_ty: r.sply_ty, pos: r.pos, typ: r.typ, rt: r.rt, txval: r2(r.txval), iamt: r2(r.iamt), csamt: r2(r.csamt) }
      : { sply_ty: r.sply_ty, pos: r.pos, typ: r.typ, rt: r.rt, txval: r2(r.txval), camt: r2(r.camt), samt: r2(r.samt), csamt: r2(r.csamt) }
  );

  return {
    gstin: gstin || '',
    fp,
    version: 'GST3.0.4',
    ...(b2b.size ? { b2b: [...b2b.entries()].map(([ctin, inv]) => ({ ctin, inv })) } : {}),
    ...(b2cl.size ? { b2cl: [...b2cl.entries()].map(([pos, inv]) => ({ pos, inv })) } : {}),
    ...(b2csRows.length ? { b2cs: b2csRows } : {}),
    ...(cdnr.size ? { cdnr: [...cdnr.entries()].map(([ctin, nt]) => ({ ctin, nt })) } : {}),
    ...(exp.size ? { exp: [...exp.entries()].map(([exp_typ, inv]) => ({ exp_typ, inv })) } : {}),
    ...(nil.size ? { nil: { inv: [...nil.values()].map((n) => ({ ...n, expt_amt: r2(n.expt_amt) })) } } : {}),
    hsn: { hsn_b2b: hsnRows(hsn.b2b), hsn_b2c: hsnRows(hsn.b2c) },
    doc_issue: docIssue(allDocs),
  };
}

/**
 * What the portal would reject or a CA would question, with a fix and a link.
 * level: 'error' (portal rejects / wrong return) | 'warning' (allowed, but check).
 */
export function checkGstr1({ companyGstin, companyStateCode, invoices = [], items = [] }) {
  const issues = [];
  const add = (level, ref, message, fix, link) => issues.push({ level, ref, message, fix, link });
  const ownState = pos2(companyStateCode || String(companyGstin || '').slice(0, 2));

  if (!companyGstin) add('error', 'Company', 'Your business GSTIN is not set.', 'Add it in Settings → Company.', '/settings');

  const linesByInv = new Map();
  for (const it of items) {
    if (!linesByInv.has(it.invoice_id)) linesByInv.set(it.invoice_id, []);
    linesByInv.get(it.invoice_id).push(it);
  }
  const badParty = new Set();
  const seenNumbers = new Map();
  const oddUnits = new Set();

  for (const inv of invoices) {
    const ref = inv.invoice_number;
    const link = `/sales/${inv.id}`;
    const num = String(inv.invoice_number || '');
    if (num.length > 16) add('error', ref, `Invoice number is ${num.length} characters; the portal allows 16.`, 'Use a shorter number prefix in Settings → Invoice numbering for new invoices, and re-issue this one.', link);
    else if (!/^[A-Za-z0-9/-]+$/.test(num)) add('error', ref, 'Invoice number may only contain letters, numbers, / and -.', 'Change the number prefix in Settings → Invoice numbering.', link);
    const key = num.toUpperCase();
    if (seenNumbers.has(key)) add('error', ref, `Same number used twice (also on ${seenNumbers.get(key)}).`, 'Every invoice in a financial year needs a unique number.', link);
    seenNumbers.set(key, ref);

    if (inv.party_gstin && !badParty.has(inv.party_id)) {
      const g = String(inv.party_gstin).toUpperCase();
      const v = validateGstin(g);
      if (v.valid && !verifyGstinChecksum(g)) { v.valid = false; v.error = 'the last check character is wrong; it is probably mistyped'; }
      if (!v.valid) {
        badParty.add(inv.party_id);
        add('error', inv.party_name, `Customer GSTIN ${inv.party_gstin} is not valid (${v.error}).`, 'Correct the GSTIN on the customer; the invoice then files under B2B.', '/parties');
      } else if (companyGstin && inv.party_gstin.toUpperCase() === String(companyGstin).toUpperCase()) {
        badParty.add(inv.party_id);
        add('error', inv.party_name, 'Customer GSTIN is your own GSTIN.', 'Fix the customer GSTIN; you cannot invoice yourself under B2B.', '/parties');
      }
    }

    const pos = pos2(inv.place_of_supply_code);
    if (!pos && inv.doc_type !== 'EXPORT') add('warning', ref, 'Place of supply is missing; 27 (Maharashtra) will be used.', 'Set the place of supply on the invoice.', link);
    const lines = linesByInv.get(inv.id) || [];
    const igst = lines.reduce((a, it) => a + Number(it.igst_amount || 0), 0);
    const cgst = lines.reduce((a, it) => a + Number(it.cgst_amount || 0), 0);
    if (ownState && pos && inv.doc_type !== 'EXPORT') {
      if (pos === ownState && igst > 0) add('error', ref, `IGST charged but place of supply (${pos}) is your own state.`, 'Intra-state sales need CGST + SGST. Edit the place of supply or re-issue the invoice.', link);
      if (pos !== ownState && cgst > 0) add('error', ref, `CGST/SGST charged but place of supply (${pos}) is another state.`, 'Inter-state sales need IGST. Edit the place of supply or re-issue the invoice.', link);
    }

    for (const it of lines) {
      const hsn = String(it.hsn_sac || '').trim();
      if (!hsn) add('error', ref, `"${it.item_name}" has no HSN/SAC code (needed for Table 12).`, 'Add the HSN/SAC on the item and on this invoice line.', link);
      else if (!/^\d{4,8}$/.test(hsn)) add('warning', ref, `"${it.item_name}" HSN ${hsn} should be 4–8 digits (6 if turnover is above ₹5 crore).`, 'Correct the HSN/SAC on the item.', '/items');
      if (!VALID_RATES.has(Number(it.gst_rate || 0))) add('error', ref, `"${it.item_name}" has GST rate ${Number(it.gst_rate)}%, which is not a GST slab.`, 'Pick a valid GST rate on the line.', link);
      if (!hsn.startsWith('99') && toUqc(it.unit, hsn) === 'OTH') oddUnits.add(it.unit);
    }
  }
  if (oddUnits.size) add('warning', 'Units', `Units ${[...oddUnits].map((u) => `"${u}"`).join(', ')} have no GST unit code and will be filed as OTH (Others).`, 'Rename them to a standard unit (Nos, Pcs, Kg, Ltr, Mtr, Box…) in Items → Units if you prefer.', '/items/meta');

  return {
    issues,
    errors: issues.filter((i) => i.level === 'error').length,
    warnings: issues.filter((i) => i.level === 'warning').length,
  };
}

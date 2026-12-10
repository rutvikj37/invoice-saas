import { round2 } from './gstEngine.js';

/** NIC schema rejects null for optional fields: drop null / undefined keys everywhere. */
function stripNulls(v) {
  if (Array.isArray(v)) return v.map(stripNulls);
  if (v && typeof v === 'object') {
    return Object.fromEntries(Object.entries(v).filter(([, x]) => x !== null && x !== undefined).map(([k, x]) => [k, stripNulls(x)]));
  }
  return v;
}

function toYmd(val) {
  if (!val) return '';
  if (val instanceof Date) {
    if (Number.isNaN(val.getTime())) return '';
    return `${val.getFullYear()}-${String(val.getMonth() + 1).padStart(2, '0')}-${String(val.getDate()).padStart(2, '0')}`;
  }
  const s = String(val).trim();
  const iso = /^(\d{4}-\d{2}-\d{2})/.exec(s);
  if (iso) return iso[1];
  const parsed = new Date(s);
  if (!Number.isNaN(parsed.getTime())) {
    return `${parsed.getFullYear()}-${String(parsed.getMonth() + 1).padStart(2, '0')}-${String(parsed.getDate()).padStart(2, '0')}`;
  }
  return s.slice(0, 10);
}

function fmtDocDate(dateVal) {
  const s = toYmd(dateVal);
  const parts = s.split('-');
  return parts.length === 3 ? `${parts[2]}/${parts[1]}/${parts[0]}` : s;
}

const UQC_MAP = {
  NOS: 'NOS',
  NO: 'NOS',
  PCS: 'PCS',
  PC: 'PCS',
  KG: 'KGS',
  KGS: 'KGS',
  GM: 'GMS',
  GMS: 'GMS',
  LTR: 'LTR',
  L: 'LTR',
  ML: 'MLT',
  MTR: 'MTR',
  BOX: 'BOX',
  SET: 'SET',
  HRS: 'OTH',
  HR: 'OTH',
  DAYS: 'OTH',
  MONTHS: 'OTH',
  JOB: 'OTH',
  VISIT: 'OTH',
};

function toNicUqc(unit) {
  const key = String(unit || 'NOS').trim().toUpperCase();
  return UQC_MAP[key] || (key.length <= 8 ? key : 'OTH');
}

function docTypeCode(docType) {
  const dt = String(docType || '').toUpperCase();
  if (dt === 'CREDIT_NOTE') return 'CRN';
  if (dt === 'DEBIT_NOTE') return 'DBN';
  return 'INV';
}

function supplyTypeCode(docType, buyerGstin) {
  const dt = String(docType || '').toUpperCase();
  if (dt === 'EXPORT') return 'EXPWP';
  if (buyerGstin === 'URP') return 'B2C';
  return 'B2B';
}

/**
 * Builds an NIC GST e-Invoice JSON v1.1 payload for a single finalized sales document.
 */
export function buildEinvoiceIrnJson({ company = {}, invoice = {}, items = [] }) {
  const sellerGstin = String(company.gstin || '').trim().toUpperCase() || 'URP';
  const buyerGstin = String(invoice.party_gstin || '').trim().toUpperCase() || 'URP';
  const sellerStcd = String(company.state_code || (sellerGstin.length >= 2 ? sellerGstin.slice(0, 2) : '27')).padStart(2, '0');
  const posCode = String(invoice.place_of_supply_code || (buyerGstin.length >= 2 && buyerGstin !== 'URP' ? buyerGstin.slice(0, 2) : sellerStcd)).padStart(2, '0');
  const buyerStcd = buyerGstin !== 'URP' && buyerGstin.length >= 2 ? buyerGstin.slice(0, 2) : posCode;

  const isExport = String(invoice.doc_type || '').toUpperCase() === 'EXPORT';
  const sellerName = String(company.legal_name || company.name || 'Seller').slice(0, 100);
  const buyerName = String(invoice.party_name || 'Buyer').slice(0, 100);

  const itemList = (items || []).map((it, idx) => {
    const qty = Number(it.qty || 1);
    const unitPrice = round2(Number(it.rate || 0));
    const totAmt = round2(qty * unitPrice);
    const discPct = Number(it.discount_pct ?? it.discountPct ?? 0);
    const discount = round2((totAmt * discPct) / 100);
    const assAmt = round2(Number(it.taxable_amount ?? it.taxableAmount ?? totAmt - discount));
    const cgstAmt = round2(Number(it.cgst_amount ?? it.cgstAmount ?? 0));
    const sgstAmt = round2(Number(it.sgst_amount ?? it.sgstAmount ?? 0));
    const igstAmt = round2(Number(it.igst_amount ?? it.igstAmount ?? 0));
    const totItemVal = round2(Number(it.line_total ?? it.lineTotal ?? assAmt + cgstAmt + sgstAmt + igstAmt));
    const isService = String(it.line_type || it.item_type || '').toUpperCase() === 'SERVICE';
    const hsnRaw = String(it.hsn_sac || it.hsnSac || '').replace(/\D/g, '');

    return {
      SlNo: String(idx + 1),
      PrdDesc: String(it.item_name || it.itemName || 'Item').slice(0, 300),
      IsServc: isService ? 'Y' : 'N',
      HsnCd: hsnRaw || (isService ? '998314' : '9999'),
      Qty: qty,
      Unit: toNicUqc(it.unit),
      UnitPrice: unitPrice,
      TotAmt: totAmt,
      Discount: discount,
      PreTaxVal: assAmt,
      AssAmt: assAmt,
      GstRt: round2(Number(it.gst_rate ?? it.gstRate ?? 0)),
      IgstAmt: igstAmt,
      CgstAmt: cgstAmt,
      SgstAmt: sgstAmt,
      CesRt: 0,
      CesAmt: 0,
      CesNonAdvlAmt: 0,
      StateCesRt: 0,
      StateCesAmt: 0,
      TotItemVal: totItemVal,
    };
  });

  const assVal = round2(Number(invoice.taxable_total || 0));
  const cgstVal = round2(Number(invoice.cgst_total || 0));
  const sgstVal = round2(Number(invoice.sgst_total || 0));
  const igstVal = round2(Number(invoice.igst_total || 0));
  const rndOffAmt = round2(Number(invoice.round_off || 0));
  const discountVal = round2(Number(invoice.invoice_discount_amount || 0));
  const othChrg = round2(Number(invoice.shipping_cost || 0) + Number(invoice.shipping_tax_amount || 0));
  const totInvVal = round2(Number(invoice.grand_total || 0));

  return stripNulls({
    Version: '1.1',
    TranDtls: {
      TaxSch: 'GST',
      SupTyp: supplyTypeCode(invoice.doc_type, buyerGstin),
      RegRev: 'N',
      // EcmGstin is optional; it is omitted unless supplied through an e-commerce operator (null fails portal validation).
      IgstOnIntra: 'N',
    },
    DocDtls: {
      Typ: docTypeCode(invoice.doc_type),
      No: String(invoice.invoice_number || '').slice(0, 16),
      Dt: fmtDocDate(invoice.invoice_date),
    },
    SellerDtls: {
      Gstin: sellerGstin,
      LglNm: sellerName,
      TrdNm: sellerName,
      Addr1: String(company.address || company.address_line1 || 'Address').slice(0, 100) || 'Address',
      Addr2: company.address_line2 ? String(company.address_line2).slice(0, 100) : '',
      Loc: String(company.city || company.state_name || 'India').slice(0, 50),
      Pin: Number(String(company.pincode || '').replace(/\D/g, '').slice(0, 6)) || 400001,
      Stcd: sellerStcd,
    },
    BuyerDtls: {
      Gstin: buyerGstin,
      LglNm: buyerName,
      TrdNm: buyerName,
      Pos: isExport ? '96' : posCode,
      Addr1: String(invoice.party_address || invoice.shipping_address || 'Address').slice(0, 100) || 'Address',
      Loc: String(invoice.party_city || invoice.place_of_supply_name || 'India').slice(0, 50),
      Pin: Number(String(invoice.party_pincode || '').replace(/\D/g, '').slice(0, 6)) || 400001,
      Stcd: isExport ? '96' : buyerStcd,
    },
    ItemList: itemList,
    ValDtls: {
      AssVal: assVal,
      CgstVal: cgstVal,
      SgstVal: sgstVal,
      IgstVal: igstVal,
      CesVal: 0,
      StCesVal: 0,
      Discount: discountVal,
      OthChrg: othChrg,
      RndOffAmt: rndOffAmt,
      TotInvVal: totInvVal,
    },
  });
}

export function buildBulkEinvoiceIrnJson({ company = {}, entries = [] }) {
  return (entries || []).map(({ invoice, items }) => buildEinvoiceIrnJson({ company, invoice, items }));
}

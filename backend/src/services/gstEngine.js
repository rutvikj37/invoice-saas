export const INDIAN_STATES = [
  { code: '01', name: 'Jammu & Kashmir' },
  { code: '02', name: 'Himachal Pradesh' },
  { code: '03', name: 'Punjab' },
  { code: '04', name: 'Chandigarh' },
  { code: '05', name: 'Uttarakhand' },
  { code: '06', name: 'Haryana' },
  { code: '07', name: 'Delhi' },
  { code: '08', name: 'Rajasthan' },
  { code: '09', name: 'Uttar Pradesh' },
  { code: '10', name: 'Bihar' },
  { code: '11', name: 'Sikkim' },
  { code: '12', name: 'Arunachal Pradesh' },
  { code: '13', name: 'Nagaland' },
  { code: '14', name: 'Manipur' },
  { code: '15', name: 'Mizoram' },
  { code: '16', name: 'Tripura' },
  { code: '17', name: 'Meghalaya' },
  { code: '18', name: 'Assam' },
  { code: '19', name: 'West Bengal' },
  { code: '20', name: 'Jharkhand' },
  { code: '21', name: 'Odisha' },
  { code: '22', name: 'Chhattisgarh' },
  { code: '23', name: 'Madhya Pradesh' },
  { code: '24', name: 'Gujarat' },
  { code: '27', name: 'Maharashtra' },
  { code: '29', name: 'Karnataka' },
  { code: '30', name: 'Goa' },
  { code: '32', name: 'Kerala' },
  { code: '33', name: 'Tamil Nadu' },
  { code: '36', name: 'Telangana' },
  { code: '37', name: 'Andhra Pradesh' },
];

export const GSTIN_REGEX = /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z]{1}[1-9A-Z]{1}Z[0-9A-Z]{1}$/;

export function round2(num) {
  return Math.round((Number(num) + Number.EPSILON) * 100) / 100;
}

export function validateGstin(gstin) {
  if (!gstin) return { valid: true, stateCode: null, stateName: null };
  const clean = String(gstin).trim().toUpperCase();
  if (!GSTIN_REGEX.test(clean)) {
    return { valid: false, error: 'GSTIN must be 15 valid alphanumeric characters (e.g., 27AABCA8912K1Z5).' };
  }
  const stateCode = clean.slice(0, 2);
  const found = INDIAN_STATES.find((s) => s.code === stateCode);
  return {
    valid: true,
    gstin: clean,
    stateCode,
    stateName: found ? found.name : null,
  };
}

export function getStateName(code) {
  return INDIAN_STATES.find((s) => s.code === String(code).padStart(2, '0'))?.name || 'Maharashtra';
}

function splitTax(totalTax, gstRate, isInterState) {
  if (isInterState) {
    return { cgstRate: 0, sgstRate: 0, igstRate: gstRate, cgstAmount: 0, sgstAmount: 0, igstAmount: totalTax };
  }
  const cgstAmount = round2(totalTax / 2);
  return {
    cgstRate: round2(gstRate / 2),
    sgstRate: round2(gstRate / 2),
    igstRate: 0,
    cgstAmount,
    sgstAmount: round2(totalTax - cgstAmount),
    igstAmount: 0,
  };
}

/**
 * Deterministic Indian GST Calculation Engine.
 *
 * - Intra-state (CGST + SGST) vs inter-state (IGST) is decided strictly from
 *   companyStateCode vs placeOfSupplyCode.
 * - Supports Tax Exclusive and Tax Inclusive pricing and per-line discount %.
 * - Invoice-level discount (percent or amount). When `discountBeforeTax` is true the
 *   discount is allocated proportionally across lines and reduces the taxable value;
 *   otherwise it is deducted from the tax-inclusive total.
 * - Shipping cost is taxable at `shippingTaxRate` and is included in taxable totals.
 * - Deposit (advance already received) reduces the amount due, not the invoice value.
 * - `zeroTax` (exports / bills of supply) forces every GST rate to 0.
 *
 * NOTE: frontend/src/utils/gstCalc.js mirrors this logic for the live preview;
 * backend/tests/gstParity.test.js keeps both in sync.
 */
export function calculateInvoiceTotals({
  companyStateCode = '27',
  placeOfSupplyCode = '27',
  priceMode = 'EXCLUSIVE',
  autoRoundOff = true,
  isExport = false,
  zeroTax = false,
  invoiceDiscountType = 'PERCENT',
  invoiceDiscountValue = 0,
  discountBeforeTax = true,
  shippingCost = 0,
  shippingTaxRate = 0,
  depositAmount = 0,
  tdsRate = 0,
  tcsRate = 0,
  items = [],
}) {
  const compCode = String(companyStateCode || '27').padStart(2, '0');
  const posCode = String(placeOfSupplyCode || compCode).padStart(2, '0');
  const isInterState = isExport || compCode !== posCode;
  const supplyType = isInterState ? 'INTER_STATE' : 'INTRA_STATE';
  const noTax = isExport || zeroTax;

  // Pass 1: gross, line discount and pre-invoice-discount taxable value per line.
  const base = items.map((line) => {
    const qty = Number(line.qty || 0);
    const rate = Number(line.rate || 0);
    const discountPct = Number(line.discountPct ?? line.discount_pct ?? 0);
    const gstRate = noTax ? 0 : Number(line.gstRate ?? line.gst_rate ?? 18);
    const gross = round2(qty * rate);
    const discAmt = round2((gross * discountPct) / 100);
    const net = round2(gross - discAmt);
    const taxable = priceMode === 'INCLUSIVE' && gstRate > 0 ? round2((net * 100) / (100 + gstRate)) : net;
    return { line, qty, rate, discountPct, gstRate, gross, discAmt, net, taxable };
  });

  const baseTaxable = round2(base.reduce((s, b) => s + b.taxable, 0));
  const discValue = Math.max(0, Number(invoiceDiscountValue || 0));

  // Pass 2: allocate an invoice-level discount that applies before tax.
  let invoiceDiscountAmount = 0;
  if (discValue > 0 && discountBeforeTax && baseTaxable > 0) {
    invoiceDiscountAmount = invoiceDiscountType === 'AMOUNT'
      ? round2(Math.min(discValue, baseTaxable))
      : round2((baseTaxable * Math.min(discValue, 100)) / 100);
    let remaining = invoiceDiscountAmount;
    const lastIdx = base.reduce((acc, b, i) => (b.taxable > 0 ? i : acc), -1);
    base.forEach((b, i) => {
      if (b.taxable <= 0) return;
      const share = i === lastIdx ? remaining : round2((invoiceDiscountAmount * b.taxable) / baseTaxable);
      const applied = Math.min(share, b.taxable);
      b.taxable = round2(b.taxable - applied);
      remaining = round2(remaining - applied);
    });
  }

  let subtotal = 0;
  let discountTotal = 0;
  let taxableTotal = 0;
  let cgstTotal = 0;
  let sgstTotal = 0;
  let igstTotal = 0;

  const computedItems = base.map((b, idx) => {
    const totalTax = round2((b.taxable * b.gstRate) / 100);
    const t = splitTax(totalTax, b.gstRate, isInterState);
    const lineTotal = round2(b.taxable + t.cgstAmount + t.sgstAmount + t.igstAmount);

    subtotal = round2(subtotal + b.gross);
    discountTotal = round2(discountTotal + b.discAmt);
    taxableTotal = round2(taxableTotal + b.taxable);
    cgstTotal = round2(cgstTotal + t.cgstAmount);
    sgstTotal = round2(sgstTotal + t.sgstAmount);
    igstTotal = round2(igstTotal + t.igstAmount);

    const l = b.line;
    return {
      itemId: l.itemId || l.item_id || null,
      itemName: l.itemName || l.item_name || 'Item',
      hsnSac: l.hsnSac || l.hsn_sac || '',
      lineType: (l.lineType || l.line_type || 'PRODUCT') === 'SERVICE' ? 'SERVICE' : 'PRODUCT',
      description: l.description || '',
      mrp: l.mrp === '' || l.mrp === undefined || l.mrp === null ? null : Number(l.mrp),
      sortOrder: idx,
      qty: b.qty,
      unit: l.unit || 'Nos',
      rate: b.rate,
      discountPct: b.discountPct,
      gstRate: b.gstRate,
      taxableAmount: b.taxable,
      ...t,
      lineTotal,
    };
  });

  // Shipping charges (taxable supply).
  const ship = round2(Math.max(0, Number(shippingCost || 0)));
  const shipRate = noTax ? 0 : Math.max(0, Number(shippingTaxRate || 0));
  const shippingTaxAmount = round2((ship * shipRate) / 100);
  if (ship > 0) {
    const st = splitTax(shippingTaxAmount, shipRate, isInterState);
    taxableTotal = round2(taxableTotal + ship);
    cgstTotal = round2(cgstTotal + st.cgstAmount);
    sgstTotal = round2(sgstTotal + st.sgstAmount);
    igstTotal = round2(igstTotal + st.igstAmount);
  }

  let rawGrand = round2(taxableTotal + cgstTotal + sgstTotal + igstTotal);

  // Invoice-level discount after tax.
  if (discValue > 0 && !discountBeforeTax && rawGrand > 0) {
    invoiceDiscountAmount = invoiceDiscountType === 'AMOUNT'
      ? round2(Math.min(discValue, rawGrand))
      : round2((rawGrand * Math.min(discValue, 100)) / 100);
    rawGrand = round2(rawGrand - invoiceDiscountAmount);
  }

  const roundedGrand = autoRoundOff ? Math.round(rawGrand) : rawGrand;
  const roundOff = round2(roundedGrand - rawGrand);
  const safeTdsRate = round2(Math.min(30, Math.max(0, Number(tdsRate || 0))));
  const tdsAmount = safeTdsRate > 0 ? round2((taxableTotal * safeTdsRate) / 100) : 0;
  const safeTcsRate = round2(Math.min(10, Math.max(0, Number(tcsRate || 0))));
  const tcsAmount = safeTcsRate > 0 ? round2((roundedGrand * safeTcsRate) / 100) : 0;
  const netPayable = round2(Math.max(0, roundedGrand + tcsAmount - tdsAmount));
  const deposit = round2(Math.min(Math.max(0, Number(depositAmount || 0)), netPayable));

  return {
    supplyType,
    subtotal,
    discountTotal,
    invoiceDiscountAmount,
    shippingCost: ship,
    shippingTaxRate: shipRate,
    shippingTaxAmount,
    taxableTotal,
    cgstTotal,
    sgstTotal,
    igstTotal,
    roundOff,
    grandTotal: roundedGrand,
    tdsRate: safeTdsRate,
    tdsAmount,
    tcsRate: safeTcsRate,
    tcsAmount,
    netPayable,
    depositAmount: deposit,
    amountDue: round2(netPayable - deposit),
    items: computedItems,
  };
}

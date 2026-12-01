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

/**
 * Deterministic Indian GST Calculation Engine.
 * Determines intra-state (CGST + SGST) vs inter-state (IGST) strictly from
 * companyStateCode vs placeOfSupplyCode, supporting Tax Exclusive and Tax Inclusive pricing.
 */
export function calculateInvoiceTotals({
  companyStateCode = '27',
  placeOfSupplyCode = '27',
  priceMode = 'EXCLUSIVE',
  autoRoundOff = true,
  isExport = false,
  items = [],
}) {
  const compCode = String(companyStateCode || '27').padStart(2, '0');
  const posCode = String(placeOfSupplyCode || compCode).padStart(2, '0');
  const isInterState = isExport || compCode !== posCode;
  const supplyType = isInterState ? 'INTER_STATE' : 'INTRA_STATE';

  let subtotal = 0;
  let discountTotal = 0;
  let taxableTotal = 0;
  let cgstTotal = 0;
  let sgstTotal = 0;
  let igstTotal = 0;

  const computedItems = items.map((line) => {
    const qty = Number(line.qty || 0);
    const rate = Number(line.rate || 0);
    const discountPct = Number(line.discountPct || line.discount_pct || 0);
    const gstRate = isExport ? 0 : Number(line.gstRate ?? line.gst_rate ?? 18);

    const gross = round2(qty * rate);
    const discAmt = round2((gross * discountPct) / 100);
    const netAmount = round2(gross - discAmt);

    let taxableAmount = netAmount;
    let totalTax = 0;

    if (priceMode === 'INCLUSIVE' && gstRate > 0) {
      taxableAmount = round2((netAmount * 100) / (100 + gstRate));
      totalTax = round2(netAmount - taxableAmount);
    } else {
      taxableAmount = netAmount;
      totalTax = round2((taxableAmount * gstRate) / 100);
    }

    let cgstRate = 0;
    let sgstRate = 0;
    let igstRate = 0;
    let cgstAmount = 0;
    let sgstAmount = 0;
    let igstAmount = 0;

    if (isInterState) {
      igstRate = gstRate;
      igstAmount = totalTax;
    } else {
      cgstRate = round2(gstRate / 2);
      sgstRate = round2(gstRate / 2);
      cgstAmount = round2(totalTax / 2);
      sgstAmount = round2(totalTax - cgstAmount);
    }

    const lineTotal = round2(taxableAmount + cgstAmount + sgstAmount + igstAmount);

    subtotal = round2(subtotal + gross);
    discountTotal = round2(discountTotal + discAmt);
    taxableTotal = round2(taxableTotal + taxableAmount);
    cgstTotal = round2(cgstTotal + cgstAmount);
    sgstTotal = round2(sgstTotal + sgstAmount);
    igstTotal = round2(igstTotal + igstAmount);

    return {
      itemId: line.itemId || line.item_id || null,
      itemName: line.itemName || line.item_name || 'Item',
      hsnSac: line.hsnSac || line.hsn_sac || '',
      qty,
      unit: line.unit || 'Nos',
      rate,
      discountPct,
      gstRate,
      taxableAmount,
      cgstRate,
      cgstAmount,
      sgstRate,
      sgstAmount,
      igstRate,
      igstAmount,
      lineTotal,
    };
  });

  const rawGrand = round2(taxableTotal + cgstTotal + sgstTotal + igstTotal);
  const roundedGrand = autoRoundOff ? Math.round(rawGrand) : rawGrand;
  const roundOff = round2(roundedGrand - rawGrand);

  return {
    supplyType,
    subtotal,
    discountTotal,
    taxableTotal,
    cgstTotal,
    sgstTotal,
    igstTotal,
    roundOff,
    grandTotal: roundedGrand,
    items: computedItems,
  };
}

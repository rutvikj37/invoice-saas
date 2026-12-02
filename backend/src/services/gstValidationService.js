import { getStateName, GSTIN_REGEX, INDIAN_STATES, round2 } from './gstEngine.js';

const GSTIN_CHARS = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ';

export function verifyGstinChecksum(gstin) {
  if (!gstin || gstin.length !== 15) return false;
  let factor = 1;
  let total = 0;
  const mod = GSTIN_CHARS.length;
  for (let i = 0; i < 14; i += 1) {
    const idx = GSTIN_CHARS.indexOf(gstin[i]);
    if (idx < 0) return false;
    let prod = idx * factor;
    factor = factor === 1 ? 2 : 1;
    prod = Math.floor(prod / mod) + (prod % mod);
    total += prod;
  }
  const checkIdx = (mod - (total % mod)) % mod;
  return gstin[14] === GSTIN_CHARS[checkIdx];
}

export function validateGstinDetailed(gstin) {
  if (!gstin || !String(gstin).trim()) {
    return { valid: null, stateCode: null, stateName: null, note: null };
  }
  const clean = String(gstin).trim().toUpperCase();
  if (!GSTIN_REGEX.test(clean)) {
    return {
      valid: false,
      stateCode: null,
      stateName: null,
      note: `GSTIN '${clean}' does not match 15-character structure.`,
    };
  }
  const stateCode = clean.slice(0, 2);
  const found = INDIAN_STATES.find((s) => s.code === stateCode);
  if (!found) {
    return {
      valid: false,
      stateCode,
      stateName: null,
      note: `GSTIN state code '${stateCode}' is not a valid Indian state/UT code.`,
    };
  }
  if (!verifyGstinChecksum(clean)) {
    return {
      valid: true,
      stateCode,
      stateName: found.name,
      note: `GSTIN '${clean}' matches ${found.name} format (${stateCode}) but failed strict checksum verification.`,
    };
  }
  return { valid: true, stateCode, stateName: found.name, note: null };
}

export function validateExtractedPurchaseInvoice(extracted, companyStateCode = '27') {
  const issues = [];
  const vendorRes = validateGstinDetailed(extracted.vendorGstin);
  if (vendorRes.valid === false) {
    issues.push({ severity: 'ERROR', field: 'vendor_gstin', message: vendorRes.note });
  } else if (vendorRes.note) {
    issues.push({ severity: 'WARNING', field: 'vendor_gstin', message: vendorRes.note });
  }

  const buyerRes = validateGstinDetailed(extracted.buyerGstin);
  if (buyerRes.valid === false) {
    issues.push({ severity: 'WARNING', field: 'buyer_gstin', message: buyerRes.note });
  }

  const isGstInvoice = Boolean(
    extracted.vendorGstin ||
      Number(extracted.cgstTotal || 0) > 0 ||
      Number(extracted.sgstTotal || 0) > 0 ||
      Number(extracted.igstTotal || 0) > 0
  );

  const compState = String(companyStateCode || '').padStart(2, '0');
  const vendorState = String(vendorRes.stateCode || extracted.vendorStateCode || '').padStart(2, '0');
  const posCode = String(extracted.placeOfSupplyCode || compState || vendorState || '').padStart(2, '0');

  let supplyType = 'UNKNOWN';
  if (!isGstInvoice) {
    supplyType = 'NON_GST';
  } else if (Number(extracted.igstTotal || 0) > 0 && Number(extracted.cgstTotal || 0) === 0 && Number(extracted.sgstTotal || 0) === 0) {
    supplyType = 'INTER_STATE';
  } else if ((Number(extracted.cgstTotal || 0) > 0 || Number(extracted.sgstTotal || 0) > 0) && Number(extracted.igstTotal || 0) === 0) {
    supplyType = 'INTRA_STATE';
  } else if (vendorState && (posCode || compState)) {
    supplyType = vendorState === (posCode || compState) ? 'INTRA_STATE' : 'INTER_STATE';
  }

  let taxableExpected = 0;
  let cgstExpected = 0;
  let sgstExpected = 0;
  let igstExpected = 0;

  for (const item of extracted.items || []) {
    const qty = Number(item.qty || 0);
    const rate = Number(item.rate || 0);
    const discPct = Number(item.discountPct || 0);
    const lineTaxable = round2(
      Number(item.taxableAmount || 0) > 0 ? Number(item.taxableAmount) : qty * rate * (1 - discPct / 100)
    );
    taxableExpected = round2(taxableExpected + lineTaxable);

    const gstRate = Number(item.gstRate ?? 0);
    if (!isGstInvoice || gstRate === 0) continue;

    if (supplyType === 'INTER_STATE') {
      const igst = round2(Number(item.igstAmount || 0) > 0 ? Number(item.igstAmount) : (lineTaxable * gstRate) / 100);
      igstExpected = round2(igstExpected + igst);
    } else {
      const half = round2((lineTaxable * gstRate) / 100 / 2);
      const cgst = round2(Number(item.cgstAmount || 0) > 0 ? Number(item.cgstAmount) : half);
      const sgst = round2(Number(item.sgstAmount || 0) > 0 ? Number(item.sgstAmount) : half);
      cgstExpected = round2(cgstExpected + cgst);
      sgstExpected = round2(sgstExpected + sgst);
    }
  }

  const hdrTaxable = Number(extracted.taxableTotal || 0);
  const hdrCgst = Number(extracted.cgstTotal || 0);
  const hdrSgst = Number(extracted.sgstTotal || 0);
  const hdrIgst = Number(extracted.igstTotal || 0);
  const hdrDiscount = Math.abs(Number(extracted.discountTotal || 0));
  const hdrRoundOff = Number(extracted.roundOff || 0);
  const hdrGrand = Number(extracted.grandTotal || 0);

  if ((hdrCgst > 0 || hdrSgst > 0) && hdrIgst > 0) {
    issues.push({
      severity: 'ERROR',
      field: 'tax_totals',
      message: 'Invoice mixes CGST/SGST and IGST, which is invalid under single-supply GST rules.',
    });
  }
  if (hdrCgst > 0 && Math.abs(hdrCgst - hdrSgst) > 1.0) {
    issues.push({
      severity: 'WARNING',
      field: 'cgst_sgst',
      message: `CGST (${hdrCgst.toFixed(2)}) and SGST (${hdrSgst.toFixed(2)}) differ unexpectedly.`,
    });
  }
  if (hdrTaxable > 0 && taxableExpected > 0 && Math.abs(hdrTaxable - taxableExpected) > 2.0) {
    issues.push({
      severity: 'WARNING',
      field: 'taxable_total',
      message: `Sum of line taxable amounts (${taxableExpected.toFixed(2)}) differs from invoice taxable total (${hdrTaxable.toFixed(2)}).`,
    });
  }

  const baseTaxable = hdrTaxable > 0 ? hdrTaxable : taxableExpected;
  const useCgst = hdrCgst > 0 ? hdrCgst : cgstExpected;
  const useSgst = hdrSgst > 0 ? hdrSgst : sgstExpected;
  const useIgst = hdrIgst > 0 ? hdrIgst : igstExpected;
  const grandTotalExpected = round2(baseTaxable + useCgst + useSgst + useIgst - hdrDiscount + hdrRoundOff);

  let discrepancyAmount = 0;
  let mathVerified = false;
  const hasError = () => issues.some((i) => i.severity === 'ERROR');

  if (hdrGrand > 0) {
    discrepancyAmount = round2(Math.abs(hdrGrand - grandTotalExpected));
    mathVerified = discrepancyAmount <= 2.0 && !hasError();
    if (discrepancyAmount > 2.0) {
      const formulaLabel = hdrDiscount > 0 ? 'Taxable + GST - Discount' : 'Taxable + GST';
      issues.push({
        severity: 'WARNING',
        field: 'grand_total',
        message: `${formulaLabel} (${grandTotalExpected.toFixed(2)}) differs from extracted Grand Total (${hdrGrand.toFixed(2)}) by ₹${discrepancyAmount.toFixed(2)}.`,
      });
    }
  } else if (grandTotalExpected > 0) {
    mathVerified = !hasError();
  }

  if (!extracted.invoiceNumber) {
    issues.push({ severity: 'ERROR', field: 'invoice_number', message: 'Supplier invoice number was not confidently detected.' });
  }
  if (!extracted.vendorName) {
    issues.push({ severity: 'WARNING', field: 'vendor_name', message: 'Vendor legal/trade name needs confirmation.' });
  }
  if (!extracted.items?.length) {
    issues.push({ severity: 'WARNING', field: 'items', message: 'No line items extracted; review or add items manually.' });
  }

  return {
    is_gst_invoice: isGstInvoice,
    vendor_gstin_valid: vendorRes.valid,
    vendor_gstin_state_code: vendorRes.stateCode,
    vendor_gstin_state_name: vendorRes.stateName || (posCode ? getStateName(posCode) : null),
    buyer_gstin_valid: buyerRes.valid,
    supply_type: supplyType,
    math_verified: mathVerified,
    taxable_expected: taxableExpected,
    cgst_expected: cgstExpected,
    sgst_expected: sgstExpected,
    igst_expected: igstExpected,
    grand_total_expected: grandTotalExpected,
    grand_total_extracted: hdrGrand || null,
    discrepancy_amount: discrepancyAmount,
    issues,
  };
}

export function computeExtractionConfidence(extracted, gstValidation) {
  const reasons = [];
  const vendorNameScore = String(extracted.vendorName || '').trim().length >= 3 ? 0.94 : 0.25;
  if (vendorNameScore < 0.5) reasons.push('Vendor name missing or too short');

  let gstinScore = 0.7;
  if (gstValidation.vendor_gstin_valid === true) gstinScore = 0.97;
  else if (gstValidation.vendor_gstin_valid === false) {
    gstinScore = 0.2;
    reasons.push('Vendor GSTIN format failed validation');
  } else if (gstValidation.is_gst_invoice) {
    gstinScore = 0.35;
    reasons.push('Vendor GSTIN missing on GST invoice');
  }

  const invoiceNumberScore = extracted.invoiceNumber ? 0.95 : 0.15;
  if (!extracted.invoiceNumber) reasons.push('Invoice number missing');

  const invoiceDateScore = extracted.invoiceDate ? 0.92 : 0.3;
  if (!extracted.invoiceDate) reasons.push('Invoice date not detected');

  const itemsScore = extracted.items?.length ? 0.91 : 0.2;
  if (!extracted.items?.length) reasons.push('No structured line items extracted');

  const totalsScore = gstValidation.math_verified ? 0.96 : Number(extracted.grandTotal || 0) > 0 ? 0.65 : 0.2;
  if (!gstValidation.math_verified) reasons.push('Invoice totals require human verification');

  const overall = round2(
    vendorNameScore * 0.18 +
      gstinScore * 0.18 +
      invoiceNumberScore * 0.2 +
      invoiceDateScore * 0.1 +
      itemsScore * 0.19 +
      totalsScore * 0.15
  );

  return {
    overall,
    vendor_name: vendorNameScore,
    vendor_gstin: gstinScore,
    invoice_number: invoiceNumberScore,
    invoice_date: invoiceDateScore,
    line_items: itemsScore,
    totals: totalsScore,
    review_recommended: true,
    reasons,
  };
}

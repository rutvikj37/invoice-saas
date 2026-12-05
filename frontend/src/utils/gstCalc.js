/**
 * Live GST preview — mirrors backend/src/services/gstEngine.js#calculateInvoiceTotals.
 * backend/tests/gstParity.test.js imports this file and asserts identical results,
 * so keep the two implementations in lock-step.
 */
function round2(n) {
  return Math.round((Number(n) + Number.EPSILON) * 100) / 100;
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

export function computeGstPreview({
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
  const noTax = isExport || zeroTax;

  const base = items.map((line) => {
    const qty = Number(line.qty || 0);
    const rate = Number(line.rate || 0);
    const discountPct = Number(line.discountPct ?? line.discount_pct ?? 0);
    const gstRate = noTax ? 0 : Number(line.gstRate ?? line.gst_rate ?? 18);
    const gross = round2(qty * rate);
    const discAmt = round2((gross * discountPct) / 100);
    const net = round2(gross - discAmt);
    const taxable = priceMode === 'INCLUSIVE' && gstRate > 0 ? round2((net * 100) / (100 + gstRate)) : net;
    return { line, gstRate, gross, discAmt, taxable };
  });

  const baseTaxable = round2(base.reduce((s, b) => s + b.taxable, 0));
  const discValue = Math.max(0, Number(invoiceDiscountValue || 0));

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

  const lines = base.map((b) => {
    const totalTax = round2((b.taxable * b.gstRate) / 100);
    const t = splitTax(totalTax, b.gstRate, isInterState);
    const lineTotal = round2(b.taxable + t.cgstAmount + t.sgstAmount + t.igstAmount);

    subtotal = round2(subtotal + b.gross);
    discountTotal = round2(discountTotal + b.discAmt);
    taxableTotal = round2(taxableTotal + b.taxable);
    cgstTotal = round2(cgstTotal + t.cgstAmount);
    sgstTotal = round2(sgstTotal + t.sgstAmount);
    igstTotal = round2(igstTotal + t.igstAmount);

    return {
      ...b.line,
      gstRate: b.gstRate,
      taxableAmount: b.taxable,
      ...t,
      lineTotal,
    };
  });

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

  if (discValue > 0 && !discountBeforeTax && rawGrand > 0) {
    invoiceDiscountAmount = invoiceDiscountType === 'AMOUNT'
      ? round2(Math.min(discValue, rawGrand))
      : round2((rawGrand * Math.min(discValue, 100)) / 100);
    rawGrand = round2(rawGrand - invoiceDiscountAmount);
  }

  const grandTotal = autoRoundOff ? Math.round(rawGrand) : rawGrand;
  const roundOff = round2(grandTotal - rawGrand);
  const safeTdsRate = round2(Math.min(30, Math.max(0, Number(tdsRate || 0))));
  const tdsAmount = safeTdsRate > 0 ? round2((taxableTotal * safeTdsRate) / 100) : 0;
  const safeTcsRate = round2(Math.min(10, Math.max(0, Number(tcsRate || 0))));
  const tcsAmount = safeTcsRate > 0 ? round2((grandTotal * safeTcsRate) / 100) : 0;
  const netPayable = round2(Math.max(0, grandTotal + tcsAmount - tdsAmount));
  const deposit = round2(Math.min(Math.max(0, Number(depositAmount || 0)), netPayable));

  return {
    supplyType: isInterState ? 'INTER_STATE' : 'INTRA_STATE',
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
    grandTotal,
    tdsRate: safeTdsRate,
    tdsAmount,
    tcsRate: safeTcsRate,
    tcsAmount,
    netPayable,
    depositAmount: deposit,
    amountDue: round2(netPayable - deposit),
    lines,
  };
}

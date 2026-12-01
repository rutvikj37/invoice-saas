function round2(n) {
  return Math.round((Number(n) + Number.EPSILON) * 100) / 100;
}

export function computeGstPreview({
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

  let subtotal = 0;
  let discountTotal = 0;
  let taxableTotal = 0;
  let cgstTotal = 0;
  let sgstTotal = 0;
  let igstTotal = 0;

  const lines = items.map((line) => {
    const qty = Number(line.qty || 0);
    const rate = Number(line.rate || 0);
    const discountPct = Number(line.discountPct || 0);
    const gstRate = isExport ? 0 : Number(line.gstRate ?? 18);

    const gross = round2(qty * rate);
    const discAmt = round2((gross * discountPct) / 100);
    const net = round2(gross - discAmt);

    let taxableAmount = net;
    let tax = 0;
    if (priceMode === 'INCLUSIVE' && gstRate > 0) {
      taxableAmount = round2((net * 100) / (100 + gstRate));
      tax = round2(net - taxableAmount);
    } else {
      tax = round2((taxableAmount * gstRate) / 100);
    }

    let cgstAmount = 0;
    let sgstAmount = 0;
    let igstAmount = 0;
    if (isInterState) {
      igstAmount = tax;
    } else {
      cgstAmount = round2(tax / 2);
      sgstAmount = round2(tax - cgstAmount);
    }

    const lineTotal = round2(taxableAmount + cgstAmount + sgstAmount + igstAmount);

    subtotal = round2(subtotal + gross);
    discountTotal = round2(discountTotal + discAmt);
    taxableTotal = round2(taxableTotal + taxableAmount);
    cgstTotal = round2(cgstTotal + cgstAmount);
    sgstTotal = round2(sgstTotal + sgstAmount);
    igstTotal = round2(igstTotal + igstAmount);

    return {
      ...line,
      taxableAmount,
      cgstAmount,
      sgstAmount,
      igstAmount,
      lineTotal,
    };
  });

  const rawGrand = round2(taxableTotal + cgstTotal + sgstTotal + igstTotal);
  const grandTotal = autoRoundOff ? Math.round(rawGrand) : rawGrand;
  const roundOff = round2(grandTotal - rawGrand);

  return {
    supplyType: isInterState ? 'INTER_STATE' : 'INTRA_STATE',
    subtotal,
    discountTotal,
    taxableTotal,
    cgstTotal,
    sgstTotal,
    igstTotal,
    roundOff,
    grandTotal,
    lines,
  };
}

import { calculateInvoiceTotals, round2, validateGstin } from '../gstEngine.js';

/**
 * Turns a parsed Tally dataset into a migration plan for one company:
 * parties, items, sales documents, purchase bills and payments — with the
 * GST totals recomputed by our engine and reconciled against Tally's totals.
 * Pure: no database access, so the same plan powers the preview and the import.
 */

const STATES = [
  ['01', 'Jammu and Kashmir'], ['02', 'Himachal Pradesh'], ['03', 'Punjab'], ['04', 'Chandigarh'], ['05', 'Uttarakhand'],
  ['06', 'Haryana'], ['07', 'Delhi'], ['08', 'Rajasthan'], ['09', 'Uttar Pradesh'], ['10', 'Bihar'], ['11', 'Sikkim'],
  ['12', 'Arunachal Pradesh'], ['13', 'Nagaland'], ['14', 'Manipur'], ['15', 'Mizoram'], ['16', 'Tripura'], ['17', 'Meghalaya'],
  ['18', 'Assam'], ['19', 'West Bengal'], ['20', 'Jharkhand'], ['21', 'Odisha'], ['22', 'Chhattisgarh'], ['23', 'Madhya Pradesh'],
  ['24', 'Gujarat'], ['26', 'Dadra and Nagar Haveli and Daman and Diu'], ['25', 'Daman and Diu'], ['27', 'Maharashtra'],
  ['29', 'Karnataka'], ['30', 'Goa'], ['31', 'Lakshadweep'], ['32', 'Kerala'], ['33', 'Tamil Nadu'], ['34', 'Puducherry'],
  ['35', 'Andaman and Nicobar Islands'], ['36', 'Telangana'], ['37', 'Andhra Pradesh'], ['38', 'Ladakh'], ['97', 'Other Territory'],
];
const norm = (s) => String(s || '').toLowerCase().replace(/&/g, 'and').replace(/[^a-z]/g, '');
const STATE_BY_NAME = new Map(STATES.map(([code, name]) => [norm(name), code]));
STATE_BY_NAME.set(norm('Orissa'), '21');
STATE_BY_NAME.set(norm('Pondicherry'), '34');
STATE_BY_NAME.set(norm('Dadra and Nagar Haveli'), '26');
STATE_BY_NAME.set(norm('New Delhi'), '07');

export function stateCodeFromName(name) {
  return STATE_BY_NAME.get(norm(name)) || null;
}

const GST_SLABS = [0, 0.1, 0.25, 1, 1.5, 3, 5, 6, 7.5, 12, 18, 28, 40];
export function snapGstRate(r) {
  if (!Number.isFinite(r) || r <= 0.05) return 0;
  return GST_SLABS.reduce((best, s) => (Math.abs(s - r) < Math.abs(best - r) ? s : best), 0);
}

const BASE_TYPES = ['Sales', 'Purchase', 'Credit Note', 'Debit Note', 'Receipt', 'Payment', 'Journal', 'Contra'];

export function createClassifier(dataset) {
  const groupParent = new Map(dataset.groups.map((g) => [g.name.toLowerCase(), g.parent]));
  const ledgerByName = new Map(dataset.ledgers.map((l) => [l.name.toLowerCase(), l]));
  const vtParent = new Map(dataset.voucherTypes.map((v) => [v.name.toLowerCase(), v.parent]));

  const ancestry = (groupName) => {
    const seen = [];
    let g = String(groupName || '');
    for (let i = 0; g && i < 20; i++) {
      seen.push(g.toLowerCase());
      g = groupParent.get(g.toLowerCase()) || '';
    }
    return seen;
  };

  const ledgerKind = (name) => {
    const ledger = ledgerByName.get(String(name || '').toLowerCase());
    const chain = ledger ? ancestry(ledger.parent) : [];
    const has = (g) => chain.includes(g);
    if (has('sundry debtors')) return 'DEBTOR';
    if (has('sundry creditors')) return 'CREDITOR';
    if (has('duties & taxes') || has('duties and taxes') || (ledger && /gst/i.test(ledger.taxType))) return 'TAX';
    if (has('bank accounts') || has('bank od a/c') || has('bank occ a/c')) return 'BANK';
    if (has('cash-in-hand') || has('cash in hand')) return 'CASH';
    if (has('sales accounts')) return 'SALES';
    if (has('purchase accounts')) return 'PURCHASE';
    const n = String(name || '').toLowerCase();
    if (/\b(cgst|sgst|utgst|igst|cess)\b|output gst|input gst|gst (payable|input|output)/.test(n)) return 'TAX';
    if (/round/.test(n)) return 'ROUND';
    if (/^cash\b|cash in hand|cash-in-hand/.test(n)) return 'CASH';
    if (/\bbank\b|\bhdfc|\bicici|\bsbi\b|\baxis|\bkotak|\byes bank|\bidfc|\bpnb\b/.test(n)) return 'BANK';
    if (chain.length === 0 && ledger === undefined) return 'UNKNOWN';
    return 'OTHER';
  };

  const taxHead = (name) => {
    const ledger = ledgerByName.get(String(name || '').toLowerCase());
    const head = `${ledger?.gstDutyHead || ''} ${name || ''}`.toLowerCase();
    if (/integrated|igst/.test(head)) return 'IGST';
    if (/cess/.test(head)) return 'CESS';
    if (/central|cgst/.test(head)) return 'CGST';
    if (/state|sgst|utgst|union/.test(head)) return 'SGST';
    return 'OTHER_TAX';
  };

  const baseType = (typeName) => {
    let t = String(typeName || '');
    for (let i = 0; t && i < 10; i++) {
      const hit = BASE_TYPES.find((b) => b.toLowerCase() === t.toLowerCase());
      if (hit) return hit;
      const parent = vtParent.get(t.toLowerCase());
      if (!parent || parent.toLowerCase() === t.toLowerCase()) break;
      t = parent;
    }
    const n = String(typeName || '').toLowerCase();
    if (/credit\s*note|sales\s*return/.test(n)) return 'Credit Note';
    if (/debit\s*note|purchase\s*return/.test(n)) return 'Debit Note';
    if (/receipt/.test(n) && !/note/.test(n)) return 'Receipt';
    if (/payment/.test(n)) return 'Payment';
    if (/purchase/.test(n) && !/order/.test(n)) return 'Purchase';
    if (/sale|invoice|tax inv/.test(n) && !/order|challan|delivery/.test(n)) return 'Sales';
    if (/journal/.test(n)) return 'Journal';
    if (/contra/.test(n)) return 'Contra';
    return String(typeName || 'Unknown');
  };

  return { ledgerKind, taxHead, baseType, ledgerByName };
}

function voucherRef(v) {
  return v.guid ? `TALLY:${v.guid}` : `TALLY:${v.voucherType}:${v.voucherNumber}:${v.date}`;
}

function partyStateCode(ledger, gstin, fallback) {
  if (gstin) {
    const g = validateGstin(gstin);
    if (g.valid && g.stateCode) return g.stateCode;
  }
  return stateCodeFromName(ledger?.stateName) || fallback;
}

/**
 * Builds the migration plan.
 * options: { from, to, include: { masters, sales, purchases, notes, payments }, stockMode: 'OPENING'|'CLOSING'|'NONE' }
 */
export function buildMigrationPlan(dataset, company, options = {}) {
  const include = { masters: true, sales: true, purchases: true, notes: true, payments: true, ...(options.include || {}) };
  const stockMode = ['OPENING', 'CLOSING', 'NONE'].includes(options.stockMode) ? options.stockMode : 'OPENING';
  const companyState = String(company.state_code || '27').padStart(2, '0');
  const cls = createClassifier(dataset);
  const warnings = [];
  const warn = (ref, message, level = 'warning') => warnings.push({ ref, message, level });
  const skipped = {};
  const skip = (reason) => {
    skipped[reason] = (skipped[reason] || 0) + 1;
  };
  const inRange = (d) => (!options.from || d >= options.from) && (!options.to || d <= options.to);

  // ---------------- Parties
  const parties = new Map(); // lower(name) -> party
  const addParty = (name, type, ledger = null, gstinHint = '') => {
    const key = String(name || '').trim().toLowerCase();
    if (!key) return null;
    const existing = parties.get(key);
    if (existing) {
      if (existing.type !== type && existing.type !== 'BOTH') existing.type = 'BOTH';
      return existing;
    }
    let gstin = (ledger?.gstin || gstinHint || '').trim().toUpperCase();
    if (gstin && !validateGstin(gstin).valid) {
      warn(name, `GSTIN "${gstin}" is not valid — party imported as unregistered.`);
      gstin = '';
    }
    const stateCode = partyStateCode(ledger, gstin, companyState);
    // Tally: negative opening = Debit. Ours: positive = they owe us (debit).
    const opening = ledger ? round2(-ledger.openingBalance) : 0;
    const p = {
      ref: ledger?.guid ? `TALLY:${ledger.guid}` : `TALLY:LEDGER:${key}`,
      name: String(name).trim(),
      type,
      gstin,
      stateCode,
      email: ledger?.email || '',
      phone: ledger?.phone || '',
      address: [ledger?.address, ledger?.pincode].filter(Boolean).join(' - '),
      openingBalance: opening,
    };
    parties.set(key, p);
    return p;
  };

  if (include.masters) {
    for (const l of dataset.ledgers) {
      const kind = cls.ledgerKind(l.name);
      if (kind === 'DEBTOR') addParty(l.name, 'CUSTOMER', l);
      else if (kind === 'CREDITOR') addParty(l.name, 'VENDOR', l);
    }
  }

  // ---------------- Items
  const items = new Map();
  for (const s of dataset.stockItems) {
    const key = s.name.toLowerCase();
    if (!key || items.has(key)) continue;
    items.set(key, {
      ref: s.guid ? `TALLY:${s.guid}` : `TALLY:ITEM:${key}`,
      name: s.name,
      unit: s.unit || 'Nos',
      hsn: s.hsn,
      gstRate: s.gstRate,
      description: s.description,
      category: s.parent && !/^primary$/i.test(s.parent) ? s.parent : null,
      openingQty: s.openingQty,
      openingRate: s.openingRate || (s.openingQty ? round2(s.openingValue / s.openingQty) : 0),
      salePrice: 0,
      purchasePrice: s.openingRate || 0,
      stockQty: stockMode === 'NONE' ? 0 : s.openingQty,
      fromMasters: true,
    });
  }
  const itemFor = (name, unit, hsn) => {
    const key = String(name || '').trim().toLowerCase();
    if (!key) return null;
    if (!items.has(key)) {
      items.set(key, { ref: `TALLY:ITEM:${key}`, name: String(name).trim(), unit: unit || 'Nos', hsn: hsn || '', gstRate: null, description: '', category: null, openingQty: 0, openingRate: 0, salePrice: 0, purchasePrice: 0, stockQty: 0, fromMasters: false });
    }
    return items.get(key);
  };

  // ---------------- Vouchers
  const sales = [];
  const purchases = [];
  const purchaseReturns = [];
  const payments = [];
  const counts = {};
  let minDate = '';
  let maxDate = '';

  for (const v of dataset.vouchers) {
    const base = cls.baseType(v.voucherType);
    const ref = `${v.voucherType} ${v.voucherNumber || '(no number)'} · ${v.date}`;
    if (v.isCancelled) { skip('Cancelled vouchers'); continue; }
    if (v.isOptional) { skip('Optional (memo) vouchers'); continue; }
    if (v.isDeleted) { skip('Deleted vouchers'); continue; }
    if (!v.date) { skip('Vouchers without a date'); continue; }
    if (!inRange(v.date)) { skip('Outside the selected date range'); continue; }

    const isDoc = ['Sales', 'Purchase', 'Credit Note', 'Debit Note'].includes(base);
    const isPay = ['Receipt', 'Payment'].includes(base);
    if (!isDoc && !isPay) { skip(`${base} vouchers (not needed for invoicing)`); continue; }
    if ((base === 'Sales' && !include.sales) || (base === 'Purchase' && !include.purchases) || (['Credit Note', 'Debit Note'].includes(base) && !include.notes) || (isPay && !include.payments)) {
      skip(`${base} vouchers (not selected)`);
      continue;
    }

    // Identify the party ledger entry.
    const entries = v.ledgerEntries.map((e) => ({ ...e, kind: cls.ledgerKind(e.ledgerName) }));
    let partyEntry = entries.find((e) => v.partyLedgerName && e.ledgerName.toLowerCase() === v.partyLedgerName.toLowerCase())
      || entries.find((e) => e.isPartyLedger)
      || entries.find((e) => e.kind === 'DEBTOR' || e.kind === 'CREDITOR');
    const partyName = v.partyLedgerName || partyEntry?.ledgerName || '';

    if (isPay) {
      const direction = base === 'Receipt' ? 'INCOMING' : 'OUTGOING';
      const bankEntry = entries.find((e) => e.kind === 'BANK' || e.kind === 'CASH');
      const mode = bankEntry?.kind === 'CASH' ? 'CASH'
        : /cheque/i.test(bankEntry?.instrument || '') ? 'CHEQUE'
        : /upi/i.test(bankEntry?.instrument || '') ? 'UPI'
        : /neft|rtgs|imps|e-fund|transfer/i.test(bankEntry?.instrument || '') ? 'NEFT_RTGS'
        : 'BANK_TRANSFER';
      const partyEntries = entries.filter((e) => e.kind === 'DEBTOR' || e.kind === 'CREDITOR' || (e.bills.length && e.kind !== 'BANK' && e.kind !== 'CASH'));
      if (!partyEntries.length) { skip(`${base} vouchers without a customer/supplier (e.g. expenses)`); continue; }
      for (const pe of partyEntries) {
        const ledger = cls.ledgerByName.get(pe.ledgerName.toLowerCase());
        const party = addParty(pe.ledgerName, pe.kind === 'CREDITOR' ? 'VENDOR' : pe.kind === 'DEBTOR' ? 'CUSTOMER' : direction === 'INCOMING' ? 'CUSTOMER' : 'VENDOR', ledger);
        const allocations = pe.bills.length ? pe.bills : [{ name: '', type: 'On Account', amount: pe.amount }];
        allocations.forEach((b, i) => {
          const amt = round2(Math.abs(b.amount));
          if (!amt) return;
          payments.push({
            ref: `${voucherRef(v)}:${pe.ledgerName}:${i}`,
            direction,
            date: v.date,
            partyKey: party.name.toLowerCase(),
            amount: amt,
            mode,
            referenceNo: v.voucherNumber || bankEntry?.instrumentNumber || '',
            billName: /agst|new ref/i.test(b.type) ? b.name : '',
            notes: [v.narration, b.type && !/agst ref/i.test(b.type) ? `${b.type}${b.name ? ` ${b.name}` : ''}` : ''].filter(Boolean).join(' · ').slice(0, 500),
            label: ref,
          });
        });
      }
      counts[base] = (counts[base] || 0) + 1;
      minDate = !minDate || v.date < minDate ? v.date : minDate;
      maxDate = !maxDate || v.date > maxDate ? v.date : maxDate;
      continue;
    }

    // ---- Document vouchers
    if (!partyName) { warn(ref, 'No customer/supplier on this voucher — skipped.', 'error'); skip('Vouchers without a party'); continue; }
    const partyKind = partyEntry?.kind || cls.ledgerKind(partyName);
    let target;
    if (base === 'Sales') target = 'SALES';
    else if (base === 'Purchase') target = 'PURCHASE';
    else if (base === 'Credit Note') target = partyKind === 'CREDITOR' ? null : 'SALES';
    else target = partyKind === 'CREDITOR' ? null : 'SALES';
    // A credit / debit note against a supplier is a purchase return (goods back, ITC reversed).
    if (!target) target = 'PURCHASE_RETURN';
    const docType = target === 'PURCHASE_RETURN' ? 'PURCHASE_RETURN' : base === 'Credit Note' ? 'CREDIT_NOTE' : base === 'Debit Note' ? 'DEBIT_NOTE' : target === 'SALES' ? 'TAX_INVOICE' : 'PURCHASE';
    const partyLedger = cls.ledgerByName.get(partyName.toLowerCase());
    const party = addParty(partyName, target === 'SALES' ? 'CUSTOMER' : 'VENDOR', partyLedger, v.partyGstin);
    const returnsDoc = target === 'PURCHASE_RETURN';

    // Taxes, round-off, totals from ledger entries.
    const taxes = { CGST: 0, SGST: 0, IGST: 0, CESS: 0, OTHER_TAX: 0 };
    let roundOff = 0;
    const accountingLines = [];
    for (const e of entries) {
      if (e === partyEntry) continue;
      if (e.kind === 'TAX') taxes[cls.taxHead(e.ledgerName)] += Math.abs(e.amount);
      else if (e.kind === 'ROUND') roundOff += (target === 'SALES' && docType !== 'CREDIT_NOTE') || returnsDoc ? e.amount : -e.amount;
      else if (e.kind !== 'BANK' && e.kind !== 'CASH' && e.amount) accountingLines.push(e);
    }
    const tallyTotal = round2(Math.abs(partyEntry?.amount || 0));

    // A ledger "adds" to the document when it sits on the opposite side of the party:
    // credit (positive) on sales & debit notes, debit (negative) on purchases & credit notes.
    const normalSide = target === 'SALES' && docType !== 'CREDIT_NOTE' ? 1 : -1;
    const isAddition = (e) => Math.sign(e.amount) === normalSide;
    let discount = 0;
    let lines;
    if (v.inventory.length) {
      lines = v.inventory.filter((it) => it.stockItemName && (it.amount || it.qty)).map((it) => {
        const master = itemFor(it.stockItemName, it.unit, it.hsn);
        const amt = round2(Math.abs(it.amount));
        const qty = it.qty || 1;
        let lineRate = it.rate || (qty ? amt / qty : amt);
        let disc = it.discountPct || 0;
        if (Math.abs(round2(qty * lineRate * (1 - disc / 100)) - amt) > 0.05) {
          lineRate = qty ? amt / qty : amt;
          disc = 0;
        }
        if (target === 'SALES') master.salePrice = round2(lineRate);
        else master.purchasePrice = round2(lineRate);
        return {
          itemKey: master.name.toLowerCase(),
          itemName: master.name,
          description: it.description || '',
          hsnSac: it.hsn || master.hsn || '',
          qty,
          unit: it.unit || master.unit || 'Nos',
          rate: round2(lineRate * 10000) / 10000,
          discountPct: disc,
          taxable: amt,
          gstRate: Number.isFinite(it.gstRate) ? it.gstRate : master.gstRate,
          lineType: 'PRODUCT',
        };
      });
      // Discount / freight / other charges posted as ledgers alongside inventory.
      const allocationLedgers = new Set(v.inventory.map((it) => it.ledgerName.toLowerCase()).filter(Boolean));
      for (const e of accountingLines) {
        const k = cls.ledgerKind(e.ledgerName);
        if (k === 'SALES' || k === 'PURCHASE' || allocationLedgers.has(e.ledgerName.toLowerCase())) continue;
        if (!isAddition(e)) { discount = round2(discount + Math.abs(e.amount)); continue; }
        lines.push({ itemKey: null, itemName: e.ledgerName, description: '', hsnSac: '', qty: 1, unit: 'Nos', rate: round2(Math.abs(e.amount)), discountPct: 0, taxable: round2(Math.abs(e.amount)), gstRate: null, lineType: 'SERVICE' });
      }
    } else {
      lines = [];
      for (const e of accountingLines) {
        if (!isAddition(e)) { discount = round2(discount + Math.abs(e.amount)); continue; }
        lines.push({
          itemKey: null,
          itemName: e.ledgerName,
          description: v.narration ? v.narration.slice(0, 500) : '',
          hsnSac: '',
          qty: 1,
          unit: 'Nos',
          rate: round2(Math.abs(e.amount)),
          discountPct: 0,
          taxable: round2(Math.abs(e.amount)),
          gstRate: null,
          lineType: 'SERVICE',
        });
      }
    }
    if (!lines.length) { warn(ref, 'No item or income lines found — skipped.', 'error'); skip('Vouchers without lines'); continue; }

    // GST rates: item master rate when known, otherwise the voucher's effective rate.
    const taxableSum = round2(lines.reduce((s, l) => s + l.taxable, 0) - discount);
    const taxSum = round2(taxes.CGST + taxes.SGST + taxes.IGST);
    const effective = taxableSum ? snapGstRate((taxSum / taxableSum) * 100) : 0;
    const anyMissing = lines.some((l) => !Number.isFinite(l.gstRate));
    lines.forEach((l) => {
      if (!Number.isFinite(l.gstRate)) l.gstRate = effective;
    });
    // If master rates disagree with Tally's posted tax, trust the voucher.
    const fromMasters = round2(lines.reduce((s, l) => s + (l.taxable * l.gstRate) / 100, 0));
    if (!anyMissing && Math.abs(fromMasters - taxSum) > 1 && new Set(lines.map((l) => l.gstRate)).size >= 1) {
      lines.forEach((l) => { l.gstRate = effective; });
    }
    const cess = round2(taxes.CESS);
    if (taxes.OTHER_TAX > 0) warn(ref, `A tax ledger of ${round2(taxes.OTHER_TAX)} could not be identified as CGST/SGST/IGST.`);

    // Place of supply must reproduce Tally's intra/inter-state split.
    let posCode = stateCodeFromName(v.placeOfSupply) || party.stateCode || companyState;
    if (taxes.IGST > 0 && posCode === companyState) posCode = party.stateCode !== companyState ? party.stateCode : posCode;
    if ((taxes.CGST > 0 || taxes.SGST > 0) && taxes.IGST === 0) posCode = companyState;
    if (taxes.IGST > 0 && posCode === companyState) warn(ref, 'IGST charged but the customer is in your own state — saved as intra-state.');

    const calc = calculateInvoiceTotals({
      companyStateCode: companyState,
      placeOfSupplyCode: posCode,
      priceMode: 'EXCLUSIVE',
      autoRoundOff: false,
      invoiceDiscountType: 'AMOUNT',
      invoiceDiscountValue: discount,
      discountBeforeTax: true,
      items: lines.map((l) => ({ itemName: l.itemName, qty: l.qty, rate: l.rate, discountPct: l.discountPct, gstRate: l.gstRate })),
    });
    const expected = tallyTotal || round2(taxableSum + taxSum + cess + roundOff);
    // Cess is carried as its own amount on top of the GST total.
    const diff = round2(expected - cess - calc.grandTotal);
    const reconciled = Math.abs(diff) <= 1;
    if (!reconciled) {
      warn(ref, `Total differs from Tally: Tally ${expected.toFixed(2)}, recalculated ${calc.grandTotal.toFixed(2)}.`);
    }

    const doc = {
      ref: voucherRef(v),
      label: ref,
      docType,
      number: (v.voucherNumber || '').slice(0, 60),
      date: v.date,
      partyKey: party.name.toLowerCase(),
      posCode,
      lines,
      discount,
      tallyTotal: expected,
      roundOffAdjust: reconciled ? diff : 0,
      reconciled,
      grandTotal: reconciled ? expected : round2(calc.grandTotal + cess),
      cess,
      againstBill: (partyEntry?.bills || []).find((b) => /agst/i.test(b.type))?.name || '',
      notes: v.narration || '',
      billRef: (partyEntry?.bills || []).find((b) => /new ref/i.test(b.type))?.name || v.voucherNumber || '',
      vendorInvoiceNo: (v.reference || v.voucherNumber || '').slice(0, 80),
    };
    if (target === 'SALES') sales.push(doc);
    else if (returnsDoc) purchaseReturns.push(doc);
    else purchases.push(doc);
    counts[base] = (counts[base] || 0) + 1;
    minDate = !minDate || v.date < minDate ? v.date : minDate;
    maxDate = !maxDate || v.date > maxDate ? v.date : maxDate;
  }

  // Closing stock = opening + purchases − sales (+ returns), for new items only.
  if (stockMode === 'CLOSING') {
    const delta = (docs, sign) => docs.forEach((d) => d.lines.forEach((l) => {
      if (!l.itemKey) return;
      const it = items.get(l.itemKey);
      if (it) it.stockQty = round2(it.stockQty + sign(d) * l.qty);
    }));
    delta(purchases, () => 1);
    delta(purchaseReturns, () => -1);
    delta(sales, (d) => (d.docType === 'CREDIT_NOTE' ? 1 : d.docType === 'DEBIT_NOTE' ? 0 : -1));
    for (const it of items.values()) {
      if (it.stockQty < 0) {
        warn(it.name, `Calculated closing stock is negative (${it.stockQty}); set to 0. Check the item's opening balance.`);
        it.stockQty = 0;
      }
    }
  }

  const sum = (docs) => round2(docs.reduce((s, d) => s + d.grandTotal, 0));
  return {
    period: { from: minDate, to: maxDate },
    parties: Array.from(parties.values()),
    items: Array.from(items.values()),
    sales,
    purchases,
    purchaseReturns,
    payments,
    counts,
    skipped,
    warnings,
    totals: {
      sales: sum(sales.filter((d) => d.docType !== 'CREDIT_NOTE')),
      creditNotes: sum(sales.filter((d) => d.docType === 'CREDIT_NOTE')),
      purchases: sum(purchases),
      purchaseReturns: sum(purchaseReturns),
      received: round2(payments.filter((p) => p.direction === 'INCOMING').reduce((s, p) => s + p.amount, 0)),
      paid: round2(payments.filter((p) => p.direction === 'OUTGOING').reduce((s, p) => s + p.amount, 0)),
    },
    options: { include, stockMode, from: options.from || '', to: options.to || '' },
  };
}

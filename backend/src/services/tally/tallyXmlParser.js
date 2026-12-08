import { XMLParser } from 'fast-xml-parser';

/**
 * Parses Tally (TallyPrime / Tally.ERP 9) XML exports — "All Masters", Day Book,
 * Sales/Purchase registers exported as XML — into plain normalized records.
 *
 * Tally quirks handled here:
 * - Files are often UTF-16 LE with a BOM; sometimes UTF-8.
 * - Exports contain control-character entities (&#4; etc.) that are not valid XML.
 * - Names live either in a NAME attribute or in <NAME.LIST><NAME>.
 * - Amounts are signed: negative = Debit, positive = Credit.
 * - Quantities and rates carry units ("10 Nos", "500.00/Nos").
 */

const LIST_TAGS = new Set(['TALLYMESSAGE', 'ADDRESS', 'NAME', 'BASICUSERDESCRIPTION']);

const parser = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: '@_',
  parseTagValue: false, // keep "001", GSTINs, etc. as strings
  parseAttributeValue: false,
  trimValues: true,
  processEntities: true,
  isArray: (name) => name.endsWith('.LIST') || LIST_TAGS.has(name),
});

/** Decodes a Tally export buffer (UTF-16 LE/BE with or without BOM, or UTF-8). */
export function decodeTallyBuffer(buffer) {
  if (!buffer || !buffer.length) return '';
  if (buffer[0] === 0xff && buffer[1] === 0xfe) return buffer.subarray(2).toString('utf16le');
  if (buffer[0] === 0xfe && buffer[1] === 0xff) {
    const swapped = Buffer.from(buffer.subarray(2));
    swapped.swap16();
    return swapped.toString('utf16le');
  }
  if (buffer[0] === 0xef && buffer[1] === 0xbb && buffer[2] === 0xbf) return buffer.subarray(3).toString('utf8');
  // UTF-16 LE without BOM: every second byte of ASCII text is zero.
  if (buffer.length > 4 && buffer[1] === 0 && buffer[3] === 0) return buffer.toString('utf16le');
  return buffer.toString('utf8');
}

/** Removes characters and entities that Tally emits but XML forbids. */
export function sanitizeTallyXml(text) {
  return String(text)
    .replace(/&#(?:x0*[0-8bcef]|x0*1[0-9a-f]|0*(?:[0-8]|1[1-2]|1[4-9]|2[0-9]|3[01]));/gi, '')
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '')
    // Bare ampersands (not part of an entity) break XML parsing.
    .replace(/&(?!(?:[a-zA-Z]+|#\d+|#x[0-9a-fA-F]+);)/g, '&amp;');
}

// ---------------------------------------------------------------- value helpers

export function text(v) {
  if (v === undefined || v === null) return '';
  if (Array.isArray(v)) return text(v[0]);
  if (typeof v === 'object') return text(v['#text'] ?? '');
  return String(v).trim();
}

export function amount(v) {
  const s = text(v).replace(/,/g, '');
  if (!s) return 0;
  // Foreign-currency amounts look like "-$100.00 @ ₹83.10/$ = -₹8310.00": use the base value.
  const eq = s.lastIndexOf('=');
  const core = eq >= 0 ? s.slice(eq + 1) : s;
  const m = /-?\d+(?:\.\d+)?/.exec(core.replace(/[^\d.\-]/g, (c) => (c === ' ' ? ' ' : '')));
  return m ? Number(m[0]) : 0;
}

/** "10 Nos" / " 2.500 Kgs" / "10 Nos = 2 Box" → { qty: 10, unit: 'Nos' } */
export function quantity(v) {
  const s = text(v).replace(/,/g, '');
  const m = /(-?\d+(?:\.\d+)?)\s*([A-Za-z][A-Za-z0-9.]*)?/.exec(s);
  if (!m) return { qty: 0, unit: '' };
  return { qty: Math.abs(Number(m[1])), unit: m[2] || '' };
}

/** "500.00/Nos" → 500 */
export function rate(v) {
  const s = text(v).replace(/,/g, '');
  const m = /-?\d+(?:\.\d+)?/.exec(s.split('/')[0]);
  return m ? Math.abs(Number(m[0])) : 0;
}

export function tallyDate(v) {
  const s = text(v);
  const m = /^(\d{4})(\d{2})(\d{2})$/.exec(s);
  if (m) return `${m[1]}-${m[2]}-${m[3]}`;
  const d = /^(\d{1,2})-([A-Za-z]{3})-(\d{2,4})$/.exec(s); // 1-Apr-2025
  if (d) {
    const months = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12 };
    const mo = months[d[2].toLowerCase()];
    const yr = d[3].length === 2 ? 2000 + Number(d[3]) : Number(d[3]);
    if (mo) return `${yr}-${String(mo).padStart(2, '0')}-${d[1].padStart(2, '0')}`;
  }
  return '';
}

export function yes(v) {
  return /^yes$/i.test(text(v));
}

function list(node, ...keys) {
  for (const k of keys) {
    const v = node?.[k];
    if (Array.isArray(v) && v.length) return v;
    if (v && typeof v === 'object') return [v];
  }
  return [];
}

function nodeName(node) {
  const attr = text(node?.['@_NAME']);
  if (attr) return attr;
  const nl = list(node, 'NAME.LIST', 'LANGUAGENAME.LIST');
  for (const entry of nl) {
    const n = entry?.NAME ?? list(entry, 'NAME.LIST')[0]?.NAME;
    const t = text(n);
    if (t) return t;
  }
  return text(node?.NAME);
}

function addressLines(node) {
  const direct = list(node, 'ADDRESS.LIST').flatMap((a) => (Array.isArray(a.ADDRESS) ? a.ADDRESS : [a.ADDRESS]));
  const mailing = list(node, 'LEDMAILINGDETAILS.LIST').flatMap((m) =>
    list(m, 'ADDRESS.LIST').flatMap((a) => (Array.isArray(a.ADDRESS) ? a.ADDRESS : [a.ADDRESS]))
  );
  return [...direct, ...mailing].map(text).filter(Boolean);
}

function latestByDate(entries) {
  return [...entries].sort((a, b) => text(b.APPLICABLEFROM).localeCompare(text(a.APPLICABLEFROM)))[0];
}

// ---------------------------------------------------------------- record extractors

function toLedger(n) {
  const mailing = latestByDate(list(n, 'LEDMAILINGDETAILS.LIST')) || {};
  const gstReg = latestByDate(list(n, 'LEDGSTREGDETAILS.LIST')) || {};
  return {
    guid: text(n.GUID) || text(n['@_REMOTEID']),
    name: nodeName(n),
    parent: text(n.PARENT),
    gstin: (text(gstReg.GSTIN) || text(n.PARTYGSTIN) || text(n.GSTIN)).toUpperCase(),
    gstRegistrationType: text(gstReg.GSTREGISTRATIONTYPE) || text(n.GSTREGISTRATIONTYPE),
    stateName: text(mailing.STATE) || text(n.LEDSTATENAME) || text(n.STATENAME) || text(gstReg.STATE),
    pincode: text(mailing.PINCODE) || text(n.PINCODE),
    address: addressLines(n).join(', '),
    email: text(n.EMAIL),
    phone: text(n.LEDGERMOBILE) || text(n.LEDGERPHONE),
    openingBalance: amount(n.OPENINGBALANCE),
    taxType: text(n.TAXTYPE), // GST ledgers: 'GST'
    gstDutyHead: text(n.GSTDUTYHEAD), // 'Central Tax' / 'State Tax' / 'Integrated Tax' / 'Cess'
  };
}

function toStockItem(n) {
  const gst = latestByDate(list(n, 'GSTDETAILS.LIST')) || {};
  const hsnNew = latestByDate(list(n, 'HSNDETAILS.LIST')) || {};
  let gstRate = null;
  for (const sw of list(gst, 'STATEWISEDETAILS.LIST')) {
    for (const rd of list(sw, 'RATEDETAILS.LIST')) {
      const head = text(rd.GSTRATEDUTYHEAD).toLowerCase();
      const r = Number(text(rd.GSTRATE) || 'NaN');
      if (!Number.isFinite(r)) continue;
      if (head.includes('integrated') || head === 'igst') gstRate = r;
      else if (gstRate === null && (head.includes('central') || head === 'cgst')) gstRate = r * 2;
    }
  }
  const rateNew = latestByDate(list(n, 'GSTRATEDETAILS.LIST')) || {};
  if (gstRate === null && text(rateNew.GSTRATE)) gstRate = Number(text(rateNew.GSTRATE));
  const opening = quantity(n.OPENINGBALANCE);
  return {
    guid: text(n.GUID) || text(n['@_REMOTEID']),
    name: nodeName(n),
    parent: text(n.PARENT),
    unit: text(n.BASEUNITS) || opening.unit || 'Nos',
    hsn: text(hsnNew.HSNCODE) || text(gst.HSNCODE) || text(n.GSTHSNCODE),
    description: text(list(n, 'BASICUSERDESCRIPTION.LIST')[0]?.BASICUSERDESCRIPTION) || text(n.DESCRIPTION),
    gstRate: Number.isFinite(gstRate) ? gstRate : null,
    openingQty: opening.qty,
    openingRate: rate(n.OPENINGRATE),
    openingValue: Math.abs(amount(n.OPENINGVALUE)),
  };
}

function toBillAllocations(entry) {
  return list(entry, 'BILLALLOCATIONS.LIST')
    .map((b) => ({ name: text(b.NAME), type: text(b.BILLTYPE), amount: amount(b.AMOUNT) }))
    .filter((b) => b.name || b.type);
}

function toVoucher(n) {
  const inventory = list(n, 'ALLINVENTORYENTRIES.LIST', 'INVENTORYENTRIES.LIST', 'INVENTORYENTRIESIN.LIST', 'INVENTORYENTRIESOUT.LIST').map((e) => {
    const billed = quantity(e.BILLEDQTY);
    const actual = quantity(e.ACTUALQTY);
    const q = billed.qty ? billed : actual;
    return {
      stockItemName: text(e.STOCKITEMNAME),
      description: text(list(e, 'BASICUSERDESCRIPTION.LIST')[0]?.BASICUSERDESCRIPTION),
      qty: q.qty,
      unit: q.unit,
      rate: rate(e.RATE),
      discountPct: Math.abs(Number(text(e.DISCOUNT).replace(/[^\d.]/g, '')) || 0),
      amount: amount(e.AMOUNT),
      hsn: text(e.GSTHSNNAME) || text(e.HSNCODE),
      gstRate: text(e.GSTRATE) ? Number(text(e.GSTRATE)) : null,
      ledgerName: text(list(e, 'ACCOUNTINGALLOCATIONS.LIST')[0]?.LEDGERNAME),
    };
  });

  const ledgerEntries = list(n, 'ALLLEDGERENTRIES.LIST', 'LEDGERENTRIES.LIST').map((e) => ({
    ledgerName: text(e.LEDGERNAME),
    amount: amount(e.AMOUNT),
    isPartyLedger: yes(e.ISPARTYLEDGER),
    isDeemedPositive: yes(e.ISDEEMEDPOSITIVE),
    bills: toBillAllocations(e),
    instrument: text(list(e, 'BANKALLOCATIONS.LIST')[0]?.TRANSACTIONTYPE),
    instrumentNumber: text(list(e, 'BANKALLOCATIONS.LIST')[0]?.INSTRUMENTNUMBER),
  }));

  return {
    guid: text(n.GUID) || text(n['@_REMOTEID']),
    voucherType: text(n.VOUCHERTYPENAME) || text(n['@_VCHTYPE']),
    voucherNumber: text(n.VOUCHERNUMBER),
    date: tallyDate(n.DATE),
    effectiveDate: tallyDate(n.EFFECTIVEDATE),
    partyLedgerName: text(n.PARTYLEDGERNAME) || text(n.PARTYNAME),
    partyGstin: text(n.PARTYGSTIN).toUpperCase(),
    placeOfSupply: text(n.PLACEOFSUPPLY) || text(n.STATENAME),
    reference: text(n.REFERENCE),
    referenceDate: tallyDate(n.REFERENCEDATE),
    narration: text(n.NARRATION),
    isCancelled: yes(n.ISCANCELLED),
    isOptional: yes(n.ISOPTIONAL),
    isDeleted: yes(n.ISDELETED),
    inventory,
    ledgerEntries,
  };
}

/**
 * Walks the parsed tree and collects masters + vouchers wherever they appear,
 * so Masters exports, Day Book exports and API responses all work.
 */
function collect(node, out) {
  if (!node || typeof node !== 'object') return;
  if (Array.isArray(node)) {
    for (const n of node) collect(n, out);
    return;
  }
  for (const [key, value] of Object.entries(node)) {
    if (key.startsWith('@_')) continue;
    const items = Array.isArray(value) ? value : [value];
    switch (key) {
      case 'LEDGER':
        items.forEach((n) => n && typeof n === 'object' && out.ledgers.push(toLedger(n)));
        break;
      case 'STOCKITEM':
        items.forEach((n) => n && typeof n === 'object' && out.stockItems.push(toStockItem(n)));
        break;
      case 'GROUP':
        items.forEach((n) => n && typeof n === 'object' && out.groups.push({ name: nodeName(n), parent: text(n.PARENT) }));
        break;
      case 'VOUCHERTYPE':
        items.forEach((n) => n && typeof n === 'object' && out.voucherTypes.push({ name: nodeName(n), parent: text(n.PARENT) }));
        break;
      case 'VOUCHER':
        items.forEach((n) => n && typeof n === 'object' && out.vouchers.push(toVoucher(n)));
        break;
      case 'COMPANY':
      case 'SVCURRENTCOMPANY':
        if (!out.companyName) out.companyName = text(value) || nodeName(items[0]);
        collect(value, out);
        break;
      default:
        if (value && typeof value === 'object') collect(value, out);
    }
  }
}

/** Parses one or more Tally XML buffers into a single normalized dataset. */
export function parseTallyFiles(files) {
  const out = { companyName: '', ledgers: [], stockItems: [], groups: [], voucherTypes: [], vouchers: [], files: [] };
  for (const f of files) {
    const xml = sanitizeTallyXml(decodeTallyBuffer(f.buffer));
    if (!/<ENVELOPE|<TALLYMESSAGE|<VOUCHER|<LEDGER/i.test(xml)) {
      throw Object.assign(new Error(`${f.name}: this does not look like a Tally XML export.`), { status: 400 });
    }
    let tree;
    try {
      tree = parser.parse(xml);
    } catch (err) {
      throw Object.assign(new Error(`${f.name}: could not read the XML (${err.message}).`), { status: 400 });
    }
    const before = { l: out.ledgers.length, s: out.stockItems.length, v: out.vouchers.length };
    collect(tree, out);
    out.files.push({
      name: f.name,
      ledgers: out.ledgers.length - before.l,
      stockItems: out.stockItems.length - before.s,
      vouchers: out.vouchers.length - before.v,
    });
  }
  return out;
}

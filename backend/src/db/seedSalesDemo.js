/**
 * Sales-demo tenant: one realistic Indian trading business with data in every module,
 * created through the real HTTP API so stock, GST, balances and ledgers stay consistent.
 *
 *   DEMO_EMAIL=demo@techxsolutions.io DEMO_PASSWORD=... API=http://127.0.0.1:5500/api node src/db/seedSalesDemo.js
 *
 * Refuses to run if the demo user already exists.
 */
import bcrypt from 'bcryptjs';
import { pool, query } from './pool.js';
import { signToken } from '../middleware/auth.js';

const API = process.env.API || 'http://127.0.0.1:5500/api';
const EMAIL = String(process.env.DEMO_EMAIL || 'demo@techxsolutions.io').toLowerCase();
const PASSWORD = process.env.DEMO_PASSWORD;
if (!PASSWORD || PASSWORD.length < 8) throw new Error('Set DEMO_PASSWORD (8+ chars).');

if ((await query('SELECT id FROM users WHERE email = ?', [EMAIL])).length) {
  console.log(`Demo user ${EMAIL} already exists — nothing done.`);
  await pool.end();
  process.exit(0);
}

const today = new Date();
const d = (daysAgo) => {
  const x = new Date(today);
  x.setUTCDate(x.getUTCDate() - daysAgo);
  return x.toISOString().slice(0, 10);
};

// ---------- user + subscription ----------
const hash = await bcrypt.hash(PASSWORD, 10);
const u = await query(
  `INSERT INTO users (email, full_name, phone, role, password_hash, is_active) VALUES (?, 'Rajesh Patil (Demo)', '+91 98220 45678', 'OWNER', ?, 1)`,
  [EMAIL, hash]
);
await query(
  `INSERT INTO subscriptions (user_id, plan_code, plan_name, amount_inr, status, ai_credits_total, ai_credits_used, starts_at, expires_at)
   VALUES (?, 'DEMO_ANNUAL', 'Demo — 12 months', 0, 'ACTIVE', 200, 0, NOW(), DATE_ADD(NOW(), INTERVAL 5 YEAR))`,
  [u.insertId]
);
const sess = await query(`INSERT INTO user_sessions (user_id, device_label, ip_address) VALUES (?, 'seed script', '127.0.0.1')`, [u.insertId]);
const token = signToken((await query('SELECT * FROM users WHERE id = ?', [u.insertId]))[0], sess.insertId);

const call = async (path, { method = 'GET', body } = {}) => {
  const headers = { Authorization: `Bearer ${token}` };
  if (body) headers['Content-Type'] = 'application/json';
  const r = await fetch(`${API}${path}`, { method, headers, body: body ? JSON.stringify(body) : undefined });
  const json = await r.json().catch(() => ({}));
  if (r.status >= 400) throw new Error(`${method} ${path} → ${r.status}: ${json.error || JSON.stringify(json).slice(0, 300)}`);
  return json;
};
const count = {};
const tick = (k) => (count[k] = (count[k] || 0) + 1);

// ---------- company ----------
const onb = await call('/company/onboarding', {
  method: 'POST',
  body: {
    legalName: 'Shree Ganesh Electricals & Hardware',
    businessType: 'Proprietorship',
    gstRegistered: true,
    gstin: '27ABCPP1234K1Z9',
    gstRegType: 'REGULAR',
    stateCode: '27',
    address: 'Shop No. 12, Laxmi Road, Budhwar Peth, Pune',
    pincode: '411002',
    email: 'accounts@shreeganeshelectricals.in',
    phone: '+91 98220 45678',
    financialYear: 'FY 2026-27',
    invoicePrefix: 'SGE/{FY}/',
    nextInvoiceSeq: 1,
    defaultPaymentTerms: 'Net 15 Days',
    defaultGstRate: 18,
    bankName: 'HDFC Bank',
    bankAccountNo: '50200087654321',
    bankIfsc: 'HDFC0000123',
    upiId: 'shreeganesh@hdfcbank',
  },
});
const companyId = onb.company.id;
await query(
  `UPDATE companies SET city = 'Pune', tagline = 'Wholesale & Retail — Electricals, Lighting, Hardware', signatory_name = 'Rajesh Patil', show_signature = 1,
     quotation_prefix = 'QT/{FY}/', next_quotation_seq = 1, purchase_prefix = 'PB/26-27/', next_purchase_seq = 1,
     invoice_terms = '1. Goods once sold will not be taken back without a credit note.\n2. Interest @18% p.a. on payments beyond due date.\n3. Subject to Pune jurisdiction.'
   WHERE id = ?`,
  [companyId]
);

// ---------- custom fields ----------
await call('/custom-fields', { method: 'POST', body: { entity: 'SALES', label: 'Vehicle No', fieldType: 'TEXT', showOnPdf: true } });
await call('/custom-fields', { method: 'POST', body: { entity: 'SALES', label: 'Transport', fieldType: 'DROPDOWN', options: 'Own vehicle, Courier, Transporter, Customer pickup', showOnPdf: true } });
await call('/custom-fields', { method: 'POST', body: { entity: 'PARTY', label: 'Credit Days', fieldType: 'NUMBER' } });
await call('/custom-fields', { method: 'POST', body: { entity: 'ITEM', label: 'Brand', fieldType: 'TEXT' } });
tick('custom fields'); tick('custom fields'); tick('custom fields'); tick('custom fields');

// ---------- masters ----------
for (const name of ['Electricals', 'Lighting', 'Hardware', 'Plumbing', 'Services']) {
  await call('/inventory/masters', { method: 'POST', body: { kind: 'GROUP', name } }); tick('item groups');
}
for (const name of ['Wires & Cables', 'Switches & Sockets', 'LED Lights', 'Fans', 'MCB & Protection', 'Tools', 'Pipes & Fittings', 'Installation']) {
  await call('/inventory/masters', { method: 'POST', body: { kind: 'CATEGORY', name } }); tick('categories');
}

// ---------- parties ----------
const P = {};
const parties = [
  ['buildwell', 'CUSTOMER', 'Buildwell Constructions Pvt Ltd', '27AACCB4521R1Z3', '27', 'Survey No. 45, Hinjewadi Phase 2, Pune', 'purchase@buildwell.in', '+91 98901 23456', 30],
  ['sai', 'CUSTOMER', 'Sai Krupa Electricals', '27AFBPK7788M1Z2', '27', 'Main Road, Chinchwad, Pune', 'saikrupa.elec@gmail.com', '+91 97654 11223', 15],
  ['metro', 'CUSTOMER', 'Metro Interiors & Decor', '27AAKFM3344N1Z8', '27', 'Koregaon Park, Lane 6, Pune', 'accounts@metrointeriors.in', '+91 99230 55667', 30],
  ['hotel', 'CUSTOMER', 'Hotel Sahyadri Residency', '27AAHFS9090P1Z1', '27', 'FC Road, Shivajinagar, Pune', 'gm@sahyadriresidency.com', '+91 98500 77889', 15],
  ['techpark', 'CUSTOMER', 'Nashik Tech Park LLP', '27AAQFN6655B1Z5', '27', 'Satpur MIDC, Nashik', 'admin@nashiktechpark.in', '+91 90110 33445', 45],
  ['goa', 'CUSTOMER', 'Coastal Builders Goa', '30AAGFC2211D1Z6', '30', 'Panjim, North Goa', 'coastalbuilders@gmail.com', '+91 98230 66778', 30],
  ['karnataka', 'CUSTOMER', 'Belgaum Power Solutions', '29AAJFB5566E1Z4', '29', 'Tilakwadi, Belagavi', 'belgaumpower@gmail.com', '+91 94480 12121', 30],
  ['amit', 'CUSTOMER', 'Amit Deshmukh', '', '27', 'Flat 302, Kothrud, Pune', 'amit.deshmukh@gmail.com', '+91 98765 43210', 0],
  ['priya', 'CUSTOMER', 'Priya Kulkarni', '', '27', 'Baner, Pune', '', '+91 99887 76655', 0],
  ['hyd', 'CUSTOMER', 'Ravi Kumar Reddy', '', '36', 'Gachibowli, Hyderabad', 'ravi.reddy@gmail.com', '+91 98490 33221', 0],
  ['polycab', 'VENDOR', 'Polycab Distributors Pune', '27AABCP7766Q1Z9', '27', 'Market Yard, Gultekdi, Pune', 'pune@polycabdist.in', '+91 98220 99001', 30],
  ['havells', 'VENDOR', 'Havells Authorised Stockist', '27AAGFH4455R1Z7', '27', 'Bhosari MIDC, Pune', 'orders@havellsstockist.in', '+91 98221 88002', 30],
  ['philips', 'VENDOR', 'Lumina Lighting Wholesale', '24AAIFL3322S1Z2', '24', 'Ring Road, Surat', 'sales@luminalighting.in', '+91 98250 77003', 45],
  ['tools', 'VENDOR', 'Mumbai Tools Mart', '27AAKFM1188T1Z0', '27', 'Lohar Chawl, Mumbai', 'mumbaitools@gmail.com', '+91 98200 66004', 15],
  ['transport', 'BOTH', 'VRL Logistics Pune Branch', '27AABCV2233U1Z4', '27', 'Wagholi, Pune', 'pune@vrl.in', '+91 98230 55005', 15],
];
for (const [key, type, name, gstin, stateCode, address, email, phone, creditDays] of parties) {
  const r = await call('/parties', {
    method: 'POST',
    body: { type, name, gstin, stateCode, billingAddress: address, shippingAddress: address, email, phone, customFields: creditDays ? { credit_days: creditDays } : {} },
  });
  P[key] = r.party; tick('parties');
}

// ---------- items ----------
const I = {};
const items = [
  ['wire15', 'GOODS', 'Polycab 1.5 sq mm FR Wire (90 m coil)', '85444999', 'Coil', 1450, 1180, 18, 40, 10, 'Electricals', 'Wires & Cables', 'Polycab'],
  ['wire25', 'GOODS', 'Polycab 2.5 sq mm FR Wire (90 m coil)', '85444999', 'Coil', 2350, 1920, 18, 30, 8, 'Electricals', 'Wires & Cables', 'Polycab'],
  ['switch', 'GOODS', 'Anchor Roma 6A Switch', '85365090', 'Pcs', 45, 32, 18, 600, 100, 'Electricals', 'Switches & Sockets', 'Anchor'],
  ['socket', 'GOODS', 'Anchor Roma 16A Socket', '85366990', 'Pcs', 120, 88, 18, 300, 50, 'Electricals', 'Switches & Sockets', 'Anchor'],
  ['mcb', 'GOODS', 'Havells 32A Double Pole MCB', '85362030', 'Pcs', 520, 405, 18, 80, 15, 'Electricals', 'MCB & Protection', 'Havells'],
  ['db', 'GOODS', 'Havells 8-Way Distribution Board', '85371000', 'Pcs', 1850, 1450, 18, 25, 5, 'Electricals', 'MCB & Protection', 'Havells'],
  ['led9', 'GOODS', 'Philips 9W LED Bulb', '85395000', 'Pcs', 110, 72, 12, 500, 100, 'Lighting', 'LED Lights', 'Philips'],
  ['panel', 'GOODS', 'Philips 18W LED Panel Light', '94054900', 'Pcs', 650, 480, 18, 120, 20, 'Lighting', 'LED Lights', 'Philips'],
  ['fan', 'GOODS', 'Havells 1200 mm Ceiling Fan', '84145110', 'Pcs', 2650, 2050, 18, 35, 8, 'Lighting', 'Fans', 'Havells'],
  ['drill', 'GOODS', 'Bosch GSB 500W Impact Drill', '84672100', 'Pcs', 3450, 2800, 18, 12, 3, 'Hardware', 'Tools', 'Bosch'],
  ['pipe', 'GOODS', 'Supreme 1" PVC Pipe (3 m)', '39172390', 'Pcs', 260, 190, 18, 150, 30, 'Plumbing', 'Pipes & Fittings', 'Supreme'],
  ['tape', 'GOODS', 'Steelgrip PVC Insulation Tape', '39191000', 'Pcs', 25, 15, 18, 400, 100, 'Hardware', 'Tools', 'Steelgrip'],
  ['install', 'SERVICE', 'Electrical Installation Charges', '995461', 'Job', 2500, 0, 18, 0, 0, 'Services', 'Installation', ''],
  ['amc', 'SERVICE', 'Annual Maintenance Contract (Electrical)', '998714', 'Month', 6000, 0, 18, 0, 0, 'Services', 'Installation', ''],
];
for (const [key, itemType, name, hsn, unit, salePrice, purchasePrice, gstRate, stockQty, lowStock, groupName, category, brand] of items) {
  const r = await call('/items', {
    method: 'POST',
    body: {
      itemType, name, hsnSac: hsn, hsnCode: hsn, unit, salePrice, purchasePrice, gstRate, stockQty, lowStockThreshold: lowStock, reorderLevel: lowStock,
      groupName, category, customFields: brand ? { brand } : {},
    },
  });
  I[key] = { ...r.item, gstRate, salePrice, purchasePrice, unit, name }; tick('items');
}
const L = (key, qty, rate) => ({
  itemId: I[key].id, itemName: I[key].name, qty, rate: rate ?? I[key].salePrice, gstRate: I[key].gstRate, unit: I[key].unit,
  hsnSac: I[key].hsn_sac || undefined, lineType: I[key].item_type === 'SERVICE' ? 'SERVICE' : 'PRODUCT',
});
const PL = (key, qty) => ({ itemId: I[key].id, itemName: I[key].name, qty, rate: I[key].purchasePrice, gstRate: I[key].gstRate, unit: I[key].unit });

// ---------- purchases first (stock in) ----------
const bills = [];
const bill = async (vendor, no, daysAgo, lines, notes) => {
  const r = await call('/purchases/bills', { method: 'POST', body: { vendorId: P[vendor].id, vendorInvoiceNo: no, billDate: d(daysAgo), dueDate: d(daysAgo - 30), status: 'APPROVED', notes, items: lines } });
  bills.push(r.bill); tick('purchase bills'); return r.bill;
};
const b1 = await bill('polycab', 'PDP/2026/4412', 65, [PL('wire15', 60), PL('wire25', 40)], 'Monthly wire stock');
const b2 = await bill('havells', 'HAS/26-27/1189', 58, [PL('mcb', 60), PL('db', 20), PL('fan', 25)]);
const b3 = await bill('philips', 'LLW/887', 50, [PL('led9', 400), PL('panel', 80)], 'Inter-state purchase from Surat');
const b4 = await bill('tools', 'MTM-2231', 40, [PL('drill', 8), PL('tape', 300)]);
const b5 = await bill('polycab', 'PDP/2026/4630', 20, [PL('wire15', 30), PL('switch', 400), PL('socket', 150)]);
const b6 = await bill('havells', 'HAS/26-27/1402', 6, [PL('fan', 15), PL('mcb', 20)]);

// ---------- purchase order ----------
const po1 = await call('/purchase-orders', { method: 'POST', body: { vendorId: P.philips.id, poDate: d(3), expectedDate: d(-7), items: [PL('panel', 100), PL('led9', 300)], notes: 'Diwali-season replenishment' } });
tick('purchase orders');
await call('/purchase-orders', { method: 'POST', body: { vendorId: P.tools.id, poDate: d(1), expectedDate: d(-5), items: [PL('drill', 6)] } });
tick('purchase orders');

// ---------- vendor payments ----------
const pay = (body) => call('/payments', { method: 'POST', body }).then((r) => (tick('payments'), r));
await pay({ direction: 'OUTGOING', partyId: P.polycab.id, purchaseBillId: b1.id, amount: Number(b1.grand_total), paymentMode: 'NEFT_RTGS', referenceNo: 'UTR HDFCN26110045', paymentDate: d(35) });
await pay({ direction: 'OUTGOING', partyId: P.havells.id, purchaseBillId: b2.id, amount: 50000, paymentMode: 'CHEQUE', referenceNo: 'CHQ 004512', paymentDate: d(30) });
await pay({ direction: 'OUTGOING', partyId: P.philips.id, purchaseBillId: b3.id, amount: Number(b3.grand_total), paymentMode: 'NEFT_RTGS', referenceNo: 'UTR HDFCN26112201', paymentDate: d(18) });
await pay({ direction: 'OUTGOING', partyId: P.tools.id, purchaseBillId: b4.id, amount: Number(b4.grand_total), paymentMode: 'UPI', referenceNo: 'UPI 633201998877', paymentDate: d(38) });

// ---------- purchase return ----------
await call('/purchase-returns', { method: 'POST', body: { vendorId: P.philips.id, billId: b3.id, returnDate: d(45), reason: 'Damaged in transit', items: [{ ...PL('panel', 5) }] } });
tick('purchase returns');

// ---------- sales ----------
const sale = async (body, daysAgo) => {
  const n = await call(`/sales/next-number?docType=${body.docType}`);
  const r = await call('/sales', {
    method: 'POST',
    body: { invoiceNumber: n.invoiceNumber, invoiceDate: d(daysAgo), dueDate: d(daysAgo - 15), status: 'FINALIZED', ...body },
  });
  tick(body.docType); return r.invoice;
};
const truck = (no) => ({ vehicle_no: no, transport: 'Own vehicle' });

// Quotation → sales order → challan → invoice (full pipeline)
const qt = await sale({ partyId: P.buildwell.id, docType: 'QUOTATION', items: [L('wire25', 20), L('mcb', 30), L('db', 10), L('install', 4)], notes: 'Quote for Tower B electrical work' }, 60);
const so = await call(`/sales/${qt.id}/convert-to-invoice`, { method: 'POST', body: { targetDocType: 'SALES_ORDER' } }).catch(() => null);
let invBuildwell;
if (so?.invoiceId) {
  const dc = await call(`/sales/${so.invoiceId}/convert-to-invoice`, { method: 'POST', body: { targetDocType: 'DELIVERY_CHALLAN' } });
  const inv = await call(`/sales/${dc.invoiceId}/convert-to-invoice`, { method: 'POST', body: { targetDocType: 'TAX_INVOICE' } });
  invBuildwell = (await query('SELECT * FROM sales_invoices WHERE id = ?', [inv.invoiceId]))[0];
  tick('SALES_ORDER'); tick('DELIVERY_CHALLAN'); tick('TAX_INVOICE');
} else {
  invBuildwell = await sale({ partyId: P.buildwell.id, docType: 'TAX_INVOICE', items: [L('wire25', 20), L('mcb', 30), L('db', 10), L('install', 4)] }, 55);
}

const i2 = await sale({ partyId: P.sai.id, docType: 'TAX_INVOICE', items: [L('wire15', 15), L('switch', 200), L('socket', 60), L('tape', 100)], customFields: truck('MH12 KT 4521') }, 52);
const i3 = await sale({ partyId: P.metro.id, docType: 'TAX_INVOICE', items: [L('panel', 40), L('led9', 120), L('install', 2)], customFields: truck('MH12 KT 4521') }, 45);
const i4 = await sale({ partyId: P.hotel.id, docType: 'TAX_INVOICE', items: [L('fan', 12), L('panel', 20), L('install', 3)] }, 38);
const i5 = await sale({ partyId: P.techpark.id, docType: 'TAX_INVOICE', items: [L('wire25', 12), L('db', 6), L('mcb', 24)], customFields: { vehicle_no: 'MH15 GH 7788', transport: 'Transporter' } }, 33);
const i6 = await sale({ partyId: P.goa.id, docType: 'TAX_INVOICE', items: [L('wire15', 20), L('fan', 10), L('mcb', 15)], customFields: { vehicle_no: 'GA07 F 1122', transport: 'Transporter' } }, 28);
const i7 = await sale({ partyId: P.karnataka.id, docType: 'TAX_INVOICE', items: [L('panel', 30), L('led9', 150), L('switch', 150)], customFields: { transport: 'Courier' } }, 24);
const i8 = await sale({ partyId: P.sai.id, docType: 'TAX_INVOICE', items: [L('wire15', 10), L('switch', 100), L('led9', 80)] }, 16);
const i9 = await sale({ partyId: P.buildwell.id, docType: 'TAX_INVOICE', items: [L('wire15', 18), L('wire25', 10), L('pipe', 60)], customFields: truck('MH12 KT 4521') }, 9);
const i10 = await sale({ partyId: P.metro.id, docType: 'TAX_INVOICE', items: [L('panel', 15), L('fan', 4)] }, 4);
const i11 = await sale({ partyId: P.hotel.id, docType: 'TAX_INVOICE', items: [L('amc', 1)], notes: 'AMC for December 2026' }, 2);
// B2C: retail invoices & counter cash sales
const r1 = await sale({ partyId: P.amit.id, docType: 'B2C_RETAIL', items: [L('fan', 2), L('led9', 6)] }, 20);
const r2 = await sale({ partyId: P.hyd.id, docType: 'B2C_RETAIL', items: [L('drill', 1), L('tape', 5)], customFields: { transport: 'Courier' } }, 12);
await sale({ partyId: P.priya.id, docType: 'SALES_RECEIPT', receiptPaymentMode: 'UPI', items: [L('led9', 10), L('switch', 8), L('tape', 4)] }, 7);
await sale({ partyId: P.amit.id, docType: 'SALES_RECEIPT', receiptPaymentMode: 'CASH', items: [L('mcb', 2), L('socket', 4)] }, 1);
// Open quotations / proforma / sales order for the pipeline view
await sale({ partyId: P.techpark.id, docType: 'QUOTATION', items: [L('panel', 80), L('fan', 20), L('install', 6)], notes: 'Phase 2 office fit-out' }, 5);
await sale({ partyId: P.hotel.id, docType: 'PROFORMA', items: [L('fan', 18), L('panel', 25)], notes: 'Advance proforma for renovation' }, 3);
await sale({ partyId: P.goa.id, docType: 'SALES_ORDER', items: [L('wire25', 15), L('db', 4)], customFields: { transport: 'Transporter' } }, 2);
await sale({ partyId: P.metro.id, docType: 'QUOTATION', status: 'DRAFT', items: [L('panel', 50)] }, 0);

// Sales return (stock back in) + rate-difference credit note + debit note
await sale({ partyId: P.sai.id, docType: 'CREDIT_NOTE', returnsStock: true, againstInvoiceId: i2.id, items: [L('switch', 20), L('socket', 5)], notes: 'Returned — wrong colour shade' }, 48);
await sale({ partyId: P.metro.id, docType: 'CREDIT_NOTE', againstInvoiceId: i3.id, items: [L('panel', 40, 25)], notes: 'Rate difference — agreed discount ₹25/pc' }, 40);
await sale({ partyId: P.techpark.id, docType: 'DEBIT_NOTE', againstInvoiceId: i5.id, items: [L('install', 1, 1500)], notes: 'Additional site visit charges' }, 25);

// ---------- customer receipts ----------
const bal = async (id) => Number((await query('SELECT balance_due FROM sales_invoices WHERE id = ?', [id]))[0].balance_due);
const receive = async (inv, amount, mode, ref, daysAgo) => pay({ direction: 'INCOMING', partyId: inv.party_id, salesInvoiceId: inv.id, amount, paymentMode: mode, referenceNo: ref, paymentDate: d(daysAgo) });
await receive(invBuildwell, await bal(invBuildwell.id), 'NEFT_RTGS', 'UTR SBIN26110987', 30);
await receive(i2, await bal(i2.id), 'UPI', 'UPI 631298745511', 40);
await receive(i3, await bal(i3.id), 'CHEQUE', 'CHQ 118822 ICICI', 25);
await receive(i4, 30000, 'NEFT_RTGS', 'UTR HDFC26111456', 20);
await receive(i6, await bal(i6.id), 'BANK_TRANSFER', 'IMPS 633412009988', 10);
await receive(i7, 25000, 'UPI', 'UPI 633877112233', 8);
await receive(r1, await bal(r1.id), 'CARD', 'POS 4521', 20);
await receive(r2, await bal(r2.id), 'UPI', 'UPI 634001223344', 11);
await receive(i8, 10000, 'CASH', 'Cash receipt #221', 5);
void i9; void i10; void i11; void po1; void b5; void b6;

// ---------- stock adjustments ----------
await call('/inventory/adjustments', { method: 'POST', body: { reason: 'Damaged', adjDate: d(26), notes: 'Water seepage in godown', lines: [{ itemId: I.led9.id, mode: 'REMOVE', qty: 6 }, { itemId: I.pipe.id, mode: 'REMOVE', qty: 4 }] } });
await call('/inventory/adjustments', { method: 'POST', body: { reason: 'Stock count correction', adjDate: d(14), notes: 'Monthly physical verification', lines: [{ itemId: I.tape.id, mode: 'REMOVE', qty: 7 }] } });
await call('/inventory/adjustments', { method: 'POST', body: { reason: 'Free sample / promotion', adjDate: d(8), notes: 'Samples to Metro Interiors', lines: [{ itemId: I.panel.id, mode: 'REMOVE', qty: 2 }] } }).catch(async () =>
  call('/inventory/adjustments', { method: 'POST', body: { reason: 'Damaged', adjDate: d(8), lines: [{ itemId: I.panel.id, mode: 'REMOVE', qty: 2 }] } }));
tick('stock adjustments'); tick('stock adjustments'); tick('stock adjustments');

// ---------- expenses ----------
const exp = [
  ['Rent', 'Laxmi Road Shop Owner', '', 60, 35000, 0, 'BANK_TRANSFER', false],
  ['Rent', 'Laxmi Road Shop Owner', '', 30, 35000, 0, 'BANK_TRANSFER', false],
  ['Utilities', 'MSEDCL Electricity', '', 45, 6200, 0, 'UPI', false],
  ['Utilities', 'MSEDCL Electricity', '', 15, 5850, 0, 'UPI', false],
  ['Freight & Transport', 'VRL Logistics Pune Branch', '27AABCV2233U1Z4', 27, 4500, 18, 'UPI', true],
  ['Telephone & Internet', 'Jio Fiber Business', '27AABCR1234J1Z5', 20, 1499, 18, 'UPI', true],
  ['Office & Operations', 'Om Stationers', '', 18, 850, 18, 'CASH', false],
  ['Professional Fees', 'Joshi & Associates, CA', '27AAFFJ5544K1Z3', 10, 7500, 18, 'NEFT_RTGS', true],
  ['Salaries & Wages', 'Staff salary — November', '', 8, 68000, 0, 'BANK_TRANSFER', false],
  ['Repairs & Maintenance', 'Shree Auto Works (delivery van)', '', 5, 3200, 18, 'CASH', false],
];
for (const [category, vendorName, vendorGstin, daysAgo, taxableAmount, gstRate, paymentMode, itcEligible] of exp) {
  await call('/expenses', { method: 'POST', body: { category, vendorName, vendorGstin, expenseDate: d(daysAgo), taxableAmount, gstRate, paymentMode, itcEligible } });
  tick('expenses');
}

// ---------- recurring invoice ----------
await call('/sales/recurring', {
  method: 'POST',
  body: { partyId: P.hotel.id, title: 'Hotel Sahyadri — monthly AMC', frequency: 'MONTHLY', nextRunDate: d(-22), amountEstimate: 7080, autoSend: false, docType: 'TAX_INVOICE', items: [L('amc', 1)] },
}).then(() => tick('recurring schedules')).catch((e) => console.log('recurring skipped:', e.message));

console.log(JSON.stringify({ companyId, email: EMAIL, created: count }, null, 2));
await pool.end();

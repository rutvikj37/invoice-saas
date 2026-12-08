import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { amount, decodeTallyBuffer, parseTallyFiles, quantity, rate, sanitizeTallyXml, tallyDate } from '../src/services/tally/tallyXmlParser.js';
import { buildMigrationPlan, snapGstRate, stateCodeFromName } from '../src/services/tally/tallyMapper.js';
import { financialYearForDate } from '../src/services/salesDocumentService.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const xml = fs.readFileSync(path.join(__dirname, 'fixtures/tally-sample.xml'));
const company = { state_code: '27', default_gst_rate: 18 };

test('value helpers handle Tally formats', () => {
  assert.equal(amount('-11,800.00'), -11800);
  assert.equal(amount('-$100.00 @ ₹83.10/$ = -₹8310.00'), -8310);
  assert.deepEqual(quantity(' 10 Nos'), { qty: 10, unit: 'Nos' });
  assert.deepEqual(quantity('2.500 Kgs = 5 Pkts'), { qty: 2.5, unit: 'Kgs' });
  assert.equal(rate('500.00/Nos'), 500);
  assert.equal(tallyDate('20250410'), '2025-04-10');
  assert.equal(tallyDate('1-Apr-2025'), '2025-04-01');
  assert.equal(sanitizeTallyXml('<A>&#4; Any & more</A>'), '<A> Any &amp; more</A>');
  assert.equal(snapGstRate(17.96), 18);
  assert.equal(stateCodeFromName('Jammu & Kashmir'), '01');
  assert.equal(financialYearForDate('2025-03-31'), 'FY 2024-25');
  assert.equal(financialYearForDate('2025-04-01'), 'FY 2025-26');
});

test('decodes UTF-16 LE exports (with and without BOM)', () => {
  const withBom = Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(xml.toString('utf8'), 'utf16le')]);
  const noBom = Buffer.from(xml.toString('utf8'), 'utf16le');
  assert.ok(decodeTallyBuffer(withBom).startsWith('<ENVELOPE>'));
  assert.ok(decodeTallyBuffer(noBom).startsWith('<ENVELOPE>'));
  const ds = parseTallyFiles([{ name: 'utf16.xml', buffer: withBom }]);
  assert.equal(ds.vouchers.length, 11);
});

test('parses masters and vouchers', () => {
  const ds = parseTallyFiles([{ name: 'sample.xml', buffer: xml }]);
  assert.equal(ds.ledgers.length, 14);
  assert.equal(ds.stockItems.length, 2);
  assert.equal(ds.vouchers.length, 11);
  const acme = ds.ledgers.find((l) => l.name === 'Acme Buyers');
  assert.equal(acme.gstin, '27AABCA1234K1Z5');
  assert.equal(acme.stateName, 'Maharashtra');
  assert.match(acme.address, /MIDC Andheri, Mumbai/);
  const bracket = ds.stockItems.find((s) => s.name === 'Steel Bracket');
  assert.equal(bracket.gstRate, 18);
  assert.equal(bracket.hsn, '7326');
  assert.equal(bracket.openingQty, 100);
});

test('builds a reconciled migration plan', () => {
  const ds = parseTallyFiles([{ name: 'sample.xml', buffer: xml }]);
  const plan = buildMigrationPlan(ds, company, { stockMode: 'CLOSING' });

  // Parties: customers & suppliers only; sub-group under Sundry Debtors resolved.
  const names = plan.parties.map((p) => p.name).sort();
  assert.deepEqual(names, ['Acme Buyers', 'Bad Gstin Retail', 'Karnataka Traders', 'Steel Supply Co']);
  const acme = plan.parties.find((p) => p.name === 'Acme Buyers');
  assert.equal(acme.type, 'CUSTOMER');
  assert.equal(acme.openingBalance, 5000); // Dr balance = receivable
  assert.equal(plan.parties.find((p) => p.name === 'Steel Supply Co').openingBalance, -3000);
  assert.equal(plan.parties.find((p) => p.name === 'Bad Gstin Retail').gstin, '');
  assert.equal(plan.parties.find((p) => p.name === 'Karnataka Traders').stateCode, '29');

  // Documents
  assert.equal(plan.sales.length, 5); // 4 invoices + 1 credit note
  assert.equal(plan.purchases.length, 1);
  assert.ok(plan.sales.every((d) => d.reconciled), JSON.stringify(plan.warnings));
  const si2 = plan.sales.find((d) => d.number === 'SI/002');
  assert.equal(si2.posCode, '29');
  assert.equal(si2.grandTotal, 2890);
  assert.deepEqual(si2.lines.map((l) => l.gstRate), [18, 12]);
  const si3 = plan.sales.find((d) => d.number === 'SI/003');
  assert.equal(si3.discount, 1000);
  assert.equal(si3.grandTotal, 10620);
  assert.equal(si3.lines[0].lineType, 'SERVICE');
  const si4 = plan.sales.find((d) => d.number === 'SI/004');
  assert.equal(si4.grandTotal, 12);
  assert.equal(si4.roundOffAdjust, 0.24);
  assert.equal(plan.sales.find((d) => d.number === 'CN/001').docType, 'CREDIT_NOTE');
  const pur = plan.purchases[0];
  assert.equal(pur.vendorInvoiceNo, 'SSC-991');
  assert.equal(pur.grandTotal, 17700);

  // Payments matched to bill references
  assert.equal(plan.payments.length, 3);
  const rc1 = plan.payments.find((p) => p.amount === 5900);
  assert.equal(rc1.direction, 'INCOMING');
  assert.equal(rc1.billName, 'SI/001');
  assert.equal(rc1.mode, 'NEFT_RTGS');
  assert.equal(plan.payments.find((p) => p.amount === 1000).mode, 'CASH');
  const py = plan.payments.find((p) => p.direction === 'OUTGOING');
  assert.equal(py.billName, 'SSC-991');
  assert.equal(py.mode, 'CHEQUE');

  // Skipped vouchers are reported
  assert.equal(plan.skipped['Cancelled vouchers'], 1);
  assert.ok(Object.keys(plan.skipped).some((k) => k.startsWith('Journal')));

  // Closing stock: bracket 100 + 50 − 10 − 3 + 1 = 138; bolts 1000 − 100 − 1 = 899
  assert.equal(plan.items.find((i) => i.name === 'Steel Bracket').stockQty, 138);
  assert.equal(plan.items.find((i) => i.name === 'Bolt M8').stockQty, 899);
  assert.equal(plan.items.find((i) => i.name === 'Steel Bracket').salePrice, 500);
  assert.equal(plan.items.find((i) => i.name === 'Steel Bracket').purchasePrice, 300);
});

test('date range and type filters', () => {
  const ds = parseTallyFiles([{ name: 'sample.xml', buffer: xml }]);
  const plan = buildMigrationPlan(ds, company, { from: '2025-04-12', to: '2025-04-30', include: { payments: false, purchases: false } });
  assert.deepEqual(plan.sales.map((d) => d.number).sort(), ['CN/001', 'SI/002', 'SI/003', 'SI/004']);
  assert.equal(plan.purchases.length, 0);
  assert.equal(plan.payments.length, 0);
  assert.equal(plan.period.from, '2025-04-15');
});

test('rejects files that are not Tally XML', () => {
  assert.throws(() => parseTallyFiles([{ name: 'x.xml', buffer: Buffer.from('<html></html>') }]), /does not look like a Tally/);
});

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { parseTallyFiles } from '../src/services/tally/tallyXmlParser.js';
import { buildMigrationPlan } from '../src/services/tally/tallyMapper.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const base = fs.readFileSync(path.join(__dirname, 'fixtures/tally-sample.xml'), 'utf8');
const company = { state_code: '27', default_gst_rate: 18 };

const extra = `
    <TALLYMESSAGE xmlns:UDF="TallyUDF">
     <VOUCHER VCHTYPE="Debit Note" ACTION="Create">
      <GUID>guid-v-dn-pr-1</GUID>
      <DATE>20250410</DATE>
      <VOUCHERTYPENAME>Debit Note</VOUCHERTYPENAME>
      <VOUCHERNUMBER>DN/001</VOUCHERNUMBER>
      <PARTYLEDGERNAME>Steel Supply Co</PARTYLEDGERNAME>
      <ALLINVENTORYENTRIES.LIST>
       <STOCKITEMNAME>Steel Bracket</STOCKITEMNAME><RATE>300.00/Nos</RATE><AMOUNT>1500.00</AMOUNT><BILLEDQTY> 5 Nos</BILLEDQTY>
      </ALLINVENTORYENTRIES.LIST>
      <LEDGERENTRIES.LIST>
       <LEDGERNAME>Steel Supply Co</LEDGERNAME><ISPARTYLEDGER>Yes</ISPARTYLEDGER><AMOUNT>-1770.00</AMOUNT>
       <BILLALLOCATIONS.LIST><NAME>SSC-991</NAME><BILLTYPE>Agst Ref</BILLTYPE><AMOUNT>-1770.00</AMOUNT></BILLALLOCATIONS.LIST>
      </LEDGERENTRIES.LIST>
      <LEDGERENTRIES.LIST><LEDGERNAME>CGST</LEDGERNAME><AMOUNT>135.00</AMOUNT></LEDGERENTRIES.LIST>
      <LEDGERENTRIES.LIST><LEDGERNAME>SGST</LEDGERNAME><AMOUNT>135.00</AMOUNT></LEDGERENTRIES.LIST>
     </VOUCHER>
    </TALLYMESSAGE>
    <TALLYMESSAGE xmlns:UDF="TallyUDF">
     <VOUCHER VCHTYPE="Sales" ACTION="Create">
      <GUID>guid-v-si-cess</GUID>
      <DATE>20250412</DATE>
      <VOUCHERTYPENAME>Sales</VOUCHERTYPENAME>
      <VOUCHERNUMBER>SI/CESS</VOUCHERNUMBER>
      <PARTYLEDGERNAME>Acme Buyers</PARTYLEDGERNAME>
      <ALLINVENTORYENTRIES.LIST>
       <STOCKITEMNAME>Steel Bracket</STOCKITEMNAME><RATE>500.00/Nos</RATE><AMOUNT>500.00</AMOUNT><BILLEDQTY> 1 Nos</BILLEDQTY>
       <ACCOUNTINGALLOCATIONS.LIST><LEDGERNAME>Sales GST</LEDGERNAME><AMOUNT>500.00</AMOUNT></ACCOUNTINGALLOCATIONS.LIST>
      </ALLINVENTORYENTRIES.LIST>
      <LEDGERENTRIES.LIST><LEDGERNAME>Acme Buyers</LEDGERNAME><ISPARTYLEDGER>Yes</ISPARTYLEDGER><AMOUNT>-600.00</AMOUNT></LEDGERENTRIES.LIST>
      <LEDGERENTRIES.LIST><LEDGERNAME>CGST</LEDGERNAME><AMOUNT>45.00</AMOUNT></LEDGERENTRIES.LIST>
      <LEDGERENTRIES.LIST><LEDGERNAME>SGST</LEDGERNAME><AMOUNT>45.00</AMOUNT></LEDGERENTRIES.LIST>
      <LEDGERENTRIES.LIST><LEDGERNAME>Compensation Cess</LEDGERNAME><AMOUNT>10.00</AMOUNT></LEDGERENTRIES.LIST>
     </VOUCHER>
    </TALLYMESSAGE>
`;
const xml = Buffer.from(base.replace('<!-- 7. Receipt', `${extra}\n    <!-- 7. Receipt`));

test('supplier debit note becomes a purchase return linked to its bill', () => {
  const plan = buildMigrationPlan(parseTallyFiles([{ name: 's.xml', buffer: xml }]), company, { stockMode: 'CLOSING' });
  assert.equal(plan.purchaseReturns.length, 1);
  const pr = plan.purchaseReturns[0];
  assert.equal(pr.docType, 'PURCHASE_RETURN');
  assert.equal(pr.number, 'DN/001');
  assert.equal(pr.grandTotal, 1770);
  assert.ok(pr.reconciled);
  assert.equal(pr.againstBill, 'SSC-991');
  assert.equal(plan.totals.purchaseReturns, 1770);
  assert.ok(!plan.warnings.some((w) => /purchase return/i.test(w.message || '')));
});

test('compensation cess is kept in the total and carried separately', () => {
  const plan = buildMigrationPlan(parseTallyFiles([{ name: 's.xml', buffer: xml }]), company, {});
  const si = plan.sales.find((d) => d.number === 'SI/CESS');
  assert.equal(si.cess, 10);
  assert.equal(si.grandTotal, 600);
  assert.ok(si.reconciled, JSON.stringify(plan.warnings.filter((w) => /SI\/CESS/.test(w.ref || ''))));
});

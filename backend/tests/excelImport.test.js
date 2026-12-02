import test from 'node:test';
import assert from 'node:assert/strict';
import ExcelJS from 'exceljs';
import {
  IMPORT_SCHEMAS,
  buildSampleWorkbook,
  normalizeHeader,
  parseImportFile,
} from '../src/services/excelImportService.js';

test('normalizeHeader strips punctuation, BOM, and normalizes spacing', () => {
  assert.equal(normalizeHeader('\uFEFFParty Name *'), 'party_name');
  assert.equal(normalizeHeader('HSN / SAC'), 'hsn_sac');
});

test('all 7 import modules build sample .xlsx workbooks with Data + Field Guide sheets and round-trip parse cleanly', async () => {
  const entities = Object.keys(IMPORT_SCHEMAS);
  assert.deepEqual(entities, [
    'parties',
    'items',
    'expenses',
    'sales_invoices',
    'purchase_bills',
    'purchase_orders',
    'payments',
  ]);

  for (const entity of entities) {
    const buf = await buildSampleWorkbook(entity);
    assert.ok(buf.length > 500, `${entity} sample buffer should be non-empty`);

    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(buf);
    assert.ok(wb.getWorksheet('Data'), `${entity} workbook missing Data sheet`);
    assert.ok(wb.getWorksheet('Field Guide'), `${entity} workbook missing Field Guide sheet`);

    const parsed = await parseImportFile(entity, buf, `${entity}-sample.xlsx`);
    assert.equal(parsed.length, IMPORT_SCHEMAS[entity].sampleRows.length);
  }
});

test('parseImportFile parses CSV with header aliases and quoted commas', async () => {
  const csv = '\uFEFF"Party Name","Party Type","Billing Address","GSTIN"\n"Apex Tech, LLP","CUSTOMER","Plot 10, Pune","27AAACA5678B1Z2"\n';
  const rows = await parseImportFile('parties', Buffer.from(csv, 'utf8'), 'parties.csv');
  assert.equal(rows.length, 1);
  assert.equal(rows[0].name, 'Apex Tech, LLP');
  assert.equal(rows[0].type, 'CUSTOMER');
  assert.equal(rows[0].billing_address, 'Plot 10, Pune');
  assert.equal(rows[0].gstin, '27AAACA5678B1Z2');
});

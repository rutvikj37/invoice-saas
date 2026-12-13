import test from 'node:test';
import assert from 'node:assert/strict';
import {
  computeSha256,
  detectFileSignature,
  UploadValidationError,
  validateUploadedFile,
} from '../src/services/documentValidationService.js';
import {
  signLocalFileAccess,
  verifyLocalFileAccess,
} from '../src/services/documentStorageService.js';
import {
  extractPurchaseInvoiceWithGemini,
  getGeminiHealth,
  normalizeDateString,
  normalizeGeminiInvoicePayload,
} from '../src/services/geminiInvoiceService.js';
import { env } from '../src/config/env.js';
import {
  computeExtractionConfidence,
  validateExtractedPurchaseInvoice,
} from '../src/services/gstValidationService.js';

test('validateUploadedFile accepts genuine PNG and computes SHA-256', () => {
  const pngBytes = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00]);
  const res = validateUploadedFile({
    originalname: 'invoice.png',
    mimetype: 'image/png',
    buffer: pngBytes,
  });
  assert.equal(res.detectedKind, 'png');
  assert.equal(res.canonicalMime, 'image/png');
  assert.equal(res.sha256Hash, computeSha256(pngBytes));
});

test('validateUploadedFile rejects spoofed extension/signature mismatch', () => {
  assert.throws(
    () =>
      validateUploadedFile({
        originalname: 'malicious.pdf',
        mimetype: 'application/pdf',
        buffer: Buffer.from('MZ\x90\x00not_a_real_pdf_file'),
      }),
    (err) => err instanceof UploadValidationError && err.code === 'INVALID_FILE_SIGNATURE'
  );
});

test('validateUploadedFile rejects password-protected PDF before queuing', () => {
  const encryptedPdf = Buffer.from('%PDF-1.7\n1 0 obj\n<< /Encrypt 2 0 R >>\nendobj\n%%EOF');
  assert.throws(
    () =>
      validateUploadedFile({
        originalname: 'encrypted.pdf',
        mimetype: 'application/pdf',
        buffer: encryptedPdf,
      }),
    (err) => err instanceof UploadValidationError && err.code === 'PASSWORD_PROTECTED_PDF'
  );
});

test('detectFileSignature detects PDF within header bytes', () => {
  assert.equal(detectFileSignature(Buffer.from('%PDF-1.5\n...')), 'pdf');
  assert.equal(detectFileSignature(Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0, 0, 0])), 'jpeg');
});

test('short-lived HMAC document URL tokens enforce expiry and tenant scope', () => {
  const { exp, sig } = signLocalFileAccess({ scanId: 42, companyId: 7, expiresInSec: 300 });
  assert.equal(verifyLocalFileAccess({ scanId: 42, companyId: 7, exp, sig }), true);
  assert.equal(verifyLocalFileAccess({ scanId: 43, companyId: 7, exp, sig }), false);
  assert.equal(verifyLocalFileAccess({ scanId: 42, companyId: 8, exp, sig }), false);
  assert.equal(verifyLocalFileAccess({ scanId: 42, companyId: 7, exp: 1000, sig }), false);
});

test('Gemini payload normalization and GST validation verify intra/inter-state invoices cleanly', () => {
  assert.equal(normalizeDateString('27/11/2026'), '2026-11-27');

  const normalized = normalizeGeminiInvoicePayload(
    {
      vendorName: 'Acme Engineering Pvt Ltd',
      vendorGstin: '24aabca8912k1z5',
      invoiceNumber: 'ACM/26-27/102',
      invoiceDate: '27/11/2026',
      placeOfSupplyCode: '27',
      taxableTotal: 10000,
      igstTotal: 1800,
      grandTotal: 11800,
      items: [
        { itemName: 'Hydraulic Valve', hsnSac: '8481', qty: 2, unit: 'Nos', rate: 5000, gstRate: 18 },
      ],
    },
    '27'
  );

  assert.equal(normalized.vendorGstin, '24AABCA8912K1Z5');
  assert.equal(normalized.invoiceDate, '2026-11-27');
  assert.equal(normalized.items[0].taxableAmount, 10000);

  const gstVal = validateExtractedPurchaseInvoice(normalized, '27');
  assert.equal(gstVal.supply_type, 'INTER_STATE');
  assert.equal(gstVal.vendor_gstin_valid, true);
  assert.equal(gstVal.vendor_gstin_state_name, 'Gujarat');
  assert.equal(gstVal.math_verified, true);

  const conf = computeExtractionConfidence(normalized, gstVal);
  assert.ok(conf.overall >= 0.9);
});

test('OpenAI API key powers AI scanner health and PDF/image extraction when Gemini key is absent', async () => {
  const prevGemini = env.geminiApiKey;
  const prevOpenAi = env.openaiApiKey;
  const prevFetch = globalThis.fetch;

  const calls = [];
  globalThis.fetch = async (url, init) => {
    calls.push({ url, init, body: JSON.parse(init.body) });
    return new Response(
      JSON.stringify({
        output_text: JSON.stringify({
          documentType: 'GST_TAX_INVOICE',
          pageCount: 1,
          vendorName: 'Bharat Cloud Hosting LLP',
          vendorGstin: '27AABCB3456D1Z4',
          invoiceNumber: 'BC-101',
          invoiceDate: '2026-04-15',
          placeOfSupplyCode: '27',
          taxableTotal: 1000,
          cgstTotal: 90,
          sgstTotal: 90,
          grandTotal: 1180,
          items: [{ itemName: 'Cloud VPS', hsnSac: '998315', qty: 1, rate: 1000, gstRate: 18, taxableAmount: 1000, cgstAmount: 90, sgstAmount: 90, lineTotal: 1180 }],
        }),
        usage: { input_tokens: 120, output_tokens: 80, total_tokens: 200 },
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } }
    );
  };

  try {
    env.geminiApiKey = '';
    env.openaiApiKey = 'sk-test-openai';

    const health = getGeminiHealth();
    assert.equal(health.configured, true);
    assert.equal(health.provider, 'openai');

    const pdfOut = await extractPurchaseInvoiceWithGemini({
      buffer: Buffer.from('%PDF-1.4 sample'),
      fileName: 'bill.pdf',
      mimeType: 'application/pdf',
      companyStateCode: '27',
    });
    assert.equal(pdfOut.processing_path, 'OPENAI_VISION');
    assert.equal(pdfOut.extracted_invoice.vendorName, 'Bharat Cloud Hosting LLP');
    assert.equal(calls[0].url, 'https://api.openai.com/v1/responses');
    assert.equal(calls[0].body.input[0].content[1].type, 'input_file');

    await extractPurchaseInvoiceWithGemini({
      buffer: Buffer.from([0x89, 0x50, 0x4e, 0x47]),
      fileName: 'bill.png',
      mimeType: 'image/png',
      companyStateCode: '27',
    });
    assert.equal(calls[1].body.input[0].content[1].type, 'input_image');
    assert.equal(calls[1].body.input[0].content[1].detail, 'high');
  } finally {
    env.geminiApiKey = prevGemini;
    env.openaiApiKey = prevOpenAi;
    globalThis.fetch = prevFetch;
  }
});

test('OpenAI extraction retries transient model access errors and falls back to gpt-4o-mini', async () => {
  const prevGemini = env.geminiApiKey;
  const prevOpenAi = env.openaiApiKey;
  const prevModel = env.openaiModel;
  const prevNodeEnv = env.nodeEnv;
  const prevFetch = globalThis.fetch;

  const modelsAttempted = [];
  globalThis.fetch = async (url, init) => {
    const body = JSON.parse(init.body);
    modelsAttempted.push(body.model);
    if (body.model === 'gpt-4o') {
      return new Response(
        JSON.stringify({ error: { message: 'Unable to verify model access right now. Please retry.' } }),
        { status: 500, headers: { 'Content-Type': 'application/json' } }
      );
    }
    return new Response(
      JSON.stringify({
        output_text: JSON.stringify({
          documentType: 'GST_TAX_INVOICE',
          pageCount: 1,
          vendorName: 'Akash Enterprises',
          vendorGstin: '08AALCR2857A1ZD',
          invoiceNumber: '501',
          invoiceDate: '2023-08-11',
          placeOfSupplyCode: '08',
          taxableTotal: 1100,
          cgstTotal: 27.5,
          sgstTotal: 27.5,
          grandTotal: 1055,
          items: [{ itemName: 'Apple normal', hsnSac: '0808', qty: 5, rate: 100, gstRate: 5, taxableAmount: 500, cgstAmount: 12.5, sgstAmount: 12.5, lineTotal: 525 }],
        }),
        usage: { input_tokens: 100, output_tokens: 60, total_tokens: 160 },
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } }
    );
  };

  try {
    env.geminiApiKey = '';
    env.openaiApiKey = 'sk-test-openai';
    env.openaiModel = 'gpt-4o';
    env.nodeEnv = 'test';

    const out = await extractPurchaseInvoiceWithGemini({
      buffer: Buffer.from([0x89, 0x50, 0x4e, 0x47]),
      fileName: 'images.jpeg',
      mimeType: 'image/jpeg',
      companyStateCode: '08',
    });

    assert.deepEqual(modelsAttempted, ['gpt-4o', 'gpt-4o', 'gpt-4o-mini']);
    assert.equal(out.model_telemetry.model_id, 'gpt-4o-mini');
    assert.equal(out.extracted_invoice.vendorName, 'Akash Enterprises');
  } finally {
    env.geminiApiKey = prevGemini;
    env.openaiApiKey = prevOpenAi;
    env.openaiModel = prevModel;
    env.nodeEnv = prevNodeEnv;
    globalThis.fetch = prevFetch;
  }
});

test('Invoice-level discount and line pre-tax rate reconcile deterministically', () => {
  const normalized = normalizeGeminiInvoicePayload(
    {
      documentType: 'GST_TAX_INVOICE',
      vendorName: 'Akash Enterprises',
      vendorGstin: '08AALCR2857A1ZD',
      invoiceNumber: 'S01',
      invoiceDate: '11/08/2023',
      placeOfSupplyCode: '08',
      taxableTotal: 1100,
      cgstTotal: 27.5,
      sgstTotal: 27.5,
      discountTotal: 100,
      grandTotal: 1055,
      items: [
        { itemName: 'Apple normal', qty: 5, rate: 105, taxableAmount: 500, gstRate: 5, cgstAmount: 12.5, sgstAmount: 12.5, lineTotal: 525 },
        { itemName: 'Orange', qty: 10, rate: 40, taxableAmount: 400, gstRate: 5, cgstAmount: 10, sgstAmount: 10, lineTotal: 420 },
        { itemName: 'Banana', qty: 5, rate: 40, taxableAmount: 200, gstRate: 5, cgstAmount: 5, sgstAmount: 5, lineTotal: 210 },
      ],
    },
    '08'
  );

  assert.equal(normalized.items[0].rate, 100);
  const gstVal = validateExtractedPurchaseInvoice(normalized, '08');
  assert.equal(gstVal.math_verified, true);
  assert.equal(gstVal.grand_total_expected, 1055);
  assert.equal(gstVal.discrepancy_amount, 0);
});

function formNet(n) {
  const gross = n.items.reduce((s, it) => {
    const g = Math.round(it.qty * it.rate * 100) / 100;
    const t = Math.round((g - Math.round(g * (it.discountPct || 0)) / 100) * 100) / 100;
    return s + t + (t * it.gstRate) / 100;
  }, 0);
  return Math.round(gross - n.discountTotal);
}

test('Scanner autofill: line discount is kept as a discount % so the form total matches the bill', () => {
  const n = normalizeGeminiInvoicePayload({
    vendorName: 'Shree Traders', vendorGstin: '27AABCB3456D1Z4', invoiceNumber: 'ST-9', placeOfSupplyCode: '27',
    taxableTotal: 900, cgstTotal: 81, sgstTotal: 81, grandTotal: 1062,
    items: [{ itemName: 'Cable', qty: 10, rate: 100, discountPct: 10, taxableAmount: 900, gstRate: 18, cgstAmount: 81, sgstAmount: 81, lineTotal: 1062 }],
  }, '27');
  assert.equal(n.items[0].rate, 100);
  assert.equal(n.items[0].discountPct, 10);
  assert.equal(formNet(n), 1062);
});

test('Scanner autofill: GST % comes from the printed tax amounts, not a guessed 18%', () => {
  const n = normalizeGeminiInvoicePayload({
    vendorName: 'Fresh Foods', invoiceNumber: 'FF-1', placeOfSupplyCode: '27', grandTotal: 1050,
    items: [{ itemName: 'Rice', qty: 10, rate: 100, taxableAmount: 1000, gstRate: 18, cgstAmount: 25, sgstAmount: 25 }],
  }, '27');
  assert.equal(n.items[0].gstRate, 5);
  assert.equal(formNet(n), 1050);
});

test('Scanner autofill: tax-inclusive (MRP) rates are converted to pre-tax rates', () => {
  const n = normalizeGeminiInvoicePayload({
    vendorName: 'Mart', invoiceNumber: 'M-77', placeOfSupplyCode: '27', grandTotal: 2360,
    items: [{ itemName: 'Soap box', qty: 20, rate: 118, gstRate: 18 }],
  }, '27');
  assert.equal(n.reconciliation, 'RATES_WERE_TAX_INCLUSIVE');
  assert.equal(n.items[0].rate, 100);
  assert.equal(formNet(n), 2360);
});

test('Scanner autofill: a bill discount already inside the line amounts is not subtracted twice', () => {
  const n = normalizeGeminiInvoicePayload({
    vendorName: 'Mart', invoiceNumber: 'M-78', placeOfSupplyCode: '27', discountTotal: 100, grandTotal: 1180,
    items: [{ itemName: 'Tray', qty: 10, rate: 100, gstRate: 18 }],
  }, '27');
  assert.equal(n.discountTotal, 0);
  assert.equal(formNet(n), 1180);
});

test('Scanner autofill: a small printed bill discount already in the lines is dropped even within tolerance', () => {
  // Novaara bill as gpt-5.4 reads it: header "Discount @0.23% Rs 6.15" is already netted into the taxable values.
  const n = normalizeGeminiInvoicePayload({
    vendorName: 'NOVAARA VENTUR', invoiceNumber: 'INVH/050393', placeOfSupplyCode: '27',
    taxableTotal: 2669, cgstTotal: 240.21, sgstTotal: 240.21, roundOff: -0.42, discountTotal: 6.15,
    grandTotal: 3149, creditAdjustment: 305, amountPayable: 2844,
    items: [
      { itemName: 'RADICOOL ESSENTIAL', qty: 4, rate: 234.35, taxableAmount: 935.23, cgstAmount: 84.17, sgstAmount: 84.17, gstRate: 18 },
      { itemName: 'CRB PLUS 4X5L', qty: 1, rate: 1355.42, taxableAmount: 1352.31, cgstAmount: 121.71, sgstAmount: 121.71, gstRate: 18 },
      { itemName: 'ACTIV SCT+GR', qty: 1, rate: 385.46, taxableAmount: 381.46, cgstAmount: 34.33, sgstAmount: 34.33, gstRate: 18 },
    ],
  }, '27');
  assert.equal(n.discountTotal, 0);
  assert.equal(n.grandTotal, 3149);
  assert.equal(n.creditAdjustment, 305);
  assert.ok(Math.abs(formNet(n) - 3149) <= 1);
});

// Real distributor bill (NOVAARA VENTUR INVH/050393): MRP + Rate columns, 0.23% discount, scheme on one line,
// Grand Total 3149 then a credit-note adjustment of 305 -> Amount Payable 2844.
const novaaraBill = (overrides = {}) => ({
  vendorName: 'NOVAARA VENTUR', vendorGstin: '27AAWFN0072D1Z7', invoiceNumber: 'INVH/050393', placeOfSupplyCode: '27',
  taxableTotal: 2669, cgstTotal: 240.21, sgstTotal: 240.21, grandTotal: 3149, creditAdjustment: 305, creditNoteRef: 'CN/024382', amountPayable: 2844,
  items: [
    { itemName: '3442693 RADICOOL ESSENTIAL 20X1L', qty: 4, unit: 'Pack', rate: 234.35, mrp: 367, taxableAmount: 935.23, gstRate: 18, cgstAmount: 84.17, sgstAmount: 84.17 },
    { itemName: '3442930 CRB ESS 15W40 CI-4 PLUS 4X5L', qty: 1, unit: 'Pack', rate: 1355.42, mrp: 1999, taxableAmount: 1352.31, gstRate: 18, cgstAmount: 121.71, sgstAmount: 121.71 },
    { itemName: '3442521 ACTIV SCT+GR 12X.8ML', qty: 1, unit: 'Pack', rate: 385.46, mrp: 535, schemeDiscount: 3.12, taxableAmount: 381.46, gstRate: 18, cgstAmount: 34.33, sgstAmount: 34.33 },
  ],
  ...overrides,
});

test('Scanner autofill: distributor bill keeps printed rates, adds discount % and matches 3149', () => {
  const n = normalizeGeminiInvoicePayload(novaaraBill(), '27');
  assert.deepEqual(n.items.map((it) => it.rate), [234.35, 1355.42, 385.46]);
  assert.ok(n.items.every((it) => it.discountPct > 0 && it.discountPct < 1.2));
  assert.ok(Math.abs(formNet(n) - 3149) <= 1);
  assert.equal(n.creditAdjustment, 305);
});

test('Scanner autofill: grand total read as Amount Payable is restored to the invoice value', () => {
  const n = normalizeGeminiInvoicePayload(novaaraBill({ grandTotal: 2844, amountPayable: 0 }), '27');
  assert.equal(n.grandTotal, 3149);
  assert.equal(n.amountPayable, 2844);
});

test('Scanner autofill: lines above the printed taxable total get the missing discount spread over them', () => {
  const n = normalizeGeminiInvoicePayload({
    vendorName: 'Dist', invoiceNumber: 'D-1', placeOfSupplyCode: '27', taxableTotal: 900, cgstTotal: 81, sgstTotal: 81, grandTotal: 1062,
    items: [
      { itemName: 'A', qty: 2, rate: 300, gstRate: 18 },
      { itemName: 'B', qty: 4, rate: 100, gstRate: 18 },
    ],
  }, '27');
  assert.equal(n.reconciliation, 'LINE_DISCOUNT_ADDED');
  assert.equal(n.items[0].discountPct, 10);
  assert.ok(Math.abs(formNet(n) - 1062) <= 1);
});

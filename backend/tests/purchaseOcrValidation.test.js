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

import { env } from '../config/env.js';
import { getStateName, round2 } from './gstEngine.js';
import { computeExtractionConfidence, validateExtractedPurchaseInvoice } from './gstValidationService.js';

const RESPONSE_SCHEMA = {
  type: 'OBJECT',
  properties: {
    documentType: { type: 'STRING', description: 'GST_TAX_INVOICE, NON_GST_INVOICE, SUPPLIER_BILL, or UNKNOWN' },
    pageCount: { type: 'INTEGER' },
    vendorName: { type: 'STRING' },
    vendorGstin: { type: 'STRING' },
    vendorStateCode: { type: 'STRING' },
    buyerName: { type: 'STRING' },
    buyerGstin: { type: 'STRING' },
    invoiceNumber: { type: 'STRING' },
    invoiceDate: { type: 'STRING', description: 'ISO YYYY-MM-DD' },
    dueDate: { type: 'STRING', description: 'ISO YYYY-MM-DD or empty' },
    poNumber: { type: 'STRING' },
    placeOfSupplyCode: { type: 'STRING', description: '2-digit Indian state code e.g. 27, 24' },
    placeOfSupplyName: { type: 'STRING' },
    supplyType: { type: 'STRING', description: 'INTRA_STATE, INTER_STATE, NON_GST, or UNKNOWN' },
    subtotal: { type: 'NUMBER' },
    discountTotal: { type: 'NUMBER' },
    taxableTotal: { type: 'NUMBER' },
    cgstTotal: { type: 'NUMBER' },
    sgstTotal: { type: 'NUMBER' },
    igstTotal: { type: 'NUMBER' },
    roundOff: { type: 'NUMBER' },
    grandTotal: { type: 'NUMBER' },
    rawSummaryMarkdown: { type: 'STRING' },
    warnings: { type: 'ARRAY', items: { type: 'STRING' } },
    items: {
      type: 'ARRAY',
      items: {
        type: 'OBJECT',
        properties: {
          lineNo: { type: 'INTEGER' },
          itemName: { type: 'STRING' },
          hsnSac: { type: 'STRING' },
          qty: { type: 'NUMBER' },
          unit: { type: 'STRING' },
          rate: { type: 'NUMBER' },
          discountPct: { type: 'NUMBER' },
          taxableAmount: { type: 'NUMBER' },
          gstRate: { type: 'NUMBER' },
          cgstAmount: { type: 'NUMBER' },
          sgstAmount: { type: 'NUMBER' },
          igstAmount: { type: 'NUMBER' },
          lineTotal: { type: 'NUMBER' },
        },
        required: ['itemName', 'qty', 'rate', 'gstRate'],
      },
    },
  },
  required: ['vendorName', 'invoiceNumber', 'grandTotal', 'items'],
};

export function normalizeDateString(raw) {
  if (!raw) return '';
  const s = String(raw).trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
  const dmy = s.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{2,4})$/);
  if (dmy) {
    const day = dmy[1].padStart(2, '0');
    const month = dmy[2].padStart(2, '0');
    const year = dmy[3].length === 2 ? `20${dmy[3]}` : dmy[3];
    return `${year}-${month}-${day}`;
  }
  const parsed = new Date(s);
  if (!Number.isNaN(parsed.getTime())) {
    return parsed.toISOString().slice(0, 10);
  }
  return '';
}

export function normalizeGeminiInvoicePayload(raw, fallbackStateCode = '27') {
  const obj = raw && typeof raw === 'object' ? raw : {};
  const vGstin = String(obj.vendorGstin || '').trim().toUpperCase();
  const bGstin = String(obj.buyerGstin || '').trim().toUpperCase();
  const posCodeRaw = String(obj.placeOfSupplyCode || obj.vendorStateCode || (vGstin.length >= 2 ? vGstin.slice(0, 2) : fallbackStateCode)).replace(/\D/g, '');
  const posCode = posCodeRaw ? posCodeRaw.padStart(2, '0').slice(0, 2) : String(fallbackStateCode || '27').padStart(2, '0');

  const items = Array.isArray(obj.items)
    ? obj.items
        .filter((it) => it && String(it.itemName || '').trim())
        .map((it, idx) => {
          const qty = Number(it.qty || 1);
          const rate = round2(Number(it.rate || 0));
          const discountPct = round2(Number(it.discountPct || 0));
          const gstRate = round2(Number(it.gstRate ?? 18));
          const taxableAmount = round2(
            Number(it.taxableAmount || 0) > 0 ? Number(it.taxableAmount) : qty * rate * (1 - discountPct / 100)
          );
          const cgstAmount = round2(Number(it.cgstAmount || 0));
          const sgstAmount = round2(Number(it.sgstAmount || 0));
          const igstAmount = round2(Number(it.igstAmount || 0));
          const lineTotal = round2(
            Number(it.lineTotal || 0) > 0
              ? Number(it.lineTotal)
              : taxableAmount + cgstAmount + sgstAmount + igstAmount
          );
          return {
            lineNo: Number(it.lineNo || idx + 1),
            itemName: String(it.itemName).trim().slice(0, 190),
            hsnSac: String(it.hsnSac || '').trim().slice(0, 20),
            qty,
            unit: String(it.unit || 'Nos').trim().slice(0, 24) || 'Nos',
            rate,
            discountPct,
            taxableAmount,
            gstRate,
            cgstAmount,
            sgstAmount,
            igstAmount,
            lineTotal,
            confidence: 0.92,
          };
        })
    : [];

  return {
    documentType: obj.documentType || 'GST_TAX_INVOICE',
    vendorName: String(obj.vendorName || '').trim(),
    vendorGstin: vGstin,
    vendorStateCode: vGstin.length >= 2 ? vGstin.slice(0, 2) : posCode,
    buyerGstin: bGstin,
    invoiceNumber: String(obj.invoiceNumber || '').trim(),
    invoiceDate: normalizeDateString(obj.invoiceDate) || new Date().toISOString().slice(0, 10),
    dueDate: normalizeDateString(obj.dueDate),
    poNumber: String(obj.poNumber || '').trim(),
    stateCode: vGstin.length >= 2 ? vGstin.slice(0, 2) : posCode,
    placeOfSupplyCode: posCode,
    placeOfSupplyName: String(obj.placeOfSupplyName || getStateName(posCode)).trim(),
    supplyType: obj.supplyType || 'UNKNOWN',
    subtotal: round2(Number(obj.subtotal || 0)),
    discountTotal: round2(Number(obj.discountTotal || 0)),
    taxableTotal: round2(Number(obj.taxableTotal || 0)),
    cgstTotal: round2(Number(obj.cgstTotal || 0)),
    sgstTotal: round2(Number(obj.sgstTotal || 0)),
    igstTotal: round2(Number(obj.igstTotal || 0)),
    roundOff: round2(Number(obj.roundOff || 0)),
    grandTotal: round2(Number(obj.grandTotal || 0)),
    items,
  };
}

export function getGeminiHealth() {
  return {
    reachable: true,
    engine: 'TechX AI Document Engine',
    configured: Boolean(env.geminiApiKey),
    status: env.geminiApiKey ? 'ok' : 'unavailable',
    error: env.geminiApiKey ? null : 'AI document scanner is not enabled yet.',
  };
}

export async function extractPurchaseInvoiceWithGemini({
  buffer,
  fileName,
  mimeType,
  companyGstin = '',
  companyStateCode = '27',
}) {
  if (!env.geminiApiKey) {
    throw new Error('AI document extraction is not configured yet. Use Manual Purchase Entry or contact support.');
  }

  const prompt = [
    'You are an expert Indian GST Purchase Invoice accountant and OCR parser.',
    'Extract all fields accurately from this supplier invoice / bill document (PDF, PNG, or JPEG).',
    companyGstin
      ? `Our company (the BUYER / Recipient) has GSTIN "${companyGstin}" and State Code "${companyStateCode}". Do NOT mistake our GSTIN for the supplier's vendorGstin.`
      : `Our company state code is "${companyStateCode}".`,
    'Rules:',
    '- Return dates in YYYY-MM-DD format.',
    '- Extract every line item (itemName, hsnSac, qty, unit, rate, discountPct, taxableAmount, gstRate, cgstAmount, sgstAmount, igstAmount, lineTotal).',
    '- Set pageCount to the actual number of pages visible in the document.',
    '- Populate rawSummaryMarkdown with a clean Markdown summary of extracted header + line items table + totals.',
    '- If it is a Non-GST bill/invoice without GSTIN/tax, set gstRate = 0 and documentType = "NON_GST_INVOICE".',
  ].join('\n');

  const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(env.geminiModel)}:generateContent?key=${encodeURIComponent(env.geminiApiKey)}`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), env.geminiTimeoutMs);
  const t0 = Date.now();

  try {
    const res = await fetch(endpoint, {
      method: 'POST',
      signal: controller.signal,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        contents: [
          {
            role: 'user',
            parts: [
              { text: prompt },
              {
                inline_data: {
                  mime_type: mimeType || 'application/pdf',
                  data: buffer.toString('base64'),
                },
              },
            ],
          },
        ],
        generationConfig: {
          temperature: 0.1,
          responseMimeType: 'application/json',
          responseSchema: RESPONSE_SCHEMA,
        },
      }),
    });

    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(`AI extraction service failed (${res.status}).`);
    }

    const text = data?.candidates?.[0]?.content?.parts?.[0]?.text || '';
    if (!text) {
      throw new Error('AI extraction engine returned an empty response.');
    }

    let rawJson;
    try {
      rawJson = JSON.parse(text);
    } catch {
      const cleaned = text.replace(/^```json\s*/i, '').replace(/```$/i, '').trim();
      rawJson = JSON.parse(cleaned);
    }

    const inferenceDurationMs = Date.now() - t0;
    const extracted = normalizeGeminiInvoicePayload(rawJson, companyStateCode);
    const gstValidation = validateExtractedPurchaseInvoice(extracted, companyStateCode);
    const confidence = computeExtractionConfidence(extracted, gstValidation);
    const usage = data?.usageMetadata || {};

    return {
      status: 'READY_FOR_REVIEW',
      file_name: fileName,
      page_count: Math.max(1, Number(rawJson.pageCount || 1)),
      processing_path: 'TECHX_AI',
      extracted_invoice: extracted,
      gst_validation: gstValidation,
      confidence,
      raw_markdown: String(rawJson.rawSummaryMarkdown || ''),
      raw_json: rawJson,
      warnings: Array.isArray(rawJson.warnings) ? rawJson.warnings : [],
      model_telemetry: {
        model_id: 'TechX AI Engine',
        pipeline_version: 'v2.5',
        device_used: 'cloud',
        inference_duration_ms: inferenceDurationMs,
        prompt_tokens: usage.promptTokenCount || null,
        output_tokens: usage.candidatesTokenCount || null,
        total_tokens: usage.totalTokenCount || null,
      },
    };
  } finally {
    clearTimeout(timer);
  }
}

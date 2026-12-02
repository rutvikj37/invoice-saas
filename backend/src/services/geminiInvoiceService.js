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
          const rawRate = round2(Number(it.rate || 0));
          const discountPct = round2(Number(it.discountPct || 0));
          const taxableAmount = round2(
            Number(it.taxableAmount || 0) > 0 ? Number(it.taxableAmount) : qty * rawRate * (1 - discountPct / 100)
          );
          const cgstAmount = round2(Number(it.cgstAmount || 0));
          const sgstAmount = round2(Number(it.sgstAmount || 0));
          const igstAmount = round2(Number(it.igstAmount || 0));
          const lineTaxTotal = round2(cgstAmount + sgstAmount + igstAmount);
          const inferredGstRate = taxableAmount > 0 && lineTaxTotal > 0 ? round2((lineTaxTotal / taxableAmount) * 100) : null;
          const gstRate = round2(Number(it.gstRate ?? inferredGstRate ?? 18));
          const lineTotal = round2(
            Number(it.lineTotal || 0) > 0
              ? Number(it.lineTotal)
              : taxableAmount + cgstAmount + sgstAmount + igstAmount
          );
          const taxableExpectedFromTotal = lineTotal > 0 && lineTaxTotal === 0 ? round2(lineTotal / (1 + gstRate / 100)) : round2(lineTotal - lineTaxTotal);
          const rate =
            discountPct === 0 &&
            qty > 0 &&
            taxableAmount > 0 &&
            Math.abs(qty * rawRate - taxableAmount) > 1 &&
            (lineTotal <= 0 || Math.abs(taxableAmount - taxableExpectedFromTotal) <= Math.max(2, lineTotal * 0.05))
              ? round2(taxableAmount / qty)
              : rawRate;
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

export function resolveAiProvider() {
  if (env.aiProvider === 'openai' && env.openaiApiKey) return 'openai';
  if (env.aiProvider === 'gemini' && env.geminiApiKey) return 'gemini';
  if (env.geminiApiKey) return 'gemini';
  if (env.openaiApiKey) return 'openai';
  return null;
}

export function getGeminiHealth() {
  const provider = resolveAiProvider();
  return {
    reachable: true,
    engine: 'TechX AI Document Engine',
    provider: provider || 'none',
    configured: Boolean(provider),
    status: provider ? 'ok' : 'unavailable',
    error: provider ? null : 'AI document scanner is not enabled yet.',
  };
}

function parseJsonResponse(text) {
  try {
    return JSON.parse(text);
  } catch {
    const cleaned = String(text || '').replace(/^```json\s*/i, '').replace(/```$/i, '').trim();
    return JSON.parse(cleaned);
  }
}

async function callGeminiExtraction({ prompt, buffer, mimeType, signal }) {
  const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(env.geminiModel)}:generateContent?key=${encodeURIComponent(env.geminiApiKey)}`;
  const res = await fetch(endpoint, {
    method: 'POST',
    signal,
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
  const usage = data?.usageMetadata || {};
  return {
    rawJson: parseJsonResponse(text),
    processingPath: 'GEMINI_2_5_FLASH',
    modelId: env.geminiModel,
    usage: {
      prompt_tokens: usage.promptTokenCount || null,
      output_tokens: usage.candidatesTokenCount || null,
      total_tokens: usage.totalTokenCount || null,
    },
  };
}

function isTransientAiError(status, message = '') {
  const msg = String(message || '');
  if (status === 401 || /invalid_api_key|incorrect api key|insufficient_quota/i.test(msg)) {
    return false;
  }
  return (
    status === 429 ||
    status >= 500 ||
    /verify model access|model_not_found|temporarily|try again|please retry|overloaded|rate limit|timeout/i.test(msg)
  );
}

function waitMs(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function callOpenAiExtraction({ prompt, buffer, fileName, mimeType, signal }) {
  const mime = mimeType || 'application/pdf';
  const b64 = buffer.toString('base64');
  const filePart = mime === 'application/pdf'
    ? { type: 'input_file', filename: fileName || 'invoice.pdf', file_data: `data:application/pdf;base64,${b64}` }
    : { type: 'input_image', image_url: `data:${mime};base64,${b64}`, detail: 'high' };

  const jsonPrompt = `${prompt}\n\nRespond ONLY with a valid JSON object matching these keys:\n${JSON.stringify({
    documentType: 'GST_TAX_INVOICE | NON_GST_INVOICE | SUPPLIER_BILL | UNKNOWN',
    pageCount: 1,
    vendorName: 'string',
    vendorGstin: 'string',
    vendorStateCode: '2-digit string',
    buyerName: 'string',
    buyerGstin: 'string',
    invoiceNumber: 'string',
    invoiceDate: 'YYYY-MM-DD',
    dueDate: 'YYYY-MM-DD or empty',
    poNumber: 'string',
    placeOfSupplyCode: '2-digit string',
    placeOfSupplyName: 'string',
    supplyType: 'INTRA_STATE | INTER_STATE | NON_GST | UNKNOWN',
    subtotal: 0,
    discountTotal: 0,
    taxableTotal: 0,
    cgstTotal: 0,
    sgstTotal: 0,
    igstTotal: 0,
    roundOff: 0,
    grandTotal: 0,
    rawSummaryMarkdown: 'string',
    warnings: ['string'],
    items: [
      {
        lineNo: 1,
        itemName: 'string',
        hsnSac: 'string',
        qty: 1,
        unit: 'Nos',
        rate: 0,
        discountPct: 0,
        taxableAmount: 0,
        gstRate: 18,
        cgstAmount: 0,
        sgstAmount: 0,
        igstAmount: 0,
        lineTotal: 0,
      },
    ],
  })}`;

  const primaryModel = env.openaiModel || 'gpt-4o';
  const candidateModels = primaryModel === 'gpt-4o-mini'
    ? [primaryModel, primaryModel]
    : [primaryModel, primaryModel, 'gpt-4o-mini'];

  let lastError = null;
  for (let i = 0; i < candidateModels.length; i += 1) {
    const model = candidateModels[i];
    if (i > 0) {
      await waitMs(env.nodeEnv === 'test' ? 10 : 600 * i);
    }

    const res = await fetch('https://api.openai.com/v1/responses', {
      method: 'POST',
      signal,
      headers: {
        Authorization: `Bearer ${env.openaiApiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        model,
        temperature: 0,
        input: [
          {
            role: 'user',
            content: [{ type: 'input_text', text: jsonPrompt }, filePart],
          },
        ],
        text: { format: { type: 'json_object' } },
      }),
    });

    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      const msg = data?.error?.message || `AI extraction service failed (${res.status}).`;
      lastError = new Error(msg);
      if (isTransientAiError(res.status, msg) && i < candidateModels.length - 1) {
        continue;
      }
      throw lastError;
    }

    const outputText =
      data?.output_text ||
      (Array.isArray(data?.output)
        ? data.output.flatMap((o) => o?.content || []).find((c) => c?.type === 'output_text')?.text
        : '') ||
      '';
    if (!outputText) {
      throw new Error('AI extraction engine returned an empty response.');
    }

    const usage = data?.usage || {};
    return {
      rawJson: parseJsonResponse(outputText),
      processingPath: 'OPENAI_VISION',
      modelId: model,
      usage: {
        prompt_tokens: usage.input_tokens || null,
        output_tokens: usage.output_tokens || null,
        total_tokens: usage.total_tokens || null,
      },
    };
  }

  throw lastError || new Error('AI extraction service failed.');
}

export async function extractPurchaseInvoiceWithGemini({
  buffer,
  fileName,
  mimeType,
  companyGstin = '',
  companyStateCode = '27',
}) {
  const provider = resolveAiProvider();
  if (!provider) {
    throw new Error('AI document extraction is not configured yet. Use Manual Purchase Entry or contact support.');
  }

  const prompt = [
    'You are an expert Indian GST Purchase Invoice accountant and high-precision OCR parser.',
    'Extract every field verbatim from this supplier invoice / bill document (PDF, PNG, or JPEG).',
    companyGstin
      ? `Our company (the BUYER / Recipient) has GSTIN "${companyGstin}" and State Code "${companyStateCode}". Do NOT mistake our GSTIN for the supplier's vendorGstin.`
      : `Our company state code is "${companyStateCode}".`,
    'Strict Accuracy Rules:',
    '- GSTIN format is ALWAYS 15 characters: 2 state digits (01-38) + 5 letters + 4 digits + 1 letter + 1 alphanumeric + Z + 1 alphanumeric (e.g. 08AALCR2857A1ZD). Never replace leading digits like 08 with state letters like GJ. Read each character carefully.',
    '- Set buyerGstin ONLY to a 15-character GSTIN if printed under Bill To / Buyer; if absent or not a GSTIN, set buyerGstin to "". Never put a city/state name like RAJASTHAN into buyerGstin.',
    '- Return dates in YYYY-MM-DD format.',
    '- Extract each line item verbatim: rate MUST be the pre-tax unit price printed in Price/Unit or Rate column (never confuse Line Total or tax-inclusive price with Unit Rate). Verify qty * rate equals taxableAmount, and lineTotal equals taxableAmount + tax (e.g. if qty=10, tax=5%, Amount=420, then taxableAmount=400 and rate=40).',
    '- Extract the exact GST % per item (e.g. 5, 12, 18, 28, or 0). If the invoice shows "5%" or "CGST @2.5% + SGST @2.5%", set gstRate = 5 (NOT 18).',
    '- Extract discountTotal if a bill-level Discount is shown, and exact taxableTotal, cgstTotal, sgstTotal, igstTotal, and final Total Amount as grandTotal.',
    '- Set pageCount to the actual number of pages visible in the document.',
    '- Populate rawSummaryMarkdown with a clean Markdown summary of extracted header + line items table + totals.',
    '- If it is a Non-GST bill/invoice without GSTIN/tax, set gstRate = 0 and documentType = "NON_GST_INVOICE".',
  ].join('\n');

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), env.geminiTimeoutMs);
  const t0 = Date.now();

  try {
    const out =
      provider === 'openai'
        ? await callOpenAiExtraction({ prompt, buffer, fileName, mimeType, signal: controller.signal })
        : await callGeminiExtraction({ prompt, buffer, mimeType, signal: controller.signal });

    const inferenceDurationMs = Date.now() - t0;
    const extracted = normalizeGeminiInvoicePayload(out.rawJson, companyStateCode);
    const gstValidation = validateExtractedPurchaseInvoice(extracted, companyStateCode);
    const confidence = computeExtractionConfidence(extracted, gstValidation);

    return {
      status: 'READY_FOR_REVIEW',
      file_name: fileName,
      page_count: Math.max(1, Number(out.rawJson.pageCount || 1)),
      processing_path: out.processingPath,
      extracted_invoice: extracted,
      gst_validation: gstValidation,
      confidence,
      raw_markdown: String(out.rawJson.rawSummaryMarkdown || ''),
      raw_json: out.rawJson,
      warnings: Array.isArray(out.rawJson.warnings) ? out.rawJson.warnings : [],
      model_telemetry: {
        model_id: out.modelId || 'TechX AI Engine',
        pipeline_version: 'v2.5',
        device_used: 'cloud',
        inference_duration_ms: inferenceDurationMs,
        ...out.usage,
      },
    };
  } finally {
    clearTimeout(timer);
  }
}

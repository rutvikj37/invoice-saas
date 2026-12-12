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
    grandTotal: { type: 'NUMBER', description: 'Invoice value (Grand Total) BEFORE any credit note / advance adjustment' },
    creditAdjustment: { type: 'NUMBER', description: 'Credit note / advance / credit adjustment subtracted after Grand Total, else 0' },
    creditNoteRef: { type: 'STRING' },
    amountPayable: { type: 'NUMBER', description: 'Final Amount Payable after credit adjustment' },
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
          rate: { type: 'NUMBER', description: 'Pre-tax price per unit of qty from the Rate column, NOT the MRP' },
          mrp: { type: 'NUMBER', description: 'MRP column if printed, else 0' },
          discountPct: { type: 'NUMBER' },
          schemeDiscount: { type: 'NUMBER', description: 'Scheme / flat / trade discount amount on this line, else 0' },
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

const GST_SLABS = [0, 0.1, 0.25, 1, 1.5, 3, 5, 6, 7.5, 12, 18, 28, 40];

function round4(n) {
  return Math.round((Number(n) + Number.EPSILON) * 10000) / 10000;
}

// Rate implied by printed tax / taxable, snapped to the nearest GST slab when it is close (rounding on the bill).
function snapGstRate(pct) {
  if (!Number.isFinite(pct) || pct <= 0) return null;
  const nearest = GST_SLABS.reduce((best, s) => (Math.abs(s - pct) < Math.abs(best - pct) ? s : best), GST_SLABS[0]);
  return Math.abs(nearest - pct) <= 0.6 ? nearest : round2(pct);
}

// Taxable value of a line exactly as the bill engine computes it: qty x rate less the line discount %.
function lineTaxable(it) {
  const gross = round2(it.qty * it.rate);
  return round2(gross - round2((gross * Number(it.discountPct || 0)) / 100));
}

// Same arithmetic the review form and purchase bill use: sum(line taxable x (1 + gst%)) - bill discount.
function formGrandTotal(items, discount) {
  const gross = items.reduce((s, it) => {
    const taxable = lineTaxable(it);
    return s + taxable + round2((taxable * it.gstRate) / 100);
  }, 0);
  return round2(gross - discount);
}

// Discount % that turns qty x rate into the wanted taxable value (4 decimals so the amount comes out to the paisa).
function discountPctFor(it, wantedTaxable) {
  const gross = it.qty * it.rate;
  if (!(gross > 0) || wantedTaxable >= gross - 0.005) return 0;
  return round4((1 - wantedTaxable / gross) * 100);
}

/**
 * Make the autofilled lines add up to the Grand Total printed on the bill. Each correction is applied only when
 * it makes the totals match; otherwise the data is left alone and the review form shows a mismatch warning.
 *  - grandTotal read as the Amount Payable after a credit-note adjustment -> restore the invoice value
 *  - bill discount the line amounts already include -> drop it
 *  - lines add up to more than the printed Taxable total (a missed line / scheme / trade discount) -> spread the
 *    difference over the lines as a discount %
 *  - tax-inclusive prices (MRP) read as the rate -> convert to pre-tax rates
 */
function reconcileWithPrintedTotals(input) {
  let result = input;
  const hdrTaxable = Number(result.taxableTotal || 0);
  const hdrTax = Number(result.cgstTotal || 0) + Number(result.sgstTotal || 0) + Number(result.igstTotal || 0);
  const roundOff = Number(result.roundOff || 0);
  const credit = Math.abs(Number(result.creditAdjustment || 0));
  const tol = (amount) => Math.max(2, amount * 0.005) + Math.abs(roundOff);

  // Grand total before the credit note adjustment.
  if (credit > 0 && hdrTaxable > 0) {
    const headerGross = round2(hdrTaxable + hdrTax - Math.abs(Number(result.discountTotal || 0)) + roundOff);
    const g = Number(result.grandTotal || 0);
    if (Math.abs(g + credit - headerGross) <= tol(headerGross) && Math.abs(g - headerGross) > tol(headerGross)) {
      result = { ...result, grandTotal: round2(g + credit), amountPayable: result.amountPayable || g };
    }
  }

  const grand = Number(result.grandTotal || 0);
  const items = result.items;
  if (!(grand > 0) || !items.length) return result;
  const tolerance = tol(grand);
  const discount = Math.abs(Number(result.discountTotal || 0));
  const matches = (its, disc) => Math.abs(formGrandTotal(its, disc) - grand) <= tolerance;

  // A printed bill discount the line amounts already include: the totals match better without it (the tolerance
  // alone is too loose to tell, e.g. ₹6.15 on a ₹3,149 bill).
  if (discount > 0 && matches(items, 0)
    && Math.abs(formGrandTotal(items, 0) - grand) < Math.abs(formGrandTotal(items, discount) - grand)) {
    return { ...result, discountTotal: 0, reconciliation: 'BILL_DISCOUNT_ALREADY_IN_LINES' };
  }
  if (matches(items, discount)) return result;

  if (discount > 0 && matches(items, 0)) {
    return { ...result, discountTotal: 0, reconciliation: 'BILL_DISCOUNT_ALREADY_IN_LINES' };
  }

  const linesTaxable = round2(items.reduce((s, it) => s + lineTaxable(it), 0));
  const headerConsistent = hdrTaxable > 0 && Math.abs(hdrTaxable + hdrTax - discount + roundOff - grand) <= tolerance;
  if (headerConsistent && linesTaxable > hdrTaxable + tolerance && hdrTaxable / linesTaxable >= 0.5) {
    const ratio = hdrTaxable / linesTaxable;
    const scaled = items.map((it) => {
      const taxableAmount = round2(lineTaxable(it) * ratio);
      const discountPct = discountPctFor(it, taxableAmount);
      return { ...it, discountPct, taxableAmount, lineTotal: round2(taxableAmount * (1 + it.gstRate / 100)) };
    });
    if (matches(scaled, discount)) {
      return {
        ...result,
        items: scaled,
        reconciliation: 'LINE_DISCOUNT_ADDED',
        reconciledDiscountAmount: round2(linesTaxable - hdrTaxable),
      };
    }
  }

  const exclusiveItems = items.map((it) => {
    if (!(it.gstRate > 0)) return it;
    const rate = round4(it.rate / (1 + it.gstRate / 100));
    return { ...it, rate, taxableAmount: lineTaxable({ ...it, rate }) };
  });
  for (const disc of discount > 0 ? [discount, 0] : [0]) {
    if (matches(exclusiveItems, disc)) {
      return { ...result, items: exclusiveItems, discountTotal: disc, reconciliation: 'RATES_WERE_TAX_INCLUSIVE' };
    }
  }

  return { ...result, reconciliation: 'UNRESOLVED' };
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
          const qty = Number(it.qty) > 0 ? Number(it.qty) : 1;
          const rawRate = round2(Number(it.rate || 0));
          const printedDiscPct = round2(Number(it.discountPct || 0));
          const schemeDiscount = round2(Math.abs(Number(it.schemeDiscount || 0)));
          const cgstAmount = round2(Number(it.cgstAmount || 0));
          const sgstAmount = round2(Number(it.sgstAmount || 0));
          const igstAmount = round2(Number(it.igstAmount || 0));
          const lineTaxTotal = round2(cgstAmount + sgstAmount + igstAmount);
          const printedLineTotal = Number(it.lineTotal || 0);
          const gross = qty * rawRate;
          const expectedFromRate = round2(gross * (1 - printedDiscPct / 100) - schemeDiscount);
          // Taxable value as printed on the bill: the Taxable Value column, else line total minus the printed tax,
          // else qty x rate less the line discounts.
          const taxableAmount = round2(
            Number(it.taxableAmount || 0) > 0
              ? Number(it.taxableAmount)
              : printedLineTotal > 0 && lineTaxTotal > 0 && printedLineTotal > lineTaxTotal
                ? printedLineTotal - lineTaxTotal
                : expectedFromRate
          );
          // The printed tax amounts are more reliable than a GST % the model may have guessed (or defaulted to 18).
          const inferredGstRate = taxableAmount > 0 && lineTaxTotal > 0 ? snapGstRate((lineTaxTotal / taxableAmount) * 100) : null;
          const gstRate = round2(inferredGstRate ?? Number(it.gstRate ?? 18));
          const lineTotal = round2(printedLineTotal > 0 ? printedLineTotal : taxableAmount + lineTaxTotal);
          // Keep the printed rate and express every line discount (%, scheme, cash disc) as one discount % when the
          // printed figures agree. If they don't (MRP read as rate, a misread digit), use the net pre-tax unit price.
          let rate = rawRate;
          let discountPct = 0;
          const agrees = Math.abs(expectedFromRate - taxableAmount) <= Math.max(0.5, taxableAmount * 0.005);
          if (rawRate > 0 && taxableAmount > 0 && (agrees || Math.abs(gross - taxableAmount) <= 0.5)) {
            discountPct = discountPctFor({ qty, rate: rawRate }, taxableAmount);
          } else if (taxableAmount > 0) {
            rate = round4(taxableAmount / qty);
          }
          return {
            lineNo: Number(it.lineNo || idx + 1),
            itemName: String(it.itemName).trim().slice(0, 190),
            hsnSac: String(it.hsnSac || '').trim().slice(0, 20),
            qty,
            unit: String(it.unit || 'Nos').trim().slice(0, 24) || 'Nos',
            rate,
            printedRate: rawRate,
            mrp: round2(Number(it.mrp || 0)),
            discountPct,
            schemeDiscount,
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

  return reconcileWithPrintedTotals({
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
    creditAdjustment: round2(Math.abs(Number(obj.creditAdjustment || 0))),
    creditNoteRef: String(obj.creditNoteRef || '').trim().slice(0, 60),
    amountPayable: round2(Number(obj.amountPayable || 0)),
    items,
  });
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

function isReasoningModel(model) {
  return /^(gpt-5|o\d)/i.test(String(model || ''));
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
    creditAdjustment: 0,
    creditNoteRef: 'string',
    amountPayable: 0,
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
        mrp: 0,
        discountPct: 0,
        schemeDiscount: 0,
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
    : isReasoningModel(primaryModel)
      ? [primaryModel, primaryModel, 'gpt-4o']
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
        // GPT-5 / o-series reasoning models reject a temperature setting; they take a reasoning effort instead.
        ...(isReasoningModel(model) ? { reasoning: { effort: env.openaiReasoningEffort || 'low' } } : { temperature: 0 }),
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
    '- Many distributor bills print BOTH an MRP column and a Rate column. rate is the Rate (pre-tax price), put MRP in mrp. Never use MRP as rate.',
    '- qty must be in the same unit as rate: if the column says Rate Per Pack, qty is the No. of Packs, not the litres/kg quantity.',
    '- taxableAmount is the printed Taxable Value of the line (after line discounts). Put a line discount % in discountPct and a scheme / flat discount amount in schemeDiscount.',
    '- grandTotal is the invoice Grand Total. If a Credit Adjustment / Credit Note / Advance is then subtracted to reach Amount Payable, put it in creditAdjustment (with the CN number in creditNoteRef) and the final figure in amountPayable; do not reduce grandTotal by it.',
    '- Return only real product lines; never invent a line. Copy the invoice number character by character.',
    '- Read amounts digit by digit; Indian bills use 1,00,000 style grouping, so "1,25,000.00" is 125000. Never drop or add a digit.',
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

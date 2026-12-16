import React, { useMemo, useRef, useState } from 'react';
import { Upload } from 'lucide-react';
import { TaxInvoiceSheet } from '../invoice/TaxInvoiceSheet.jsx';
import { SignaturePad } from '../common/SignaturePad.jsx';
import { Toggle } from '../common/Modal.jsx';
import { CURRENCIES, DATE_FORMATS, formatDateWith, INDIAN_STATES } from '../../utils/format.js';
import { DOCUMENT_LANGUAGES, resolvePdfSettings, SECTION_LABELS, TEMPLATE_META, TEMPLATE_PRESETS } from '../../utils/pdfSettings.js';
import { fitSignatureToBox } from '../../utils/signatureFit.js';
import { NumberInput } from '../common/NumberInput.jsx';

const card = 'bg-light-surface-container-lowest border border-light-outline-variant/90 rounded-xl p-6 shadow-[0_1px_2px_rgba(15,23,42,0.03)] flex flex-col gap-5';
const saveBtn = 'h-10 px-5 rounded-lg bg-brand-crimson hover:bg-brand-crimson-dark text-white font-semibold text-[13.5px] shadow-sm transition-colors';

function SaveBar({ saving, onSave }) {
  return (
    <div className="flex justify-end pt-1">
      <button type="button" disabled={saving} onClick={onSave} className={saveBtn}>
        {saving ? 'Saving...' : 'Save changes'}
      </button>
    </div>
  );
}

function L({ label, children, className = '', labelCls }) {
  return (
    <label className={`flex flex-col gap-1.5 ${className}`}>
      <span className={labelCls}>{label}</span>
      {children}
    </label>
  );
}

// ---------------------------------------------------------------- Addresses
export function AddressSection({ form, setForm, fieldCls, labelCls }) {
  const same = form.shipping_same_as_billing !== 0 && form.shipping_same_as_billing !== false;
  return (
    <div className="flex flex-col gap-4 pt-4 border-t border-light-outline-variant">
      <h3 className="font-headline text-[14px] font-semibold text-light-on-surface">Addresses & contact</h3>
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <L label="Address line 2" labelCls={labelCls} className="sm:col-span-2">
          <input value={form.address_line2 || ''} onChange={(e) => setForm({ ...form, address_line2: e.target.value })} className={fieldCls} />
        </L>
        <L label="City" labelCls={labelCls}>
          <input value={form.city || ''} onChange={(e) => setForm({ ...form, city: e.target.value })} className={fieldCls} />
        </L>
        <L label="Website" labelCls={labelCls}>
          <input value={form.website || ''} onChange={(e) => setForm({ ...form, website: e.target.value })} placeholder="www.example.com" className={fieldCls} />
        </L>
      </div>
      <Toggle
        checked={same}
        onChange={(v) => setForm({ ...form, shipping_same_as_billing: v ? 1 : 0 })}
        label="Shipping / dispatch address is the same as billing"
        description="Turn off if goods ship from a warehouse or factory at a different address (used on delivery challans & purchase orders)."
      />
      {!same && (
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
          <L label="Shipping address" labelCls={labelCls} className="sm:col-span-3">
            <textarea rows={2} value={form.shipping_address || ''} onChange={(e) => setForm({ ...form, shipping_address: e.target.value })} className="p-2.5 rounded-lg border border-light-outline-variant bg-light-surface-container-lowest text-[13px]" />
          </L>
          <L label="City" labelCls={labelCls}>
            <input value={form.shipping_city || ''} onChange={(e) => setForm({ ...form, shipping_city: e.target.value })} className={fieldCls} />
          </L>
          <L label="State" labelCls={labelCls}>
            <select value={form.shipping_state_code || form.state_code || '27'} onChange={(e) => setForm({ ...form, shipping_state_code: e.target.value })} className={fieldCls}>
              {INDIAN_STATES.map((s) => <option key={s.code} value={s.code}>{s.name}</option>)}
            </select>
          </L>
          <L label="PIN code" labelCls={labelCls}>
            <input value={form.shipping_pincode || ''} onChange={(e) => setForm({ ...form, shipping_pincode: e.target.value })} className={fieldCls} />
          </L>
        </div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------- Extra series
const SERIES = [
  ['bos', 'Bill of Supply'],
  ['receipt', 'Sales Receipt'],
  ['proforma', 'Proforma Invoice'],
  ['so', 'Sales Order'],
  ['challan', 'Delivery Challan'],
  ['credit_note', 'Credit Note'],
  ['debit_note', 'Debit Note'],
  ['po', 'Purchase Order'],
];

export function SeriesSection({ form, setForm, fieldCls, labelCls, preview }) {
  return (
    <div className="flex flex-col gap-4 pt-4 border-t border-light-outline-variant">
      <div>
        <h3 className="font-headline text-[14px] font-semibold text-light-on-surface">Other document series</h3>
        <p className="text-[12px] text-light-outline">Each document type keeps its own numbering. Use {'{FY}'} for the financial year.</p>
      </div>
      <div className="grid grid-cols-1 gap-2">
        {SERIES.map(([key, label]) => (
          <div key={key} className="grid grid-cols-12 gap-3 items-end">
            <span className="col-span-12 sm:col-span-3 text-[12.5px] font-medium text-light-on-surface-variant sm:pb-2">{label}</span>
            <L label="Prefix" labelCls={labelCls} className="col-span-5 sm:col-span-4">
              <input value={form[`${key}_prefix`] || ''} onChange={(e) => setForm({ ...form, [`${key}_prefix`]: e.target.value })} className={`${fieldCls} font-mono`} />
            </L>
            <L label="Next #" labelCls={labelCls} className="col-span-3 sm:col-span-2">
              <NumberInput min="1" value={form[`next_${key}_seq`] || 1} onChange={(e) => setForm({ ...form, [`next_${key}_seq`]: Number(e.target.value) })} className={fieldCls} />
            </L>
            <span className="col-span-4 sm:col-span-3 font-mono text-[12px] text-light-on-surface-variant sm:pb-2.5 truncate">{preview(form[`${key}_prefix`], form[`next_${key}_seq`])}</span>
          </div>
        ))}
      </div>
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-3 border-t border-light-outline-variant">
        <L label="Payment terms (purchases)" labelCls={labelCls}>
          <input value={form.purchase_payment_terms || ''} onChange={(e) => setForm({ ...form, purchase_payment_terms: e.target.value })} placeholder="Net 30 Days" className={fieldCls} />
        </L>
        <L label="Bills due in (days)" labelCls={labelCls}>
          <NumberInput min="0" value={form.purchase_due_days ?? 30} onChange={(e) => setForm({ ...form, purchase_due_days: Number(e.target.value) })} className={fieldCls} />
        </L>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------- Currency & format
export function CurrencyFormatTab({ form, setForm, saving, onSave, fieldCls, labelCls }) {
  const sample = 1234567.891;
  const decimals = Number(form.decimal_places ?? 2);
  const locale = form.number_system === 'INTERNATIONAL' ? 'en-US' : 'en-IN';
  const sym = CURRENCIES.find((c) => c.code === (form.currency_code || 'INR'))?.symbol || '';
  const formatted = `${form.show_currency_symbol !== 0 ? sym : ''}${sample.toLocaleString(locale, { minimumFractionDigits: decimals, maximumFractionDigits: decimals })}${form.show_currency_code ? ` ${form.currency_code || 'INR'}` : ''}`;
  return (
    <div className={card}>
      <div>
        <h2 className="font-headline text-[15px] font-semibold text-light-on-surface">Currency & format</h2>
        <p className="text-[12px] text-light-outline mt-0.5">How amounts and dates appear across the app and on documents.</p>
      </div>
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
        <L label="Base currency" labelCls={labelCls}>
          <select value={form.currency_code || 'INR'} onChange={(e) => setForm({ ...form, currency_code: e.target.value })} className={fieldCls}>
            {CURRENCIES.map((c) => <option key={c.code} value={c.code}>{c.code} — {c.name}</option>)}
          </select>
        </L>
        <L label="Decimal places" labelCls={labelCls}>
          <select value={decimals} onChange={(e) => setForm({ ...form, decimal_places: Number(e.target.value) })} className={fieldCls}>
            {[0, 1, 2, 3].map((d) => <option key={d} value={d}>{d}</option>)}
          </select>
        </L>
        <L label="Numbering system" labelCls={labelCls}>
          <select value={form.number_system || 'INDIAN'} onChange={(e) => setForm({ ...form, number_system: e.target.value })} className={fieldCls}>
            <option value="INDIAN">Indian (12,34,567.89 — lakhs)</option>
            <option value="INTERNATIONAL">International (1,234,567.89 — millions)</option>
          </select>
        </L>
        <L label="Date format" labelCls={labelCls}>
          <select value={form.date_format || 'DD/MM/YYYY'} onChange={(e) => setForm({ ...form, date_format: e.target.value })} className={fieldCls}>
            {DATE_FORMATS.map((f) => <option key={f} value={f}>{f} — {formatDateWith(new Date(), f)}</option>)}
          </select>
        </L>
        <L label="Document language" labelCls={labelCls}>
          <select value={form.document_language || 'en'} onChange={(e) => setForm({ ...form, document_language: e.target.value })} className={fieldCls}>
            {DOCUMENT_LANGUAGES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
          </select>
        </L>
        <L label="Timezone" labelCls={labelCls}>
          <select value={form.timezone || 'Asia/Kolkata'} onChange={(e) => setForm({ ...form, timezone: e.target.value })} className={fieldCls}>
            {['Asia/Kolkata', 'Asia/Dubai', 'Asia/Singapore', 'Asia/Kathmandu', 'Asia/Dhaka', 'Europe/London', 'America/New_York', 'Australia/Sydney'].map((tz) => <option key={tz}>{tz}</option>)}
          </select>
        </L>
      </div>
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
        <Toggle checked={form.show_currency_symbol !== 0 && form.show_currency_symbol !== false} onChange={(v) => setForm({ ...form, show_currency_symbol: v ? 1 : 0 })} label="Show currency symbol" />
        <Toggle checked={Boolean(form.show_currency_code)} onChange={(v) => setForm({ ...form, show_currency_code: v ? 1 : 0 })} label="Show currency code" />
        <Toggle checked={Boolean(form.multi_currency_enabled)} onChange={(v) => setForm({ ...form, multi_currency_enabled: v ? 1 : 0 })} label="Multi-currency invoices" description="Pick a currency & exchange rate per invoice." />
      </div>
      <div className="p-3 rounded-lg bg-light-surface border border-light-outline-variant text-[13px] flex flex-wrap gap-x-6 gap-y-1">
        <span>Amount: <strong className="tabular-nums">{formatted}</strong></span>
        <span>Date: <strong>{formatDateWith(new Date(), form.date_format || 'DD/MM/YYYY')}</strong></span>
      </div>
      <SaveBar saving={saving} onSave={onSave} />
    </div>
  );
}

// ---------------------------------------------------------------- PDF & print designer
const SAMPLE_ITEMS = [
  { item_name: 'Steel Bracket', description: 'Zinc plated, 40mm', item_sku: 'BRK-01', hsn_sac: '7326', qty: 10, unit: 'Nos', rate: 500, mrp: 650, discount_pct: 5, gst_rate: 18, taxable_amount: 4750, cgst_amount: 427.5, sgst_amount: 427.5, line_total: 5605 },
  { item_name: 'Installation', item_sku: 'SRV-INS', hsn_sac: '9987', qty: 2, unit: 'Hrs', rate: 1000, gst_rate: 18, taxable_amount: 2000, cgst_amount: 180, sgst_amount: 180, line_total: 2360 },
];

export function DesignTab({ form, setForm, saving, onSave, labelCls }) {
  const s = useMemo(() => resolvePdfSettings(form.pdf_settings_json), [form.pdf_settings_json]);
  const setS = (patch) => setForm({ ...form, pdf_settings_json: { ...s, ...patch } });
  const setSection = (k, v) => setS({ sections: { ...s.sections, [k]: v } });
  const sel = 'h-9 px-3 rounded-lg border border-light-outline-variant bg-light-surface-container-lowest text-[13px] w-full';

  const sampleInvoice = {
    doc_type: 'TAX_INVOICE', invoice_number: 'TX/26-27/001', invoice_date: new Date(), due_date: new Date(Date.now() + 15 * 86400000),
    supply_type: 'INTRA_STATE', place_of_supply_code: form.state_code, taxable_total: 6750, cgst_total: 607.5, sgst_total: 607.5, igst_total: 0, round_off: 0,
    grand_total: 7965, party_name: 'Acme Buyers Pvt Ltd', party_gstin: '27AABCA1234K1Z5', party_address: 'MIDC Bhosari, Pune', party_state_code: form.state_code,
    shipping_address: 'Plant 2, Chakan', notes: 'Thank you for your business.', po_number: 'PO-778', salesperson: 'Asha',
  };

  return (
    <div className="grid grid-cols-1 xl:grid-cols-2 gap-5 items-start">
      <div className={card}>
        <div>
          <h2 className="font-headline text-[15px] font-semibold text-light-on-surface">PDF & print design</h2>
          <p className="text-[12px] text-light-outline mt-0.5">Applies to on-screen documents, printing, customer links and emailed PDFs.</p>
        </div>
        <div>
          <span className={labelCls}>Choose Invoice Template ({Object.keys(TEMPLATE_PRESETS).length} styles)</span>
          <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5 mt-1.5">
            {Object.keys(TEMPLATE_PRESETS).map((t) => {
              const preset = TEMPLATE_PRESETS[t];
              const meta = TEMPLATE_META[t] || { name: t, subtitle: '' };
              const active = s.template === t;
              return (
                <button
                  key={t}
                  type="button"
                  onClick={() => {
                    const nextSettings = { ...s, template: t, ...preset };
                    setForm((f) => ({ ...f, invoice_template: t, pdf_settings_json: nextSettings }));
                  }}
                  className={`p-2.5 rounded-xl border-2 text-left transition-all flex flex-col gap-1.5 bg-light-surface-container-lowest ${
                    active ? 'border-brand-crimson ring-1 ring-brand-crimson/30 shadow-sm' : 'border-light-outline-variant hover:border-light-outline'
                  }`}
                >
                  <div className="h-2.5 w-full rounded-full" style={{ background: preset.accentColor }} />
                  <div className="flex items-center justify-between gap-1">
                    <span className="text-[12.5px] font-semibold text-light-on-surface truncate">{meta.name}</span>
                    {active && <span className="text-[10px] font-semibold text-brand-crimson">Active</span>}
                  </div>
                  <span className="text-[11px] text-light-outline leading-tight">{meta.subtitle}</span>
                </button>
              );
            })}
          </div>
        </div>
        <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
          {[['accentColor', 'Accent / title'], ['textColor', 'Text'], ['borderColor', 'Border'], ['fillColor', 'Fill'], ['fillTextColor', 'Fill text']].map(([k, label]) => (
            <label key={k} className="flex items-center gap-2 text-[12.5px]">
              <input type="color" value={s[k]} onChange={(e) => setS({ [k]: e.target.value })} className="w-9 h-9 rounded border border-light-outline-variant p-0.5" />
              {label}
            </label>
          ))}
        </div>
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
          <label className="flex flex-col gap-1.5"><span className={labelCls}>Font</span>
            <select value={s.font} onChange={(e) => setS({ font: e.target.value })} className={sel}>{['Helvetica', 'Times', 'Courier'].map((f) => <option key={f}>{f}</option>)}</select>
          </label>
          <label className="flex flex-col gap-1.5"><span className={labelCls}>Font size</span>
            <select value={s.fontSize} onChange={(e) => setS({ fontSize: e.target.value })} className={sel}>{['SMALL', 'MEDIUM', 'LARGE'].map((f) => <option key={f} value={f}>{f.charAt(0) + f.slice(1).toLowerCase()}</option>)}</select>
          </label>
          <label className="flex flex-col gap-1.5"><span className={labelCls}>Paper</span>
            <select value={s.paperSize} onChange={(e) => setS({ paperSize: e.target.value })} className={sel}>{['A4', 'LETTER', 'A5', 'LEGAL'].map((f) => <option key={f}>{f}</option>)}</select>
          </label>
          <label className="flex flex-col gap-1.5"><span className={labelCls}>Margin (pt)</span>
            <NumberInput min="12" max="72" value={s.margin} onChange={(e) => setS({ margin: Number(e.target.value) })} className={sel} />
          </label>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-6">
          <Toggle checked={s.showHorizontalLines} onChange={(v) => setS({ showHorizontalLines: v })} label="Horizontal lines" />
          <Toggle checked={s.showVerticalLines} onChange={(v) => setS({ showVerticalLines: v })} label="Vertical lines" />
          <Toggle checked={s.outerBorder} onChange={(v) => setS({ outerBorder: v })} label="Outer border" />
          <Toggle checked={s.compactMode} onChange={(v) => setS({ compactMode: v })} label="Compact mode" />
        </div>
        <div>
          <span className={labelCls}>Sections</span>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-6">
            {Object.entries(SECTION_LABELS).map(([k, label]) => (
              <Toggle key={k} checked={s.sections[k]} onChange={(v) => setSection(k, v)} label={label} />
            ))}
          </div>
        </div>
        <SaveBar saving={saving} onSave={onSave} />
      </div>
      <div className="xl:sticky xl:top-20 bg-light-surface-container-lowest border border-light-outline-variant rounded-xl p-4 shadow-sm max-h-[calc(100vh-6rem)] overflow-y-auto">
        <div className="text-[12px] text-light-outline mb-2">Live preview (sample data)</div>
        <TaxInvoiceSheet compact company={form} settingsOverride={s} invoice={sampleInvoice} items={SAMPLE_ITEMS} />
      </div>
    </div>
  );
}

// ---------------------------------------------------------------- Signature
export function SignatureTab({ form, setForm, saving, onSave, fieldCls, labelCls }) {
  const [mode, setMode] = useState('DRAW');
  const [editingPad, setEditingPad] = useState(() => !form.signature_image);
  const fileRef = useRef(null);
  const [err, setErr] = useState('');

  const onFile = async (file) => {
    setErr('');
    if (!file) return;
    if (!/^image\/(png|jpeg|webp)$/.test(file.type)) return setErr('Use a PNG, JPG or WEBP image.');
    if (file.size > 2 * 1024 * 1024) return setErr('Signature image must be under 2 MB.');
    try {
      const fitted = await fitSignatureToBox(file, { width: 420, height: 140, padding: 10 });
      setForm({ ...form, signature_image: fitted });
      setEditingPad(false);
    } catch (e) {
      setErr(e?.message || 'Could not process signature image.');
    }
  };

  return (
    <div className={card}>
      <div>
        <h2 className="font-headline text-[15px] font-semibold text-light-on-surface">Authorised signature</h2>
        <p className="text-[12px] text-light-outline mt-0.5">Printed in the signatory box on invoices, estimates, POs and emailed PDFs. Customers can also e-sign estimates from the shared link.</p>
      </div>
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
        <L label="Signatory name" labelCls={labelCls}>
          <input value={form.signatory_name || ''} onChange={(e) => setForm({ ...form, signatory_name: e.target.value })} placeholder="e.g. Rajesh Kumar, Director" className={fieldCls} />
        </L>
        <div className="sm:pt-5">
          <Toggle checked={form.show_signature !== 0 && form.show_signature !== false} onChange={(v) => setForm({ ...form, show_signature: v ? 1 : 0 })} label="Print signature on documents" />
        </div>
      </div>
      {form.signature_image && !editingPad ? (
        <div className="flex flex-wrap items-center gap-3">
          <div className="w-56 h-20 flex items-center justify-center overflow-hidden border border-light-outline-variant rounded-lg bg-light-surface-container-lowest p-2">
            <img src={form.signature_image} alt="Current signature" className="max-h-full max-w-full object-contain" />
          </div>
          <button
            type="button"
            onClick={() => {
              setMode('DRAW');
              setEditingPad(true);
            }}
            className="h-9 px-3 rounded-lg border border-light-outline-variant text-[12.5px] text-light-on-surface-variant hover:bg-light-surface"
          >
            Draw new
          </button>
          <button type="button" onClick={() => fileRef.current?.click()} className="h-9 px-3 rounded-lg border border-light-outline-variant text-[12.5px] text-light-on-surface-variant hover:bg-light-surface inline-flex items-center gap-1.5">
            <Upload className="w-3.5 h-3.5" /> Upload
          </button>
          <button
            type="button"
            onClick={() => {
              setForm({ ...form, signature_image: null });
              setEditingPad(true);
            }}
            className="h-9 px-3 rounded-lg border border-light-outline-variant text-[12.5px] text-red-700 hover:bg-red-50"
          >
            Remove
          </button>
          <input ref={fileRef} type="file" accept="image/png,image/jpeg,image/webp" className="hidden" onChange={(e) => onFile(e.target.files?.[0])} />
        </div>
      ) : (
        <div className="flex flex-col gap-3">
          <div className="inline-flex rounded-md bg-light-surface-container p-1 self-start text-[12.5px]">
            {[['DRAW', 'Draw'], ['UPLOAD', 'Upload image']].map(([v, l]) => (
              <button key={v} type="button" onClick={() => setMode(v)} className={`px-3 py-1 rounded ${mode === v ? 'bg-light-surface-container-lowest shadow-sm font-semibold' : ''}`}>{l}</button>
            ))}
          </div>
          {mode === 'DRAW' ? (
            <div className="max-w-md">
              <SignaturePad
                onChange={(d) => {
                  setEditingPad(true);
                  setForm((f) => ({ ...f, signature_image: d }));
                }}
              />
            </div>
          ) : (
            <div>
              <button type="button" onClick={() => fileRef.current?.click()} className="h-9 px-4 rounded-lg border border-light-outline-variant text-[12.5px] inline-flex items-center gap-1.5"><Upload className="w-3.5 h-3.5" /> Choose image</button>
              <input ref={fileRef} type="file" accept="image/png,image/jpeg,image/webp" className="hidden" onChange={(e) => onFile(e.target.files?.[0])} />
            </div>
          )}
        </div>
      )}
      {err && <p className="text-[12.5px] text-red-700">{err}</p>}
      <SaveBar saving={saving} onSave={onSave} />
    </div>
  );
}

// ---------------------------------------------------------------- Email templates
export const DEFAULT_EMAIL_SUBJECT = '{doc_type} {invoice_number} from {company_name}';
export const DEFAULT_EMAIL_BODY = [
  'Dear {customer_name},',
  '',
  'Please find attached {doc_type} {invoice_number} dated {invoice_date} for {currency} {grand_total}.',
  'Balance due: {currency} {balance_due} (due {due_date}).',
  '',
  'You can view, print or download it online here: {invoice_link}',
  '',
  'Regards,',
  '{company_name}',
].join('\n');

const PLACEHOLDERS = ['{customer_name}', '{company_name}', '{doc_type}', '{invoice_number}', '{invoice_date}', '{due_date}', '{grand_total}', '{balance_due}', '{currency}', '{invoice_link}'];

export function EmailTemplateSection({ form, setForm, saving, onSave, fieldCls, labelCls }) {
  const bodyRef = useRef(null);
  const insert = (ph) => {
    const el = bodyRef.current;
    const body = form.email_body_template ?? DEFAULT_EMAIL_BODY;
    const at = el ? el.selectionStart : body.length;
    setForm({ ...form, email_body_template: `${body.slice(0, at)}${ph}${body.slice(at)}` });
  };
  return (
    <div className={card}>
      <div>
        <h2 className="font-headline text-[15px] font-semibold text-light-on-surface">Invoice email template</h2>
        <p className="text-[12px] text-light-outline mt-0.5">Used when you email a document and for automatic recurring invoices.</p>
      </div>
      <L label="Subject" labelCls={labelCls}>
        <input value={form.email_subject_template ?? DEFAULT_EMAIL_SUBJECT} onChange={(e) => setForm({ ...form, email_subject_template: e.target.value })} className={fieldCls} />
      </L>
      <L label="Message" labelCls={labelCls}>
        <textarea ref={bodyRef} rows={9} value={form.email_body_template ?? DEFAULT_EMAIL_BODY} onChange={(e) => setForm({ ...form, email_body_template: e.target.value })} className="p-3 rounded-lg border border-light-outline-variant bg-light-surface-container-lowest text-[13px] font-mono" />
      </L>
      <div className="flex flex-wrap gap-1.5">
        {PLACEHOLDERS.map((p) => (
          <button key={p} type="button" onClick={() => insert(p)} className="px-2 py-0.5 rounded bg-light-surface-container hover:bg-light-surface-container-high font-mono text-[11.5px]">{p}</button>
        ))}
      </div>
      <Toggle checked={form.email_attach_pdf !== 0 && form.email_attach_pdf !== false} onChange={(v) => setForm({ ...form, email_attach_pdf: v ? 1 : 0 })} label="Attach the PDF to emails" description="Customers get the document as a PDF attachment plus a link to view it online." />
      <SaveBar saving={saving} onSave={onSave} />
    </div>
  );
}

// ---------------------------------------------------------------- Team roles
export const ROLE_INFO = {
  OWNER: 'Full access including subscription & billing',
  ADMIN: 'Everything except subscription & billing, in every branch',
  BRANCH_MANAGER: 'Runs their branches: sales, purchases, payments, expenses & reports — no company settings or team',
  ACCOUNTANT: 'Sales, purchases, payments, expenses & reports, and deleting records — no settings or team',
  STAFF: 'Create and cancel sales documents, add customers and expenses, and delete records',
};

export function RoleGuide() {
  return (
    <div className="bg-light-surface-container-lowest border border-light-outline-variant/90 rounded-xl p-5 grid grid-cols-1 sm:grid-cols-2 gap-3 text-[12.5px]">
      {Object.entries(ROLE_INFO).map(([role, text]) => (
        <div key={role}>
          <div className="font-semibold text-light-on-surface">{role.charAt(0) + role.slice(1).toLowerCase().replace('_', ' ')}</div>
          <div className="text-light-on-surface-variant">{text}</div>
        </div>
      ))}
      <div className="sm:col-span-2 text-light-outline">
        Members other than admins can be limited to some branches with the Branches column below. They only see and create documents in those branches.
      </div>
    </div>
  );
}

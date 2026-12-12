import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useUnsavedGuard } from '../utils/useUnsavedGuard.js';
import { confirmAction, toast, loadError } from '../components/ui/feedback.jsx';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { AlertCircle, ArrowLeft, GripVertical, Package, Settings2, Sparkles, Trash2, Wrench } from 'lucide-react';
import { apiRequest } from '../api/client.js';
import { companyAsBranch, useBranches } from '../utils/branches.js';
import { useAuth } from '../context/AuthContext.jsx';
import { computeGstPreview } from '../utils/gstCalc.js';
import { TaxInvoiceSheet } from '../components/invoice/TaxInvoiceSheet.jsx';
import { ItemPicker } from '../components/invoice/ItemPicker.jsx';
import { AttachmentsPanel, uploadPendingAttachments } from '../components/common/AttachmentsPanel.jsx';
import { Modal, Toggle } from '../components/common/Modal.jsx';
import { CustomFieldsInputs, parseCustomValues, useCustomFields } from '../components/common/CustomFieldsInputs.jsx';
import { CURRENCIES, formatMoney, INDIAN_STATES } from '../utils/format.js';
import { TEMPLATE_META, TEMPLATE_PRESETS, resolvePdfSettings } from '../utils/pdfSettings.js';
import {
  COLUMN_LABELS,
  COMPOSITION_DECLARATION,
  DOC_TYPES,
  FIELD_LABELS,
  PAYMENT_MODES,
  SUGGESTION_LABELS,
  allowedDocType,
  companyGstStatus,
  docListPath,
  docTypeOptionsFor,
  resolveFieldSettings,
} from '../utils/docTypes.js';

/** Empty, or a stray "undefined" / "null" left in old data, means no address. */
const cleanAddr = (v) => (v === undefined || v === null || /^(undefined|null)$/i.test(String(v).trim()) ? '' : String(v));

let uidCounter = 0;
const uid = () => `l${Date.now().toString(36)}${(uidCounter += 1)}`;

const TDS_PRESETS = [
  ['', 'None (No TDS)', 0],
  ['194C', '194C — Contractor Ind/HUF (1%)', 1],
  ['194C-CO', '194C — Contractor Co/Firm (2%)', 2],
  ['194J', '194J — Professional / Tech (10%)', 10],
  ['194H', '194H — Commission (5%)', 5],
  ['194I', '194I — Rent (10%)', 10],
  ['194Q', '194Q — Goods Purchase (0.1%)', 0.1],
];

const blankLine = (lineType = 'PRODUCT', gstRate = 18) => ({
  key: uid(),
  lineType,
  itemId: '',
  itemName: '',
  description: '',
  hsnSac: '',
  qty: 1,
  unit: lineType === 'SERVICE' ? 'Hrs' : 'Nos',
  rate: 0,
  mrp: '',
  discountPct: 0,
  gstRate,
});

const inputCls = 'h-9 px-3 rounded-md bg-light-surface border border-light-outline-variant text-body-sm w-full';
const smallInput = 'h-9 px-2.5 rounded-md bg-light-surface-container-lowest border border-light-outline-variant text-body-sm w-full tabular-nums';

function Field({ label, children, className = '' }) {
  return (
    <label className={`flex flex-col gap-1 ${className}`}>
      <span className="font-label text-label-md">{label}</span>
      {children}
    </label>
  );
}

export function CreateInvoicePage() {
  const navigate = useNavigate();
  const { formRef: unsavedRef, markClean } = useUnsavedGuard();
  const { id: editId } = useParams();
  const [searchParams] = useSearchParams();
  const { company, setCompany, can } = useAuth();
  const { activeBranches, activeBranch, defaultBranch, multiBranch, branches, access } = useBranches();
  const [branchId, setBranchId] = useState('');
  const myDefault = branches.find((b) => Number(b.id) === Number(access.defaultBranchId) && Number(b.is_active));
  const currentBranch = branches.find((b) => String(b.id) === String(branchId)) || activeBranch || myDefault || defaultBranch || activeBranches[0] || null;
  const branchCompany = useMemo(() => companyAsBranch(company, currentBranch), [company, currentBranch]);
  const branchParam = currentBranch ? `&branchId=${currentBranch.id}` : '';
  const isEditing = Boolean(editId);
  const defaultGst = Number(company?.default_gst_rate ?? 18);

  const [parties, setParties] = useState([]);
  const [catalogItems, setCatalogItems] = useState([]);
  const [docType, setDocType] = useState(() => allowedDocType(company, searchParams.get('docType') || 'TAX_INVOICE'));
  const gstStatus = companyGstStatus(company);
  const nonGst = gstStatus !== 'REGULAR';
  // A business that cannot charge GST never starts a tax invoice (also when the company loads late).
  useEffect(() => {
    if (!editId && allowedDocType(company, docType) !== docType) setDocType(allowedDocType(company, docType));
  }, [company, docType, editId]);
  const [invoiceNumber, setInvoiceNumber] = useState('');
  const [invoiceDate, setInvoiceDate] = useState(new Date().toISOString().slice(0, 10));
  // Last number suggested by the server and the FY it belongs to: if the user moves
  // the date into another financial year, re-suggest the number from that year's series.
  const autoNumberRef = useRef({ number: '', fy: '' });
  const [numberFy, setNumberFy] = useState('');
  const [dueDate, setDueDate] = useState(new Date(Date.now() + 15 * 86400000).toISOString().slice(0, 10));
  const [partyId, setPartyId] = useState('');
  const [placeOfSupplyCode, setPlaceOfSupplyCode] = useState(company?.state_code || '27');
  const [priceMode, setPriceMode] = useState(company?.price_mode || 'EXCLUSIVE');
  const [notes, setNotes] = useState('Thank you for your business.');
  const [terms, setTerms] = useState('');
  const [internalNotes, setInternalNotes] = useState('');
  const [header, setHeader] = useState({ subTitle: '', poNumber: '', poDate: '', shippingMethod: '', salesperson: '', recipientName: '', shippingAddress: '' });
  const [adjust, setAdjust] = useState({ invoiceDiscountType: 'PERCENT', invoiceDiscountValue: 0, discountBeforeTax: true, shippingCost: 0, shippingTaxRate: defaultGst, depositAmount: 0, tdsSection: '', tdsRate: 0, tcsRate: 0 });
  const [currencyCode, setCurrencyCode] = useState(company?.currency_code || 'INR');
  const [exchangeRate, setExchangeRate] = useState(1);
  const [receiptPaymentMode, setReceiptPaymentMode] = useState('CASH');
  const [pdfSettingsOverride, setPdfSettingsOverride] = useState(() => resolvePdfSettings(company?.pdf_settings_json));
  const [pendingFiles, setPendingFiles] = useState([]);
  const [aiPrompt, setAiPrompt] = useState('');
  const [aiLoading, setAiLoading] = useState(false);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [lines, setLines] = useState([blankLine('PRODUCT', defaultGst)]);
  const [returnsStock, setReturnsStock] = useState(false);
  const [againstInvoiceId, setAgainstInvoiceId] = useState('');
  const [partyInvoices, setPartyInvoices] = useState([]);
  const [customValues, setCustomValues] = useState({});
  const customFieldDefs = useCustomFields('SALES');
  const returnFrom = !isEditing ? searchParams.get('returnFrom') : null;
  const dragFrom = useRef(null);
  const [dragOver, setDragOver] = useState(null);
  const draftReady = useRef(false);
  const draftKey = !isEditing && company?.id ? `sales-local-draft:${company.id}:${docType}` : null;

  const fs = useMemo(() => resolveFieldSettings(company?.invoice_field_settings_json), [company]);
  const [draftFs, setDraftFs] = useState(fs);
  const meta = DOC_TYPES[docType] || DOC_TYPES.TAX_INVOICE;
  const zeroTax = nonGst || docType === 'BILL_OF_SUPPLY' || docType === 'EXPORT';
  const isReceipt = docType === 'SALES_RECEIPT';

  const clearLocalDraft = () => {
    if (draftKey) localStorage.removeItem(draftKey);
  };

  useEffect(() => {
    if (isEditing || !invoiceDate) return undefined;
    const m = /^(\d{4})-(\d{2})/.exec(invoiceDate);
    if (!m) return undefined;
    const start = Number(m[2]) >= 4 ? Number(m[1]) : Number(m[1]) - 1;
    const fy = `FY ${start}-${String((start + 1) % 100).padStart(2, '0')}`;
    const auto = autoNumberRef.current;
    if (!auto.fy || auto.fy === fy || invoiceNumber !== auto.number) return undefined;
    let alive = true;
    apiRequest(`/sales/next-number?docType=${docType}&date=${invoiceDate}${branchParam}`)
      .then((r) => {
        if (!alive) return;
        autoNumberRef.current = { number: r.invoiceNumber, fy: r.financialYear || fy };
        setNumberFy(r.financialYear || fy);
        setInvoiceNumber(r.invoiceNumber);
      })
      .catch(loadError);
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [invoiceDate]);

  useEffect(() => {
    draftReady.current = false;
    const reqs = [
      apiRequest('/parties?type=CUSTOMER'),
      apiRequest('/items'),
      isEditing ? apiRequest(`/sales/${editId}`) : apiRequest(`/sales/next-number?docType=${docType}${branchParam}`),
    ];
    Promise.all(reqs)
      .then(([pRes, iRes, docOrNumRes]) => {
        setParties(pRes.parties || []);
        setCatalogItems(iRes.items || []);

        if (isEditing && docOrNumRes?.invoice) {
          const inv = docOrNumRes.invoice;
          setDocType(inv.doc_type);
          setBranchId(inv.branch_id ? String(inv.branch_id) : '');
          setInvoiceNumber(inv.invoice_number);
          setInvoiceDate(String(inv.invoice_date || '').slice(0, 10));
          setDueDate(String(inv.due_date || inv.invoice_date || '').slice(0, 10));
          setPartyId(String(inv.party_id));
          setPlaceOfSupplyCode(String(inv.place_of_supply_code || company?.state_code || '27').padStart(2, '0'));
          setPriceMode(inv.price_mode || 'EXCLUSIVE');
          setNotes(inv.notes || '');
          setTerms(inv.terms || '');
          setInternalNotes(inv.internal_notes || '');
          setHeader({
            subTitle: inv.sub_title || '',
            poNumber: inv.po_number || '',
            poDate: inv.po_date ? String(inv.po_date).slice(0, 10) : '',
            shippingMethod: inv.shipping_method || '',
            salesperson: inv.salesperson || '',
            recipientName: inv.recipient_name || '',
            shippingAddress: cleanAddr(inv.shipping_address),
          });
          setAdjust({
            invoiceDiscountType: inv.invoice_discount_type || 'PERCENT',
            invoiceDiscountValue: Number(inv.invoice_discount_value || 0),
            discountBeforeTax: Number(inv.discount_before_tax) !== 0,
            shippingCost: Number(inv.shipping_cost || 0),
            shippingTaxRate: Number(inv.shipping_tax_rate || 0),
            depositAmount: Number(inv.deposit_amount || 0),
            tdsSection: inv.tds_section || '',
            tdsRate: Number(inv.tds_rate || 0),
            tcsRate: Number(inv.tcs_rate || 0),
          });
          setCurrencyCode(inv.currency_code || 'INR');
          setExchangeRate(Number(inv.exchange_rate || 1));
          setReceiptPaymentMode(inv.receipt_payment_mode || 'CASH');
          setReturnsStock(Boolean(inv.returns_stock));
          setAgainstInvoiceId(inv.against_invoice_id ? String(inv.against_invoice_id) : '');
          setCustomValues(parseCustomValues(inv.custom_fields_json));
          if (Array.isArray(docOrNumRes.items) && docOrNumRes.items.length) {
            setLines(
              docOrNumRes.items.map((it) => ({
                key: uid(),
                lineType: it.line_type || 'PRODUCT',
                itemId: it.item_id || '',
                itemName: it.item_name || '',
                description: it.description || '',
                hsnSac: it.hsn_sac || '',
                qty: Number(it.qty || 1),
                unit: it.unit || 'Nos',
                rate: Number(it.rate || 0),
                mrp: it.mrp ?? '',
                discountPct: Number(it.discount_pct || 0),
                gstRate: Number(it.gst_rate ?? 18),
              }))
            );
          }
          return;
        }

        const nRes = docOrNumRes;
        let restored = null;
        if (draftKey) {
          try {
            restored = JSON.parse(localStorage.getItem(draftKey) || 'null');
          } catch {
            restored = null;
          }
        }

        if (restored && restored.docType === docType) {
          setInvoiceNumber(restored.invoiceNumber || nRes.invoiceNumber);
          if (restored.invoiceDate) setInvoiceDate(restored.invoiceDate);
          if (restored.dueDate) setDueDate(restored.dueDate);
          if (restored.partyId) setPartyId(String(restored.partyId));
          if (restored.placeOfSupplyCode) setPlaceOfSupplyCode(restored.placeOfSupplyCode);
          if (restored.priceMode) setPriceMode(restored.priceMode);
          if (restored.notes !== undefined) setNotes(restored.notes || '');
          if (restored.terms !== undefined) setTerms(restored.terms || '');
          if (restored.internalNotes !== undefined) setInternalNotes(restored.internalNotes || '');
          if (restored.header) setHeader((h) => ({ ...h, ...restored.header }));
          if (restored.adjust) setAdjust((a) => ({ ...a, ...restored.adjust }));
          if (restored.currencyCode) setCurrencyCode(restored.currencyCode);
          if (restored.exchangeRate !== undefined) setExchangeRate(Number(restored.exchangeRate) || 1);
          if (restored.receiptPaymentMode) setReceiptPaymentMode(restored.receiptPaymentMode);
          if (Array.isArray(restored.lines) && restored.lines.length) {
            setLines(restored.lines.map((it) => ({ ...blankLine(it.lineType || 'PRODUCT', defaultGst), ...it, key: uid() })));
          }
        } else {
          setInvoiceNumber(nRes.invoiceNumber);
          autoNumberRef.current = { number: nRes.invoiceNumber, fy: nRes.financialYear || '' };
          setNumberFy(nRes.financialYear || '');
          if (nRes.dueDays !== undefined) {
            setDueDate(new Date(Date.now() + Number(nRes.dueDays) * 86400000).toISOString().slice(0, 10));
          }
          if (nRes.defaultTerms !== undefined) setTerms(nRes.defaultTerms || '');
          if (pRes.parties?.length) {
            const first = pRes.parties[0];
            setPartyId(String(first.id));
            setPlaceOfSupplyCode(first.state_code || company?.state_code || '27');
            setHeader((h) => ({ ...h, shippingAddress: cleanAddr(first.shipping_address) }));
          }
        }
        draftReady.current = true;
      })
      .then(async () => {
        // "Sales return" from an invoice: copy its customer and lines into a stock-returning credit note.
        if (!returnFrom || docType !== 'CREDIT_NOTE') return;
        const src = await apiRequest(`/sales/${returnFrom}`);
        const inv = src.invoice;
        setPartyId(String(inv.party_id));
        setPlaceOfSupplyCode(String(inv.place_of_supply_code || company?.state_code || '27').padStart(2, '0'));
        setPriceMode(inv.price_mode || 'EXCLUSIVE');
        setAgainstInvoiceId(String(inv.id));
        setReturnsStock(true);
        setNotes(`Goods returned against invoice ${inv.invoice_number}.`);
        setLines(
          (src.items || []).map((it) => ({
            ...blankLine(it.line_type || 'PRODUCT', defaultGst),
            itemId: it.item_id || '',
            itemName: it.item_name || '',
            description: it.description || '',
            hsnSac: it.hsn_sac || '',
            qty: Number(it.qty || 1),
            unit: it.unit || 'Nos',
            rate: Number(it.rate || 0),
            mrp: it.mrp ?? '',
            discountPct: Number(it.discount_pct || 0),
            gstRate: Number(it.gst_rate ?? 18),
          }))
        );
      })
      .catch((err) => setError(err.message || 'Unable to load document.'));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [docType, editId, draftKey]);

  // Invoices of the selected customer, for "credit note against invoice".
  useEffect(() => {
    if (!['CREDIT_NOTE', 'DEBIT_NOTE'].includes(docType) || !partyId) {
      setPartyInvoices([]);
      return;
    }
    apiRequest(`/sales?docType=REVENUE&status=FINALIZED&partyId=${partyId}`)
      .then((r) => setPartyInvoices(r.invoices || []))
      .catch(() => setPartyInvoices([]));
  }, [docType, partyId]);

  useEffect(() => {
    if (isEditing || !draftKey || !draftReady.current) return undefined;
    const timer = setTimeout(() => {
      try {
        localStorage.setItem(
          draftKey,
          JSON.stringify({
            docType,
            invoiceNumber,
            invoiceDate,
            dueDate,
            partyId,
            placeOfSupplyCode,
            priceMode,
            notes,
            terms,
            internalNotes,
            header,
            adjust,
            currencyCode,
            exchangeRate,
            receiptPaymentMode,
            lines,
          })
        );
      } catch {
        /* ignore quota / private mode */
      }
    }, 400);
    return () => clearTimeout(timer);
  }, [
    isEditing,
    draftKey,
    docType,
    invoiceNumber,
    invoiceDate,
    dueDate,
    partyId,
    placeOfSupplyCode,
    priceMode,
    notes,
    terms,
    internalNotes,
    header,
    adjust,
    currencyCode,
    exchangeRate,
    receiptPaymentMode,
    lines,
  ]);

  const selectedParty = parties.find((p) => String(p.id) === String(partyId));

  const calc = useMemo(
    () =>
      computeGstPreview({
        companyStateCode: branchCompany?.state_code || '27',
        placeOfSupplyCode,
        priceMode,
        autoRoundOff: Boolean(company?.auto_round_off ?? true),
        isExport: docType === 'EXPORT',
        zeroTax,
        invoiceDiscountType: adjust.invoiceDiscountType,
        invoiceDiscountValue: fs.fields.invoiceDiscount ? adjust.invoiceDiscountValue : 0,
        discountBeforeTax: adjust.discountBeforeTax,
        shippingCost: fs.fields.shippingCost ? adjust.shippingCost : 0,
        shippingTaxRate: fs.fields.shippingTax ? adjust.shippingTaxRate : 0,
        depositAmount: fs.fields.deposit && !isReceipt ? adjust.depositAmount : 0,
        tdsRate: Number(adjust.tdsRate || 0),
        tcsRate: Number(adjust.tcsRate || 0),
        items: lines,
      }),
    [company, branchCompany, placeOfSupplyCode, priceMode, docType, zeroTax, lines, adjust, fs, isReceipt]
  );

  const money = (v) => formatMoney(v, currencyCode);
  const updateLine = (idx, patch) => setLines((prev) => prev.map((l, i) => (i === idx ? { ...l, ...patch } : l)));

  const fillFromCatalog = (idx, it) =>
    updateLine(idx, {
      itemId: it.id,
      itemName: it.name,
      description: fs.columns.description ? it.description || '' : '',
      hsnSac: it.hsn_sac || '',
      unit: it.unit || 'Nos',
      rate: Number(it.sale_price || 0),
      mrp: it.mrp ?? '',
      qty: Number(it.default_qty || 1),
      gstRate: Number(it.gst_rate ?? 18),
      lineType: it.item_type === 'SERVICE' ? 'SERVICE' : 'PRODUCT',
    });

  const moveLine = (from, to) => {
    if (from === to || from === null || to < 0 || to >= lines.length) return;
    setLines((prev) => {
      const next = [...prev];
      const [moved] = next.splice(from, 1);
      next.splice(to, 0, moved);
      return next;
    });
  };

  const handleAiDraft = async () => {
    if (!aiPrompt.trim()) return;
    setAiLoading(true);
    try {
      const draft = await apiRequest('/ai/draft-invoice', { method: 'POST', body: { text: aiPrompt } });
      if (draft.partyId) setPartyId(String(draft.partyId));
      if (draft.placeOfSupplyCode) setPlaceOfSupplyCode(draft.placeOfSupplyCode);
      if (draft.items?.length) setLines(draft.items.map((it) => ({ ...blankLine(), ...it, key: uid() })));
    } catch (err) {
      setError(err.message);
    } finally {
      setAiLoading(false);
    }
  };

  const handleSubmit = async (status) => {
    setError('');
    setSaving(true);
    try {
      const res = await apiRequest(isEditing ? `/sales/${editId}` : '/sales', {
        method: isEditing ? 'PUT' : 'POST',
        body: {
          partyId: Number(partyId),
          docType,
          ...(!isEditing && currentBranch ? { branchId: currentBranch.id } : {}),
          invoiceNumber,
          invoiceDate,
          dueDate: fs.fields.dueDate ? dueDate : invoiceDate,
          placeOfSupplyCode,
          priceMode,
          status,
          notes: fs.fields.notes ? notes : '',
          terms: fs.fields.terms ? terms : '',
          internalNotes: fs.fields.internalNotes ? internalNotes : '',
          subTitle: fs.fields.subTitle ? header.subTitle : '',
          poNumber: fs.fields.poNumber ? header.poNumber : '',
          poDate: fs.fields.poDate ? header.poDate : '',
          shippingMethod: fs.fields.shippingMethod ? header.shippingMethod : '',
          salesperson: fs.fields.salesperson ? header.salesperson : '',
          recipientName: fs.fields.recipientName ? header.recipientName : '',
          shippingAddress: fs.fields.shippingAddress ? header.shippingAddress : '',
          invoiceDiscountType: adjust.invoiceDiscountType,
          invoiceDiscountValue: fs.fields.invoiceDiscount ? adjust.invoiceDiscountValue : 0,
          discountBeforeTax: adjust.discountBeforeTax,
          shippingCost: fs.fields.shippingCost ? adjust.shippingCost : 0,
          shippingTaxRate: fs.fields.shippingTax ? adjust.shippingTaxRate : 0,
          depositAmount: fs.fields.deposit && !isReceipt ? adjust.depositAmount : 0,
          tdsSection: Number(adjust.tdsRate || 0) > 0 && adjust.tdsSection ? adjust.tdsSection : null,
          tdsRate: Number(adjust.tdsRate || 0),
          tcsRate: Number(adjust.tcsRate || 0),
          currencyCode,
          exchangeRate,
          receiptPaymentMode,
          templateStyle: pdfSettingsOverride?.template || (currentBranch && !Number(currentBranch.is_default) && currentBranch.invoice_template) || company?.invoice_template || 'MODERN',
          pdfSettingsJson: pdfSettingsOverride,
          returnsStock: docType === 'CREDIT_NOTE' && returnsStock,
          againstInvoiceId: ['CREDIT_NOTE', 'DEBIT_NOTE'].includes(docType) && againstInvoiceId ? Number(againstInvoiceId) : null,
          customFields: customValues,
          items: lines.map(({ key, ...l }) => l),
        },
      });
      if (pendingFiles.length) {
        await uploadPendingAttachments('SALES_INVOICE', res.invoice.id, pendingFiles).catch((e) => toast.error(`Saved, but attachments failed: ${e.message}`));
      }
      clearLocalDraft();
      markClean();
      if (res.approval?.pending) toast(`Saved as draft and sent for approval. ${res.approval.reason}`);
      navigate(`/sales/${res.invoice.id}`);
    } catch (err) {
      setError(err.message);
    } finally {
      setSaving(false);
    }
  };

  const saveFieldSettings = async () => {
    try {
      const res = await apiRequest('/company/settings', { method: 'PUT', body: { invoice_field_settings_json: draftFs } });
      setCompany(res.company);
      setSettingsOpen(false);
    } catch (err) {
      toast.error(err.message);
    }
  };

  const f = fs.fields;
  const c = fs.columns;
  const showDue = f.dueDate && !isReceipt && docType !== 'DELIVERY_CHALLAN';
  const dueLabel = docType === 'QUOTATION' || docType === 'PROFORMA' ? 'Valid Till' : docType === 'SALES_ORDER' ? 'Expected Delivery' : 'Due Date';

  return (
    <div ref={unsavedRef} className="flex flex-col gap-5">
      {/* Header bar */}
      <div className="bg-light-surface-container-lowest border border-light-outline-variant rounded-lg px-4 py-3 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <Link to={docListPath(docType)} className="inline-flex items-center gap-1.5 text-label-md text-light-on-surface-variant hover:text-light-on-surface">
            <ArrowLeft className="w-4 h-4" /> Back
          </Link>
          <span className="px-2.5 py-0.5 rounded-full bg-warning-container text-on-warning-container font-label text-label-sm">
            {isEditing ? `Editing draft ${meta.short}` : `New ${meta.title}`} · Live preview
          </span>
        </div>
        <div className="flex items-center gap-2.5">
          {can('settings.manage') && (
            <button
              type="button"
              onClick={() => {
                setDraftFs(fs);
                setSettingsOpen(true);
              }}
              className="inline-flex items-center gap-1.5 h-9 px-3 rounded-md border border-light-outline-variant text-label-md hover:bg-light-surface-container"
              title="Choose which fields and columns appear"
            >
              <Settings2 className="w-4 h-4" /> Fields
            </button>
          )}
          {!isReceipt && (
            <button type="button" disabled={saving} onClick={() => handleSubmit('DRAFT')} className="h-9 px-4 rounded-md border border-light-outline-variant bg-light-surface-container-lowest hover:bg-light-surface-container font-label text-label-md">
              Save Draft
            </button>
          )}
          <button type="button" disabled={saving} onClick={() => handleSubmit('FINALIZED')} className="h-9 px-4 rounded-md bg-light-primary text-light-on-primary hover:bg-light-on-primary-container font-label text-label-md">
            {saving ? 'Saving…' : isReceipt ? 'Save Paid Receipt' : meta.convertible ? 'Save & Issue' : 'Approve & Finalize'}
          </button>
        </div>
      </div>

      {/* AI draft bar */}
      <div className="bg-light-primary-container/50 border border-light-primary/20 rounded-lg p-3.5 flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5">
        <div className="inline-flex items-center gap-2 text-light-primary font-label text-label-md shrink-0">
          <Sparkles className="w-4 h-4" />
          <span>Quick fill:</span>
        </div>
        <input
          type="text"
          value={aiPrompt}
          onChange={(e) => setAiPrompt(e.target.value)}
          placeholder='e.g. "Bill Aarav Precision for 25 CNC Machined Flange Assembly"'
          className="flex-1 h-9 px-3 rounded-md border border-light-outline-variant bg-light-surface-container-lowest text-body-sm"
        />
        <button type="button" onClick={handleAiDraft} disabled={aiLoading} className="h-9 px-4 rounded-md bg-light-primary text-light-on-primary font-label text-label-md shrink-0">
          {aiLoading ? 'Filling…' : 'Auto-Fill Form'}
        </button>
      </div>

      {error && (
        <div className="p-4 rounded-lg bg-light-error-container text-light-on-error-container flex items-start gap-2.5 text-body-sm" role="alert">
          <AlertCircle className="w-5 h-5 shrink-0 mt-0.5" />
          <div>
            <div className="font-label text-label-md">Please fix this before saving</div>
            <div>{error}</div>
          </div>
        </div>
      )}

      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
        <div className="xl:col-span-7 flex flex-col gap-5">
          {/* Document & customer */}
          <section className="bg-light-surface-container-lowest border border-light-outline-variant rounded-lg p-5 flex flex-col gap-4">
            <h2 className="font-title text-title-lg">Document & Customer</h2>
            {nonGst && (
              <div className="flex items-start gap-2 p-3 rounded-md bg-info-container text-on-info-container text-body-sm">
                <AlertCircle className="w-4 h-4 mt-0.5 shrink-0" />
                <span>
                  {gstStatus === 'COMPOSITION'
                    ? `Your business is on the composition scheme, so you issue Bills of Supply without GST. "${COMPOSITION_DECLARATION}" is printed on each one.`
                    : 'Your business is not GST-registered, so you issue Bills of Supply without GST.'}{' '}
                  <Link to="/settings" className="underline">Change in Settings</Link>
                </span>
              </div>
            )}
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <Field label="Document Type">
                <select value={docType} onChange={(e) => setDocType(e.target.value)} disabled={isEditing} className={inputCls}>
                  {docTypeOptionsFor(company).map(([v, l]) => (
                    <option key={v} value={v}>{l}</option>
                  ))}
                </select>
              </Field>
              <Field label="Number">
                <input type="text" value={invoiceNumber} onChange={(e) => setInvoiceNumber(e.target.value)} className={`${inputCls} font-mono`} />
                {!isEditing && numberFy && company?.financial_year && numberFy !== company.financial_year && (
                  <span className="text-label-sm text-warning">Dated in {numberFy} — numbered in that year's series.</span>
                )}
              </Field>
              {multiBranch && (
                <Field label="Branch">
                  <select
                    value={currentBranch ? String(currentBranch.id) : ''}
                    disabled={isEditing}
                    title={isEditing ? 'A saved document stays in its branch' : 'The branch issuing this document'}
                    onChange={(e) => {
                      const id = e.target.value;
                      setBranchId(id);
                      const wasAuto = invoiceNumber === autoNumberRef.current.number;
                      if (isEditing || !wasAuto) return;
                      apiRequest(`/sales/next-number?docType=${docType}&date=${invoiceDate}&branchId=${id}`)
                        .then((r) => {
                          autoNumberRef.current = { number: r.invoiceNumber, fy: r.financialYear || autoNumberRef.current.fy };
                          setInvoiceNumber(r.invoiceNumber);
                        })
                        .catch(loadError);
                    }}
                    className={inputCls}
                  >
                    {(isEditing ? branches : activeBranches).map((b) => (
                      <option key={b.id} value={b.id}>{b.name} ({b.code})</option>
                    ))}
                  </select>
                </Field>
              )}
              <Field label="Price Mode">
                <select value={priceMode} onChange={(e) => setPriceMode(e.target.value)} className={inputCls}>
                  <option value="EXCLUSIVE">Tax Exclusive</option>
                  <option value="INCLUSIVE">Tax Inclusive</option>
                </select>
              </Field>

              <Field label="Customer / Party *" className="sm:col-span-2">
                <select
                  value={partyId}
                  onChange={(e) => {
                    const pid = e.target.value;
                    setPartyId(pid);
                    const p = parties.find((x) => String(x.id) === pid);
                    if (p?.state_code) setPlaceOfSupplyCode(p.state_code);
                    setHeader((h) => ({ ...h, shippingAddress: cleanAddr(p?.shipping_address) }));
                  }}
                  className={inputCls}
                >
                  <option value="">Select customer…</option>
                  {parties.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name} {p.gstin ? `(${p.gstin})` : '(Unregistered)'}
                    </option>
                  ))}
                </select>
              </Field>
              <Field label="Place of Supply">
                <select value={placeOfSupplyCode} onChange={(e) => setPlaceOfSupplyCode(e.target.value)} className={inputCls}>
                  {INDIAN_STATES.map((s) => (
                    <option key={s.code} value={s.code}>{s.name} ({s.code})</option>
                  ))}
                </select>
              </Field>

              <Field label="Date">
                <input type="date" value={invoiceDate} onChange={(e) => setInvoiceDate(e.target.value)} className={inputCls} />
              </Field>
              {showDue && (
                <Field label={dueLabel}>
                  <input type="date" value={dueDate} onChange={(e) => setDueDate(e.target.value)} className={inputCls} />
                </Field>
              )}
              <div className="flex flex-col gap-1">
                <span className="font-label text-label-md">GST Mode (auto)</span>
                <div className="h-9 px-3 rounded-md bg-light-surface-container border border-light-outline-variant flex items-center text-body-sm font-medium">
                  {zeroTax ? 'No GST on this document' : calc.supplyType === 'INTRA_STATE' ? 'CGST + SGST (intra-state)' : 'IGST (inter-state)'}
                </div>
              </div>

              {isReceipt && (
                <Field label="Paid via">
                  <select value={receiptPaymentMode} onChange={(e) => setReceiptPaymentMode(e.target.value)} className={inputCls}>
                    {PAYMENT_MODES.map(([v, l]) => (
                      <option key={v} value={v}>{l}</option>
                    ))}
                  </select>
                </Field>
              )}
              {company?.multi_currency_enabled === 1 && (
                <>
                  <Field label="Currency">
                    <select value={currencyCode} onChange={(e) => setCurrencyCode(e.target.value)} className={inputCls}>
                      {CURRENCIES.map((cur) => (
                        <option key={cur.code} value={cur.code}>{cur.code} — {cur.name}</option>
                      ))}
                    </select>
                  </Field>
                  {currencyCode !== (company?.currency_code || 'INR') && (
                    <Field label={`Exchange rate (1 ${currencyCode} = ? ${company?.currency_code || 'INR'})`}>
                      <input type="number" min="0" step="0.0001" value={exchangeRate} onChange={(e) => setExchangeRate(Number(e.target.value))} className={inputCls} />
                    </Field>
                  )}
                </>
              )}
              {f.subTitle && (
                <Field label="Sub Title" className="sm:col-span-3">
                  <input type="text" value={header.subTitle} onChange={(e) => setHeader({ ...header, subTitle: e.target.value })} placeholder="e.g. Phase 1 — Site installation" className={inputCls} />
                </Field>
              )}
              {f.poNumber && (
                <Field label="Customer PO #">
                  <input type="text" value={header.poNumber} onChange={(e) => setHeader({ ...header, poNumber: e.target.value })} placeholder="Customer's order ref" className={inputCls} />
                </Field>
              )}
              {f.poDate && (
                <Field label="Customer P.O. Date">
                  <input type="date" value={header.poDate} onChange={(e) => setHeader({ ...header, poDate: e.target.value })} className={inputCls} />
                </Field>
              )}
              {f.shippingMethod && (
                <Field label="Shipping Method">
                  <input type="text" value={header.shippingMethod} onChange={(e) => setHeader({ ...header, shippingMethod: e.target.value })} placeholder="Road / Courier / Hand delivery" className={inputCls} />
                </Field>
              )}
              {f.salesperson && (
                <Field label="Salesperson">
                  <input type="text" value={header.salesperson} onChange={(e) => setHeader({ ...header, salesperson: e.target.value })} className={inputCls} />
                </Field>
              )}
              {f.recipientName && (
                <Field label="Recipient Name">
                  <input type="text" value={header.recipientName} onChange={(e) => setHeader({ ...header, recipientName: e.target.value })} className={inputCls} />
                </Field>
              )}
              {f.shippingAddress && (
                <Field label="Ship To (shipping address)" className="sm:col-span-3">
                  <textarea rows={2} value={header.shippingAddress} onChange={(e) => setHeader({ ...header, shippingAddress: e.target.value })} placeholder="Leave empty if same as billing address" className="p-2.5 rounded-md bg-light-surface border border-light-outline-variant text-body-sm" />
                </Field>
              )}
              {['CREDIT_NOTE', 'DEBIT_NOTE'].includes(docType) && (
                <Field label="Against invoice" className="sm:col-span-2">
                  <select value={againstInvoiceId} onChange={(e) => setAgainstInvoiceId(e.target.value)} className={inputCls}>
                    <option value="">— Not linked to an invoice —</option>
                    {partyInvoices.map((inv) => (
                      <option key={inv.id} value={inv.id}>
                        {inv.invoice_number} · {String(inv.invoice_date).slice(0, 10)} · balance {Number(inv.balance_due || 0).toFixed(2)}
                      </option>
                    ))}
                  </select>
                </Field>
              )}
              {docType === 'CREDIT_NOTE' && (
                <label className="flex items-start gap-2 pt-6 text-body-sm">
                  <input type="checkbox" checked={returnsStock} onChange={(e) => setReturnsStock(e.target.checked)} className="mt-0.5" />
                  <span>
                    <span className="font-medium">Sales return — goods back in stock</span>
                    <span className="block text-[11px] text-light-outline">Adds the quantities back to inventory when finalized.</span>
                  </span>
                </label>
              )}
              <CustomFieldsInputs fields={customFieldDefs} values={customValues} onChange={setCustomValues} inputCls={inputCls} />
            </div>
          </section>

          {/* Line items */}
          <section className="bg-light-surface-container-lowest border border-light-outline-variant rounded-lg p-5 flex flex-col gap-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="font-title text-title-lg">Line Items</h2>
              <div className="flex gap-2">
                <button type="button" onClick={() => setLines((p) => [...p, blankLine('PRODUCT', defaultGst)])} className="inline-flex items-center gap-1.5 h-8 px-3 rounded-md bg-light-primary-container text-light-primary font-label text-label-md">
                  <Package className="w-3.5 h-3.5" /> Add Product
                </button>
                <button type="button" onClick={() => setLines((p) => [...p, blankLine('SERVICE', defaultGst)])} className="inline-flex items-center gap-1.5 h-8 px-3 rounded-md bg-light-primary-container text-light-primary font-label text-label-md">
                  <Wrench className="w-3.5 h-3.5" /> Add Service
                </button>
              </div>
            </div>

            <div className="flex flex-col gap-3">
              {lines.map((line, idx) => (
                <div
                  key={line.key}
                  onDragOver={(e) => {
                    e.preventDefault();
                    setDragOver(idx);
                  }}
                  onDrop={(e) => {
                    e.preventDefault();
                    moveLine(dragFrom.current, idx);
                    dragFrom.current = null;
                    setDragOver(null);
                  }}
                  className={`p-3.5 rounded-lg border bg-light-surface flex gap-2.5 ${dragOver === idx ? 'border-light-primary' : 'border-light-outline-variant'}`}
                >
                  <button
                    type="button"
                    draggable
                    onDragStart={(e) => {
                      dragFrom.current = idx;
                      e.dataTransfer.effectAllowed = 'move';
                    }}
                    onDragEnd={() => setDragOver(null)}
                    onKeyDown={(e) => {
                      if (e.key === 'ArrowUp') {
                        e.preventDefault();
                        moveLine(idx, idx - 1);
                      } else if (e.key === 'ArrowDown') {
                        e.preventDefault();
                        moveLine(idx, idx + 1);
                      }
                    }}
                    title="Drag to reorder (or focus and use ↑ / ↓)"
                    aria-label={`Reorder line ${idx + 1}`}
                    className="self-start mt-6 p-1 rounded text-light-outline hover:text-light-on-surface cursor-grab active:cursor-grabbing"
                  >
                    <GripVertical className="w-4 h-4" />
                  </button>

                  <div className="flex-1 flex flex-col gap-2.5 min-w-0">
                    <div className="grid grid-cols-1 sm:grid-cols-12 gap-2.5 items-end">
                      <label className="sm:col-span-7 flex flex-col gap-1">
                        <span className="font-label text-label-sm text-light-outline inline-flex items-center gap-1.5">
                          <span className={`px-1.5 py-0.5 rounded text-[10px] font-bold ${line.lineType === 'SERVICE' ? 'bg-sky-100 text-sky-800' : 'bg-amber-100 text-amber-800'}`}>
                            {line.lineType === 'SERVICE' ? 'SERVICE' : 'PRODUCT'}
                          </span>
                          {line.lineType === 'SERVICE' ? 'Service *' : 'Product *'}
                        </span>
                        <ItemPicker
                          value={line.itemName}
                          lineType={line.lineType}
                          catalog={catalogItems}
                          suggestions={fs.suggestions}
                          onType={(v) => updateLine(idx, { itemName: v, itemId: '' })}
                          onSelect={(it) => fillFromCatalog(idx, it)}
                        />
                      </label>
                      {c.hsn && (
                        <label className="sm:col-span-2 flex flex-col gap-1">
                          <span className="font-label text-label-sm text-light-outline">{line.lineType === 'SERVICE' ? 'SAC' : 'HSN'}</span>
                          <input type="text" value={line.hsnSac} onChange={(e) => updateLine(idx, { hsnSac: e.target.value })} className={`${smallInput} font-mono`} />
                        </label>
                      )}
                      {c.unit && (
                        <label className="sm:col-span-3 flex flex-col gap-1">
                          <span className="font-label text-label-sm text-light-outline">Unit</span>
                          <input type="text" value={line.unit} onChange={(e) => updateLine(idx, { unit: e.target.value })} className={smallInput} />
                        </label>
                      )}
                    </div>

                    {c.description && (
                      <input
                        type="text"
                        value={line.description}
                        onChange={(e) => updateLine(idx, { description: e.target.value })}
                        placeholder="Line description (optional)"
                        className={smallInput}
                      />
                    )}

                    <div className="grid grid-cols-2 sm:grid-cols-12 gap-2.5 items-end">
                      <label className="sm:col-span-2 flex flex-col gap-1">
                        <span className="font-label text-label-sm text-light-outline">Qty</span>
                        <input type="number" min="0" step="0.01" value={line.qty} onChange={(e) => updateLine(idx, { qty: Number(e.target.value) })} className={smallInput} />
                      </label>
                      {c.mrp && (
                        <label className="sm:col-span-2 flex flex-col gap-1">
                          <span className="font-label text-label-sm text-light-outline">MRP</span>
                          <input type="number" min="0" step="0.01" value={line.mrp} onChange={(e) => updateLine(idx, { mrp: e.target.value })} className={smallInput} />
                        </label>
                      )}
                      <label className={`${c.mrp ? 'sm:col-span-2' : 'sm:col-span-3'} flex flex-col gap-1`}>
                        <span className="font-label text-label-sm text-light-outline">Rate</span>
                        <input type="number" min="0" step="0.01" value={line.rate} onChange={(e) => updateLine(idx, { rate: Number(e.target.value) })} className={smallInput} />
                      </label>
                      {c.discount && (
                        <label className="sm:col-span-2 flex flex-col gap-1">
                          <span className="font-label text-label-sm text-light-outline">Disc %</span>
                          <input type="number" min="0" max="100" value={line.discountPct} onChange={(e) => updateLine(idx, { discountPct: Number(e.target.value) })} className={smallInput} />
                        </label>
                      )}
                      {c.tax && !zeroTax && (
                        <label className="sm:col-span-2 flex flex-col gap-1">
                          <span className="font-label text-label-sm text-light-outline">GST %</span>
                          <select value={line.gstRate} onChange={(e) => updateLine(idx, { gstRate: Number(e.target.value) })} className={smallInput}>
                            {[0, 0.25, 3, 5, 12, 18, 28].map((r) => (
                              <option key={r} value={r}>{r}%</option>
                            ))}
                          </select>
                        </label>
                      )}
                      <div className="sm:col-span-2 text-right ml-auto">
                        <div className="font-label text-label-sm text-light-outline">Amount</div>
                        <div className="h-9 flex items-center justify-end font-medium tabular-nums">{money(calc.lines[idx]?.lineTotal || 0)}</div>
                      </div>
                      <div className="sm:col-span-1 flex justify-end">
                        {lines.length > 1 && (
                          <button type="button" onClick={() => setLines((p) => p.filter((_, i) => i !== idx))} aria-label={`Remove line ${idx + 1}`} className="h-9 w-9 inline-flex items-center justify-center rounded-md text-light-error hover:bg-light-error-container">
                            <Trash2 className="w-4 h-4" />
                          </button>
                        )}
                      </div>
                    </div>
                  </div>
                </div>
              ))}
            </div>
          </section>

          {/* Discount, shipping, deposit & totals */}
          <section className="bg-light-surface-container-lowest border border-light-outline-variant rounded-lg p-5 grid grid-cols-1 md:grid-cols-2 gap-5">
            <div className="flex flex-col gap-3">
              <h2 className="font-title text-title-lg">Adjustments</h2>
              {f.invoiceDiscount && (
                <div className="flex flex-col gap-1.5">
                  <span className="font-label text-label-md">Invoice Discount</span>
                  <div className="flex gap-2">
                    <input type="number" min="0" step="0.01" value={adjust.invoiceDiscountValue} onChange={(e) => setAdjust({ ...adjust, invoiceDiscountValue: Number(e.target.value) })} className={inputCls} />
                    <select value={adjust.invoiceDiscountType} onChange={(e) => setAdjust({ ...adjust, invoiceDiscountType: e.target.value })} className={`${inputCls} w-28`}>
                      <option value="PERCENT">%</option>
                      <option value="AMOUNT">Amount</option>
                    </select>
                  </div>
                  <Toggle
                    checked={adjust.discountBeforeTax}
                    onChange={(v) => setAdjust({ ...adjust, discountBeforeTax: v })}
                    label="Apply discount before tax"
                    description={adjust.discountBeforeTax ? 'Reduces taxable value (GST is charged on the discounted amount).' : 'Deducted from the final total after GST.'}
                  />
                </div>
              )}
              {f.shippingCost && (
                <div className="grid grid-cols-2 gap-2">
                  <Field label="Shipping Cost">
                    <input type="number" min="0" step="0.01" value={adjust.shippingCost} onChange={(e) => setAdjust({ ...adjust, shippingCost: Number(e.target.value) })} className={inputCls} />
                  </Field>
                  {f.shippingTax && !zeroTax && (
                    <Field label="Shipping GST %">
                      <select value={adjust.shippingTaxRate} onChange={(e) => setAdjust({ ...adjust, shippingTaxRate: Number(e.target.value) })} className={inputCls}>
                        {[0, 5, 12, 18, 28].map((r) => (
                          <option key={r} value={r}>{r}%</option>
                        ))}
                      </select>
                    </Field>
                  )}
                </div>
              )}
              {f.deposit && !isReceipt && (
                <Field label="Deposit / advance received">
                  <input type="number" min="0" step="0.01" value={adjust.depositAmount} onChange={(e) => setAdjust({ ...adjust, depositAmount: Number(e.target.value) })} className={inputCls} />
                </Field>
              )}
              <div className="pt-2 border-t border-light-outline-variant grid grid-cols-1 sm:grid-cols-3 gap-2">
                <Field label="TDS section">
                  <select
                    value={adjust.tdsSection}
                    onChange={(e) => {
                      const sec = e.target.value;
                      const match = TDS_PRESETS.find(([id]) => id === sec);
                      setAdjust((a) => ({ ...a, tdsSection: sec, tdsRate: match ? match[2] : a.tdsRate }));
                    }}
                    className={inputCls}
                  >
                    {TDS_PRESETS.map(([id, label]) => (
                      <option key={id || 'none'} value={id}>{label}</option>
                    ))}
                  </select>
                </Field>
                <Field label="TDS %">
                  <input type="number" min="0" max="30" step="0.01" value={adjust.tdsRate} onChange={(e) => setAdjust({ ...adjust, tdsRate: Number(e.target.value) })} className={inputCls} />
                </Field>
                <Field label="TCS %">
                  <input type="number" min="0" max="10" step="0.01" value={adjust.tcsRate} onChange={(e) => setAdjust({ ...adjust, tcsRate: Number(e.target.value) })} className={inputCls} />
                </Field>
              </div>
            </div>
            <div className="flex flex-col gap-1.5 text-body-sm">
              <h2 className="font-title text-title-lg">Summary</h2>
              {[
                ['Sub total', calc.subtotal],
                calc.discountTotal > 0 ? ['Line discounts', -calc.discountTotal] : null,
                calc.invoiceDiscountAmount > 0 ? [`Invoice discount${adjust.discountBeforeTax ? ' (before tax)' : ' (after tax)'}`, -calc.invoiceDiscountAmount] : null,
                calc.shippingCost > 0 ? ['Shipping', calc.shippingCost] : null,
                ['Taxable value', calc.taxableTotal],
                ...(zeroTax ? [] : calc.supplyType === 'INTRA_STATE' ? [['CGST', calc.cgstTotal], ['SGST', calc.sgstTotal]] : [['IGST', calc.igstTotal]]),
                calc.roundOff ? ['Round off', calc.roundOff] : null,
              ]
                .filter(Boolean)
                .map(([label, v]) => (
                  <div key={label} className="flex justify-between">
                    <span className="text-light-on-surface-variant">{label}</span>
                    <span className="tabular-nums">{money(v)}</span>
                  </div>
                ))}
              <div className="flex justify-between pt-2 mt-1 border-t border-light-outline-variant font-title text-title-md">
                <span>Total</span>
                <span className="tabular-nums">{money(calc.grandTotal)}</span>
              </div>
              {calc.tdsAmount > 0 && (
                <div className="flex justify-between text-light-error">
                  <span>Less: TDS ({adjust.tdsSection ? `${adjust.tdsSection} @ ` : ''}{calc.tdsRate}%)</span>
                  <span className="tabular-nums">{money(-calc.tdsAmount)}</span>
                </div>
              )}
              {calc.tcsAmount > 0 && (
                <div className="flex justify-between text-light-primary">
                  <span>Add: TCS ({calc.tcsRate}%)</span>
                  <span className="tabular-nums">{money(calc.tcsAmount)}</span>
                </div>
              )}
              {(calc.tdsAmount > 0 || calc.tcsAmount > 0) && (
                <div className="flex justify-between font-semibold">
                  <span>Net Receivable</span>
                  <span className="tabular-nums">{money(calc.netPayable)}</span>
                </div>
              )}
              {calc.depositAmount > 0 && (
                <>
                  <div className="flex justify-between text-success">
                    <span>Deposit</span>
                    <span className="tabular-nums">{money(-calc.depositAmount)}</span>
                  </div>
                  <div className="flex justify-between font-medium">
                    <span>Amount due</span>
                    <span className="tabular-nums">{money(calc.amountDue)}</span>
                  </div>
                </>
              )}
            </div>
          </section>

          {/* Notes & terms */}
          {(f.notes || f.terms || f.internalNotes) && (
            <section className="bg-light-surface-container-lowest border border-light-outline-variant rounded-lg p-5 flex flex-col gap-3">
              {f.notes && (
                <Field label="Notes (printed)">
                  <textarea rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} className="p-2.5 rounded-md bg-light-surface border border-light-outline-variant text-body-sm" />
                </Field>
              )}
              {f.terms && (
                <Field label="Terms & Conditions (one per line)">
                  <textarea rows={3} value={terms} onChange={(e) => setTerms(e.target.value)} className="p-2.5 rounded-md bg-light-surface border border-light-outline-variant text-body-sm" />
                </Field>
              )}
              {f.internalNotes && (
                <Field label="Internal Notes (never shown to the customer)">
                  <textarea rows={2} value={internalNotes} onChange={(e) => setInternalNotes(e.target.value)} className="p-2.5 rounded-md bg-amber-50 border border-amber-200 text-body-sm text-slate-900" />
                </Field>
              )}
            </section>
          )}

          {f.attachments && (
            <AttachmentsPanel entityType="SALES_INVOICE" entityId={isEditing ? editId : null} pending={pendingFiles} onPendingChange={setPendingFiles} />
          )}
        </div>

        {/* Live preview */}
        <div className="xl:col-span-5">
          <div className="bg-white border border-light-outline-variant rounded-xl p-3 sm:p-4 shadow-sm sticky top-20 max-h-[calc(100vh-6rem)] overflow-y-auto">
            <div className="flex items-center justify-between gap-2 pb-2.5 mb-2.5 border-b border-light-outline-variant text-slate-800">
              <span className="text-[12px] font-semibold">Template:</span>
              <select
                value={pdfSettingsOverride?.template || 'MODERN'}
                onChange={(e) => {
                  const t = e.target.value;
                  const preset = TEMPLATE_PRESETS[t];
                  if (preset) setPdfSettingsOverride((prev) => ({ ...resolvePdfSettings(prev), template: t, ...preset }));
                }}
                className="h-8 px-2.5 rounded-md border border-slate-200 bg-white text-[12px] font-medium text-slate-900"
              >
                {Object.keys(TEMPLATE_PRESETS).map((t) => (
                  <option key={t} value={t}>{TEMPLATE_META[t]?.name || t}</option>
                ))}
              </select>
            </div>
            <TaxInvoiceSheet
              compact
              company={branchCompany}
              settingsOverride={pdfSettingsOverride}
              invoice={{
                doc_type: docType,
                invoice_number: invoiceNumber,
                invoice_date: invoiceDate,
                due_date: dueDate,
                place_of_supply_code: placeOfSupplyCode,
                supply_type: calc.supplyType,
                taxable_total: calc.taxableTotal,
                cgst_total: calc.cgstTotal,
                sgst_total: calc.sgstTotal,
                igst_total: calc.igstTotal,
                round_off: calc.roundOff,
                grand_total: calc.grandTotal,
                tds_section: calc.tdsRate > 0 ? adjust.tdsSection : '',
                tds_rate: calc.tdsRate,
                tds_amount: calc.tdsAmount,
                tcs_rate: calc.tcsRate,
                tcs_amount: calc.tcsAmount,
                invoice_discount_amount: calc.invoiceDiscountAmount,
                discount_before_tax: adjust.discountBeforeTax ? 1 : 0,
                shipping_cost: calc.shippingCost,
                deposit_amount: calc.depositAmount,
                paid_amount: calc.depositAmount,
                balance_due: calc.amountDue,
                currency_code: currencyCode,
                exchange_rate: exchangeRate,
                receipt_payment_mode: isReceipt ? receiptPaymentMode : null,
                notes: f.notes ? notes : '',
                terms: f.terms ? terms : '',
                sub_title: f.subTitle ? header.subTitle : '',
                po_number: f.poNumber ? header.poNumber : '',
                po_date: f.poDate ? header.poDate : '',
                shipping_method: f.shippingMethod ? header.shippingMethod : '',
                salesperson: f.salesperson ? header.salesperson : '',
                recipient_name: f.recipientName ? header.recipientName : '',
                shipping_address: f.shippingAddress ? header.shippingAddress : '',
                against_invoice_number: partyInvoices.find((x) => String(x.id) === String(againstInvoiceId))?.invoice_number || '',
                custom_fields_print: customFieldDefs
                  .filter((d) => d.show_on_pdf && customValues[d.field_key] !== undefined && customValues[d.field_key] !== '' && customValues[d.field_key] !== false)
                  .map((d) => ({ label: d.label, value: d.field_type === 'CHECKBOX' ? 'Yes' : String(customValues[d.field_key]) })),
                party_id: selectedParty?.id,
                party_name: selectedParty?.name || 'Select a customer',
                party_gstin: selectedParty?.gstin || '',
                party_address: selectedParty?.billing_address || '',
                party_state_code: selectedParty?.state_code || placeOfSupplyCode,
                party_state_name: selectedParty?.state_name || '',
                party_email: selectedParty?.email || '',
                party_phone: selectedParty?.phone || '',
              }}
              items={calc.lines.map((l) => ({
                ...l,
                item_sku: catalogItems.find((ci) => String(ci.id) === String(l.itemId))?.sku || '',
              }))}
            />
          </div>
        </div>
      </div>

      <Modal
        open={settingsOpen}
        title="Invoice fields & columns"
        onClose={() => setSettingsOpen(false)}
        width="max-w-2xl"
        footer={
          <>
            <button type="button" onClick={() => setSettingsOpen(false)} className="h-9 px-4 rounded-md border border-light-outline-variant text-label-md">Cancel</button>
            <button type="button" onClick={saveFieldSettings} className="h-9 px-4 rounded-md bg-light-primary text-light-on-primary text-label-md">Save for all documents</button>
          </>
        }
      >
        <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
          <div>
            <h3 className="font-label text-label-lg mb-1">Field visibility</h3>
            {Object.entries(FIELD_LABELS).map(([k, label]) => (
              <Toggle key={k} label={label} checked={draftFs.fields[k]} onChange={(v) => setDraftFs({ ...draftFs, fields: { ...draftFs.fields, [k]: v } })} />
            ))}
          </div>
          <div>
            <h3 className="font-label text-label-lg mb-1">Columns</h3>
            {Object.entries(COLUMN_LABELS).map(([k, label]) => (
              <Toggle key={k} label={label} checked={draftFs.columns[k]} onChange={(v) => setDraftFs({ ...draftFs, columns: { ...draftFs.columns, [k]: v } })} />
            ))}
          </div>
          <div>
            <h3 className="font-label text-label-lg mb-1">Item suggestions</h3>
            {Object.entries(SUGGESTION_LABELS).map(([k, label]) => (
              <Toggle key={k} label={label} checked={draftFs.suggestions[k]} onChange={(v) => setDraftFs({ ...draftFs, suggestions: { ...draftFs.suggestions, [k]: v } })} />
            ))}
          </div>
        </div>
      </Modal>
    </div>
  );
}

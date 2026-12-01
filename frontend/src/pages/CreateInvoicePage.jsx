import React, { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { AlertCircle, ArrowLeft, Plus, Sparkles, Trash2 } from 'lucide-react';
import { apiRequest } from '../api/client.js';
import { useAuth } from '../context/AuthContext.jsx';
import { computeGstPreview } from '../utils/gstCalc.js';
import { TaxInvoiceSheet } from '../components/invoice/TaxInvoiceSheet.jsx';
import { formatDate, formatINR, INDIAN_STATES } from '../utils/format.js';

export function CreateInvoicePage() {
  const navigate = useNavigate();
  const { id: editId } = useParams();
  const [searchParams] = useSearchParams();
  const { company } = useAuth();
  const isEditing = Boolean(editId);

  const initialDocType = searchParams.get('docType') || 'TAX_INVOICE';

  const [parties, setParties] = useState([]);
  const [catalogItems, setCatalogItems] = useState([]);
  const [docType, setDocType] = useState(initialDocType);
  const [invoiceNumber, setInvoiceNumber] = useState('');
  const [invoiceDate, setInvoiceDate] = useState(new Date().toISOString().slice(0, 10));
  const [dueDate, setDueDate] = useState(new Date(Date.now() + 15 * 86400000).toISOString().slice(0, 10));
  const [partyId, setPartyId] = useState('');
  const [placeOfSupplyCode, setPlaceOfSupplyCode] = useState(company?.state_code || '27');
  const [priceMode, setPriceMode] = useState(company?.price_mode || 'EXCLUSIVE');
  const [notes, setNotes] = useState('Thank you for your business.');
  const [terms, setTerms] = useState('');
  const [aiPrompt, setAiPrompt] = useState('');
  const [aiLoading, setAiLoading] = useState(false);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);

  const [lines, setLines] = useState([
    { itemId: '', itemName: '', hsnSac: '', qty: 1, unit: 'Nos', rate: 0, discountPct: 0, gstRate: 18 },
  ]);

  useEffect(() => {
    const reqs = [
      apiRequest('/parties?type=CUSTOMER'),
      apiRequest('/items'),
      isEditing ? apiRequest(`/sales/${editId}`) : apiRequest(`/sales/next-number?docType=${docType}`),
    ];
    Promise.all(reqs)
      .then(([pRes, iRes, docOrNumRes]) => {
        setParties(pRes.parties || []);
        setCatalogItems(iRes.items || []);

        if (isEditing && docOrNumRes?.invoice) {
          const inv = docOrNumRes.invoice;
          setDocType(inv.doc_type);
          setInvoiceNumber(inv.invoice_number);
          setInvoiceDate(String(inv.invoice_date || '').slice(0, 10));
          setDueDate(String(inv.due_date || inv.invoice_date || '').slice(0, 10));
          setPartyId(String(inv.party_id));
          setPlaceOfSupplyCode(String(inv.place_of_supply_code || company?.state_code || '27').padStart(2, '0'));
          setPriceMode(inv.price_mode || 'EXCLUSIVE');
          setNotes(inv.notes || '');
          setTerms(inv.terms || '');
          if (Array.isArray(docOrNumRes.items) && docOrNumRes.items.length) {
            setLines(
              docOrNumRes.items.map((it) => ({
                itemId: it.item_id || '',
                itemName: it.item_name || '',
                hsnSac: it.hsn_sac || '',
                qty: Number(it.qty || 1),
                unit: it.unit || 'Nos',
                rate: Number(it.rate || 0),
                discountPct: Number(it.discount_pct || 0),
                gstRate: Number(it.gst_rate ?? 18),
              }))
            );
          }
          return;
        }

        const nRes = docOrNumRes;
        setInvoiceNumber(nRes.invoiceNumber);
        if (nRes.dueDays !== undefined) {
          setDueDate(new Date(Date.now() + Number(nRes.dueDays) * 86400000).toISOString().slice(0, 10));
        }
        if (nRes.defaultTerms !== undefined) {
          setTerms(nRes.defaultTerms || '');
        }
        if (pRes.parties?.length && !partyId) {
          setPartyId(String(pRes.parties[0].id));
          setPlaceOfSupplyCode(pRes.parties[0].state_code || company?.state_code || '27');
        }
        if (iRes.items?.length && lines.length === 1 && !lines[0].itemName) {
          const first = iRes.items[0];
          setLines([
            {
              itemId: first.id,
              itemName: first.name,
              hsnSac: first.hsn_sac || '',
              qty: 1,
              unit: first.unit || 'Nos',
              rate: Number(first.sale_price || 0),
              discountPct: 0,
              gstRate: Number(first.gst_rate ?? 18),
            },
          ]);
        }
      })
      .catch((err) => setError(err.message || 'Unable to load document.'));
  }, [docType, editId]);

  const selectedParty = parties.find((p) => String(p.id) === String(partyId));

  const calc = useMemo(
    () =>
      computeGstPreview({
        companyStateCode: company?.state_code || '27',
        placeOfSupplyCode,
        priceMode,
        autoRoundOff: Boolean(company?.auto_round_off ?? true),
        isExport: docType === 'EXPORT',
        items: lines,
      }),
    [company, placeOfSupplyCode, priceMode, docType, lines]
  );

  const handleSelectCatalogItem = (idx, itemId) => {
    const found = catalogItems.find((i) => String(i.id) === String(itemId));
    setLines((prev) =>
      prev.map((l, i) =>
        i !== idx
          ? l
          : found
          ? {
              ...l,
              itemId: found.id,
              itemName: found.name,
              hsnSac: found.hsn_sac || '',
              unit: found.unit || 'Nos',
              rate: Number(found.sale_price || 0),
              gstRate: Number(found.gst_rate ?? 18),
            }
          : { ...l, itemId: '' }
      )
    );
  };

  const handleAiDraft = async () => {
    if (!aiPrompt.trim()) return;
    setAiLoading(true);
    try {
      const draft = await apiRequest('/ai/draft-invoice', {
        method: 'POST',
        body: { text: aiPrompt },
      });
      if (draft.partyId) setPartyId(String(draft.partyId));
      if (draft.placeOfSupplyCode) setPlaceOfSupplyCode(draft.placeOfSupplyCode);
      if (draft.items?.length) setLines(draft.items);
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
          invoiceNumber,
          invoiceDate,
          dueDate,
          placeOfSupplyCode,
          priceMode,
          status,
          notes,
          terms,
          items: lines,
        },
      });
      navigate(`/sales/${res.invoice.id}`);
    } catch (err) {
      setError(err.message);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="flex flex-col gap-5">
      {/* Builder Header Bar */}
      <div className="bg-light-surface-container-lowest border border-light-outline-variant rounded-lg px-4 py-3 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <Link to="/sales/invoices" className="inline-flex items-center gap-1.5 text-label-md text-light-on-surface-variant hover:text-light-on-surface">
            <ArrowLeft className="w-4 h-4" /> Back
          </Link>
          <span className="px-2.5 py-0.5 rounded-full bg-warning-container text-on-warning-container font-label text-label-sm">
            {isEditing ? 'Editing Saved Draft · Live GST Preview' : 'Draft · Live GST Preview'}
          </span>
        </div>
        <div className="flex items-center gap-2.5">
          <button
            type="button"
            disabled={saving}
            onClick={() => handleSubmit('DRAFT')}
            className="h-9 px-4 rounded-md border border-light-outline-variant bg-light-surface-container-lowest hover:bg-light-surface-container font-label text-label-md"
          >
            Save Draft
          </button>
          <button
            type="button"
            disabled={saving}
            onClick={() => handleSubmit('FINALIZED')}
            className="h-9 px-4 rounded-md bg-light-primary text-light-on-primary hover:bg-light-on-primary-container font-label text-label-md"
          >
            {saving ? 'Saving...' : 'Approve & Finalize'}
          </button>
        </div>
      </div>

      {/* AI Draft Assistant Bar */}
      <div className="bg-light-primary-container/50 border border-light-primary/20 rounded-lg p-3.5 flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5">
        <div className="inline-flex items-center gap-2 text-light-primary font-label text-label-md shrink-0">
          <Sparkles className="w-4 h-4" />
          <span>AI Draft Helper:</span>
        </div>
        <input
          type="text"
          value={aiPrompt}
          onChange={(e) => setAiPrompt(e.target.value)}
          placeholder='e.g. "Bill Aarav Precision for 25 CNC Machined Flange Assembly"'
          className="flex-1 h-9 px-3 rounded-md border border-light-outline-variant bg-light-surface-container-lowest text-body-sm"
        />
        <button
          type="button"
          onClick={handleAiDraft}
          disabled={aiLoading}
          className="h-9 px-4 rounded-md bg-light-primary text-light-on-primary font-label text-label-md shrink-0"
        >
          {aiLoading ? 'Drafting...' : 'Auto-Fill Form'}
        </button>
      </div>

      {error && (
        <div className="p-4 rounded-lg bg-light-error-container text-light-on-error-container flex items-start gap-2.5 text-body-sm">
          <AlertCircle className="w-5 h-5 shrink-0 mt-0.5" />
          <div>
            <div className="font-label text-label-md">Deterministic Validation Check</div>
            <div>{error}</div>
          </div>
        </div>
      )}

      {/* Split Builder + Live A4 Preview */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
        {/* LEFT: Form Builder */}
        <div className="xl:col-span-7 flex flex-col gap-5">
          <section className="bg-light-surface-container-lowest border border-light-outline-variant rounded-lg p-5 flex flex-col gap-4">
            <h2 className="font-title text-title-lg">Document & Customer Header</h2>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <label className="flex flex-col gap-1">
                <span className="font-label text-label-md">Document Type</span>
                <select
                  value={docType}
                  onChange={(e) => setDocType(e.target.value)}
                  className="h-9 px-3 rounded-md bg-light-surface border border-light-outline-variant text-body-sm"
                >
                  <option value="TAX_INVOICE">B2B Tax Invoice</option>
                  <option value="B2C_RETAIL">B2C Retail Invoice</option>
                  <option value="EXPORT">Export Invoice</option>
                  <option value="QUOTATION">Quotation</option>
                  <option value="CREDIT_NOTE">Credit Note</option>
                  <option value="DEBIT_NOTE">Debit Note</option>
                </select>
              </label>
              <label className="flex flex-col gap-1">
                <span className="font-label text-label-md">Number</span>
                <input
                  type="text"
                  value={invoiceNumber}
                  onChange={(e) => setInvoiceNumber(e.target.value)}
                  className="h-9 px-3 rounded-md bg-light-surface border border-light-outline-variant font-mono text-mono-sm"
                />
              </label>
              <label className="flex flex-col gap-1">
                <span className="font-label text-label-md">Price Mode</span>
                <select
                  value={priceMode}
                  onChange={(e) => setPriceMode(e.target.value)}
                  className="h-9 px-3 rounded-md bg-light-surface border border-light-outline-variant text-body-sm"
                >
                  <option value="EXCLUSIVE">Tax Exclusive</option>
                  <option value="INCLUSIVE">Tax Inclusive</option>
                </select>
              </label>

              <label className="flex flex-col gap-1 sm:col-span-2">
                <span className="font-label text-label-md">Customer / Party *</span>
                <select
                  value={partyId}
                  onChange={(e) => {
                    const pid = e.target.value;
                    setPartyId(pid);
                    const p = parties.find((x) => String(x.id) === pid);
                    if (p?.state_code) setPlaceOfSupplyCode(p.state_code);
                  }}
                  className="h-9 px-3 rounded-md bg-light-surface border border-light-outline-variant text-body-sm"
                >
                  <option value="">Select customer...</option>
                  {parties.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name} {p.gstin ? `(${p.gstin})` : '(Unregistered)'}
                    </option>
                  ))}
                </select>
              </label>

              <label className="flex flex-col gap-1">
                <span className="font-label text-label-md">Place of Supply</span>
                <select
                  value={placeOfSupplyCode}
                  onChange={(e) => setPlaceOfSupplyCode(e.target.value)}
                  className="h-9 px-3 rounded-md bg-light-surface border border-light-outline-variant text-body-sm"
                >
                  {INDIAN_STATES.map((s) => (
                    <option key={s.code} value={s.code}>{s.name} ({s.code})</option>
                  ))}
                </select>
              </label>

              <label className="flex flex-col gap-1">
                <span className="font-label text-label-md">Invoice Date</span>
                <input
                  type="date"
                  value={invoiceDate}
                  onChange={(e) => setInvoiceDate(e.target.value)}
                  className="h-9 px-3 rounded-md bg-light-surface border border-light-outline-variant text-body-sm"
                />
              </label>
              <label className="flex flex-col gap-1">
                <span className="font-label text-label-md">Due Date</span>
                <input
                  type="date"
                  value={dueDate}
                  onChange={(e) => setDueDate(e.target.value)}
                  className="h-9 px-3 rounded-md bg-light-surface border border-light-outline-variant text-body-sm"
                />
              </label>
              <div className="flex flex-col gap-1">
                <span className="font-label text-label-md">GST Mode (Auto)</span>
                <div className="h-9 px-3 rounded-md bg-light-surface-container border border-light-outline-variant flex items-center text-body-sm font-medium">
                  {calc.supplyType === 'INTRA_STATE' ? 'CGST + SGST (Intra-State)' : 'IGST (Inter-State)'}
                </div>
              </div>
            </div>
          </section>

          {/* Line Items */}
          <section className="bg-light-surface-container-lowest border border-light-outline-variant rounded-lg p-5 flex flex-col gap-4">
            <div className="flex items-center justify-between">
              <h2 className="font-title text-title-lg">Line Items</h2>
              <button
                type="button"
                onClick={() =>
                  setLines((prev) => [
                    ...prev,
                    { itemId: '', itemName: '', hsnSac: '', qty: 1, unit: 'Nos', rate: 0, discountPct: 0, gstRate: 18 },
                  ])
                }
                className="inline-flex items-center gap-1.5 h-8 px-3 rounded-md bg-light-primary-container text-light-primary font-label text-label-md"
              >
                <Plus className="w-3.5 h-3.5" /> Add Item
              </button>
            </div>

            <div className="flex flex-col gap-3">
              {lines.map((line, idx) => (
                <div key={idx} className="p-3.5 rounded-lg border border-light-outline-variant bg-light-surface flex flex-col gap-3">
                  <div className="grid grid-cols-1 sm:grid-cols-12 gap-2.5 items-end">
                    <label className="sm:col-span-5 flex flex-col gap-1">
                      <span className="font-label text-label-sm text-light-outline">Catalog Quick Pick</span>
                      <select
                        value={line.itemId}
                        onChange={(e) => handleSelectCatalogItem(idx, e.target.value)}
                        className="h-9 px-2.5 rounded-md bg-light-surface-container-lowest border border-light-outline-variant text-body-sm"
                      >
                        <option value="">Custom / Manual item</option>
                        {catalogItems.map((ci) => (
                          <option key={ci.id} value={ci.id}>{ci.name} ({formatINR(ci.sale_price)})</option>
                        ))}
                      </select>
                    </label>
                    <label className="sm:col-span-5 flex flex-col gap-1">
                      <span className="font-label text-label-sm text-light-outline">Description *</span>
                      <input
                        type="text"
                        value={line.itemName}
                        onChange={(e) => setLines((p) => p.map((x, i) => (i === idx ? { ...x, itemName: e.target.value } : x)))}
                        className="h-9 px-2.5 rounded-md bg-light-surface-container-lowest border border-light-outline-variant text-body-sm"
                      />
                    </label>
                    <label className="sm:col-span-2 flex flex-col gap-1">
                      <span className="font-label text-label-sm text-light-outline">HSN/SAC</span>
                      <input
                        type="text"
                        value={line.hsnSac}
                        onChange={(e) => setLines((p) => p.map((x, i) => (i === idx ? { ...x, hsnSac: e.target.value } : x)))}
                        className="h-9 px-2.5 rounded-md bg-light-surface-container-lowest border border-light-outline-variant font-mono text-mono-sm"
                      />
                    </label>
                  </div>

                  <div className="grid grid-cols-2 sm:grid-cols-12 gap-2.5 items-end">
                    <label className="sm:col-span-2 flex flex-col gap-1">
                      <span className="font-label text-label-sm text-light-outline">Qty</span>
                      <input
                        type="number"
                        min="0.01"
                        step="0.01"
                        value={line.qty}
                        onChange={(e) => setLines((p) => p.map((x, i) => (i === idx ? { ...x, qty: Number(e.target.value) } : x)))}
                        className="h-9 px-2.5 rounded-md bg-light-surface-container-lowest border border-light-outline-variant text-body-sm tabular-nums"
                      />
                    </label>
                    <label className="sm:col-span-3 flex flex-col gap-1">
                      <span className="font-label text-label-sm text-light-outline">Rate (₹)</span>
                      <input
                        type="number"
                        min="0"
                        step="0.01"
                        value={line.rate}
                        onChange={(e) => setLines((p) => p.map((x, i) => (i === idx ? { ...x, rate: Number(e.target.value) } : x)))}
                        className="h-9 px-2.5 rounded-md bg-light-surface-container-lowest border border-light-outline-variant text-body-sm tabular-nums"
                      />
                    </label>
                    <label className="sm:col-span-2 flex flex-col gap-1">
                      <span className="font-label text-label-sm text-light-outline">Disc %</span>
                      <input
                        type="number"
                        min="0"
                        max="100"
                        value={line.discountPct}
                        onChange={(e) => setLines((p) => p.map((x, i) => (i === idx ? { ...x, discountPct: Number(e.target.value) } : x)))}
                        className="h-9 px-2.5 rounded-md bg-light-surface-container-lowest border border-light-outline-variant text-body-sm tabular-nums"
                      />
                    </label>
                    <label className="sm:col-span-2 flex flex-col gap-1">
                      <span className="font-label text-label-sm text-light-outline">GST %</span>
                      <select
                        value={line.gstRate}
                        onChange={(e) => setLines((p) => p.map((x, i) => (i === idx ? { ...x, gstRate: Number(e.target.value) } : x)))}
                        className="h-9 px-2 rounded-md bg-light-surface-container-lowest border border-light-outline-variant text-body-sm"
                      >
                        <option value={0}>0%</option>
                        <option value={5}>5%</option>
                        <option value={12}>12%</option>
                        <option value={18}>18%</option>
                        <option value={28}>28%</option>
                      </select>
                    </label>
                    <div className="sm:col-span-2 text-right">
                      <div className="font-label text-label-sm text-light-outline">Line Total</div>
                      <div className="h-9 flex items-center justify-end font-medium tabular-nums">
                        {formatINR(calc.lines[idx]?.lineTotal || 0)}
                      </div>
                    </div>
                    <div className="sm:col-span-1 flex justify-end">
                      {lines.length > 1 && (
                        <button
                          type="button"
                          onClick={() => setLines((p) => p.filter((_, i) => i !== idx))}
                          className="h-9 w-9 inline-flex items-center justify-center rounded-md text-light-error hover:bg-light-error-container"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              ))}
            </div>

            <label className="flex flex-col gap-1 pt-2">
              <span className="font-label text-label-md">Notes / Remarks</span>
              <input
                type="text"
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                className="h-9 px-3 rounded-md bg-light-surface border border-light-outline-variant text-body-sm"
              />
            </label>
          </section>
        </div>

        {/* RIGHT: Live A4 Boxed GST Tax Invoice Preview */}
        <div className="xl:col-span-5">
          <div className="bg-white border border-light-outline-variant rounded-xl p-3 sm:p-4 shadow-sm sticky top-20">
            <TaxInvoiceSheet
              compact
              company={company}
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
                notes,
                terms,
                party_id: selectedParty?.id,
                party_name: selectedParty?.name || 'Select a customer',
                party_gstin: selectedParty?.gstin || '',
                party_address: selectedParty?.billing_address || '',
                party_state_code: selectedParty?.state_code || placeOfSupplyCode,
                party_state_name: selectedParty?.state_name || '',
                party_email: selectedParty?.email || '',
                party_phone: selectedParty?.phone || '',
              }}
              items={calc.lines.map((l, idx) => ({
                ...l,
                item_sku: catalogItems.find((ci) => String(ci.id) === String(lines[idx]?.itemId))?.sku || '',
              }))}
            />
          </div>
        </div>
      </div>
    </div>
  );
}

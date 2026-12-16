import React, { useEffect, useMemo, useState } from 'react';
import { useUnsavedGuard } from '../utils/useUnsavedGuard.js';
import { confirmAction, toast, loadError } from '../components/ui/feedback.jsx';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { ArrowLeft, ArrowRightLeft, Ban, Download, FilePlus2, Mail, Package, Pencil, Printer, Search, Send, Trash2, Wrench } from 'lucide-react';
import { CustomFieldsInputs, parseCustomValues, useCustomFields } from '../components/common/CustomFieldsInputs.jsx';
import { apiRequest, openBlob } from '../api/client.js';
import { useAuth } from '../context/AuthContext.jsx';
import { Badge, statusVariant } from '../components/ui/Badge.jsx';
import { TaxInvoiceSheet } from '../components/invoice/TaxInvoiceSheet.jsx';
import { ItemPicker } from '../components/invoice/ItemPicker.jsx';
import { AttachmentsPanel, uploadPendingAttachments } from '../components/common/AttachmentsPanel.jsx';
import { Modal } from '../components/common/Modal.jsx';
import { ExcelImportButton } from '../components/common/ExcelImportButton.jsx';
import { BulkActionBar, PaginationBar, useListControls } from '../components/common/ListControls.jsx';
import { computeGstPreview } from '../utils/gstCalc.js';
import { formatDate, formatINR, INDIAN_STATES } from '../utils/format.js';
import { resolveFieldSettings } from '../utils/docTypes.js';
import { printDocument } from '../utils/print.js';
import { companyAsBranch, useBranches } from '../utils/branches.js';
import { NumberInput } from '../components/common/NumberInput.jsx';

const inputCls = 'h-9 px-3 rounded-md bg-light-surface border border-light-outline-variant text-body-sm w-full';
const btn = 'inline-flex items-center gap-1.5 h-9 px-3 rounded-md border border-light-outline-variant bg-light-surface-container-lowest hover:bg-light-surface-container text-label-md';

// ------------------------------------------------------------------ List
export function PurchaseOrdersPage() {
  const { can } = useAuth();
  const [orders, setOrders] = useState([]);
  const [status, setStatus] = useState('ALL');
  const [search, setSearch] = useState('');
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const canDelete = can('records.delete');

  const load = () => {
    setLoading(true);
    setError('');
    const p = new URLSearchParams({ status });
    if (search.trim()) p.set('search', search.trim());
    apiRequest(`/purchase-orders?${p}`)
      .then((d) => setOrders(d.orders || []))
      .catch((err) => setError(err.message || 'Could not load purchase orders.'))
      .finally(() => setLoading(false));
  };

  useEffect(load, [status]);

  const filteredOrders = useMemo(() => {
    return orders.filter((o) => {
      const d = String(o.po_date || '').slice(0, 10);
      if (fromDate && d < fromDate) return false;
      if (toDate && d > toDate) return false;
      return true;
    });
  }, [orders, fromDate, toDate]);

  const deletableOrders = useMemo(() => filteredOrders.filter((o) => o.status !== 'CONVERTED'), [filteredOrders]);
  const listCtrl = useListControls(filteredOrders, { defaultPageSize: 15 });

  const handleDeleteOrder = async (o) => {
    if (!await confirmAction(`Permanently delete purchase order ${o.po_number}?`)) return;
    setError('');
    try {
      await apiRequest(`/purchase-orders/${o.id}`, { method: 'DELETE' });
      load();
    } catch (err) {
      setError(err.message);
    }
  };

  const openValue = filteredOrders.filter((o) => ['OPEN', 'SENT', 'DRAFT'].includes(o.status)).reduce((s, o) => s + Number(o.grand_total || 0), 0);

  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="font-headline text-headline-lg">Purchase Orders</h1>
          <p className="text-body-md text-light-on-surface-variant">Order from vendors, email the PO as a PDF, then convert it into a bill when goods arrive (stock is added automatically).</p>
        </div>
        {can('purchases.write') && (
          <div className="flex flex-wrap items-center gap-2.5">
            <ExcelImportButton entity="purchase_orders" onImported={load} />
            <Link to="/purchases/orders/new" className="inline-flex items-center gap-2 h-10 px-4 rounded-md bg-light-primary text-light-on-primary font-label text-label-md">
              <FilePlus2 className="w-4 h-4" /> New Purchase Order
            </Link>
          </div>
        )}
      </div>

      <div className="bg-light-surface-container-lowest border border-light-outline-variant rounded-lg p-4 flex flex-wrap items-center gap-3">
        <div className="relative flex-1 min-w-[200px]">
          <Search className="w-4 h-4 text-light-outline absolute left-3 top-1/2 -translate-y-1/2" />
          <input type="search" value={search} onChange={(e) => setSearch(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && load()} placeholder="Search PO # or vendor…" className="w-full h-9 pl-9 pr-3 rounded-md border border-light-outline-variant bg-light-surface text-body-sm" />
        </div>
        <select value={status} onChange={(e) => setStatus(e.target.value)} aria-label="Status" className="h-9 px-3 rounded-md border border-light-outline-variant bg-light-surface text-body-sm">
          {['ALL', 'DRAFT', 'OPEN', 'SENT', 'CONVERTED', 'CANCELLED'].map((s) => <option key={s} value={s}>{s === 'ALL' ? 'Status: All' : s}</option>)}
        </select>
        <input type="date" aria-label="From date" value={fromDate} onChange={(e) => setFromDate(e.target.value)} className="h-9 px-2.5 rounded-md border border-light-outline-variant bg-light-surface text-body-sm" />
        <input type="date" aria-label="To date" value={toDate} onChange={(e) => setToDate(e.target.value)} className="h-9 px-2.5 rounded-md border border-light-outline-variant bg-light-surface text-body-sm" />
        <button type="button" onClick={load} className="h-9 px-3 rounded-md border border-light-outline-variant font-label text-label-sm">Apply</button>
        <span className="text-body-sm text-light-on-surface-variant ml-auto">Open order value: <strong className="tabular-nums">{formatINR(openValue)}</strong></span>
      </div>

      {error && <div className="p-3 rounded-lg bg-light-error-container text-light-on-error-container text-body-sm">{error}</div>}

      <BulkActionBar
        control={listCtrl}
        entityLabel="purchase orders"
        canDelete={canDelete}
        extraHint={deletableOrders.length < filteredOrders.length ? 'Converted POs are skipped.' : ''}
        deleteOne={(id) => apiRequest(`/purchase-orders/${id}`, { method: 'DELETE' })}
        onResult={({ deleted, failed }) => {
          if (failed.length) setError(`Deleted ${deleted.length}; ${failed.length} skipped: ${failed[0].error}`);
          load();
        }}
      />

      <div className="bg-light-surface-container-lowest border border-light-outline-variant rounded-lg overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="bg-light-surface-container border-b border-light-outline-variant">
                {canDelete && (
                  <th className="pl-4 pr-2 py-3 w-8">
                    <input
                      type="checkbox"
                      aria-label="Select all on page"
                      checked={listCtrl.allPageSelected}
                      onChange={listCtrl.togglePageAll}
                      className="rounded border-light-outline-variant"
                    />
                  </th>
                )}
                {['PO #', 'Date', 'Vendor', 'Expected', 'Amount', 'Status', 'Bill', ''].map((h) => (
                  <th key={h} className="px-4 py-3 font-label text-label-md text-light-on-surface-variant">{h}</th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-light-outline-variant">
              {loading ? (
                <tr><td colSpan={canDelete ? 9 : 8} className="px-4 py-8 text-center text-body-sm text-light-on-surface-variant">Loading…</td></tr>
              ) : filteredOrders.length === 0 ? (
                <tr><td colSpan={canDelete ? 9 : 8} className="px-4 py-8 text-center text-body-sm text-light-on-surface-variant">No purchase orders yet.</td></tr>
              ) : (
                listCtrl.paginatedRows.map((o) => (
                  <tr key={o.id} className="hover:bg-light-surface-container-low">
                    {canDelete && (
                      <td className="pl-4 pr-2 py-3">
                        {o.status !== 'CONVERTED' && (
                          <input
                            type="checkbox"
                            aria-label={`Select ${o.po_number}`}
                            checked={listCtrl.isSelected(o.id)}
                            onChange={() => listCtrl.toggleOne(o.id)}
                            className="rounded border-light-outline-variant"
                          />
                        )}
                      </td>
                    )}
                    <td className="px-4 py-3 font-mono text-mono-sm"><Link to={`/purchases/orders/${o.id}`} className="text-light-primary hover:underline">{o.po_number}</Link></td>
                    <td className="px-4 py-3 text-body-sm">{formatDate(o.po_date)}</td>
                    <td className="px-4 py-3"><div className="font-medium">{o.vendor_name}</div><div className="font-mono text-mono-sm text-light-outline">{o.vendor_gstin || 'Unregistered'}</div></td>
                    <td className="px-4 py-3 text-body-sm">{o.expected_date ? formatDate(o.expected_date) : '—'}</td>
                    <td className="px-4 py-3 tabular-nums font-medium">{formatINR(o.grand_total)}</td>
                    <td className="px-4 py-3"><Badge dot variant={statusVariant(o.status)}>{o.status}</Badge></td>
                    <td className="px-4 py-3 font-mono text-mono-sm">{o.linked_bill_number || '—'}</td>
                    <td className="px-4 py-3 text-right whitespace-nowrap">
                      <div className="inline-flex items-center gap-1.5">
                        <Link to={`/purchases/orders/${o.id}`} className="px-2.5 py-1 rounded border border-light-outline-variant text-label-sm hover:bg-light-surface-container">Open</Link>
                        {canDelete && o.status !== 'CONVERTED' && (
                          <button type="button" onClick={() => handleDeleteOrder(o)} title={`Delete ${o.po_number}`} className="p-1.5 rounded text-light-outline hover:text-light-error hover:bg-light-error-container">
                            <Trash2 className="w-4 h-4" />
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
        <PaginationBar control={listCtrl} itemLabel="purchase orders" />
      </div>
    </div>
  );
}

// ------------------------------------------------------------------ Editor
let k = 0;
const line = (lineType = 'PRODUCT') => ({ key: `po${(k += 1)}`, lineType, itemId: '', itemName: '', description: '', hsnSac: '', qty: 1, unit: lineType === 'SERVICE' ? 'Hrs' : 'Nos', rate: 0, gstRate: 18 });

export function PurchaseOrderEditorPage() {
  const { id } = useParams();
  const navigate = useNavigate();
  const { formRef: unsavedRef, markClean } = useUnsavedGuard();
  const { company } = useAuth();
  const isEdit = Boolean(id);
  // GST is worked out from the state of the branch the order is for (as the server does).
  const { branches, activeBranch, defaultBranch, access } = useBranches();
  const [poBranchId, setPoBranchId] = useState(null);
  const myDefault = branches.find((b) => Number(b.id) === Number(access.defaultBranchId) && Number(b.is_active));
  const poBranch = branches.find((b) => String(b.id) === String(poBranchId)) || activeBranch || myDefault || defaultBranch || null;
  const branchCompany = useMemo(() => companyAsBranch(company, poBranch), [company, poBranch]);
  const [vendors, setVendors] = useState([]);
  const [catalog, setCatalog] = useState([]);
  const [form, setForm] = useState({ vendorId: '', poNumber: '', poDate: new Date().toISOString().slice(0, 10), expectedDate: '', placeOfSupplyCode: company?.state_code || '27', notes: '', terms: company?.purchase_payment_terms || '', shippingAddress: '' });
  const [lines, setLines] = useState([line()]);
  const [pending, setPending] = useState([]);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const fs = resolveFieldSettings(company?.invoice_field_settings_json);

  useEffect(() => {
    Promise.all([apiRequest('/parties?type=VENDOR'), apiRequest('/items'), isEdit ? apiRequest(`/purchase-orders/${id}`) : apiRequest('/purchase-orders/next-number')])
      .then(([v, i, third]) => {
        setVendors(v.parties || []);
        setCatalog(i.items || []);
        if (isEdit) {
          const po = third.po;
          setPoBranchId(po.branch_id || null);
          setForm({
            vendorId: String(po.vendor_id), poNumber: po.po_number, poDate: String(po.po_date).slice(0, 10), expectedDate: po.expected_date ? String(po.expected_date).slice(0, 10) : '',
            placeOfSupplyCode: po.place_of_supply_code, notes: po.notes || '', terms: po.terms || '', shippingAddress: po.shipping_address || '',
            customFields: parseCustomValues(po.custom_fields_json),
          });
          setLines(third.items.map((it) => ({ ...line(), itemId: it.item_id || '', itemName: it.item_name, description: it.description || '', hsnSac: it.hsn_sac || '', qty: Number(it.qty), unit: it.unit, rate: Number(it.rate), gstRate: Number(it.gst_rate) })));
        } else {
          const shipDefault = company?.shipping_same_as_billing === 0 ? company?.shipping_address : company?.address;
          setForm((f) => ({ ...f, poNumber: third.poNumber, shippingAddress: shipDefault || '' }));
          if (v.parties?.length) setForm((f) => ({ ...f, vendorId: String(v.parties[0].id), placeOfSupplyCode: v.parties[0].state_code || f.placeOfSupplyCode }));
        }
      })
      .catch((e) => setError(e.message));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id]);

  const customFieldDefs = useCustomFields('PURCHASE_ORDER');
  const calc = useMemo(() => computeGstPreview({ companyStateCode: branchCompany?.state_code || '27', placeOfSupplyCode: form.placeOfSupplyCode, autoRoundOff: Boolean(company?.auto_round_off ?? true), items: lines }), [company, branchCompany, form.placeOfSupplyCode, lines]);
  const update = (idx, patch) => setLines((p) => p.map((l, i) => (i === idx ? { ...l, ...patch } : l)));
  const vendor = vendors.find((v) => String(v.id) === String(form.vendorId));

  const save = async (status) => {
    setError('');
    setSaving(true);
    try {
      const body = { ...form, vendorId: Number(form.vendorId), status, items: lines.map(({ key, ...l }) => ({ ...l, itemId: l.itemId || null })) };
      const res = await apiRequest(isEdit ? `/purchase-orders/${id}` : '/purchase-orders', { method: isEdit ? 'PUT' : 'POST', body });
      if (pending.length) await uploadPendingAttachments('PURCHASE_ORDER', res.order.id, pending).catch((e) => toast.error(`Saved, but attachments failed: ${e.message}`));
      markClean();
      navigate(`/purchases/orders/${res.order.id}`);
    } catch (e) {
      setError(e.message);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div ref={unsavedRef} className="flex flex-col gap-5">
      <div className="bg-light-surface-container-lowest border border-light-outline-variant rounded-lg px-4 py-3 flex flex-wrap items-center justify-between gap-3">
        <Link to="/purchases/orders" className="inline-flex items-center gap-1.5 text-label-md text-light-on-surface-variant"><ArrowLeft className="w-4 h-4" /> Purchase Orders</Link>
        <div className="flex gap-2">
          <button type="button" disabled={saving} onClick={() => save('DRAFT')} className={btn}>Save Draft</button>
          <button type="button" disabled={saving} onClick={() => save('OPEN')} className="h-9 px-4 rounded-md bg-light-primary text-light-on-primary text-label-md">{saving ? 'Saving…' : 'Save Purchase Order'}</button>
        </div>
      </div>
      {error && <div className="p-3 rounded-lg bg-light-error-container text-light-on-error-container text-body-sm" role="alert">{error}</div>}

      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
        <div className="xl:col-span-7 flex flex-col gap-5">
          <section className="bg-light-surface-container-lowest border border-light-outline-variant rounded-lg p-5 grid grid-cols-1 sm:grid-cols-3 gap-3">
            <label className="flex flex-col gap-1 sm:col-span-2">
              <span className="font-label text-label-md">Vendor *</span>
              <select value={form.vendorId} onChange={(e) => { const v = vendors.find((x) => String(x.id) === e.target.value); setForm({ ...form, vendorId: e.target.value, placeOfSupplyCode: v?.state_code || form.placeOfSupplyCode }); }} className={inputCls}>
                <option value="">Select vendor…</option>
                {vendors.map((v) => <option key={v.id} value={v.id}>{v.name} {v.gstin ? `(${v.gstin})` : ''}</option>)}
              </select>
            </label>
            <label className="flex flex-col gap-1">
              <span className="font-label text-label-md">PO #</span>
              <input value={form.poNumber} disabled={isEdit} onChange={(e) => setForm({ ...form, poNumber: e.target.value })} className={`${inputCls} font-mono`} />
            </label>
            <label className="flex flex-col gap-1">
              <span className="font-label text-label-md">PO date</span>
              <input type="date" value={form.poDate} onChange={(e) => setForm({ ...form, poDate: e.target.value })} className={inputCls} />
            </label>
            <label className="flex flex-col gap-1">
              <span className="font-label text-label-md">Expected delivery</span>
              <input type="date" value={form.expectedDate} onChange={(e) => setForm({ ...form, expectedDate: e.target.value })} className={inputCls} />
            </label>
            <label className="flex flex-col gap-1">
              <span className="font-label text-label-md">Vendor state (tax)</span>
              <select value={form.placeOfSupplyCode} onChange={(e) => setForm({ ...form, placeOfSupplyCode: e.target.value })} className={inputCls}>
                {INDIAN_STATES.map((s) => <option key={s.code} value={s.code}>{s.name}</option>)}
              </select>
            </label>
            <label className="flex flex-col gap-1 sm:col-span-3">
              <span className="font-label text-label-md">Deliver to</span>
              <textarea rows={2} value={form.shippingAddress} onChange={(e) => setForm({ ...form, shippingAddress: e.target.value })} className="p-2.5 rounded-md bg-light-surface border border-light-outline-variant text-body-sm" />
            </label>
          </section>

          <section className="bg-light-surface-container-lowest border border-light-outline-variant rounded-lg p-5 flex flex-col gap-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="font-title text-title-lg">Items</h2>
              <div className="flex gap-2">
                <button type="button" onClick={() => setLines((p) => [...p, line('PRODUCT')])} className="inline-flex items-center gap-1.5 h-8 px-3 rounded-md bg-light-primary-container text-light-primary text-label-md"><Package className="w-3.5 h-3.5" /> Add Product</button>
                <button type="button" onClick={() => setLines((p) => [...p, line('SERVICE')])} className="inline-flex items-center gap-1.5 h-8 px-3 rounded-md bg-light-primary-container text-light-primary text-label-md"><Wrench className="w-3.5 h-3.5" /> Add Service</button>
              </div>
            </div>
            {lines.map((l, idx) => (
              <div key={l.key} className="grid grid-cols-2 sm:grid-cols-12 gap-2 items-end p-3 rounded-lg border border-light-outline-variant bg-light-surface">
                <div className="col-span-2 sm:col-span-5">
                  <span className="font-label text-label-sm text-light-outline">{l.lineType === 'SERVICE' ? 'Service' : 'Product'}</span>
                  <ItemPicker value={l.itemName} lineType={l.lineType} catalog={catalog} suggestions={{ ...fs.suggestions, buyPrice: true }} onType={(v) => update(idx, { itemName: v, itemId: '' })}
                    onSelect={(it) => update(idx, { itemId: it.id, itemName: it.name, hsnSac: it.hsn_sac || '', unit: it.unit, rate: Number(it.purchase_price || 0), gstRate: Number(it.gst_rate) })} />
                </div>
                <label className="sm:col-span-2 flex flex-col gap-1"><span className="font-label text-label-sm text-light-outline">Qty</span><NumberInput min="0" value={l.qty} onChange={(e) => update(idx, { qty: Number(e.target.value) })} className={inputCls} /></label>
                <label className="sm:col-span-2 flex flex-col gap-1"><span className="font-label text-label-sm text-light-outline">Rate</span><NumberInput min="0" step="0.01" value={l.rate} onChange={(e) => update(idx, { rate: Number(e.target.value) })} className={inputCls} /></label>
                <label className="sm:col-span-1 flex flex-col gap-1"><span className="font-label text-label-sm text-light-outline">GST</span>
                  <select value={l.gstRate} onChange={(e) => update(idx, { gstRate: Number(e.target.value) })} className={`${inputCls} px-1`}>{[0, 5, 12, 18, 28].map((r) => <option key={r} value={r}>{r}%</option>)}</select>
                </label>
                <div className="sm:col-span-1 text-right tabular-nums text-body-sm h-9 flex items-center justify-end">{formatINR(calc.lines[idx]?.lineTotal || 0)}</div>
                <button type="button" aria-label="Remove line" disabled={lines.length === 1} onClick={() => setLines((p) => p.filter((_, i) => i !== idx))} className="sm:col-span-1 h-9 inline-flex items-center justify-center text-light-error disabled:opacity-30"><Trash2 className="w-4 h-4" /></button>
              </div>
            ))}
            <div className="self-end text-body-sm flex flex-col gap-1 min-w-[220px]">
              <div className="flex justify-between"><span>Taxable</span><span className="tabular-nums">{formatINR(calc.taxableTotal)}</span></div>
              <div className="flex justify-between"><span>GST</span><span className="tabular-nums">{formatINR(calc.cgstTotal + calc.sgstTotal + calc.igstTotal)}</span></div>
              <div className="flex justify-between font-title text-title-md border-t border-light-outline-variant pt-1"><span>Total</span><span className="tabular-nums">{formatINR(calc.grandTotal)}</span></div>
            </div>
          </section>

          <section className="bg-light-surface-container-lowest border border-light-outline-variant rounded-lg p-5 grid grid-cols-1 sm:grid-cols-2 gap-3">
            <label className="flex flex-col gap-1"><span className="font-label text-label-md">Notes to vendor</span><textarea rows={3} value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} className="p-2.5 rounded-md bg-light-surface border border-light-outline-variant text-body-sm" /></label>
            <label className="flex flex-col gap-1"><span className="font-label text-label-md">Terms</span><textarea rows={3} value={form.terms} onChange={(e) => setForm({ ...form, terms: e.target.value })} className="p-2.5 rounded-md bg-light-surface border border-light-outline-variant text-body-sm" /></label>
            <CustomFieldsInputs fields={customFieldDefs} values={form.customFields || {}} onChange={(v) => setForm({ ...form, customFields: v })} inputCls={inputCls} />
          </section>
          <AttachmentsPanel entityType="PURCHASE_ORDER" entityId={isEdit ? id : null} pending={pending} onPendingChange={setPending} />
        </div>

        <div className="xl:col-span-5">
          <div className="bg-white border border-light-outline-variant rounded-xl p-3 sm:p-4 shadow-sm sticky top-20 max-h-[calc(100vh-6rem)] overflow-y-auto">
            <TaxInvoiceSheet compact company={branchCompany} partyRole="vendor" invoice={{
              doc_type: 'PURCHASE_ORDER', invoice_number: form.poNumber, invoice_date: form.poDate, due_date: form.expectedDate, place_of_supply_code: form.placeOfSupplyCode,
              supply_type: calc.supplyType, taxable_total: calc.taxableTotal, cgst_total: calc.cgstTotal, sgst_total: calc.sgstTotal, igst_total: calc.igstTotal, round_off: calc.roundOff,
              grand_total: calc.grandTotal, notes: form.notes, terms: form.terms, shipping_address: form.shippingAddress, party_name: vendor?.name || 'Select a vendor', party_gstin: vendor?.gstin,
              party_address: vendor?.billing_address, party_state_code: vendor?.state_code, party_state_name: vendor?.state_name, upi_id: '',
              custom_fields_print: customFieldDefs.filter((d) => d.show_on_pdf && (form.customFields || {})[d.field_key] !== undefined && (form.customFields || {})[d.field_key] !== '' && (form.customFields || {})[d.field_key] !== false)
                .map((d) => ({ label: d.label, value: d.field_type === 'CHECKBOX' ? 'Yes' : String(form.customFields[d.field_key]) })),
            }} items={calc.lines.map((l) => ({ ...l, item_sku: catalog.find((c) => String(c.id) === String(l.itemId))?.sku }))} />
          </div>
        </div>
      </div>
    </div>
  );
}

// ------------------------------------------------------------------ Detail
export function PurchaseOrderDetailPage() {
  const { id } = useParams();
  const navigate = useNavigate();
  const { company, can } = useAuth();
  const [data, setData] = useState(null);
  const [msg, setMsg] = useState('');
  const [convertOpen, setConvertOpen] = useState(false);
  const [emailOpen, setEmailOpen] = useState(false);
  const [vendorInvoiceNo, setVendorInvoiceNo] = useState('');
  const [billDate, setBillDate] = useState(new Date().toISOString().slice(0, 10));
  const [emailTo, setEmailTo] = useState('');
  const [busy, setBusy] = useState(false);
  const canWrite = can('purchases.write');

  const load = () => apiRequest(`/purchase-orders/${id}`).then((d) => { setData(d); setEmailTo(d.po.vendor_email || ''); }).catch((e) => setMsg(e.message));
  useEffect(() => { load(); }, [id]);

  const act = async (fn, ok) => {
    setBusy(true);
    setMsg('');
    try {
      const r = await fn();
      if (ok) setMsg(typeof ok === 'function' ? ok(r) : ok);
      await load();
      return r;
    } catch (e) {
      setMsg(e.message);
      return null;
    } finally {
      setBusy(false);
    }
  };

  if (!data) return <div className="py-12 text-center text-light-on-surface-variant">{msg || 'Loading purchase order…'}</div>;
  const { po, items } = data;
  const editable = !['CONVERTED', 'CANCELLED'].includes(po.status);

  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-wrap items-center justify-between gap-3 no-print">
        <div className="flex items-center gap-3">
          <Link to="/purchases/orders" className="inline-flex items-center gap-1.5 text-label-md text-light-on-surface-variant"><ArrowLeft className="w-4 h-4" /> Purchase Orders</Link>
          <span className="font-mono text-title-md text-light-primary">{po.po_number}</span>
          <Badge dot variant={statusVariant(po.status)}>{po.status}</Badge>
          {po.linked_bill_number && <span className="text-body-sm">→ Bill <span className="font-mono">{po.linked_bill_number}</span></span>}
        </div>
        <div className="flex flex-wrap gap-2">
          <button type="button" onClick={() => openBlob(`/purchase-orders/${id}/pdf`, `${po.po_number.replace(/[^\w.-]+/g, '_')}.pdf`).catch((e) => setMsg(e.message))} className={btn}><Download className="w-4 h-4" /> PDF</button>
          <button type="button" onClick={() => printDocument(company?.pdf_settings_json)} className={btn}><Printer className="w-4 h-4" /> Print</button>
          {canWrite && <button type="button" onClick={() => setEmailOpen(true)} className={btn}><Mail className="w-4 h-4" /> Email vendor</button>}
          {canWrite && editable && <Link to={`/purchases/orders/${id}/edit`} className={btn}><Pencil className="w-3.5 h-3.5" /> Edit</Link>}
          {canWrite && editable && <button type="button" onClick={() => setConvertOpen(true)} className="inline-flex items-center gap-1.5 h-9 px-4 rounded-md bg-light-primary text-light-on-primary text-label-md"><ArrowRightLeft className="w-4 h-4" /> Convert to Bill</button>}
          {canWrite && editable && <button type="button" disabled={busy} onClick={async () => (await confirmAction('Cancel this purchase order?')) && act(() => apiRequest(`/purchase-orders/${id}/cancel`, { method: 'POST' }), 'Purchase order cancelled.')} className={`${btn} text-light-error`}><Ban className="w-4 h-4" /> Cancel</button>}
          {can('records.delete') && po.status !== 'CONVERTED' && <button type="button" aria-label="Delete purchase order" onClick={async () => { if (await confirmAction('Permanently delete this purchase order?')) { await apiRequest(`/purchase-orders/${id}`, { method: 'DELETE' }).catch((e) => setMsg(e.message)); navigate('/purchases/orders'); } }} className={`${btn} text-light-error`}><Trash2 className="w-4 h-4" /></button>}
        </div>
      </div>
      {msg && <div className="p-3 rounded-lg bg-light-primary-container text-light-on-primary-container text-body-sm no-print" role="status">{msg}</div>}

      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
        <div className="xl:col-span-8 print:col-span-12 bg-white border border-light-outline-variant rounded-xl p-4 sm:p-6 shadow-sm print:border-0 print:p-0">
          <TaxInvoiceSheet company={company} partyRole="vendor" invoice={{
            ...po, doc_type: 'PURCHASE_ORDER', invoice_number: po.po_number, invoice_date: po.po_date, due_date: po.expected_date, party_name: po.vendor_name, party_gstin: po.vendor_gstin,
            party_address: po.vendor_address, party_state_code: po.vendor_state_code, party_state_name: po.vendor_state_name, upi_id: '',
          }} items={items} />
        </div>
        <div className="xl:col-span-4 no-print">
          <AttachmentsPanel entityType="PURCHASE_ORDER" entityId={po.id} canEdit={canWrite} canDelete={can('records.delete')} />
        </div>
      </div>

      <Modal open={convertOpen} title={`Convert ${po.po_number} to a purchase bill`} onClose={() => setConvertOpen(false)}
        footer={<><button type="button" onClick={() => setConvertOpen(false)} className={btn}>Cancel</button>
          <button type="button" disabled={busy || !vendorInvoiceNo.trim()} onClick={async () => { const r = await act(() => apiRequest(`/purchase-orders/${id}/convert-to-bill`, { method: 'POST', body: { vendorInvoiceNo, billDate } }), (x) => `Bill ${x.billNumber} created and stock received.`); if (r) setConvertOpen(false); }} className="h-9 px-4 rounded-md bg-light-primary text-light-on-primary text-label-md">Create bill</button></>}>
        <p className="text-body-sm text-light-on-surface-variant mb-3">Creates an approved purchase bill with these items and adds the goods to stock.</p>
        <div className="grid grid-cols-2 gap-3">
          <label className="flex flex-col gap-1"><span className="font-label text-label-md">Vendor invoice # *</span><input value={vendorInvoiceNo} onChange={(e) => setVendorInvoiceNo(e.target.value)} className={inputCls} /></label>
          <label className="flex flex-col gap-1"><span className="font-label text-label-md">Bill date</span><input type="date" value={billDate} onChange={(e) => setBillDate(e.target.value)} className={inputCls} /></label>
        </div>
      </Modal>

      <Modal open={emailOpen} title="Email purchase order" onClose={() => setEmailOpen(false)}
        footer={<><button type="button" onClick={() => setEmailOpen(false)} className={btn}>Cancel</button>
          <button type="button" disabled={busy} onClick={async () => { const r = await act(() => apiRequest(`/purchase-orders/${id}/send-email`, { method: 'POST', body: { to: emailTo } }), (x) => `Emailed to ${x.sentTo} with the PDF attached.`); if (r) setEmailOpen(false); }} className="inline-flex items-center gap-1.5 h-9 px-4 rounded-md bg-light-primary text-light-on-primary text-label-md"><Send className="w-3.5 h-3.5" /> Send</button></>}>
        <label className="flex flex-col gap-1"><span className="font-label text-label-md">Vendor email</span><input type="email" value={emailTo} onChange={(e) => setEmailTo(e.target.value)} className={inputCls} /></label>
      </Modal>
    </div>
  );
}

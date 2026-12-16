import React, { useEffect, useMemo, useState } from 'react';
import { confirmAction, toast, loadError } from '../components/ui/feedback.jsx';
import { AlertTriangle, Package, Pencil, Plus, Search, Trash2, Wrench } from 'lucide-react';
import { apiRequest } from '../api/client.js';
import { useAuth } from '../context/AuthContext.jsx';
import { Badge } from '../components/ui/Badge.jsx';
import { Modal } from '../components/common/Modal.jsx';
import { ExcelImportButton } from '../components/common/ExcelImportButton.jsx';
import { BulkActionBar, PaginationBar, useListControls } from '../components/common/ListControls.jsx';
import { formatINR } from '../utils/format.js';
import { Link } from 'react-router-dom';
import { CustomFieldsInputs, parseCustomValues, useCustomFields } from '../components/common/CustomFieldsInputs.jsx';
import { NumberInput } from '../components/common/NumberInput.jsx';

const GST_RATES = [0, 0.25, 3, 5, 12, 18, 28];
const SERVICE_UNITS = ['Hrs', 'Days', 'Months', 'Job', 'Visit', 'Nos'];
const inputCls = 'h-9 px-3 rounded-md border border-light-outline-variant bg-light-surface text-body-sm w-full';

const emptyForm = (type) => ({
  itemType: type,
  name: '',
  sku: '',
  hsnSac: '',
  unit: type === 'SERVICE' ? 'Hrs' : 'Nos',
  salePrice: '',
  purchasePrice: '',
  mrp: '',
  gstRate: 18,
  stockQty: 0,
  lowStockAlert: 5,
  category: '',
  groupName: '',
  customFields: {},
  description: '',
  defaultQty: 1,
});

function Field({ label, children, className = '' }) {
  return (
    <label className={`flex flex-col gap-1 ${className}`}>
      <span className="font-label text-label-md">{label}</span>
      {children}
    </label>
  );
}

/** mode = GOODS (products & stock) or SERVICE (services catalog). */
export function ItemsPage({ mode = 'GOODS' }) {
  const isService = mode === 'SERVICE';
  const { can } = useAuth();
  const [items, setItems] = useState([]);
  const [search, setSearch] = useState('');
  const [gstFilter, setGstFilter] = useState('ALL');
  const [stockFilter, setStockFilter] = useState('ALL');
  const [editing, setEditing] = useState(null); // null | 'new' | item
  const [form, setForm] = useState(emptyForm(mode));
  const [error, setError] = useState('');
  const [groupFilter, setGroupFilter] = useState('ALL');
  const [masters, setMasters] = useState({ GROUP: [], CATEGORY: [], UNIT: [] });
  const customFieldDefs = useCustomFields('ITEM');

  useEffect(() => {
    apiRequest('/inventory/masters')
      .then((d) => {
        const by = { GROUP: [], CATEGORY: [], UNIT: [] };
        for (const m of [...(d.masters || []), ...(d.unlisted || [])]) if (by[m.kind] && !by[m.kind].includes(m.name)) by[m.kind].push(m.name);
        setMasters(by);
      })
      .catch(loadError);
  }, []);

  const load = () => {
    const p = new URLSearchParams({ type: mode });
    if (search.trim()) p.set('search', search.trim());
    apiRequest(`/items?${p}`).then((d) => setItems(d.items || [])).catch(loadError);
  };

  useEffect(() => {
    load();
    setForm(emptyForm(mode));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mode]);

  const openNew = () => {
    setForm(emptyForm(mode));
    setError('');
    setEditing('new');
  };

  const openEdit = (it) => {
    setForm({
      itemType: it.item_type,
      name: it.name,
      sku: it.sku || '',
      hsnSac: it.hsn_sac || '',
      unit: it.unit,
      salePrice: it.sale_price,
      purchasePrice: it.purchase_price,
      mrp: it.mrp ?? '',
      gstRate: Number(it.gst_rate),
      stockQty: Number(it.stock_qty),
      lowStockAlert: Number(it.low_stock_alert),
      category: it.category || '',
      groupName: it.group_name || '',
      customFields: parseCustomValues(it.custom_fields_json),
      description: it.description || '',
      defaultQty: Number(it.default_qty || 1),
    });
    setError('');
    setEditing(it);
  };

  const save = async (e) => {
    e?.preventDefault();
    setError('');
    if (!String(form.name || '').trim()) {
      setError(`${isService ? 'Service' : 'Product'} name is required.`);
      return;
    }
    if (form.salePrice === '' || form.salePrice === null || !(Number(form.salePrice) > 0)) {
      setError(`${isService ? 'Rate' : 'Sale price'} is required and must be more than 0.`);
      return;
    }
    if (form.purchasePrice !== '' && form.purchasePrice !== null && Number(form.purchasePrice) < 0) {
      setError('Purchase price cannot be negative.');
      return;
    }
    try {
      if (editing === 'new') await apiRequest('/items', { method: 'POST', body: form });
      else await apiRequest(`/items/${editing.id}`, { method: 'PUT', body: form });
      setEditing(null);
      load();
    } catch (err) {
      setError(err.message);
    }
  };

  const remove = async (it) => {
    if (!await confirmAction(`Delete "${it.name}"? Past invoices keep their copy of this line.`)) return;
    await apiRequest(`/items/${it.id}`, { method: 'DELETE' }).catch((err) => toast.error(err.message));
    load();
  };

  const stockValue = items.reduce((s, it) => s + Number(it.stock_qty || 0) * Number(it.purchase_price || 0), 0);
  const lowStock = items.filter((it) => Number(it.stock_qty) <= Number(it.low_stock_alert)).length;
  const canWrite = can('items.write');
  const canDelete = can('records.delete');

  const filteredItems = useMemo(() => {
    return items.filter((it) => {
      if (gstFilter !== 'ALL' && Number(it.gst_rate) !== Number(gstFilter)) return false;
      if (groupFilter !== 'ALL' && (it.group_name || '') !== groupFilter) return false;
      if (!isService && stockFilter === 'LOW' && Number(it.stock_qty) > Number(it.low_stock_alert)) return false;
      if (!isService && stockFilter === 'IN_STOCK' && Number(it.stock_qty) <= 0) return false;
      return true;
    });
  }, [items, gstFilter, stockFilter, groupFilter, isService]);

  const listCtrl = useListControls(filteredItems, { defaultPageSize: 15 });

  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="font-headline text-headline-lg inline-flex items-center gap-2">
            {isService ? <Wrench className="w-6 h-6" /> : <Package className="w-6 h-6" />}
            {isService ? 'Services' : 'Products & Stock'}
          </h1>
          <p className="text-body-md text-light-on-surface-variant">
            {isService
              ? 'Service catalog with SAC codes, unit type, default quantity and default tax — used for service-based estimates and invoices.'
              : 'Products with HSN codes, MRP, buy/sell price and live stock. Stock moves automatically with invoices, receipts and bills.'}
          </p>
        </div>
        {canWrite && (
          <div className="flex flex-wrap items-center gap-2.5">
            <ExcelImportButton entity="items" queryParams={{ itemType: mode }} onImported={load} />
            <button type="button" onClick={openNew} className="inline-flex items-center gap-2 h-10 px-4 rounded-md bg-light-primary text-light-on-primary font-label text-label-md">
              <Plus className="w-4 h-4" /> {isService ? 'Add Service' : 'Add Product'}
            </button>
          </div>
        )}
      </div>

      {!isService && (
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <div className="bg-light-surface-container-lowest border border-light-outline-variant rounded-lg p-4">
            <div className="text-label-md text-light-on-surface-variant">Products</div>
            <div className="font-headline text-headline-sm tabular-nums">{items.length}</div>
          </div>
          <div className="bg-light-surface-container-lowest border border-light-outline-variant rounded-lg p-4">
            <div className="text-label-md text-light-on-surface-variant">Stock value (at cost)</div>
            <div className="font-headline text-headline-sm tabular-nums">{formatINR(stockValue)}</div>
          </div>
          <div className="bg-light-surface-container-lowest border border-light-outline-variant rounded-lg p-4">
            <div className="text-label-md text-light-on-surface-variant">Low stock</div>
            <div className={`font-headline text-headline-sm tabular-nums inline-flex items-center gap-2 ${lowStock ? 'text-light-error' : ''}`}>
              {lowStock > 0 && <AlertTriangle className="w-5 h-5" />} {lowStock}
            </div>
          </div>
        </div>
      )}

      {error && !editing && <div className="p-3 rounded-lg bg-light-error-container text-light-on-error-container text-body-sm">{error}</div>}

      <div className="bg-light-surface-container-lowest border border-light-outline-variant rounded-lg p-4 flex flex-wrap items-center gap-3">
        <div className="relative flex-1 min-w-[200px] max-w-md">
          <Search className="w-4 h-4 text-light-outline absolute left-3 top-1/2 -translate-y-1/2" />
          <input type="search" value={search} onChange={(e) => setSearch(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && load()} placeholder={`Search name, code, ${isService ? 'SAC' : 'HSN'} or category…`} className="w-full h-9 pl-9 pr-3 rounded-md border border-light-outline-variant bg-light-surface text-body-sm" />
        </div>
        <select value={gstFilter} onChange={(e) => setGstFilter(e.target.value)} aria-label="GST rate filter" className="h-9 px-3 rounded-md border border-light-outline-variant bg-light-surface text-body-sm">
          <option value="ALL">GST: All</option>
          {GST_RATES.map((r) => <option key={r} value={String(r)}>{r}% GST</option>)}
        </select>
        {masters.GROUP.length > 0 && (
          <select value={groupFilter} onChange={(e) => setGroupFilter(e.target.value)} aria-label="Group filter" className="h-9 px-3 rounded-md border border-light-outline-variant bg-light-surface text-body-sm">
            <option value="ALL">Group: All</option>
            {masters.GROUP.map((g) => <option key={g} value={g}>{g}</option>)}
          </select>
        )}
        {!isService && (
          <select value={stockFilter} onChange={(e) => setStockFilter(e.target.value)} aria-label="Stock filter" className="h-9 px-3 rounded-md border border-light-outline-variant bg-light-surface text-body-sm">
            <option value="ALL">Stock: All</option>
            <option value="LOW">Low Stock Only</option>
            <option value="IN_STOCK">In Stock (&gt; 0)</option>
          </select>
        )}
        <button type="button" onClick={load} className="h-9 px-4 rounded-md border border-light-outline-variant bg-light-surface-container-lowest hover:bg-light-surface-container active:bg-light-surface-container-high font-label text-label-md transition-colors">Search</button>
      </div>

      <BulkActionBar
        control={listCtrl}
        entityLabel={isService ? 'services' : 'products'}
        canDelete={canDelete}
        deleteOne={(id) => apiRequest(`/items/${id}`, { method: 'DELETE' })}
        onResult={({ deleted, failed }) => {
          if (failed.length) setError(`Deleted ${deleted.length}; ${failed.length} failed: ${failed[0].error}`);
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
                <th className="px-4 py-3 font-label text-label-md text-light-on-surface-variant">{isService ? 'Service' : 'Product'}</th>
                <th className="px-4 py-3 font-label text-label-md text-light-on-surface-variant">{isService ? 'SAC' : 'HSN'}</th>
                <th className="px-4 py-3 font-label text-label-md text-light-on-surface-variant">Category</th>
                {!isService && <th className="px-4 py-3 font-label text-label-md text-light-on-surface-variant text-right">MRP</th>}
                <th className="px-4 py-3 font-label text-label-md text-light-on-surface-variant text-right">{isService ? 'Rate' : 'Sale Price'}</th>
                {!isService && <th className="px-4 py-3 font-label text-label-md text-light-on-surface-variant text-right">Buy Price</th>}
                <th className="px-4 py-3 font-label text-label-md text-light-on-surface-variant text-right">GST</th>
                <th className="px-4 py-3 font-label text-label-md text-light-on-surface-variant text-right">{isService ? 'Default qty' : 'Stock'}</th>
                <th className="px-4 py-3" />
              </tr>
            </thead>
            <tbody className="divide-y divide-light-outline-variant">
              {filteredItems.length === 0 ? (
                <tr><td colSpan={canDelete ? 10 : 9} className="px-4 py-8 text-center text-body-sm text-light-on-surface-variant">No {isService ? 'services' : 'products'} found.</td></tr>
              ) : (
                listCtrl.paginatedRows.map((it) => (
                  <tr key={it.id} className="hover:bg-light-surface-container-low">
                    {canDelete && (
                      <td className="pl-4 pr-2 py-3">
                        <input
                          type="checkbox"
                          aria-label={`Select ${it.name}`}
                          checked={listCtrl.isSelected(it.id)}
                          onChange={() => listCtrl.toggleOne(it.id)}
                          className="rounded border-light-outline-variant"
                        />
                      </td>
                    )}
                  <td className="px-4 py-3">
                    <div className="font-medium">{it.name}</div>
                    <div className="font-mono text-mono-sm text-light-outline">{it.sku || '—'}</div>
                  </td>
                  <td className="px-4 py-3 font-mono text-mono-sm">{it.hsn_sac || '—'}</td>
                  <td className="px-4 py-3 text-body-sm">
                    {it.category || '—'}
                    {it.group_name && <div className="text-[11px] text-light-outline">{it.group_name}</div>}
                  </td>
                  {!isService && <td className="px-4 py-3 text-right tabular-nums text-body-sm">{it.mrp ? formatINR(it.mrp) : '—'}</td>}
                  <td className="px-4 py-3 text-right tabular-nums font-medium">{formatINR(it.sale_price)}{isService ? <span className="text-light-outline font-normal"> /{it.unit}</span> : ''}</td>
                  {!isService && <td className="px-4 py-3 text-right tabular-nums text-body-sm">{formatINR(it.purchase_price)}</td>}
                  <td className="px-4 py-3 text-right tabular-nums">{Number(it.gst_rate)}%</td>
                  <td className="px-4 py-3 text-right">
                    {isService ? (
                      <span className="tabular-nums text-body-sm">{Number(it.default_qty || 1)}</span>
                    ) : (
                      <Badge variant={Number(it.stock_qty) <= Number(it.low_stock_alert) ? 'warning' : 'success'}>
                        {Number(it.stock_qty)} {it.unit}
                      </Badge>
                    )}
                  </td>
                  <td className="px-4 py-3 text-right whitespace-nowrap">
                    {canWrite && (
                      <button type="button" onClick={() => openEdit(it)} aria-label={`Edit ${it.name}`} className="p-1.5 rounded border border-light-outline-variant mr-1.5">
                        <Pencil className="w-3.5 h-3.5" />
                      </button>
                    )}
                    {can('records.delete') && (
                      <button type="button" onClick={() => remove(it)} aria-label={`Delete ${it.name}`} className="p-1.5 rounded border border-light-outline-variant text-light-error">
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </td>
                </tr>
              ))
            )}
              </tbody>
            </table>
          </div>
          <PaginationBar control={listCtrl} itemLabel={isService ? 'services' : 'products'} />
        </div>

      <Modal
        open={Boolean(editing)}
        title={`${editing === 'new' ? 'Add' : 'Edit'} ${isService ? 'service' : 'product'}`}
        onClose={() => setEditing(null)}
        width="max-w-2xl"
        footer={
          <>
            <button type="button" onClick={() => setEditing(null)} className="h-9 px-4 rounded-md border border-light-outline-variant text-label-md">Cancel</button>
            <button type="button" onClick={save} className="h-9 px-4 rounded-md bg-light-primary text-light-on-primary text-label-md">Save</button>
          </>
        }
      >
        <form onSubmit={save} className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <Field label={`${isService ? 'Service' : 'Product'} name *`} className="sm:col-span-2">
            <input required value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} className={inputCls} />
          </Field>
          <Field label="Item code">
            <input value={form.sku} onChange={(e) => setForm({ ...form, sku: e.target.value })} className={`${inputCls} font-mono`} />
          </Field>
          <Field label={isService ? 'SAC code' : 'HSN code'}>
            <input value={form.hsnSac} onChange={(e) => setForm({ ...form, hsnSac: e.target.value })} placeholder={isService ? '9983' : '8483'} className={`${inputCls} font-mono`} />
          </Field>
          <Field label={isService ? 'Unit type' : 'Unit'}>
            {isService ? (
              <select value={form.unit} onChange={(e) => setForm({ ...form, unit: e.target.value })} className={inputCls}>
                {SERVICE_UNITS.map((u) => <option key={u}>{u}</option>)}
              </select>
            ) : (
              <>
                <input list="unit-master" value={form.unit} onChange={(e) => setForm({ ...form, unit: e.target.value })} className={inputCls} />
                <datalist id="unit-master">{masters.UNIT.map((u) => <option key={u} value={u} />)}</datalist>
              </>
            )}
          </Field>
          <Field label="Category">
            <input list="category-master" value={form.category} onChange={(e) => setForm({ ...form, category: e.target.value })} placeholder={isService ? 'Installation' : 'Hardware'} className={inputCls} />
            <datalist id="category-master">{masters.CATEGORY.map((c) => <option key={c} value={c} />)}</datalist>
          </Field>
          <Field label="Group">
            <input list="group-master" value={form.groupName} onChange={(e) => setForm({ ...form, groupName: e.target.value })} placeholder="e.g. Electricals" className={inputCls} />
            <datalist id="group-master">{masters.GROUP.map((g) => <option key={g} value={g} />)}</datalist>
          </Field>
          <Field label={isService ? 'Rate *' : 'Sale price *'}>
            <NumberInput min="0.01" step="0.01" required value={form.salePrice} onChange={(e) => setForm({ ...form, salePrice: e.target.value })} className={inputCls} />
          </Field>
          <Field label={isService ? 'Cost (optional)' : 'Buy price'}>
            <NumberInput min="0" step="0.01" value={form.purchasePrice} onChange={(e) => setForm({ ...form, purchasePrice: e.target.value })} className={inputCls} />
          </Field>
          <Field label={isService ? 'Default tax (GST)' : 'GST rate'}>
            <select value={form.gstRate} onChange={(e) => setForm({ ...form, gstRate: Number(e.target.value) })} className={inputCls}>
              {GST_RATES.map((r) => <option key={r} value={r}>{r}%</option>)}
            </select>
          </Field>
          {isService ? (
            <Field label="Default quantity">
              <NumberInput min="0" step="0.5" value={form.defaultQty} onChange={(e) => setForm({ ...form, defaultQty: Number(e.target.value) })} className={inputCls} />
            </Field>
          ) : (
            <>
              <Field label="MRP">
                <NumberInput min="0" step="0.01" value={form.mrp} onChange={(e) => setForm({ ...form, mrp: e.target.value })} className={inputCls} />
              </Field>
              <Field label={editing === 'new' ? 'Opening stock' : 'Stock on hand'}>
                <NumberInput step="any" value={form.stockQty} onChange={(e) => setForm({ ...form, stockQty: Number(e.target.value) })} className={inputCls} />
                {editing !== 'new' && (
                  <span className="text-[11px] text-light-outline">
                    A change is saved as a stock-count correction. For damage, expiry etc. use <Link to="/items/adjustments" className="text-light-primary">Stock Adjustments</Link>.
                  </span>
                )}
              </Field>
              <Field label="Low-stock alert at">
                <NumberInput min="0" value={form.lowStockAlert} onChange={(e) => setForm({ ...form, lowStockAlert: Number(e.target.value) })} className={inputCls} />
              </Field>
            </>
          )}
          <CustomFieldsInputs fields={customFieldDefs} values={form.customFields} onChange={(v) => setForm({ ...form, customFields: v })} inputCls={inputCls} />
          <Field label="Description (shown in suggestions & optional on invoices)" className="sm:col-span-3">
            <textarea rows={2} value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} className="p-2.5 rounded-md border border-light-outline-variant bg-light-surface text-body-sm" />
          </Field>
        </form>
        {error && <p className="mt-3 text-body-sm text-light-error" role="alert">{error}</p>}
      </Modal>
    </div>
  );
}

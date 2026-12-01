import React, { useEffect, useState } from 'react';
import { Plus, Search } from 'lucide-react';
import { apiRequest } from '../api/client.js';
import { Badge } from '../components/ui/Badge.jsx';
import { formatINR } from '../utils/format.js';

export function ItemsPage() {
  const [items, setItems] = useState([]);
  const [search, setSearch] = useState('');
  const [showForm, setShowForm] = useState(false);
  const [form, setForm] = useState({
    itemType: 'GOODS',
    name: '',
    sku: '',
    hsnSac: '',
    unit: 'Nos',
    salePrice: '',
    purchasePrice: '',
    gstRate: 18,
    stockQty: 0,
    lowStockAlert: 5,
  });

  const load = () => {
    const q = search.trim() ? `?search=${encodeURIComponent(search.trim())}` : '';
    apiRequest(`/items${q}`).then((d) => setItems(d.items || [])).catch(() => {});
  };

  useEffect(() => {
    load();
  }, []);

  const handleCreate = async (e) => {
    e.preventDefault();
    await apiRequest('/items', { method: 'POST', body: form });
    setShowForm(false);
    setForm({ itemType: 'GOODS', name: '', sku: '', hsnSac: '', unit: 'Nos', salePrice: '', purchasePrice: '', gstRate: 18, stockQty: 0, lowStockAlert: 5 });
    load();
  };

  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="font-headline text-headline-lg">Items & Inventory</h1>
          <p className="text-body-md text-light-on-surface-variant">Product catalog, HSN/SAC codes, GST tax slabs, and stock tracking.</p>
        </div>
        <button type="button" onClick={() => setShowForm((s) => !s)} className="inline-flex items-center gap-2 h-10 px-4 rounded-md bg-light-primary text-light-on-primary font-label text-label-md">
          <Plus className="w-4 h-4" /> Add Item
        </button>
      </div>

      {showForm && (
        <form onSubmit={handleCreate} className="bg-light-surface-container-lowest border border-light-outline-variant rounded-xl p-5 grid grid-cols-1 sm:grid-cols-4 gap-3 items-end">
          <label className="flex flex-col gap-1">
            <span className="font-label text-label-md">Type</span>
            <select value={form.itemType} onChange={(e) => setForm({ ...form, itemType: e.target.value })} className="h-9 px-3 rounded-md border border-light-outline-variant bg-light-surface">
              <option value="GOODS">Goods</option>
              <option value="SERVICE">Service</option>
            </select>
          </label>
          <label className="flex flex-col gap-1 sm:col-span-2">
            <span className="font-label text-label-md">Item Name *</span>
            <input type="text" required value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} className="h-9 px-3 rounded-md border border-light-outline-variant bg-light-surface" />
          </label>
          <label className="flex flex-col gap-1">
            <span className="font-label text-label-md">HSN / SAC</span>
            <input type="text" value={form.hsnSac} onChange={(e) => setForm({ ...form, hsnSac: e.target.value })} placeholder="8483" className="h-9 px-3 rounded-md border border-light-outline-variant bg-light-surface font-mono text-mono-sm" />
          </label>
          <label className="flex flex-col gap-1">
            <span className="font-label text-label-md">Sale Price (₹) *</span>
            <input type="number" required value={form.salePrice} onChange={(e) => setForm({ ...form, salePrice: e.target.value })} className="h-9 px-3 rounded-md border border-light-outline-variant bg-light-surface tabular-nums" />
          </label>
          <label className="flex flex-col gap-1">
            <span className="font-label text-label-md">GST Rate</span>
            <select value={form.gstRate} onChange={(e) => setForm({ ...form, gstRate: Number(e.target.value) })} className="h-9 px-3 rounded-md border border-light-outline-variant bg-light-surface">
              <option value={0}>0%</option>
              <option value={5}>5%</option>
              <option value={12}>12%</option>
              <option value={18}>18%</option>
              <option value={28}>28%</option>
            </select>
          </label>
          <label className="flex flex-col gap-1">
            <span className="font-label text-label-md">Opening Stock</span>
            <input type="number" value={form.stockQty} onChange={(e) => setForm({ ...form, stockQty: Number(e.target.value) })} className="h-9 px-3 rounded-md border border-light-outline-variant bg-light-surface tabular-nums" />
          </label>
          <button type="submit" className="h-9 px-4 rounded-md bg-light-primary text-light-on-primary font-label text-label-md">Save Item</button>
        </form>
      )}

      <div className="bg-light-surface-container-lowest border border-light-outline-variant rounded-lg p-4 flex gap-3">
        <div className="relative flex-1 max-w-md">
          <Search className="w-4 h-4 text-light-outline absolute left-3 top-1/2 -translate-y-1/2" />
          <input type="search" value={search} onChange={(e) => setSearch(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && load()} placeholder="Search item, SKU, or HSN/SAC..." className="w-full h-9 pl-9 pr-3 rounded-md border border-light-outline-variant bg-light-surface text-body-sm" />
        </div>
        <button type="button" onClick={load} className="h-9 px-4 rounded-md border border-light-outline-variant font-label text-label-md">Search</button>
      </div>

      <div className="bg-light-surface-container-lowest border border-light-outline-variant rounded-lg overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="bg-light-surface-container border-b border-light-outline-variant">
                <th className="px-4 py-3 font-label text-label-md text-light-on-surface-variant">Item</th>
                <th className="px-4 py-3 font-label text-label-md text-light-on-surface-variant">HSN / SAC</th>
                <th className="px-4 py-3 font-label text-label-md text-light-on-surface-variant text-right">Sale Price</th>
                <th className="px-4 py-3 font-label text-label-md text-light-on-surface-variant text-right">GST %</th>
                <th className="px-4 py-3 font-label text-label-md text-light-on-surface-variant text-right">Stock</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-light-outline-variant">
              {items.map((it) => (
                <tr key={it.id} className="hover:bg-light-surface-container-low">
                  <td className="px-4 py-3.5">
                    <div className="font-medium">{it.name}</div>
                    <div className="font-mono text-mono-sm text-light-outline">{it.sku || it.item_type}</div>
                  </td>
                  <td className="px-4 py-3.5 font-mono text-mono-sm">{it.hsn_sac || '—'}</td>
                  <td className="px-4 py-3.5 text-right tabular-nums font-medium">{formatINR(it.sale_price)}</td>
                  <td className="px-4 py-3.5 text-right tabular-nums">{it.gst_rate}%</td>
                  <td className="px-4 py-3.5 text-right">
                    {it.item_type === 'SERVICE' ? (
                      <Badge variant="neutral">Service</Badge>
                    ) : (
                      <Badge variant={it.stock_qty <= it.low_stock_alert ? 'warning' : 'success'}>
                        {it.stock_qty} {it.unit}
                      </Badge>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}

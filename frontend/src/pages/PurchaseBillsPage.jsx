import React, { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Download, Plus, ScanLine, Search } from 'lucide-react';
import { apiRequest } from '../api/client.js';
import { Badge, statusVariant } from '../components/ui/Badge.jsx';
import { ExcelImportButton } from '../components/common/ExcelImportButton.jsx';
import { useAuth } from '../context/AuthContext.jsx';
import { formatDate, formatINR, INDIAN_STATES } from '../utils/format.js';

export function PurchaseBillsPage() {
  const { can } = useAuth();
  const [bills, setBills] = useState([]);
  const [search, setSearch] = useState('');
  const [loading, setLoading] = useState(true);

  const load = () => {
    setLoading(true);
    const params = search.trim() ? `?search=${encodeURIComponent(search.trim())}` : '';
    apiRequest(`/purchases/bills${params}`)
      .then((d) => setBills(d.bills || []))
      .catch(() => {})
      .finally(() => setLoading(false));
  };

  useEffect(() => {
    load();
  }, []);

  const handleExport = async () => {
    const csv = await apiRequest('/reports/export/csv?type=purchases');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'techx-purchase-register.csv';
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="font-headline text-headline-lg">Purchase Bills</h1>
          <p className="text-body-md text-light-on-surface-variant">Vendor bills, input tax credit (ITC), and payables.</p>
        </div>
        <div className="flex flex-wrap items-center gap-2.5">
          <button type="button" onClick={handleExport} className="inline-flex items-center gap-2 h-10 px-4 rounded-md border border-light-outline-variant bg-light-surface-container-lowest font-label text-label-md">
            <Download className="w-4 h-4" /> Export CSV
          </button>
          {can('purchases.write') && <ExcelImportButton entity="purchase_bills" onImported={load} />}
          <Link to="/purchases/scanner" className="inline-flex items-center gap-2 h-10 px-4 rounded-md border border-light-outline-variant bg-light-surface-container-lowest font-label text-label-md">
            <ScanLine className="w-4 h-4 text-light-primary" /> AI Bill Scanner
          </Link>
          <Link to="/purchases/manual" className="inline-flex items-center gap-2 h-10 px-4 rounded-md bg-light-primary text-light-on-primary font-label text-label-md">
            <Plus className="w-4 h-4" /> Manual Entry (0 cr)
          </Link>
        </div>
      </div>

      <div className="bg-light-surface-container-lowest border border-light-outline-variant rounded-lg p-4 flex gap-3">
        <div className="relative flex-1 max-w-md">
          <Search className="w-4 h-4 text-light-outline absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && load()}
            placeholder="Search bill #, vendor invoice #, or vendor..."
            className="w-full h-9 pl-9 pr-3 rounded-md border border-light-outline-variant bg-light-surface text-body-sm"
          />
        </div>
        <button type="button" onClick={load} className="h-9 px-4 rounded-md border border-light-outline-variant font-label text-label-md">
          Filter
        </button>
      </div>

      <div className="bg-light-surface-container-lowest border border-light-outline-variant rounded-lg overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="bg-light-surface-container border-b border-light-outline-variant">
                <th className="px-4 py-3 font-label text-label-md text-light-on-surface-variant">Bill #</th>
                <th className="px-4 py-3 font-label text-label-md text-light-on-surface-variant">Vendor & GSTIN</th>
                <th className="px-4 py-3 font-label text-label-md text-light-on-surface-variant">Vendor Inv #</th>
                <th className="px-4 py-3 font-label text-label-md text-light-on-surface-variant">Date</th>
                <th className="px-4 py-3 font-label text-label-md text-light-on-surface-variant text-right">Total</th>
                <th className="px-4 py-3 font-label text-label-md text-light-on-surface-variant">Source</th>
                <th className="px-4 py-3 font-label text-label-md text-light-on-surface-variant">Payment</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-light-outline-variant">
              {loading ? (
                <tr><td colSpan={7} className="px-4 py-8 text-center text-body-sm">Loading purchase bills...</td></tr>
              ) : bills.length === 0 ? (
                <tr><td colSpan={7} className="px-4 py-8 text-center text-body-sm">No purchase bills recorded.</td></tr>
              ) : (
                bills.map((b) => (
                  <tr key={b.id} className="hover:bg-light-surface-container-low">
                    <td className="px-4 py-3.5 font-mono text-mono-sm text-light-primary">{b.bill_number}</td>
                    <td className="px-4 py-3.5">
                      <div className="font-medium">{b.vendor_name}</div>
                      <div className="font-mono text-mono-sm text-light-outline">{b.vendor_gstin || '—'}</div>
                    </td>
                    <td className="px-4 py-3.5 font-mono text-mono-sm">{b.vendor_invoice_no}</td>
                    <td className="px-4 py-3.5 text-body-sm tabular-nums">{formatDate(b.bill_date)}</td>
                    <td className="px-4 py-3.5 text-right font-medium tabular-nums">{formatINR(b.grand_total)}</td>
                    <td className="px-4 py-3.5">
                      <Badge variant={b.entry_source === 'AI_SCAN' ? 'primary' : 'neutral'}>
                        {b.entry_source === 'AI_SCAN' ? 'AI Scan' : 'Manual'}
                      </Badge>
                    </td>
                    <td className="px-4 py-3.5">
                      <Badge dot variant={statusVariant(b.payment_status)}>{b.payment_status}</Badge>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}

export function ManualPurchasePage() {
  const navigate = useNavigate();
  const [vendors, setVendors] = useState([]);
  const [vendorId, setVendorId] = useState('');
  const [vendorInvoiceNo, setVendorInvoiceNo] = useState('');
  const [billDate, setBillDate] = useState(new Date().toISOString().slice(0, 10));
  const [stateCode, setStateCode] = useState('27');
  const [item, setItem] = useState({ itemName: '', hsnSac: '', qty: 1, unit: 'Nos', rate: 0, gstRate: 18 });
  const [error, setError] = useState('');

  useEffect(() => {
    apiRequest('/parties?type=VENDOR').then((d) => {
      setVendors(d.parties || []);
      if (d.parties?.length) {
        setVendorId(String(d.parties[0].id));
        setStateCode(d.parties[0].state_code || '27');
      }
    });
  }, []);

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError('');
    try {
      await apiRequest('/purchases/bills', {
        method: 'POST',
        body: {
          vendorId: Number(vendorId),
          vendorInvoiceNo,
          billDate,
          placeOfSupplyCode: stateCode,
          entrySource: 'MANUAL',
          items: [item],
        },
      });
      navigate('/purchases/bills');
    } catch (err) {
      setError(err.message);
    }
  };

  return (
    <div className="max-w-3xl mx-auto flex flex-col gap-5">
      <div>
        <h1 className="font-headline text-headline-lg">Manual Purchase Entry</h1>
        <p className="text-body-md text-light-on-surface-variant">Uses 0 AI credits. Unlimited GST purchase recording.</p>
      </div>

      <form onSubmit={handleSubmit} className="bg-light-surface-container-lowest border border-light-outline-variant rounded-xl p-6 flex flex-col gap-4">
        {error && <div className="p-3 rounded-md bg-light-error-container text-light-on-error-container text-body-sm">{error}</div>}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <label className="flex flex-col gap-1">
            <span className="font-label text-label-md">Vendor *</span>
            <select value={vendorId} onChange={(e) => setVendorId(e.target.value)} className="h-10 px-3 rounded-md border border-light-outline-variant bg-light-surface">
              {vendors.map((v) => <option key={v.id} value={v.id}>{v.name}</option>)}
            </select>
          </label>
          <label className="flex flex-col gap-1">
            <span className="font-label text-label-md">Vendor Invoice Number *</span>
            <input type="text" required value={vendorInvoiceNo} onChange={(e) => setVendorInvoiceNo(e.target.value)} placeholder="BST/25-26/910" className="h-10 px-3 rounded-md border border-light-outline-variant bg-light-surface font-mono text-mono-sm" />
          </label>
          <label className="flex flex-col gap-1">
            <span className="font-label text-label-md">Bill Date</span>
            <input type="date" value={billDate} onChange={(e) => setBillDate(e.target.value)} className="h-10 px-3 rounded-md border border-light-outline-variant bg-light-surface" />
          </label>
          <label className="flex flex-col gap-1">
            <span className="font-label text-label-md">Supplier State</span>
            <select value={stateCode} onChange={(e) => setStateCode(e.target.value)} className="h-10 px-3 rounded-md border border-light-outline-variant bg-light-surface">
              {INDIAN_STATES.map((s) => <option key={s.code} value={s.code}>{s.name} ({s.code})</option>)}
            </select>
          </label>
        </div>

        <div className="pt-3 border-t border-light-outline-variant grid grid-cols-2 sm:grid-cols-5 gap-3">
          <label className="col-span-2 flex flex-col gap-1">
            <span className="font-label text-label-sm">Item Description *</span>
            <input type="text" required value={item.itemName} onChange={(e) => setItem({ ...item, itemName: e.target.value })} placeholder="MS Plate 6mm" className="h-9 px-3 rounded-md border border-light-outline-variant bg-light-surface" />
          </label>
          <label className="flex flex-col gap-1">
            <span className="font-label text-label-sm">HSN</span>
            <input type="text" value={item.hsnSac} onChange={(e) => setItem({ ...item, hsnSac: e.target.value })} placeholder="7208" className="h-9 px-3 rounded-md border border-light-outline-variant bg-light-surface font-mono text-mono-sm" />
          </label>
          <label className="flex flex-col gap-1">
            <span className="font-label text-label-sm">Qty</span>
            <input type="number" min="1" value={item.qty} onChange={(e) => setItem({ ...item, qty: Number(e.target.value) })} className="h-9 px-3 rounded-md border border-light-outline-variant bg-light-surface tabular-nums" />
          </label>
          <label className="flex flex-col gap-1">
            <span className="font-label text-label-sm">Rate (₹)</span>
            <input type="number" required value={item.rate} onChange={(e) => setItem({ ...item, rate: Number(e.target.value) })} className="h-9 px-3 rounded-md border border-light-outline-variant bg-light-surface tabular-nums" />
          </label>
        </div>

        <div className="flex justify-end gap-3 pt-2">
          <Link to="/purchases/bills" className="h-10 px-4 rounded-md border border-light-outline-variant inline-flex items-center font-label text-label-md">Cancel</Link>
          <button type="submit" className="h-10 px-5 rounded-md bg-light-primary text-light-on-primary font-label text-label-lg">Save Purchase Bill</button>
        </div>
      </form>
    </div>
  );
}

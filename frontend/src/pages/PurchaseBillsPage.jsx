import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { useUnsavedGuard } from '../utils/useUnsavedGuard.js';
import { confirmAction, toast, loadError, EmptyState, Skeleton } from '../components/ui/feedback.jsx';
import { Link, useNavigate } from 'react-router-dom';
import {
  CheckCircle2,
  CreditCard,
  Download,
  ExternalLink,
  Eye,
  Plus,
  ScanLine,
  Search,
  Trash2,
  X, ShoppingCart } from 'lucide-react';
import { CustomFieldsInputs, parseCustomValues, useCustomFields } from '../components/common/CustomFieldsInputs.jsx';
import { apiRequest } from '../api/client.js';
import { Badge, statusVariant } from '../components/ui/Badge.jsx';
import { ExcelImportButton } from '../components/common/ExcelImportButton.jsx';
import { BulkActionBar, PaginationBar, useListControls } from '../components/common/ListControls.jsx';
import { ItemPicker } from '../components/invoice/ItemPicker.jsx';
import { useAuth } from '../context/AuthContext.jsx';
import { formatDate, formatINR, INDIAN_STATES } from '../utils/format.js';
import { NumberInput } from '../components/common/NumberInput.jsx';

const PAYMENT_MODES = [
  { id: 'UPI', label: 'UPI' },
  { id: 'NEFT_RTGS', label: 'NEFT / RTGS' },
  { id: 'BANK_TRANSFER', label: 'Bank Transfer' },
  { id: 'CASH', label: 'Cash' },
  { id: 'CARD', label: 'Card' },
  { id: 'CHEQUE', label: 'Cheque' },
];

export function PurchaseBillsPage() {
  const { can } = useAuth();
  const [bills, setBills] = useState([]);
  const [search, setSearch] = useState('');
  const [paymentFilter, setPaymentFilter] = useState('ALL');
  const [sourceFilter, setSourceFilter] = useState('ALL');
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const [detailData, setDetailData] = useState(null);
  const [detailLoading, setDetailLoading] = useState(false);

  const [payModalBill, setPayModalBill] = useState(null);
  const [payForm, setPayForm] = useState({
    amount: '',
    paymentDate: new Date().toISOString().slice(0, 10),
    paymentMode: 'NEFT_RTGS',
    referenceNo: '',
    notes: '',
  });
  const [payBusy, setPayBusy] = useState(false);

  const load = useCallback((overrideFilter = paymentFilter) => {
    setLoading(true);
    setError('');
    const qs = new URLSearchParams();
    if (search.trim()) qs.set('search', search.trim());
    if (overrideFilter && overrideFilter !== 'ALL') qs.set('paymentStatus', overrideFilter);
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    apiRequest(`/purchases/bills${suffix}`)
      .then((d) => setBills(d.bills || []))
      .catch((err) => setError(err.message))
      .finally(() => setLoading(false));
  }, [search, paymentFilter]);

  useEffect(() => {
    load();
  }, []);

  const kpis = useMemo(() => {
    return bills.reduce(
      (acc, b) => {
        acc.total += Number(b.grand_total || 0);
        acc.paid += Number(b.paid_amount || 0);
        acc.balance += Number(b.balance_due || 0);
        acc.itc += Number(b.cgst_total || 0) + Number(b.sgst_total || 0) + Number(b.igst_total || 0);
        return acc;
      },
      { total: 0, paid: 0, balance: 0, itc: 0 }
    );
  }, [bills]);

  const openDetail = async (billId) => {
    setDetailLoading(true);
    try {
      const data = await apiRequest(`/purchases/bills/${billId}`);
      setDetailData(data);
    } catch (err) {
      setError(err.message);
    } finally {
      setDetailLoading(false);
    }
  };

  const openPaymentModal = (bill) => {
    setError('');
    setPayModalBill(bill);
    setPayForm({
      amount: String(Number(bill.balance_due || bill.grand_total || 0)),
      paymentDate: new Date().toISOString().slice(0, 10),
      paymentMode: 'NEFT_RTGS',
      referenceNo: '',
      notes: `Payment against ${bill.bill_number} (${bill.vendor_invoice_no})`,
    });
  };

  const handleRecordPayment = async (e) => {
    e.preventDefault();
    if (!payModalBill) return;
    setPayBusy(true);
    setError('');
    try {
      await apiRequest('/payments', {
        method: 'POST',
        body: {
          direction: 'OUTGOING',
          partyId: payModalBill.vendor_id,
          purchaseBillId: payModalBill.id,
          paymentDate: payForm.paymentDate,
          amount: Number(payForm.amount),
          paymentMode: payForm.paymentMode,
          referenceNo: payForm.referenceNo,
          notes: payForm.notes,
        },
      });
      const refreshedId = payModalBill.id;
      setPayModalBill(null);
      load();
      if (detailData?.bill?.id === refreshedId) {
        await openDetail(refreshedId);
      }
      window.dispatchEvent(new Event('techx:notifications-refresh'));
    } catch (err) {
      setError(err.message);
    } finally {
      setPayBusy(false);
    }
  };

  const handleDeleteBill = async (bill) => {
    if (!await confirmAction(`Delete purchase bill ${bill.bill_number} (${bill.vendor_invoice_no})? Linked payments will be removed and stock reversed.`)) {
      return;
    }
    setError('');
    try {
      await apiRequest(`/purchases/bills/${bill.id}`, { method: 'DELETE' });
      if (detailData?.bill?.id === bill.id) setDetailData(null);
      load();
    } catch (err) {
      setError(err.message);
      if (detailData) toast.error(err.message); // the open bill covers the page's own message
    }
  };

  const canDelete = can('records.delete');

  const filteredBills = useMemo(() => {
    return bills.filter((b) => {
      if (sourceFilter !== 'ALL' && b.entry_source !== sourceFilter) return false;
      const d = String(b.bill_date || '').slice(0, 10);
      if (fromDate && d < fromDate) return false;
      if (toDate && d > toDate) return false;
      return true;
    });
  }, [bills, sourceFilter, fromDate, toDate]);

  const listCtrl = useListControls(filteredBills, { defaultPageSize: 15 });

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

  const handleExportTallyXml = async () => {
    const qs = new URLSearchParams({ type: 'purchases' });
    if (fromDate) qs.set('from', fromDate);
    if (toDate) qs.set('to', toDate);
    const xml = await apiRequest(`/reports/export/tally-xml?${qs.toString()}`);
    const blob = new Blob([xml], { type: 'application/xml;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'techx-purchases-tally-prime.xml';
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
          <button type="button" onClick={handleExportTallyXml} className="inline-flex items-center gap-2 h-10 px-4 rounded-md border border-light-outline-variant bg-light-surface-container-lowest font-label text-label-md">
            <Download className="w-4 h-4 text-light-primary" /> Tally XML
          </button>
          {can('purchases.write') && <ExcelImportButton entity="purchase_bills" onImported={() => load()} />}
          <Link to="/purchases/scanner" className="inline-flex items-center gap-2 h-10 px-4 rounded-md border border-light-outline-variant bg-light-surface-container-lowest font-label text-label-md">
            <ScanLine className="w-4 h-4 text-light-primary" /> AI Bill Scanner
          </Link>
          <Link to="/purchases/manual" className="inline-flex items-center gap-2 h-10 px-4 rounded-md bg-light-primary text-light-on-primary font-label text-label-md">
            <Plus className="w-4 h-4" /> Manual Entry (0 cr)
          </Link>
        </div>
      </div>

      {error && (
        <div className="p-3 rounded-lg bg-light-error-container text-light-on-error-container text-body-sm">
          {error}
        </div>
      )}

      {/* Payables & ITC KPI Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="bg-light-surface-container-lowest border border-light-outline-variant rounded-xl p-4">
          <div className="text-label-sm font-label text-light-on-surface-variant">Total Billed ({bills.length})</div>
          <div className="font-title text-title-lg mt-1 tabular-nums">{formatINR(kpis.total)}</div>
        </div>
        <div className="bg-light-surface-container-lowest border border-light-outline-variant rounded-xl p-4">
          <div className="text-label-sm font-label text-light-on-surface-variant">Total Paid</div>
          <div className="font-title text-title-lg mt-1 tabular-nums text-success">{formatINR(kpis.paid)}</div>
        </div>
        <div className="bg-light-surface-container-lowest border border-light-outline-variant rounded-xl p-4">
          <div className="text-label-sm font-label text-light-on-surface-variant">Balance Payable</div>
          <div className="font-title text-title-lg mt-1 tabular-nums text-warning">{formatINR(kpis.balance)}</div>
        </div>
        <div className="bg-light-surface-container-lowest border border-light-outline-variant rounded-xl p-4">
          <div className="text-label-sm font-label text-light-on-surface-variant">Eligible GST (ITC)</div>
          <div className="font-title text-title-lg mt-1 tabular-nums text-light-primary">{formatINR(kpis.itc)}</div>
        </div>
      </div>

      <div className="bg-light-surface-container-lowest border border-light-outline-variant rounded-lg p-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2 flex-1">
          <div className="relative flex-1 min-w-[200px] max-w-sm">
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
          <select
            value={sourceFilter}
            onChange={(e) => setSourceFilter(e.target.value)}
            aria-label="Entry source"
            className="h-9 px-2.5 rounded-md border border-light-outline-variant bg-light-surface text-body-sm"
          >
            <option value="ALL">Source: All</option>
            <option value="AI_SCAN">AI Scan</option>
            <option value="MANUAL">Manual</option>
          </select>
          <input type="date" aria-label="From date" value={fromDate} onChange={(e) => setFromDate(e.target.value)} className="h-9 px-2.5 rounded-md border border-light-outline-variant bg-light-surface text-body-sm" />
          <input type="date" aria-label="To date" value={toDate} onChange={(e) => setToDate(e.target.value)} className="h-9 px-2.5 rounded-md border border-light-outline-variant bg-light-surface text-body-sm" />
          <button type="button" onClick={() => load()} className="h-9 px-4 rounded-md border border-light-outline-variant font-label text-label-md">
            Filter
          </button>
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          {['ALL', 'UNPAID', 'PARTIAL', 'PAID'].map((st) => (
            <button
              key={st}
              type="button"
              onClick={() => {
                setPaymentFilter(st);
                load(st);
              }}
              className={`h-8 px-3 rounded-full text-label-sm font-label border ${
                paymentFilter === st
                  ? 'bg-light-primary text-light-on-primary border-light-primary'
                  : 'bg-light-surface text-light-on-surface-variant border-light-outline-variant hover:bg-light-surface-container'
              }`}
            >
              {st === 'ALL' ? 'All' : st}
            </button>
          ))}
        </div>
      </div>

      <BulkActionBar
        control={listCtrl}
        entityLabel="purchase bills"
        canDelete={canDelete}
        deleteOne={(id) => apiRequest(`/purchases/bills/${id}`, { method: 'DELETE' })}
        onResult={({ deleted, failed }) => {
          if (failed.length) setError(`Deleted ${deleted.length}; ${failed.length} failed: ${failed[0].error}`);
          if (detailData?.bill && deleted.includes(detailData.bill.id)) setDetailData(null);
          load();
        }}
      />

      <div className="bg-light-surface-container-lowest border border-light-outline-variant rounded-lg overflow-hidden">
        <div className="md:hidden divide-y divide-light-outline-variant">
          {loading ? (
            <div className="p-4 flex flex-col gap-3">{[0, 1, 2, 3].map((i) => <Skeleton key={i} className="h-16" />)}</div>
          ) : filteredBills.length === 0 ? (
            <EmptyState icon={ShoppingCart} title="No purchase bills yet" description="Scan a supplier bill with AI or enter one manually." action={<Link to="/purchases/manual" className="inline-flex h-9 px-4 items-center rounded-md bg-light-primary text-light-on-primary font-label text-label-md">Add purchase bill</Link>} />
          ) : (
            listCtrl.paginatedRows.map((b) => (
              <button key={b.id} type="button" onClick={() => openDetail(b.id)} className="w-full text-left flex items-start justify-between gap-3 px-4 py-3 active:bg-light-surface-container-low">
                <div className="min-w-0 flex-1">
                  <div className="text-body-md font-medium truncate">{b.vendor_name}</div>
                  <div className="font-mono text-mono-sm text-light-primary">{b.bill_number} · {b.vendor_invoice_no}</div>
                  <div className="text-body-sm text-light-on-surface-variant tabular-nums">{formatDate(b.bill_date)}{b.due_date ? ` · Due ${formatDate(b.due_date)}` : ''}</div>
                </div>
                <div className="flex flex-col items-end gap-1 shrink-0">
                  <div className="font-medium tabular-nums">{formatINR(b.grand_total)}</div>
                  {Number(b.balance_due || 0) > 0 ? <div className="text-label-sm text-warning tabular-nums">Due {formatINR(b.balance_due)}</div> : <div className="text-label-sm text-success">Paid</div>}
                </div>
              </button>
            ))
          )}
        </div>
        <div className="hidden md:block overflow-x-auto">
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
                <th className="px-4 py-3 font-label text-label-md text-light-on-surface-variant">Bill #</th>
                <th className="px-4 py-3 font-label text-label-md text-light-on-surface-variant">Vendor & GSTIN</th>
                <th className="px-4 py-3 font-label text-label-md text-light-on-surface-variant">Vendor Inv #</th>
                <th className="px-4 py-3 font-label text-label-md text-light-on-surface-variant">Date / Due</th>
                <th className="px-4 py-3 font-label text-label-md text-light-on-surface-variant text-right">Total / Balance</th>
                <th className="px-4 py-3 font-label text-label-md text-light-on-surface-variant">Source</th>
                <th className="px-4 py-3 font-label text-label-md text-light-on-surface-variant">Payment</th>
                <th className="px-4 py-3 font-label text-label-md text-light-on-surface-variant text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-light-outline-variant">
              {loading ? (
                <tr><td colSpan={canDelete ? 9 : 8} className="px-4 py-8 text-center text-body-sm">Loading purchase bills...</td></tr>
              ) : filteredBills.length === 0 ? (
                <tr><td colSpan={canDelete ? 9 : 8}><EmptyState icon={ShoppingCart} title="No purchase bills found" description="Scan a supplier bill with AI or enter one manually." action={<Link to="/purchases/manual" className="inline-flex h-9 px-4 items-center rounded-md bg-light-primary text-light-on-primary font-label text-label-md">Add purchase bill</Link>} /></td></tr>
              ) : (
                listCtrl.paginatedRows.map((b) => (
                  <tr key={b.id} onClick={() => openDetail(b.id)} className="hover:bg-light-surface-container-low cursor-pointer">
                    {canDelete && (
                      <td className="pl-4 pr-2 py-3.5" onClick={(e) => e.stopPropagation()}>
                        <input
                          type="checkbox"
                          aria-label={`Select ${b.bill_number}`}
                          checked={listCtrl.isSelected(b.id)}
                          onChange={() => listCtrl.toggleOne(b.id)}
                          className="rounded border-light-outline-variant"
                        />
                      </td>
                    )}
                    <td className="px-4 py-3.5 font-mono text-mono-sm text-light-primary">{b.bill_number}</td>
                    <td className="px-4 py-3.5">
                      <div className="font-medium">{b.vendor_name}</div>
                      <div className="font-mono text-mono-sm text-light-outline">{b.vendor_gstin || '—'}</div>
                    </td>
                    <td className="px-4 py-3.5 font-mono text-mono-sm">{b.vendor_invoice_no}</td>
                    <td className="px-4 py-3.5 text-body-sm tabular-nums">
                      <div>{formatDate(b.bill_date)}</div>
                      {b.due_date && <div className="text-light-outline text-label-sm">Due {formatDate(b.due_date)}</div>}
                    </td>
                    <td className="px-4 py-3.5 text-right tabular-nums">
                      <div className="font-medium">{formatINR(b.grand_total)}</div>
                      {Number(b.tds_amount || 0) > 0 && (
                        <div className="text-label-sm text-light-outline">
                          TDS {formatINR(b.tds_amount)} · Net {formatINR(Number(b.grand_total || 0) + Number(b.tcs_amount || 0) - Number(b.tds_amount || 0))}
                        </div>
                      )}
                      {Number(b.balance_due || 0) > 0 && (
                        <div className="text-label-sm text-warning">Due {formatINR(b.balance_due)}</div>
                      )}
                    </td>
                    <td className="px-4 py-3.5">
                      <Badge variant={b.entry_source === 'AI_SCAN' ? 'primary' : 'neutral'}>
                        {b.entry_source === 'AI_SCAN' ? 'AI Scan' : 'Manual'}
                      </Badge>
                    </td>
                    <td className="px-4 py-3.5">
                      <Badge dot variant={statusVariant(b.payment_status)}>{b.payment_status}</Badge>
                    </td>
                    <td className="px-4 py-3.5 text-right whitespace-nowrap" onClick={(e) => e.stopPropagation()}>
                      <div className="inline-flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => openDetail(b.id)}
                          className="h-8 px-2.5 rounded border border-light-outline-variant hover:bg-light-surface-container text-label-sm font-label inline-flex items-center gap-1"
                        >
                          <Eye className="w-3.5 h-3.5" /> View
                        </button>
                        {Number(b.balance_due || 0) > 0 && can('payments.write') && (
                          <button
                            type="button"
                            onClick={() => openPaymentModal(b)}
                            className="h-8 px-2.5 rounded bg-light-primary text-light-on-primary hover:bg-light-on-primary-container text-label-sm font-label inline-flex items-center gap-1"
                          >
                            <CreditCard className="w-3.5 h-3.5" /> Pay
                          </button>
                        )}
                        {can('records.delete') && (
                          <button
                            type="button"
                            onClick={() => handleDeleteBill(b)}
                            title="Delete purchase bill"
                            className="p-1.5 rounded text-light-outline hover:text-light-error hover:bg-light-error-container"
                          >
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
        <PaginationBar control={listCtrl} itemLabel="purchase bills" />
      </div>

      {/* Purchase Bill Detail Drawer / Modal */}
      {(detailData || detailLoading) && (
        <div className="fixed inset-0 z-50 bg-black/40 flex justify-end">
          <div className="w-full max-w-2xl bg-light-surface-container-lowest h-full overflow-y-auto p-6 flex flex-col gap-5 shadow-xl">
            <div className="flex items-start justify-between gap-3 border-b border-light-outline-variant pb-4">
              <div>
                <div className="font-mono text-mono-sm text-light-primary">{detailData?.bill?.bill_number || 'Loading...'}</div>
                <h2 className="font-title text-title-lg">{detailData?.bill?.vendor_name || 'Purchase Bill Details'}</h2>
                {detailData?.bill?.vendor_gstin && (
                  <div className="font-mono text-mono-sm text-light-outline">GSTIN: {detailData.bill.vendor_gstin}</div>
                )}
              </div>
              <div className="flex items-center gap-2">
                {canDelete && detailData?.bill && (
                  <button
                    type="button"
                    onClick={() => handleDeleteBill(detailData.bill)}
                    title="Delete purchase bill"
                    aria-label={`Delete ${detailData.bill.bill_number}`}
                    className="p-1.5 rounded-lg border border-light-outline-variant text-light-error hover:bg-light-error-container"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setDetailData(null)}
                  className="p-1.5 rounded-lg border border-light-outline-variant hover:bg-light-surface-container"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>

            {detailLoading && !detailData ? (
              <div className="py-12 text-center text-body-sm">Loading bill items and payment history...</div>
            ) : detailData?.bill && (
              <>
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 text-body-sm bg-light-surface p-4 rounded-xl border border-light-outline-variant">
                  <div><span className="text-light-outline block">Vendor Invoice #</span><strong>{detailData.bill.vendor_invoice_no}</strong></div>
                  <div><span className="text-light-outline block">Bill Date</span><strong>{formatDate(detailData.bill.bill_date)}</strong></div>
                  <div><span className="text-light-outline block">Due Date</span><strong>{detailData.bill.due_date ? formatDate(detailData.bill.due_date) : '—'}</strong></div>
                  <div><span className="text-light-outline block">Place of Supply</span><strong>{detailData.bill.place_of_supply_code} — {detailData.bill.place_of_supply_name}</strong></div>
                  <div><span className="text-light-outline block">Supply Type</span><strong>{detailData.bill.supply_type}</strong></div>
                  <div>
                    <span className="text-light-outline block">Payment Status</span>
                    <Badge dot variant={statusVariant(detailData.bill.payment_status)}>{detailData.bill.payment_status}</Badge>
                  </div>
                </div>

                {detailData.scanDoc?.signed_file_url && (
                  <div className="flex items-center justify-between gap-3 p-3.5 rounded-xl bg-light-primary-container/25 border border-light-primary/30 text-body-sm">
                    <div>
                      <div className="font-label text-label-md">Attached AI Scanned Document</div>
                      <div className="text-light-outline">{detailData.scanDoc.file_name}</div>
                    </div>
                    <a
                      href={detailData.scanDoc.signed_file_url}
                      target="_blank"
                      rel="noreferrer"
                      className="h-9 px-3.5 rounded-md bg-light-primary text-light-on-primary font-label text-label-md inline-flex items-center gap-1.5"
                    >
                      <ExternalLink className="w-3.5 h-3.5" /> Open Original Bill
                    </a>
                  </div>
                )}

                <div>
                  <h3 className="font-title text-title-sm mb-2">Line Items ({detailData.items?.length || 0})</h3>
                  <div className="border border-light-outline-variant rounded-xl overflow-x-auto">
                    <table className="w-full text-left border-collapse text-body-sm">
                      <thead className="bg-light-surface-container text-label-sm font-label text-light-on-surface-variant">
                        <tr>
                          <th className="p-2.5">Item</th>
                          <th className="p-2.5">HSN</th>
                          <th className="p-2.5 text-right">Qty</th>
                          <th className="p-2.5 text-right">Rate</th>
                          <th className="p-2.5 text-right">GST %</th>
                          <th className="p-2.5 text-right">Total</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-light-outline-variant">
                        {(detailData.items || []).map((it) => (
                          <tr key={it.id}>
                            <td className="p-2.5 font-medium">{it.item_name}</td>
                            <td className="p-2.5 font-mono text-mono-sm">{it.hsn_sac || '—'}</td>
                            <td className="p-2.5 text-right tabular-nums">{it.qty} {it.unit}</td>
                            <td className="p-2.5 text-right tabular-nums">{formatINR(it.rate)}</td>
                            <td className="p-2.5 text-right tabular-nums">{Number(it.gst_rate || 0)}%</td>
                            <td className="p-2.5 text-right tabular-nums font-medium">{formatINR(it.line_total)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>

                <div className="bg-light-surface border border-light-outline-variant rounded-xl p-4 flex flex-col gap-1.5 text-body-sm">
                  <div className="flex justify-between"><span>Taxable Amount</span><span className="tabular-nums">{formatINR(detailData.bill.taxable_total)}</span></div>
                  {Number(detailData.bill.igst_total || 0) > 0 ? (
                    <div className="flex justify-between"><span>IGST</span><span className="tabular-nums">{formatINR(detailData.bill.igst_total)}</span></div>
                  ) : (
                    <>
                      <div className="flex justify-between"><span>CGST</span><span className="tabular-nums">{formatINR(detailData.bill.cgst_total)}</span></div>
                      <div className="flex justify-between"><span>SGST</span><span className="tabular-nums">{formatINR(detailData.bill.sgst_total)}</span></div>
                    </>
                  )}
                  <div className="flex justify-between font-title text-title-md border-t border-light-outline-variant pt-2 mt-1">
                    <span>Grand Total</span>
                    <span className="tabular-nums">{formatINR(detailData.bill.grand_total)}</span>
                  </div>
                  {Number(detailData.bill.tds_amount || 0) > 0 && (
                    <div className="flex justify-between text-light-error">
                      <span>Less: TDS ({detailData.bill.tds_section ? `${detailData.bill.tds_section} @ ` : ''}{Number(detailData.bill.tds_rate || 0)}%)</span>
                      <span className="tabular-nums">−{formatINR(detailData.bill.tds_amount)}</span>
                    </div>
                  )}
                  {Number(detailData.bill.tcs_amount || 0) > 0 && (
                    <div className="flex justify-between text-light-primary">
                      <span>Add: TCS ({Number(detailData.bill.tcs_rate || 0)}%)</span>
                      <span className="tabular-nums">{formatINR(detailData.bill.tcs_amount)}</span>
                    </div>
                  )}
                  {(Number(detailData.bill.tds_amount || 0) > 0 || Number(detailData.bill.tcs_amount || 0) > 0) && (
                    <div className="flex justify-between font-semibold">
                      <span>Net Payable</span>
                      <span className="tabular-nums">
                        {formatINR(Math.max(0, Number(detailData.bill.grand_total || 0) + Number(detailData.bill.tcs_amount || 0) - Number(detailData.bill.tds_amount || 0)))}
                      </span>
                    </div>
                  )}
                  <div className="flex justify-between text-success">
                    <span>Paid Amount</span>
                    <span className="tabular-nums">{formatINR(detailData.bill.paid_amount)}</span>
                  </div>
                  {Number(detailData.bill.returned_amount || 0) > 0 && (
                    <div className="flex justify-between">
                      <span>Returned to vendor</span>
                      <span className="tabular-nums">{formatINR(detailData.bill.returned_amount)}</span>
                    </div>
                  )}
                  <div className="flex justify-between font-semibold text-warning">
                    <span>Balance Due</span>
                    <span className="tabular-nums">{formatINR(detailData.bill.balance_due)}</span>
                  </div>
                  {detailData.bill.status === 'APPROVED' && can('purchases.write') && (
                    <Link to={`/purchases/returns?billId=${detailData.bill.id}`} className="self-end mt-1 text-label-md text-light-primary hover:underline">
                      Return goods to vendor →
                    </Link>
                  )}
                </div>

                <div>
                  <div className="flex items-center justify-between mb-2">
                    <h3 className="font-title text-title-sm">Vendor Payouts ({detailData.payments?.length || 0})</h3>
                    <div className="flex items-center gap-2">
                    {Number(detailData.bill.balance_due || 0) > 0 && Number(detailData.partyAdvance || 0) > 0 && detailData.bill.status === 'APPROVED' && can('payments.write') && (
                      <button
                        type="button"
                        onClick={async () => {
                          try {
                            await apiRequest('/payments/apply-advance', { method: 'POST', body: { billId: detailData.bill.id } });
                          } catch (err) {
                            setError(err.message);
                          }
                          await openDetail(detailData.bill.id);
                          load();
                        }}
                        className="h-8 px-3 rounded-md border border-light-primary text-light-primary text-label-sm font-label"
                        title="Use the unadjusted advance paid to this vendor"
                      >
                        Apply advance ({formatINR(Math.min(Number(detailData.partyAdvance), Number(detailData.bill.balance_due)))})
                      </button>
                    )}
                    {Number(detailData.bill.balance_due || 0) > 0 && can('payments.write') && (
                      <button
                        type="button"
                        onClick={() => openPaymentModal(detailData.bill)}
                        className="h-8 px-3 rounded-md bg-light-primary text-light-on-primary text-label-sm font-label inline-flex items-center gap-1"
                      >
                        <CreditCard className="w-3.5 h-3.5" /> Record Payment
                      </button>
                    )}
                    </div>
                  </div>
                  {!detailData.payments?.length ? (
                    <div className="p-3 rounded-lg border border-light-outline-variant text-body-sm text-light-on-surface-variant">
                      No payouts recorded against this bill yet.
                    </div>
                  ) : (
                    <div className="border border-light-outline-variant rounded-xl divide-y divide-light-outline-variant text-body-sm">
                      {detailData.payments.map((p) => (
                        <div key={p.allocation_id ? `a${p.allocation_id}` : p.id} className="p-3 flex items-center justify-between gap-2">
                          <div>
                            <div className="font-medium">{formatDate(p.payment_date)} · {p.via_advance ? 'Adjusted from advance' : p.payment_mode}</div>
                            {p.via_advance && p.notes && <div className="text-label-sm text-light-on-surface-variant">{p.notes}</div>}
                            {p.reference_no && <div className="font-mono text-mono-sm text-light-outline">Ref: {p.reference_no}</div>}
                          </div>
                          <div className="font-semibold text-success tabular-nums">{formatINR(p.amount)}</div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </>
            )}
          </div>
        </div>
      )}

      {/* Record Vendor Payment Modal */}
      {payModalBill && (
        <div className="fixed inset-0 z-50 bg-black/45 flex items-center justify-center p-4">
          <form onSubmit={handleRecordPayment} className="w-full max-w-md bg-light-surface-container-lowest border border-light-outline-variant rounded-xl p-6 flex flex-col gap-4 shadow-xl">
            <div className="flex items-start justify-between gap-2">
              <div>
                <h2 className="font-title text-title-lg">Record Vendor Payment</h2>
                <p className="text-body-sm text-light-on-surface-variant">
                  {payModalBill.bill_number} · {payModalBill.vendor_name} (Balance: {formatINR(payModalBill.balance_due)})
                </p>
              </div>
              <button type="button" onClick={() => setPayModalBill(null)} className="p-1 rounded hover:bg-light-surface-container">
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <label className="flex flex-col gap-1">
                <span className="font-label text-label-md">Amount (₹) *</span>
                <NumberInput
                  step="0.01"
                  min="0.01"
                  max={Number(payModalBill.balance_due || payModalBill.grand_total)}
                  required
                  value={payForm.amount}
                  onChange={(e) => setPayForm({ ...payForm, amount: e.target.value })}
                  className="h-10 px-3 rounded-md border border-light-outline-variant bg-light-surface tabular-nums"
                />
              </label>
              <label className="flex flex-col gap-1">
                <span className="font-label text-label-md">Payment Date *</span>
                <input
                  type="date"
                  required
                  value={payForm.paymentDate}
                  onChange={(e) => setPayForm({ ...payForm, paymentDate: e.target.value })}
                  className="h-10 px-3 rounded-md border border-light-outline-variant bg-light-surface"
                />
              </label>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <label className="flex flex-col gap-1">
                <span className="font-label text-label-md">Mode</span>
                <select
                  value={payForm.paymentMode}
                  onChange={(e) => setPayForm({ ...payForm, paymentMode: e.target.value })}
                  className="h-10 px-3 rounded-md border border-light-outline-variant bg-light-surface"
                >
                  {PAYMENT_MODES.map((m) => (
                    <option key={m.id} value={m.id}>{m.label}</option>
                  ))}
                </select>
              </label>
              <label className="flex flex-col gap-1">
                <span className="font-label text-label-md">UTR / Reference #</span>
                <input
                  type="text"
                  value={payForm.referenceNo}
                  onChange={(e) => setPayForm({ ...payForm, referenceNo: e.target.value })}
                  placeholder="Optional UTR / Chq #"
                  className="h-10 px-3 rounded-md border border-light-outline-variant bg-light-surface font-mono text-mono-sm"
                />
              </label>
            </div>

            <label className="flex flex-col gap-1">
              <span className="font-label text-label-md">Notes</span>
              <input
                type="text"
                value={payForm.notes}
                onChange={(e) => setPayForm({ ...payForm, notes: e.target.value })}
                className="h-10 px-3 rounded-md border border-light-outline-variant bg-light-surface"
              />
            </label>

            <div className="flex justify-end gap-2 pt-2">
              <button type="button" onClick={() => setPayModalBill(null)} className="h-10 px-4 rounded-md border border-light-outline-variant font-label text-label-md">
                Cancel
              </button>
              <button type="submit" disabled={payBusy} className="h-10 px-5 rounded-md bg-light-primary text-light-on-primary font-label text-label-md inline-flex items-center gap-1.5">
                <CheckCircle2 className="w-4 h-4" />
                {payBusy ? 'Recording...' : 'Confirm Payment'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}

const emptyPurchaseLine = () => ({
  itemId: null,
  lineType: 'PRODUCT',
  itemName: '',
  hsnSac: '',
  qty: 1,
  unit: 'Nos',
  rate: 0,
  gstRate: 18,
});

export function ManualPurchasePage() {
  const navigate = useNavigate();
  const { formRef: unsavedRef, markClean } = useUnsavedGuard();
  const [vendors, setVendors] = useState([]);
  const [catalog, setCatalog] = useState([]);
  const [vendorId, setVendorId] = useState('');
  const [vendorInvoiceNo, setVendorInvoiceNo] = useState('');
  const [billDate, setBillDate] = useState(new Date().toISOString().slice(0, 10));
  const [dueDate, setDueDate] = useState('');
  const [stateCode, setStateCode] = useState('27');
  const [notes, setNotes] = useState('');
  const [customValues, setCustomValues] = useState({});
  const customFieldDefs = useCustomFields('PURCHASE_BILL');
  const [tdsSection, setTdsSection] = useState('');
  const [tdsRate, setTdsRate] = useState(0);
  const [tcsRate, setTcsRate] = useState(0);
  const [items, setItems] = useState([emptyPurchaseLine()]);
  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    Promise.all([
      apiRequest('/parties?type=VENDOR'),
      apiRequest('/items').catch(() => ({ items: [] })),
    ]).then(([pRes, iRes]) => {
      setVendors(pRes.parties || []);
      setCatalog(iRes.items || []);
      if (pRes.parties?.length) {
        setVendorId(String(pRes.parties[0].id));
        setStateCode(pRes.parties[0].state_code || '27');
      }
    });
  }, []);

  const summary = useMemo(() => {
    const sums = items.reduce(
      (acc, it) => {
        const taxable = Number(it.qty || 0) * Number(it.rate || 0);
        const gst = (taxable * Number(it.gstRate || 0)) / 100;
        acc.taxable += taxable;
        acc.gst += gst;
        acc.total += taxable + gst;
        return acc;
      },
      { taxable: 0, gst: 0, total: 0 }
    );
    const grand = Math.round(sums.total);
    const tds = Math.round(((sums.taxable * Number(tdsRate || 0)) / 100) * 100) / 100;
    const tcs = Math.round(((grand * Number(tcsRate || 0)) / 100) * 100) / 100;
    const netPayable = Math.max(0, Math.round((grand + tcs - tds) * 100) / 100);
    return { ...sums, grand, tds, tcs, netPayable };
  }, [items, tdsRate, tcsRate]);

  const updateLine = (idx, patch) => {
    setItems((prev) => prev.map((line, i) => (i === idx ? { ...line, ...patch } : line)));
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError('');
    const cleanInvoiceNo = String(vendorInvoiceNo || '').trim();
    if (cleanInvoiceNo.length < 2 || cleanInvoiceNo.length > 50 || !/^[A-Za-z0-9][A-Za-z0-9/\-. #]*$/.test(cleanInvoiceNo)) {
      setError('Vendor invoice number must be 2–50 characters and use letters, numbers, spaces, or / - . # only.');
      return;
    }
    for (let i = 0; i < items.length; i++) {
      const it = items[i];
      const name = String(it.itemName || '').trim();
      if (!name) return setError(`Line ${i + 1}: Item / product name is required.`);
      if (name.length < 2 || !/[A-Za-z\u0900-\u0D7F]/.test(name)) return setError(`Line ${i + 1}: Enter a proper item name (it cannot be only numbers).`);
      if (!(Number(it.qty) > 0)) return setError(`Line ${i + 1}: Quantity must be more than 0.`);
      if (!(Number(it.rate) > 0)) return setError(`Line ${i + 1}: Rate is required and must be more than 0.`);
    }
    setSubmitting(true);
    try {
      await apiRequest('/purchases/bills', {
        method: 'POST',
        body: {
          entryMode: 'MANUAL',
          vendorId: Number(vendorId),
          vendorInvoiceNo: cleanInvoiceNo,
          billDate,
          dueDate: dueDate || undefined,
          placeOfSupplyCode: stateCode,
          entrySource: 'MANUAL',
          notes,
          customFields: customValues,
          tdsSection: Number(tdsRate || 0) > 0 && tdsSection ? tdsSection : null,
          tdsRate: Number(tdsRate || 0),
          tcsRate: Number(tcsRate || 0),
          items: items.map((it) => ({
            itemId: it.itemId || undefined,
            itemName: String(it.itemName).trim(),
            hsnSac: it.hsnSac,
            qty: Number(it.qty || 1),
            unit: it.unit || 'Nos',
            rate: Number(it.rate || 0),
            gstRate: Number(it.gstRate ?? 18),
          })),
        },
      });
      markClean();
      navigate('/purchases/bills');
    } catch (err) {
      setError(err.message);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div ref={unsavedRef} className="max-w-4xl mx-auto flex flex-col gap-5">
      <div>
        <h1 className="font-headline text-headline-lg">Manual Purchase Entry</h1>
        <p className="text-body-md text-light-on-surface-variant">Uses 0 AI credits. Unlimited multi-line GST purchase recording with stock auto-update.</p>
      </div>

      <form onSubmit={handleSubmit} className="bg-light-surface-container-lowest border border-light-outline-variant rounded-xl p-6 flex flex-col gap-5">
        {error && <div className="p-3 rounded-md bg-light-error-container text-light-on-error-container text-body-sm">{error}</div>}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
          <label className="flex flex-col gap-1 sm:col-span-2 lg:col-span-1">
            <span className="font-label text-label-md">Vendor *</span>
            <select
              value={vendorId}
              onChange={(e) => {
                const v = vendors.find((x) => String(x.id) === e.target.value);
                setVendorId(e.target.value);
                if (v?.state_code) setStateCode(v.state_code);
              }}
              className="h-10 px-3 rounded-md border border-light-outline-variant bg-light-surface"
            >
              {vendors.map((v) => <option key={v.id} value={v.id}>{v.name} ({v.gstin || 'No GSTIN'})</option>)}
            </select>
          </label>
          <label className="flex flex-col gap-1">
            <span className="font-label text-label-md">Vendor Invoice Number *</span>
            <input type="text" required minLength={2} maxLength={50} pattern="[A-Za-z0-9][A-Za-z0-9/\-. #]*" title="2–50 characters: letters, numbers, spaces, or / - . #" value={vendorInvoiceNo} onChange={(e) => setVendorInvoiceNo(e.target.value)} placeholder="BST/25-26/910" className="h-10 px-3 rounded-md border border-light-outline-variant bg-light-surface font-mono text-mono-sm" />
          </label>
          <label className="flex flex-col gap-1">
            <span className="font-label text-label-md">Supplier State</span>
            <select value={stateCode} onChange={(e) => setStateCode(e.target.value)} className="h-10 px-3 rounded-md border border-light-outline-variant bg-light-surface">
              {INDIAN_STATES.map((s) => <option key={s.code} value={s.code}>{s.name} ({s.code})</option>)}
            </select>
          </label>
          <label className="flex flex-col gap-1">
            <span className="font-label text-label-md">Bill Date</span>
            <input type="date" value={billDate} onChange={(e) => setBillDate(e.target.value)} className="h-10 px-3 rounded-md border border-light-outline-variant bg-light-surface" />
          </label>
          <label className="flex flex-col gap-1">
            <span className="font-label text-label-md">Due Date (optional)</span>
            <input type="date" value={dueDate} onChange={(e) => setDueDate(e.target.value)} className="h-10 px-3 rounded-md border border-light-outline-variant bg-light-surface" />
          </label>
          <label className="flex flex-col gap-1">
            <span className="font-label text-label-md">Notes</span>
            <input type="text" value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Optional remarks" className="h-10 px-3 rounded-md border border-light-outline-variant bg-light-surface" />
          </label>
          <CustomFieldsInputs fields={customFieldDefs} values={customValues} onChange={setCustomValues} inputCls="h-10 px-3 rounded-md border border-light-outline-variant bg-light-surface w-full" />
          <label className="flex flex-col gap-1">
            <span className="font-label text-label-md">TDS Section (optional)</span>
            <select
              value={tdsSection}
              onChange={(e) => {
                const sec = e.target.value;
                setTdsSection(sec);
                const rates = { '': 0, '194C': 1, '194C-CO': 2, '194J': 10, '194H': 5, '194I': 10, '194Q': 0.1 };
                if (sec in rates) setTdsRate(rates[sec]);
              }}
              className="h-10 px-3 rounded-md border border-light-outline-variant bg-light-surface"
            >
              <option value="">None (No TDS)</option>
              <option value="194C">194C — Contractor Ind/HUF (1%)</option>
              <option value="194C-CO">194C — Contractor Co/Firm (2%)</option>
              <option value="194J">194J — Professional / Tech (10%)</option>
              <option value="194H">194H — Commission (5%)</option>
              <option value="194I">194I — Rent (10%)</option>
              <option value="194Q">194Q — Purchase Goods (0.1%)</option>
            </select>
          </label>
          <div className="grid grid-cols-2 gap-3">
            <label className="flex flex-col gap-1">
              <span className="font-label text-label-md">TDS %</span>
              <NumberInput min="0" max="30" step="0.01" value={tdsRate} onChange={(e) => setTdsRate(Number(e.target.value))} className="h-10 px-3 rounded-md border border-light-outline-variant bg-light-surface tabular-nums" />
            </label>
            <label className="flex flex-col gap-1">
              <span className="font-label text-label-md">TCS %</span>
              <NumberInput min="0" max="10" step="0.01" value={tcsRate} onChange={(e) => setTcsRate(Number(e.target.value))} className="h-10 px-3 rounded-md border border-light-outline-variant bg-light-surface tabular-nums" />
            </label>
          </div>
        </div>

        <div className="pt-3 border-t border-light-outline-variant flex flex-col gap-3">
          <div className="flex items-center justify-between">
            <span className="font-title text-title-sm">Line Items ({items.length})</span>
            <button
              type="button"
              onClick={() => setItems((prev) => [...prev, emptyPurchaseLine()])}
              className="h-8 px-3 rounded-md border border-light-outline-variant bg-light-surface hover:bg-light-surface-container text-label-sm font-label inline-flex items-center gap-1"
            >
              <Plus className="w-3.5 h-3.5" /> Add Line
            </button>
          </div>

          {items.map((it, idx) => (
            <div key={idx} className="grid grid-cols-12 gap-2 items-end p-3 rounded-lg bg-light-surface border border-light-outline-variant">
              <div className="col-span-12 sm:col-span-4 flex flex-col gap-1">
                <span className="font-label text-label-sm">Item / Catalog Lookup *</span>
                <ItemPicker
                  value={it.itemName}
                  lineType={it.lineType}
                  catalog={catalog}
                  suggestions={{ buyPrice: true, stock: true }}
                  onType={(val) => updateLine(idx, { itemId: null, itemName: val })}
                  onSelect={(picked) =>
                    updateLine(idx, {
                      itemId: picked.id,
                      itemName: picked.name,
                      hsnSac: picked.hsn_sac || '',
                      unit: picked.unit || 'Nos',
                      rate: Number(picked.purchase_price || picked.sale_price || 0),
                      gstRate: Number(picked.gst_rate ?? 18),
                    })
                  }
                  placeholder="Type or search catalog item..."
                />
              </div>
              <label className="col-span-4 sm:col-span-2 flex flex-col gap-1">
                <span className="font-label text-label-sm">HSN/SAC</span>
                <input type="text" value={it.hsnSac} onChange={(e) => updateLine(idx, { hsnSac: e.target.value })} placeholder="7208" className="h-9 px-2.5 rounded border border-light-outline-variant bg-light-surface-container-lowest font-mono text-mono-sm" />
              </label>
              <label className="col-span-4 sm:col-span-1 flex flex-col gap-1">
                <span className="font-label text-label-sm">Qty</span>
                <NumberInput min="0.01" step="0.01" required value={it.qty} onChange={(e) => updateLine(idx, { qty: Number(e.target.value) })} className="h-9 px-2 rounded border border-light-outline-variant bg-light-surface-container-lowest tabular-nums" />
              </label>
              <label className="col-span-4 sm:col-span-2 flex flex-col gap-1">
                <span className="font-label text-label-sm">Rate (₹)</span>
                <NumberInput min="0.01" step="0.01" required value={it.rate} onChange={(e) => updateLine(idx, { rate: e.target.value === '' ? '' : Number(e.target.value) })} className="h-9 px-2.5 rounded border border-light-outline-variant bg-light-surface-container-lowest tabular-nums" />
              </label>
              <label className="col-span-6 sm:col-span-2 flex flex-col gap-1">
                <span className="font-label text-label-sm">GST %</span>
                <select value={it.gstRate} onChange={(e) => updateLine(idx, { gstRate: Number(e.target.value) })} className="h-9 px-2 rounded border border-light-outline-variant bg-light-surface-container-lowest">
                  {[0, 5, 12, 18, 28].map((r) => (
                    <option key={r} value={r}>{r}%</option>
                  ))}
                </select>
              </label>
              <div className="col-span-6 sm:col-span-1 flex justify-end">
                <button
                  type="button"
                  disabled={items.length <= 1}
                  onClick={() => setItems((prev) => prev.filter((_, i) => i !== idx))}
                  className="h-9 w-9 inline-flex items-center justify-center rounded border border-light-outline-variant text-light-error hover:bg-light-error-container disabled:opacity-40"
                >
                  <Trash2 className="w-4 h-4" />
                </button>
              </div>
            </div>
          ))}
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-light-outline-variant">
          <div className="font-title text-title-md tabular-nums">
            Taxable: {formatINR(summary.taxable)} · GST: {formatINR(summary.gst)} · Total: {formatINR(summary.grand)}
            {summary.tds > 0 && <span className="text-light-error"> · −TDS: {formatINR(summary.tds)}</span>}
            {summary.tcs > 0 && <span className="text-light-primary"> · +TCS: {formatINR(summary.tcs)}</span>}
            {(summary.tds > 0 || summary.tcs > 0) && <span> · Net Payable: {formatINR(summary.netPayable)}</span>}
          </div>
          <div className="flex gap-3">
            <Link to="/purchases/bills" className="h-10 px-4 rounded-md border border-light-outline-variant inline-flex items-center font-label text-label-md">Cancel</Link>
            <button type="submit" disabled={submitting} className="h-10 px-5 rounded-md bg-light-primary text-light-on-primary font-label text-label-lg">
              {submitting ? 'Saving...' : 'Save Purchase Bill'}
            </button>
          </div>
        </div>
      </form>
    </div>
  );
}

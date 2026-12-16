import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { confirmAction, toast, loadError } from '../components/ui/feedback.jsx';
import { Download, Mail, MessageCircle, Plus, Printer, Search, Trash2, X } from 'lucide-react';
import { apiRequest } from '../api/client.js';
import { Badge } from '../components/ui/Badge.jsx';
import { ExcelImportButton } from '../components/common/ExcelImportButton.jsx';
import { BulkActionBar, PaginationBar, useListControls } from '../components/common/ListControls.jsx';
import { useAuth } from '../context/AuthContext.jsx';
import { formatDate, formatINR } from '../utils/format.js';
import { buildWhatsAppMessage, buildWhatsAppUrl } from '../utils/whatsapp.js';
import { OnAccountPaymentModal } from '../components/payments/OnAccountPaymentModal.jsx';
import { NumberInput } from '../components/common/NumberInput.jsx';

const PAYMENT_MODES = ['UPI', 'NEFT_RTGS', 'BANK_TRANSFER', 'CASH', 'CARD', 'CHEQUE'];

export function PaymentsPage() {
  const { can, company } = useAuth();
  const [data, setData] = useState({ payments: [], receivables: [], payables: [], advances: [] });
  const [onAccount, setOnAccount] = useState(null); // { direction } | { payment }
  const [tab, setTab] = useState('RECEIVABLES'); // RECEIVABLES | PAYABLES | LEDGER
  const [search, setSearch] = useState('');
  const [modeFilter, setModeFilter] = useState('ALL');
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');

  const [modalDoc, setModalDoc] = useState(null); // { direction, partyId, partyName, docId, docNumber, balance }
  const [amount, setAmount] = useState('');
  const [payDate, setPayDate] = useState(new Date().toISOString().slice(0, 10));
  const [mode, setMode] = useState('UPI');
  const [refNo, setRefNo] = useState('');

  const [remindingId, setRemindingId] = useState(null);
  const [contactModal, setContactModal] = useState(null); // { channel: 'EMAIL'|'WHATSAPP', rec, value }
  const [receiptPay, setReceiptPay] = useState(null);
  const [notice, setNotice] = useState(null);
  const [error, setError] = useState('');

  const load = useCallback(() => {
    const qs = new URLSearchParams();
    if (search.trim()) qs.set('search', search.trim());
    if (modeFilter !== 'ALL') qs.set('mode', modeFilter);
    if (fromDate) qs.set('fromDate', fromDate);
    if (toDate) qs.set('toDate', toDate);
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    apiRequest(`/payments${suffix}`)
      .then(setData)
      .catch((err) => setError(err.message));
  }, [search, modeFilter, fromDate, toDate]);

  useEffect(() => {
    load();
  }, [modeFilter]);

  const canDelete = can('records.delete');
  const recCtrl = useListControls(data.receivables || [], { defaultPageSize: 15 });
  const payCtrl = useListControls(data.payables || [], { defaultPageSize: 15 });
  const ledgerCtrl = useListControls(data.payments || [], { defaultPageSize: 15 });

  const totals = useMemo(() => {
    const rec = (data.receivables || []).reduce((s, r) => s + Number(r.balance_due || 0), 0);
    const pay = (data.payables || []).reduce((s, p) => s + Number(p.balance_due || 0), 0);
    const col = (data.payments || []).reduce((s, x) => s + (x.direction === 'INCOMING' ? Number(x.amount || 0) : 0), 0);
    const out = (data.payments || []).reduce((s, x) => s + (x.direction === 'OUTGOING' ? Number(x.amount || 0) : 0), 0);
    const advIn = (data.advances || []).filter((a) => a.direction === 'INCOMING').reduce((s, a) => s + Number(a.unallocated || 0), 0);
    const advOut = (data.advances || []).filter((a) => a.direction === 'OUTGOING').reduce((s, a) => s + Number(a.unallocated || 0), 0);
    return { rec, pay, col, out, advIn, advOut };
  }, [data]);

  const handleSavePayment = async (e) => {
    e.preventDefault();
    setError('');
    const payAmt = Number(amount);
    const balance = Number(modalDoc?.balance || 0);
    if (!(payAmt > 0)) {
      setError('Enter a valid payment amount.');
      return;
    }
    if (balance > 0 && payAmt - balance > 0.009) {
      setError(`Amount cannot exceed the open balance of ${formatINR(balance)}.`);
      return;
    }
    try {
      await apiRequest('/payments', {
        method: 'POST',
        body: {
          direction: modalDoc.direction,
          partyId: modalDoc.partyId,
          salesInvoiceId: modalDoc.direction === 'INCOMING' ? modalDoc.docId : null,
          purchaseBillId: modalDoc.direction === 'OUTGOING' ? modalDoc.docId : null,
          paymentDate: payDate,
          amount: payAmt,
          paymentMode: mode,
          referenceNo: refNo,
        },
      });
      setModalDoc(null);
      setNotice({ type: 'success', text: `Recorded payment of ${formatINR(payAmt)} for ${modalDoc.docNumber}.` });
      load();
      window.dispatchEvent(new Event('techx:notifications-refresh'));
    } catch (err) {
      setError(err.message);
    }
  };

  const handleDeletePayment = async (pay) => {
    if (!await confirmAction(`Reverse and delete ${formatINR(pay.amount)} payment (${pay.party_name})? This restores the open balance on every invoice/bill it settled.`)) {
      return;
    }
    setError('');
    try {
      await apiRequest(`/payments/${pay.id}`, { method: 'DELETE' });
      setNotice({ type: 'info', text: `Reversed payment #${pay.id} (${formatINR(pay.amount)}).` });
      load();
    } catch (err) {
      setError(err.message);
    }
  };

  const submitEmailReminder = async (rec, toEmail) => {
    setError('');
    setRemindingId(rec.id);
    try {
      const res = await apiRequest(`/payments/remind/${rec.id}`, {
        method: 'POST',
        body: { toEmail },
      });
      setNotice({
        type: 'success',
        text: `Payment reminder emailed to ${res.toEmail} for ${res.invoiceNumber}.`,
      });
      window.dispatchEvent(new Event('techx:notifications-refresh'));
    } catch (err) {
      setError(err.message);
    } finally {
      setRemindingId(null);
    }
  };

  const handleSendReminder = (rec) => {
    const toEmail = String(rec.party_email || '').trim();
    if (!toEmail) {
      setContactModal({ channel: 'EMAIL', rec, value: '' });
      return;
    }
    submitEmailReminder(rec, toEmail);
  };

  const launchWhatsAppReminder = (rec, rawPhone) => {
    const shareUrl = rec.public_token ? `${window.location.origin}/preview/${rec.public_token}` : '';
    const msg = buildWhatsAppMessage({
      template: company?.whatsapp_reminder_template,
      mode: 'REMINDER',
      invoice: rec,
      company: company || {},
      shareUrl,
    });
    const url = buildWhatsAppUrl(rawPhone, msg);
    if (!url) {
      setError('Invalid WhatsApp phone number. Enter a valid 10-digit mobile number.');
      return;
    }
    window.open(url, '_blank', 'noopener,noreferrer');
  };

  const handleWhatsAppReminder = (rec) => {
    const phone = String(rec.party_phone || '').trim();
    if (!phone) {
      setContactModal({ channel: 'WHATSAPP', rec, value: '' });
      return;
    }
    launchWhatsAppReminder(rec, phone);
  };

  const exportCsv = () => {
    const header = 'Date,Party,GSTIN,Direction,Linked Document,Mode,Reference,Amount\n';
    const body = (data.payments || [])
      .map(
        (p) =>
          `"${String(p.payment_date || '').slice(0, 10)}","${p.party_name || ''}","${p.party_gstin || ''}","${p.direction}","${p.invoice_number || p.bill_number || ''}","${p.payment_mode}","${p.reference_no || ''}",${p.amount}`
      )
      .join('\n');
    const blob = new Blob([header + body], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'techx-payments-ledger.csv';
    a.click();
    URL.revokeObjectURL(url);
  };

  const today = new Date().toISOString().slice(0, 10);

  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="font-headline text-headline-lg">Payments, Receipts & Outstanding</h1>
          <p className="text-body-md text-light-on-surface-variant">Track customer receipts, send payment reminders, manage vendor payouts, and reverse entries.</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={exportCsv}
            className="inline-flex items-center gap-1.5 h-10 px-4 rounded-md border border-light-outline-variant bg-light-surface-container-lowest font-label text-label-md"
          >
            <Download className="w-4 h-4" /> Export CSV
          </button>
          {can('payments.write') && (
            <>
              <button
                type="button"
                onClick={() => setOnAccount({ direction: 'INCOMING' })}
                className="inline-flex items-center gap-1.5 h-10 px-4 rounded-md bg-light-primary text-light-on-primary font-label text-label-md"
              >
                <Plus className="w-4 h-4" /> Receive Payment
              </button>
              <button
                type="button"
                onClick={() => setOnAccount({ direction: 'OUTGOING' })}
                className="inline-flex items-center gap-1.5 h-10 px-4 rounded-md border border-light-outline-variant bg-light-surface-container-lowest font-label text-label-md"
              >
                <Plus className="w-4 h-4" /> Pay Vendor
              </button>
            </>
          )}
          {can('payments.write') && <ExcelImportButton entity="payments" onImported={load} />}
        </div>
      </div>

      {error && <div className="p-3 rounded-lg bg-light-error-container text-light-on-error-container text-body-sm">{error}</div>}
      {notice && (
        <div className="p-3 rounded-lg bg-success/10 border border-success/30 text-body-sm flex items-center justify-between">
          <span>{notice.text}</span>
          <button type="button" onClick={() => setNotice(null)} className="text-label-sm text-light-outline hover:text-light-on-surface">Dismiss</button>
        </div>
      )}

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="bg-light-surface-container-lowest border border-light-outline-variant rounded-xl p-4">
          <div className="text-label-sm font-label text-light-on-surface-variant">Open Receivables</div>
          <div className="font-title text-title-lg tabular-nums text-light-primary mt-1">{formatINR(totals.rec)}</div>
        </div>
        <div className="bg-light-surface-container-lowest border border-light-outline-variant rounded-xl p-4">
          <div className="text-label-sm font-label text-light-on-surface-variant">Open Payables</div>
          <div className="font-title text-title-lg tabular-nums text-warning mt-1">{formatINR(totals.pay)}</div>
        </div>
        <div className="bg-light-surface-container-lowest border border-light-outline-variant rounded-xl p-4">
          <div className="text-label-sm font-label text-light-on-surface-variant">Collected (Filtered)</div>
          <div className="font-title text-title-lg tabular-nums text-success mt-1">{formatINR(totals.col)}</div>
        </div>
        <div className="bg-light-surface-container-lowest border border-light-outline-variant rounded-xl p-4">
          <div className="text-label-sm font-label text-light-on-surface-variant">Paid Out (Filtered)</div>
          <div className="font-title text-title-lg tabular-nums mt-1">{formatINR(totals.out)}</div>
        </div>
      </div>

      {(totals.advIn > 0 || totals.advOut > 0) && (
        <div className="p-3 rounded-lg border border-light-outline-variant bg-light-surface-container-lowest text-body-sm flex flex-wrap items-center gap-x-6 gap-y-1">
          {totals.advIn > 0 && <span>Advances received, not yet adjusted: <strong className="tabular-nums">{formatINR(totals.advIn)}</strong></span>}
          {totals.advOut > 0 && <span>Advances paid to vendors, not yet adjusted: <strong className="tabular-nums">{formatINR(totals.advOut)}</strong></span>}
          <span className="text-light-on-surface-variant">Open <em>Payment History</em> and use <strong>Apply</strong> on an on-account entry to settle invoices / bills.</span>
        </div>
      )}

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex rounded-md bg-light-surface-container p-1 w-fit">
          {[
            { id: 'RECEIVABLES', label: `Receivables (${data.receivables.length})` },
            { id: 'PAYABLES', label: `Payables (${data.payables.length})` },
            { id: 'LEDGER', label: `Payment History (${data.payments.length})` },
          ].map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setTab(t.id)}
              className={`px-3.5 py-1.5 rounded-sm font-label text-label-md ${tab === t.id ? 'bg-light-surface-container-lowest shadow-sm' : 'text-light-on-surface-variant'}`}
            >
              {t.label}
            </button>
          ))}
        </div>

        {tab === 'LEDGER' && (
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative">
              <Search className="w-4 h-4 text-light-outline absolute left-2.5 top-1/2 -translate-y-1/2" />
              <input
                type="search"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                onKeyDown={(e) => e.key === 'Enter' && load()}
                placeholder="Party, ref, invoice/bill..."
                className="h-9 pl-8 pr-3 rounded-md border border-light-outline-variant bg-light-surface text-body-sm"
              />
            </div>
            <select
              value={modeFilter}
              onChange={(e) => setModeFilter(e.target.value)}
              className="h-9 px-2.5 rounded-md border border-light-outline-variant bg-light-surface text-body-sm"
            >
              <option value="ALL">All Modes</option>
              {PAYMENT_MODES.map((m) => <option key={m} value={m}>{m}</option>)}
            </select>
            <input type="date" value={fromDate} onChange={(e) => setFromDate(e.target.value)} className="h-9 px-2.5 rounded-md border border-light-outline-variant bg-light-surface text-body-sm" />
            <input type="date" value={toDate} onChange={(e) => setToDate(e.target.value)} className="h-9 px-2.5 rounded-md border border-light-outline-variant bg-light-surface text-body-sm" />
            <button type="button" onClick={load} className="h-9 px-3 rounded-md border border-light-outline-variant font-label text-label-sm">
              Apply
            </button>
          </div>
        )}
      </div>

      {modalDoc && (
        <form onSubmit={handleSavePayment} className="bg-light-surface-container-lowest border border-light-primary rounded-lg p-5 grid grid-cols-1 sm:grid-cols-5 gap-3 items-end">
          <div className="sm:col-span-5 font-title text-title-md">
            Record {modalDoc.direction === 'INCOMING' ? 'Receipt' : 'Payout'} · {modalDoc.docNumber} ({modalDoc.partyName})
          </div>
          <label className="flex flex-col gap-1">
            <span className="font-label text-label-md">Amount (₹)</span>
            <NumberInput
              step="0.01"
              min="0.01"
              max={modalDoc.balance > 0 ? modalDoc.balance : undefined}
              required
              value={amount}
              onChange={(e) => {
                const next = e.target.value;
                const bal = Number(modalDoc.balance || 0);
                if (bal > 0 && Number(next) > bal) setAmount(String(bal));
                else setAmount(next);
              }}
              className="h-9 px-3 rounded-md border border-light-outline-variant bg-light-surface tabular-nums"
            />
            {Number(modalDoc.balance) > 0 && (
              <span className="text-label-sm text-light-on-surface-variant">Max {formatINR(modalDoc.balance)} (open balance)</span>
            )}
          </label>
          <label className="flex flex-col gap-1">
            <span className="font-label text-label-md">Date</span>
            <input type="date" required value={payDate} onChange={(e) => setPayDate(e.target.value)} className="h-9 px-3 rounded-md border border-light-outline-variant bg-light-surface" />
          </label>
          <label className="flex flex-col gap-1">
            <span className="font-label text-label-md">Mode</span>
            <select value={mode} onChange={(e) => setMode(e.target.value)} className="h-9 px-3 rounded-md border border-light-outline-variant bg-light-surface">
              {PAYMENT_MODES.map((m) => <option key={m} value={m}>{m}</option>)}
            </select>
          </label>
          <label className="flex flex-col gap-1">
            <span className="font-label text-label-md">Reference / UTR</span>
            <input type="text" value={refNo} onChange={(e) => setRefNo(e.target.value)} className="h-9 px-3 rounded-md border border-light-outline-variant bg-light-surface font-mono text-mono-sm" />
          </label>
          <div className="flex gap-2">
            <button type="submit" className="h-9 px-4 rounded-md bg-light-primary text-light-on-primary font-label text-label-md">Save</button>
            <button type="button" onClick={() => setModalDoc(null)} className="h-9 px-3 rounded-md border border-light-outline-variant font-label text-label-md">Cancel</button>
          </div>
        </form>
      )}

      {tab === 'RECEIVABLES' && (
        <div className="bg-light-surface-container-lowest border border-light-outline-variant rounded-lg overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="bg-light-surface-container border-b border-light-outline-variant">
                  <th className="px-4 py-3 font-label text-label-md">Invoice #</th>
                  <th className="px-4 py-3 font-label text-label-md">Customer</th>
                  <th className="px-4 py-3 font-label text-label-md">Due Date</th>
                  <th className="px-4 py-3 font-label text-label-md text-right">Balance Due</th>
                  <th className="px-4 py-3 font-label text-label-md text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-light-outline-variant">
                {data.receivables.length === 0 ? (
                  <tr><td colSpan={5} className="px-4 py-8 text-center text-body-sm text-light-on-surface-variant">All finalized invoices are paid!</td></tr>
                ) : (
                  recCtrl.paginatedRows.map((r) => {
                    const overdue = r.due_date && String(r.due_date).slice(0, 10) < today;
                    return (
                      <tr key={r.id}>
                        <td className="px-4 py-3.5 font-mono text-mono-sm text-light-primary">{r.invoice_number}</td>
                        <td className="px-4 py-3.5">
                          <div className="font-medium">{r.party_name}</div>
                          {r.party_email && <div className="text-label-sm text-light-outline">{r.party_email}</div>}
                        </td>
                        <td className="px-4 py-3.5 text-body-sm">
                          <span>{formatDate(r.due_date)}</span>
                          {overdue && <span className="ml-2"><Badge variant="error">Overdue</Badge></span>}
                        </td>
                        <td className="px-4 py-3.5 text-right tabular-nums font-medium">{formatINR(r.balance_due)}</td>
                        <td className="px-4 py-3.5 text-right whitespace-nowrap">
                          <div className="inline-flex items-center gap-2">
                            {company?.whatsapp_enabled !== 0 && (
                              <button
                                type="button"
                                onClick={() => handleWhatsAppReminder(r)}
                                className="inline-flex items-center gap-1 h-8 px-2.5 rounded-md border border-emerald-300 bg-emerald-50 text-emerald-800 hover:bg-emerald-100 font-label text-label-sm"
                                title="Send WhatsApp payment reminder"
                              >
                                <MessageCircle className="w-3.5 h-3.5" /> WhatsApp
                              </button>
                            )}
                            <button
                              type="button"
                              disabled={remindingId === r.id}
                              onClick={() => handleSendReminder(r)}
                              className="inline-flex items-center gap-1 h-8 px-3 rounded-md border border-light-outline-variant bg-light-surface hover:bg-light-surface-container font-label text-label-sm disabled:opacity-50"
                            >
                              <Mail className="w-3.5 h-3.5 text-light-primary" />
                              {remindingId === r.id ? 'Sending...' : 'Remind'}
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                setModalDoc({ direction: 'INCOMING', partyId: r.party_id, partyName: r.party_name, docId: r.id, docNumber: r.invoice_number });
                                setAmount(String(r.balance_due));
                              }}
                              className="inline-flex items-center gap-1 h-8 px-3 rounded-md bg-light-primary-container text-light-primary font-label text-label-sm"
                            >
                              <Plus className="w-3.5 h-3.5" /> Record Receipt
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
          <PaginationBar control={recCtrl} itemLabel="receivables" />
        </div>
      )}

      {tab === 'PAYABLES' && (
        <div className="bg-light-surface-container-lowest border border-light-outline-variant rounded-lg overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="bg-light-surface-container border-b border-light-outline-variant">
                  <th className="px-4 py-3 font-label text-label-md">Bill #</th>
                  <th className="px-4 py-3 font-label text-label-md">Vendor</th>
                  <th className="px-4 py-3 font-label text-label-md">Due Date</th>
                  <th className="px-4 py-3 font-label text-label-md text-right">Balance Due</th>
                  <th className="px-4 py-3 font-label text-label-md text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-light-outline-variant">
                {data.payables.length === 0 ? (
                  <tr><td colSpan={5} className="px-4 py-8 text-center text-body-sm text-light-on-surface-variant">All approved purchase bills are paid!</td></tr>
                ) : (
                  payCtrl.paginatedRows.map((p) => (
                    <tr key={p.id}>
                      <td className="px-4 py-3.5 font-mono text-mono-sm">{p.bill_number}</td>
                      <td className="px-4 py-3.5 font-medium">{p.party_name}</td>
                      <td className="px-4 py-3.5 text-body-sm">{formatDate(p.due_date)}</td>
                      <td className="px-4 py-3.5 text-right tabular-nums font-medium">{formatINR(p.balance_due)}</td>
                      <td className="px-4 py-3.5 text-right">
                        <button
                          type="button"
                          onClick={() => {
                            setModalDoc({ direction: 'OUTGOING', partyId: p.party_id, partyName: p.party_name, docId: p.id, docNumber: p.bill_number });
                            setAmount(String(p.balance_due));
                          }}
                          className="inline-flex items-center gap-1 h-8 px-3 rounded-md bg-light-primary-container text-light-primary font-label text-label-sm"
                        >
                          <Plus className="w-3.5 h-3.5" /> Record Payout
                        </button>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
          <PaginationBar control={payCtrl} itemLabel="payables" />
        </div>
      )}

      {tab === 'LEDGER' && (
        <div className="flex flex-col gap-3">
          <BulkActionBar
            control={ledgerCtrl}
            entityLabel="payments"
            canDelete={canDelete}
            deleteOne={(id) => apiRequest(`/payments/${id}`, { method: 'DELETE' })}
            onResult={({ deleted, failed }) => {
              if (failed.length) setError(`Reversed ${deleted.length}; ${failed.length} failed: ${failed[0].error}`);
              else if (deleted.length) setNotice({ type: 'info', text: `Reversed and deleted ${deleted.length} payment entry(ies).` });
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
                          checked={ledgerCtrl.allPageSelected}
                          onChange={ledgerCtrl.togglePageAll}
                          className="rounded border-light-outline-variant"
                        />
                      </th>
                    )}
                    <th className="px-4 py-3 font-label text-label-md">Date</th>
                    <th className="px-4 py-3 font-label text-label-md">Party</th>
                    <th className="px-4 py-3 font-label text-label-md">Linked Invoice / Bill</th>
                    <th className="px-4 py-3 font-label text-label-md">Direction</th>
                    <th className="px-4 py-3 font-label text-label-md">Mode & Ref</th>
                    <th className="px-4 py-3 font-label text-label-md text-right">Amount</th>
                    <th className="px-4 py-3 font-label text-label-md text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-light-outline-variant">
                  {data.payments.length === 0 ? (
                    <tr><td colSpan={canDelete ? 8 : 7} className="px-4 py-8 text-center text-body-sm text-light-on-surface-variant">No payment entries match your filter.</td></tr>
                  ) : (
                    ledgerCtrl.paginatedRows.map((pay) => (
                      <tr key={pay.id}>
                        {canDelete && (
                          <td className="pl-4 pr-2 py-3">
                            <input
                              type="checkbox"
                              aria-label={`Select payment #${pay.id}`}
                              checked={ledgerCtrl.isSelected(pay.id)}
                              onChange={() => ledgerCtrl.toggleOne(pay.id)}
                              className="rounded border-light-outline-variant"
                            />
                          </td>
                        )}
                      <td className="px-4 py-3 text-body-sm tabular-nums">{formatDate(pay.payment_date)}</td>
                      <td className="px-4 py-3 font-medium">{pay.party_name}</td>
                      <td className="px-4 py-3 font-mono text-mono-sm text-light-primary">
                        {pay.invoice_number || pay.bill_number || (pay.on_account ? (
                          <div className="flex flex-col gap-0.5 font-sans">
                            {(pay.allocations || []).map((a) => (
                              <span key={a.id} className="font-mono text-mono-sm">{a.invoice_number || a.bill_number} <span className="text-light-on-surface-variant">{formatINR(a.amount)}</span></span>
                            ))}
                            {Number(pay.unallocated_amount) > 0 ? (
                              <span className="text-label-sm"><Badge variant="info">Advance {formatINR(pay.unallocated_amount)}</Badge></span>
                            ) : null}
                          </div>
                        ) : '—')}
                      </td>
                      <td className="px-4 py-3">
                        <Badge variant={pay.direction === 'INCOMING' ? 'success' : 'warning'}>
                          {pay.direction === 'INCOMING' ? 'Received' : 'Paid Out'}
                        </Badge>
                      </td>
                      <td className="px-4 py-3 text-body-sm">
                        {pay.payment_mode} {pay.reference_no ? `· ${pay.reference_no}` : ''}
                      </td>
                      <td className="px-4 py-3 text-right tabular-nums font-medium">{formatINR(pay.amount)}</td>
                      <td className="px-4 py-3 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-1.5">
                          {pay.on_account && Number(pay.unallocated_amount) > 0 && can('payments.write') && (
                            <button
                              type="button"
                              onClick={() => setOnAccount({ payment: pay })}
                              title="Adjust this advance against invoices / bills"
                              className="h-7 px-2.5 rounded border border-light-primary text-light-primary font-label text-label-sm hover:bg-light-primary-container"
                            >
                              Apply
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => setReceiptPay(pay)}
                            title="View / Print Receipt"
                            className="p-1.5 rounded border border-light-outline-variant hover:bg-light-surface-container"
                          >
                            <Printer className="w-3.5 h-3.5" />
                          </button>
                          {can('records.delete') && (
                            <button
                              type="button"
                              onClick={() => handleDeletePayment(pay)}
                              title="Reverse & Delete Payment"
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
          <PaginationBar control={ledgerCtrl} itemLabel="payments" />
        </div>
        </div>
      )}

      <OnAccountPaymentModal
        open={Boolean(onAccount)}
        direction={onAccount?.direction}
        payment={onAccount?.payment || null}
        onClose={() => setOnAccount(null)}
        onDone={(text) => {
          setOnAccount(null);
          setNotice({ type: 'success', text });
          load();
          window.dispatchEvent(new Event('techx:notifications-refresh'));
        }}
      />

      {/* Printable Payment Voucher / Receipt Modal */}
      {receiptPay && (
        <div className="fixed inset-0 z-50 bg-black/45 flex items-center justify-center p-4 no-print-backdrop">
          <div className="print-voucher-root w-full max-w-md bg-light-surface-container-lowest border border-light-outline-variant rounded-xl p-6 flex flex-col gap-4 shadow-xl">
            <div className="flex items-start justify-between border-b border-light-outline-variant pb-3 no-print">
              <div>
                <h2 className="font-title text-title-lg">
                  {receiptPay.direction === 'INCOMING' ? 'Payment Receipt Voucher' : 'Vendor Payout Voucher'}
                </h2>
                <div className="font-mono text-mono-sm text-light-outline">Voucher #PAY-{receiptPay.id}</div>
              </div>
              <button type="button" onClick={() => setReceiptPay(null)} className="p-1 rounded hover:bg-light-surface-container">
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="flex flex-col gap-2 text-body-sm">
              <div className="flex justify-between"><span className="text-light-outline">Date</span><strong>{formatDate(receiptPay.payment_date)}</strong></div>
              <div className="flex justify-between"><span className="text-light-outline">Party</span><strong>{receiptPay.party_name}</strong></div>
              <div className="flex justify-between"><span className="text-light-outline">Against Document</span><strong className="font-mono">{receiptPay.invoice_number || receiptPay.bill_number || 'Advance / On Account'}</strong></div>
              <div className="flex justify-between"><span className="text-light-outline">Payment Mode</span><strong>{receiptPay.payment_mode}</strong></div>
              {receiptPay.reference_no && <div className="flex justify-between"><span className="text-light-outline">Reference / UTR</span><strong className="font-mono">{receiptPay.reference_no}</strong></div>}
              <div className="flex justify-between border-t border-light-outline-variant pt-3 mt-2 font-title text-title-md">
                <span>Amount</span>
                <span className="tabular-nums text-light-primary">{formatINR(receiptPay.amount)}</span>
              </div>
            </div>

            <div className="flex justify-end gap-2 pt-2 no-print">
              <button type="button" onClick={() => setReceiptPay(null)} className="h-9 px-4 rounded-md border border-light-outline-variant font-label text-label-md">Close</button>
              <button type="button" onClick={() => window.print()} className="h-9 px-4 rounded-md bg-light-primary text-light-on-primary font-label text-label-md inline-flex items-center gap-1.5">
                <Printer className="w-4 h-4" /> Print Voucher
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Missing Contact Modal for Reminders */}
      {contactModal && (
        <div className="fixed inset-0 z-50 bg-black/45 flex items-center justify-center p-4">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              const val = contactModal.value.trim();
              if (!val) return;
              const { channel, rec } = contactModal;
              setContactModal(null);
              if (channel === 'EMAIL') submitEmailReminder(rec, val);
              else launchWhatsAppReminder(rec, val);
            }}
            className="w-full max-w-md bg-light-surface-container-lowest border border-light-outline-variant rounded-xl p-6 flex flex-col gap-4 shadow-xl"
          >
            <div className="flex items-start justify-between">
              <div>
                <h2 className="font-title text-title-lg">
                  {contactModal.channel === 'EMAIL' ? 'Enter Customer Email' : 'Enter WhatsApp Number'}
                </h2>
                <p className="text-body-sm text-light-on-surface-variant">
                  No {contactModal.channel === 'EMAIL' ? 'email' : 'phone number'} is saved on {contactModal.rec.party_name} for {contactModal.rec.invoice_number}.
                </p>
              </div>
              <button type="button" onClick={() => setContactModal(null)} className="p-1 rounded hover:bg-light-surface-container">
                <X className="w-4 h-4" />
              </button>
            </div>
            <input
              type={contactModal.channel === 'EMAIL' ? 'email' : 'tel'}
              required
              autoFocus
              value={contactModal.value}
              onChange={(e) => setContactModal({ ...contactModal, value: e.target.value })}
              placeholder={contactModal.channel === 'EMAIL' ? 'accounts@customer.in' : '9876543210'}
              className="h-10 px-3 rounded-md border border-light-outline-variant bg-light-surface text-body-sm"
            />
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setContactModal(null)} className="h-9 px-4 rounded-md border border-light-outline-variant font-label text-label-md">Cancel</button>
              <button type="submit" className="h-9 px-4 rounded-md bg-light-primary text-light-on-primary font-label text-label-md">
                {contactModal.channel === 'EMAIL' ? 'Send Reminder' : 'Open WhatsApp'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}

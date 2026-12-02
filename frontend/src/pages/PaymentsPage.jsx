import React, { useEffect, useState } from 'react';
import { Plus } from 'lucide-react';
import { apiRequest } from '../api/client.js';
import { Badge } from '../components/ui/Badge.jsx';
import { ExcelImportButton } from '../components/common/ExcelImportButton.jsx';
import { useAuth } from '../context/AuthContext.jsx';
import { formatDate, formatINR } from '../utils/format.js';

export function PaymentsPage() {
  const { can } = useAuth();
  const [data, setData] = useState({ payments: [], receivables: [], payables: [] });
  const [tab, setTab] = useState('RECEIVABLES'); // RECEIVABLES | PAYABLES | LEDGER
  const [modalDoc, setModalDoc] = useState(null); // { direction, partyId, partyName, docId, docNumber, balance }
  const [amount, setAmount] = useState('');
  const [mode, setMode] = useState('UPI');
  const [refNo, setRefNo] = useState('');

  const load = () => {
    apiRequest('/payments').then(setData).catch(() => {});
  };

  useEffect(() => {
    load();
  }, []);

  const handleSavePayment = async (e) => {
    e.preventDefault();
    await apiRequest('/payments', {
      method: 'POST',
      body: {
        direction: modalDoc.direction,
        partyId: modalDoc.partyId,
        salesInvoiceId: modalDoc.direction === 'INCOMING' ? modalDoc.docId : null,
        purchaseBillId: modalDoc.direction === 'OUTGOING' ? modalDoc.docId : null,
        amount: Number(amount),
        paymentMode: mode,
        referenceNo: refNo,
      },
    });
    setModalDoc(null);
    load();
  };

  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="font-headline text-headline-lg">Payments, Receipts & Outstanding</h1>
          <p className="text-body-md text-light-on-surface-variant">Track customer receipts, vendor payouts, and overdue balances.</p>
        </div>
        {can('payments.write') && <ExcelImportButton entity="payments" onImported={load} />}
      </div>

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

      {modalDoc && (
        <form onSubmit={handleSavePayment} className="bg-light-surface-container-lowest border border-light-primary rounded-lg p-5 grid grid-cols-1 sm:grid-cols-4 gap-3 items-end">
          <div className="sm:col-span-4 font-title text-title-md">
            Record {modalDoc.direction === 'INCOMING' ? 'Receipt' : 'Payout'} · {modalDoc.docNumber} ({modalDoc.partyName})
          </div>
          <label className="flex flex-col gap-1">
            <span className="font-label text-label-md">Amount (₹)</span>
            <input type="number" step="0.01" required value={amount} onChange={(e) => setAmount(e.target.value)} className="h-9 px-3 rounded-md border border-light-outline-variant bg-light-surface tabular-nums" />
          </label>
          <label className="flex flex-col gap-1">
            <span className="font-label text-label-md">Mode</span>
            <select value={mode} onChange={(e) => setMode(e.target.value)} className="h-9 px-3 rounded-md border border-light-outline-variant bg-light-surface">
              <option value="UPI">UPI</option>
              <option value="NEFT_RTGS">NEFT / RTGS</option>
              <option value="BANK_TRANSFER">Bank Transfer</option>
              <option value="CASH">Cash</option>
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
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="bg-light-surface-container border-b border-light-outline-variant">
                <th className="px-4 py-3 font-label text-label-md">Invoice #</th>
                <th className="px-4 py-3 font-label text-label-md">Customer</th>
                <th className="px-4 py-3 font-label text-label-md">Due Date</th>
                <th className="px-4 py-3 font-label text-label-md text-right">Balance Due</th>
                <th className="px-4 py-3 font-label text-label-md text-right">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-light-outline-variant">
              {data.receivables.map((r) => (
                <tr key={r.id}>
                  <td className="px-4 py-3.5 font-mono text-mono-sm text-light-primary">{r.invoice_number}</td>
                  <td className="px-4 py-3.5 font-medium">{r.party_name}</td>
                  <td className="px-4 py-3.5 text-body-sm">{formatDate(r.due_date)}</td>
                  <td className="px-4 py-3.5 text-right tabular-nums font-medium">{formatINR(r.balance_due)}</td>
                  <td className="px-4 py-3.5 text-right">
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
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {tab === 'PAYABLES' && (
        <div className="bg-light-surface-container-lowest border border-light-outline-variant rounded-lg overflow-hidden">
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
              {data.payables.map((p) => (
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
              ))}
            </tbody>
          </table>
        </div>
      )}

      {tab === 'LEDGER' && (
        <div className="bg-light-surface-container-lowest border border-light-outline-variant rounded-lg overflow-hidden">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="bg-light-surface-container border-b border-light-outline-variant">
                <th className="px-4 py-3 font-label text-label-md">Date</th>
                <th className="px-4 py-3 font-label text-label-md">Party</th>
                <th className="px-4 py-3 font-label text-label-md">Direction</th>
                <th className="px-4 py-3 font-label text-label-md">Mode & Ref</th>
                <th className="px-4 py-3 font-label text-label-md text-right">Amount</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-light-outline-variant">
              {data.payments.map((pay) => (
                <tr key={pay.id}>
                  <td className="px-4 py-3 text-body-sm tabular-nums">{formatDate(pay.payment_date)}</td>
                  <td className="px-4 py-3 font-medium">{pay.party_name}</td>
                  <td className="px-4 py-3">
                    <Badge variant={pay.direction === 'INCOMING' ? 'success' : 'warning'}>
                      {pay.direction === 'INCOMING' ? 'Received' : 'Paid Out'}
                    </Badge>
                  </td>
                  <td className="px-4 py-3 text-body-sm">
                    {pay.payment_mode} {pay.reference_no ? `· ${pay.reference_no}` : ''}
                  </td>
                  <td className="px-4 py-3 text-right tabular-nums font-medium">{formatINR(pay.amount)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

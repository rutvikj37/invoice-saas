import React, { useEffect, useMemo, useState } from 'react';
import { apiRequest } from '../../api/client.js';
import { Modal } from '../common/Modal.jsx';
import { formatDate, formatINR } from '../../utils/format.js';
import { NumberInput } from '../common/NumberInput.jsx';

const PAYMENT_MODES = ['UPI', 'NEFT_RTGS', 'BANK_TRANSFER', 'CASH', 'CARD', 'CHEQUE'];
const inputCls = 'h-9 px-3 rounded-md border border-light-outline-variant bg-light-surface text-body-sm w-full';
const r2 = (n) => Math.round((Number(n) || 0) * 100) / 100;
const DOC_LABEL = { DEBIT_NOTE: 'Debit note', PURCHASE_BILL: 'Bill', SALES_RECEIPT: 'Receipt', BILL_OF_SUPPLY: 'Bill of supply' };

/**
 * Record a receipt / payout "on account" (advance, or one lump sum for many
 * invoices) and choose which open documents it pays.
 *
 * mode = 'new'      → records a new payment (party picker, amount, date, mode)
 * mode = 'allocate' → applies the unallocated part of an existing payment
 */
export function OnAccountPaymentModal({ open, onClose, onDone, direction = 'INCOMING', payment = null }) {
  const allocateOnly = Boolean(payment);
  const incoming = (payment?.direction || direction) === 'INCOMING';
  const [parties, setParties] = useState([]);
  const [partyId, setPartyId] = useState('');
  const [amount, setAmount] = useState('');
  const [payDate, setPayDate] = useState(new Date().toISOString().slice(0, 10));
  const [mode, setMode] = useState('UPI');
  const [refNo, setRefNo] = useState('');
  const [notes, setNotes] = useState('');
  const [advGst, setAdvGst] = useState('');
  const [docs, setDocs] = useState([]);
  const [alloc, setAlloc] = useState({}); // docId -> amount string
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!open) return;
    setError('');
    setAlloc({});
    setDocs([]);
    if (allocateOnly) {
      setPartyId(String(payment.party_id));
      setAmount(String(payment.unallocated_amount));
    } else {
      setPartyId('');
      setAmount('');
      setRefNo('');
      setNotes('');
      setAdvGst('');
      apiRequest(`/parties?type=${incoming ? 'CUSTOMER' : 'VENDOR'}`)
        .then((d) => setParties(d.parties || d || []))
        .catch((e) => setError(e.message));
    }
  }, [open, payment, incoming, allocateOnly]);

  useEffect(() => {
    if (!open || !partyId) return;
    apiRequest(`/payments/open-items?partyId=${partyId}&direction=${incoming ? 'INCOMING' : 'OUTGOING'}`)
      .then((d) => setDocs(d.documents || []))
      .catch((e) => setError(e.message));
  }, [open, partyId, incoming]);

  const total = r2(amount);
  const allocated = useMemo(() => r2(Object.values(alloc).reduce((s, v) => s + r2(v), 0)), [alloc]);
  const left = r2(total - allocated);

  const autoFill = () => {
    let rest = total;
    const next = {};
    for (const d of docs) {
      if (rest <= 0.009) break;
      const amt = r2(Math.min(rest, Number(d.balance_due)));
      next[d.id] = String(amt);
      rest = r2(rest - amt);
    }
    setAlloc(next);
  };

  const setOne = (d, v) => {
    const capped = Number(v) > Number(d.balance_due) ? String(d.balance_due) : v;
    setAlloc({ ...alloc, [d.id]: capped });
  };

  const save = async () => {
    setError('');
    if (!partyId) return setError(`Choose the ${incoming ? 'customer' : 'vendor'}.`);
    if (!(total > 0)) return setError('Enter the amount.');
    if (left < -0.009) return setError(`You have allocated ${formatINR(allocated)}, more than ${formatINR(total)}.`);
    const allocations = Object.entries(alloc)
      .map(([docId, v]) => ({ docId: Number(docId), amount: r2(v) }))
      .filter((a) => a.amount > 0);
    setBusy(true);
    try {
      if (allocateOnly) {
        if (!allocations.length) throw new Error('Enter an amount against at least one document.');
        await apiRequest(`/payments/${payment.id}/allocate`, { method: 'POST', body: { allocations } });
        onDone?.(`Applied ${formatINR(allocated)} to ${allocations.length} document(s).`);
      } else {
        const res = await apiRequest('/payments', {
          method: 'POST',
          body: { direction: incoming ? 'INCOMING' : 'OUTGOING', partyId: Number(partyId), amount: total, paymentDate: payDate, paymentMode: mode, referenceNo: refNo, notes, allocations, advanceGstRate: incoming && advGst ? Number(advGst) : null },
        });
        const kept = Number(res.unallocated || 0);
        onDone?.(
          `${incoming ? 'Received' : 'Paid'} ${formatINR(total)}` +
            (res.allocations?.length ? ` — settled ${res.allocations.map((a) => a.number).join(', ')}` : '') +
            (kept > 0 ? ` — ${formatINR(kept)} kept as advance.` : '.')
        );
      }
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  };

  const who = incoming ? 'customer' : 'vendor';
  const title = allocateOnly
    ? `Apply advance · ${payment.party_name}`
    : incoming
      ? 'Receive payment (advance / lump sum)'
      : 'Pay vendor (advance / lump sum)';

  return (
    <Modal
      open={open}
      title={title}
      onClose={onClose}
      width="max-w-3xl"
      footer={
        <>
          <button type="button" onClick={onClose} className="h-9 px-4 rounded-md border border-light-outline-variant text-label-md">Cancel</button>
          <button type="button" disabled={busy} onClick={save} className="h-9 px-4 rounded-md bg-light-primary text-light-on-primary text-label-md disabled:opacity-50">
            {busy ? 'Saving…' : allocateOnly ? 'Apply' : 'Save'}
          </button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        {error && <div className="p-2.5 rounded-md bg-light-error-container text-light-on-error-container text-body-sm">{error}</div>}

        {!allocateOnly && (
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <label className="flex flex-col gap-1 sm:col-span-3">
              <span className="font-label text-label-md capitalize">{who} *</span>
              <select value={partyId} onChange={(e) => { setPartyId(e.target.value); setAlloc({}); }} className={inputCls}>
                <option value="">Select {who}…</option>
                {parties.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                    {incoming && Number(p.receivable_balance) > 0 ? ` — due ${formatINR(p.receivable_balance)}` : ''}
                    {!incoming && Number(p.payable_balance) > 0 ? ` — due ${formatINR(p.payable_balance)}` : ''}
                  </option>
                ))}
              </select>
            </label>
            <label className="flex flex-col gap-1">
              <span className="font-label text-label-md">Amount (₹) *</span>
              <NumberInput step="0.01" min="0.01" value={amount} onChange={(e) => setAmount(e.target.value)} className={`${inputCls} tabular-nums`} />
            </label>
            <label className="flex flex-col gap-1">
              <span className="font-label text-label-md">Date</span>
              <input type="date" value={payDate} onChange={(e) => setPayDate(e.target.value)} className={inputCls} />
            </label>
            <label className="flex flex-col gap-1">
              <span className="font-label text-label-md">Mode</span>
              <select value={mode} onChange={(e) => setMode(e.target.value)} className={inputCls}>
                {PAYMENT_MODES.map((m) => <option key={m} value={m}>{m}</option>)}
              </select>
            </label>
            <label className="flex flex-col gap-1">
              <span className="font-label text-label-md">Reference / UTR</span>
              <input value={refNo} onChange={(e) => setRefNo(e.target.value)} className={`${inputCls} font-mono`} />
            </label>
            <label className="flex flex-col gap-1 sm:col-span-2">
              <span className="font-label text-label-md">Notes</span>
              <input value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="e.g. Advance for March order" className={inputCls} />
            </label>
            {incoming && !payment && (
              <label className="flex flex-col gap-1 sm:col-span-2">
                <span className="font-label text-label-md">Advance for services? GST rate</span>
                <select value={advGst} onChange={(e) => setAdvGst(e.target.value)} className={inputCls}>
                  <option value="">No — goods, or not an advance (no GST now)</option>
                  {[5, 12, 18, 28].map((r) => <option key={r} value={r}>{r}% — GST is due on this advance now (GSTR-1 Table 11A)</option>)}
                </select>
              </label>
            )}
          </div>
        )}

        {allocateOnly && (
          <p className="text-body-sm text-light-on-surface-variant">
            {formatINR(payment.unallocated_amount)} of the {formatINR(payment.amount)} {incoming ? 'received' : 'paid'} on {formatDate(payment.payment_date)} is not yet adjusted.
          </p>
        )}

        {partyId && (
          <div className="flex flex-col gap-2">
            <div className="flex items-center justify-between gap-2">
              <span className="font-label text-label-md">Adjust against open {incoming ? 'invoices / debit notes' : 'bills'}</span>
              {docs.length > 0 && (
                <button type="button" onClick={autoFill} disabled={!(total > 0)} className="h-8 px-3 rounded-md border border-light-outline-variant text-label-sm disabled:opacity-50">
                  Auto — oldest first
                </button>
              )}
            </div>
            <div className="border border-light-outline-variant rounded-lg overflow-x-auto">
              <table className="w-full text-body-sm min-w-[520px]">
                <thead className="bg-light-surface-container text-left text-label-md">
                  <tr>
                    <th className="px-3 py-2">Document</th>
                    <th className="px-3 py-2">Date</th>
                    <th className="px-3 py-2">Due</th>
                    <th className="px-3 py-2 text-right">Balance</th>
                    <th className="px-3 py-2 text-right w-36">Adjust (₹)</th>
                  </tr>
                </thead>
                <tbody>
                  {docs.map((d) => (
                    <tr key={d.id} className="border-t border-light-outline-variant">
                      <td className="px-3 py-2 font-mono text-mono-sm">
                        {d.number}
                        {DOC_LABEL[d.doc_type] && d.doc_type !== 'PURCHASE_BILL' && <span className="ml-1.5 text-label-sm text-light-outline font-sans">{DOC_LABEL[d.doc_type]}</span>}
                      </td>
                      <td className="px-3 py-2">{formatDate(d.doc_date)}</td>
                      <td className="px-3 py-2">{formatDate(d.due_date)}</td>
                      <td className="px-3 py-2 text-right tabular-nums">{formatINR(d.balance_due)}</td>
                      <td className="px-3 py-1.5 text-right">
                        <NumberInput
                          step="0.01"
                          min="0"
                          aria-label={`Adjust against ${d.number}`}
                          value={alloc[d.id] ?? ''}
                          onChange={(e) => setOne(d, e.target.value)}
                          className="h-8 w-32 px-2 rounded-md border border-light-outline-variant bg-light-surface text-right tabular-nums"
                        />
                      </td>
                    </tr>
                  ))}
                  {!docs.length && (
                    <tr><td colSpan={5} className="px-3 py-5 text-center text-light-on-surface-variant">Nothing is due from this {who}. The full amount will be kept as an advance.</td></tr>
                  )}
                </tbody>
              </table>
            </div>
            <div className="flex flex-wrap justify-end gap-x-6 gap-y-1 text-body-sm tabular-nums">
              <span>Adjusted: <strong>{formatINR(allocated)}</strong></span>
              <span className={left < -0.009 ? 'text-light-error' : ''}>
                {allocateOnly ? 'Still unadjusted' : 'Kept as advance'}: <strong>{formatINR(Math.max(0, left))}</strong>
                {left < -0.009 && ' (over-allocated)'}
              </span>
            </div>
          </div>
        )}
      </div>
    </Modal>
  );
}

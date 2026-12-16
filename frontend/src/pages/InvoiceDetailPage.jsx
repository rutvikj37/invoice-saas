import React, { useEffect, useState } from 'react';
import { confirmAction, toast, loadError } from '../components/ui/feedback.jsx';
import { Link, useNavigate, useParams } from 'react-router-dom';
import {
  ArrowLeft, ArrowRightLeft, Ban, CheckCircle2, Copy, Download, ExternalLink, FileJson, IndianRupee, Lock, Mail, MessageCircle, Pencil, PenLine, Printer, Send, Trash2, Undo2 } from 'lucide-react';
import { apiRequest, openBlob } from '../api/client.js';
import { useAuth } from '../context/AuthContext.jsx';
import { Badge, statusVariant } from '../components/ui/Badge.jsx';
import { TaxInvoiceSheet } from '../components/invoice/TaxInvoiceSheet.jsx';
import { FitToWidth } from '../components/invoice/FitToWidth.jsx';
import { AttachmentsPanel } from '../components/common/AttachmentsPanel.jsx';
import { formatDate, formatMoney } from '../utils/format.js';
import { buildWhatsAppMessage, buildWhatsAppUrl } from '../utils/whatsapp.js';
import { DOC_TYPES, PAYMENT_MODES, allowedDocType, docListPath, docTitle, isNonGstCompany } from '../utils/docTypes.js';
import { TEMPLATE_META, TEMPLATE_PRESETS, resolvePdfSettings } from '../utils/pdfSettings.js';
import { printDocument } from '../utils/print.js';
import { NumberInput } from '../components/common/NumberInput.jsx';

const btn = 'inline-flex items-center gap-1.5 h-9 px-3 rounded-md border border-light-outline-variant bg-light-surface-container-lowest hover:bg-light-surface-container text-label-md';

export function InvoiceDetailPage() {
  const { id } = useParams();
  const navigate = useNavigate();
  const { company, can } = useAuth();
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [payAmount, setPayAmount] = useState('');
  const [payMode, setPayMode] = useState('UPI');
  const [payRef, setPayRef] = useState('');
  const [showPayForm, setShowPayForm] = useState(false);
  const [showEmailForm, setShowEmailForm] = useState(false);
  const [emailTo, setEmailTo] = useState('');
  const [emailMsg, setEmailMsg] = useState('');
  const [attachPdf, setAttachPdf] = useState(company?.email_attach_pdf !== 0);
  const [sendingEmail, setSendingEmail] = useState(false);
  const [feedback, setFeedback] = useState('');
  const [showWaForm, setShowWaForm] = useState(false);
  const [waMode, setWaMode] = useState('INVOICE');
  const [waPhone, setWaPhone] = useState('');
  const [waMessage, setWaMessage] = useState('');
  const [copied, setCopied] = useState(false);
  const [busy, setBusy] = useState(false);

  const load = () => {
    setLoading(true);
    apiRequest(`/sales/${id}`)
      .then((res) => {
        setData(res);
        setPayAmount(String(res.invoice.balance_due || ''));
        setEmailTo(res.invoice.party_email || '');
        setWaPhone(res.invoice.party_phone || '');
        const defaultMode = res.invoice.payment_status === 'OVERDUE' ? 'REMINDER' : 'INVOICE';
        setWaMode(defaultMode);
        setWaMessage(
          buildWhatsAppMessage({
            template: defaultMode === 'REMINDER' ? company?.whatsapp_reminder_template : company?.whatsapp_invoice_template,
            mode: defaultMode,
            invoice: res.invoice,
            company: company || {},
            shareUrl: `${window.location.origin}/preview/${res.invoice.public_token}`,
          })
        );
      })
      .catch(loadError)
      .finally(() => setLoading(false));
  };

  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id]);

  const run = async (fn, okMsg) => {
    setBusy(true);
    setFeedback('');
    try {
      const r = await fn();
      if (okMsg) setFeedback(typeof okMsg === 'function' ? okMsg(r) : okMsg);
      return r;
    } catch (err) {
      setFeedback(err.message);
      return null;
    } finally {
      setBusy(false);
    }
  };

  const handleFinalize = () =>
    run(() => apiRequest(`/sales/${id}/finalize`, { method: 'POST' }), (r) => (r?.approval?.pending ? `Sent for approval. ${r.approval.reason}` : 'Document finalized.')).then(load);
  const handleApprove = () => run(() => apiRequest(`/sales/${id}/approve`, { method: 'POST' }), 'Approved and finalized.').then(load);
  const handleReject = async () => {
    const note = window.prompt('Why is it not approved? The sender sees this note.');
    if (!note || !note.trim()) return;
    await run(() => apiRequest(`/sales/${id}/reject`, { method: 'POST', body: { note: note.trim() } }), 'Rejected. The sender has been notified.');
    load();
  };
  const pendingApproval = data?.invoice?.status === 'DRAFT' && data?.invoice?.approval_status === 'PENDING';

  const handleConvert = async (targetDocType = 'TAX_INVOICE') => {
    const r = await run(() => apiRequest(`/sales/${id}/convert-to-invoice`, { method: 'POST', body: { targetDocType } }));
    if (r?.invoiceId) navigate(`/sales/${r.invoiceId}`);
  };

  const handleCancel = async () => {
    if (!await confirmAction('Cancel this document? Stock from a finalized invoice is returned to inventory. This cannot be undone.')) return;
    await run(() => apiRequest(`/sales/${id}/cancel`, { method: 'POST' }), 'Document cancelled.');
    load();
  };

  const handleDelete = async () => {
    if (!await confirmAction('Permanently delete this draft? This cannot be undone.')) return;
    const r = await run(() => apiRequest(`/sales/${id}`, { method: 'DELETE' }));
    if (r) navigate(docListPath(data.invoice.doc_type));
  };

  const handleRecordPayment = async (e) => {
    e.preventDefault();
    const bal = Number(data?.invoice?.balance_due || 0);
    const amt = Number(payAmount);
    if (!(amt > 0)) {
      setFeedback('Enter a valid payment amount.');
      return;
    }
    if (bal > 0 && amt - bal > 0.009) {
      setFeedback(`Amount cannot exceed the open balance.`);
      return;
    }
    await run(
      () => apiRequest('/payments', {
        method: 'POST',
        body: { direction: 'INCOMING', partyId: data.invoice.party_id, salesInvoiceId: data.invoice.id, amount: amt, paymentMode: payMode, referenceNo: payRef },
      }),
      'Payment recorded.'
    );
    setShowPayForm(false);
    load();
  };

  const handleApplyAdvance = async () => {
    const r = await run(
      () => apiRequest('/payments/apply-advance', { method: 'POST', body: { invoiceId: data.invoice.id } }),
      (res) => `Adjusted ${formatMoney(res.applied)} from the customer's advance.`
    );
    if (r) load();
  };

  const handleUndoAllocation = async (p) => {
    if (!await confirmAction(`Undo the ${formatMoney(p.amount)} advance adjustment? The invoice becomes due again and the money goes back to the customer's advance.`)) return;
    const r = await run(() => apiRequest(`/payments/allocations/${p.allocation_id}`, { method: 'DELETE' }), 'Advance adjustment removed.');
    if (r) load();
  };

  const handleSendEmail = async (e) => {
    e.preventDefault();
    setSendingEmail(true);
    setFeedback('');
    try {
      const res = await apiRequest(`/sales/${id}/send-email`, { method: 'POST', body: { to: emailTo, message: emailMsg, attachPdf } });
      setFeedback(`Emailed to ${res.sentTo}${res.pdfAttached ? ' with the PDF attached' : ''}.`);
      setShowEmailForm(false);
      load();
    } catch (err) {
      setFeedback(err.message);
    } finally {
      setSendingEmail(false);
    }
  };

  if (loading) return <div className="py-12 text-center text-light-on-surface-variant">Loading document…</div>;
  if (!data?.invoice) return <div className="py-12 text-center">Document not found.</div>;

  const { invoice, items, payments, auditLogs, linked = [], partyAdvance = 0 } = data;
  const meta = DOC_TYPES[invoice.doc_type] || DOC_TYPES.TAX_INVOICE;
  const shareUrl = `${window.location.origin}/preview/${invoice.public_token}`;
  const isRevenue = meta.revenue;
  // Debit notes also raise a receivable that can be collected.
  const payable = isRevenue || invoice.doc_type === 'DEBIT_NOTE';
  const canApplyAdvance = invoice.status === 'FINALIZED' && payable && Number(invoice.balance_due) > 0 && Number(partyAdvance) > 0 && can('payments.write');
  const statusLabel = invoice.status === 'FINALIZED' && isRevenue ? invoice.payment_status : invoice.status;
  const linkedOthers = linked.filter((l) => l.id !== invoice.id);

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-center justify-between gap-3 no-print">
        <div className="flex items-center gap-3 flex-wrap">
          <Link to={docListPath(invoice.doc_type)} className="inline-flex items-center gap-1.5 text-label-md text-light-on-surface-variant hover:text-light-on-surface">
            <ArrowLeft className="w-4 h-4" /> Back
          </Link>
          <span className="text-label-md text-light-on-surface-variant">{docTitle(invoice.doc_type)}</span>
          <span className="font-mono text-title-md text-light-primary">{invoice.invoice_number}</span>
          <Badge dot variant={statusVariant(statusLabel)}>{statusLabel}</Badge>
          {invoice.customer_signed_at && (
            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-success-container text-on-success-container text-label-sm">
              <PenLine className="w-3 h-3" /> Signed by {invoice.customer_signed_name}
            </span>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {invoice.public_token && (
            <button
              type="button"
              onClick={() => {
                navigator.clipboard.writeText(shareUrl);
                setCopied(true);
                setTimeout(() => setCopied(false), 2000);
              }}
              className={btn}
            >
              <Copy className="w-4 h-4" />
              <span>{copied ? 'Link copied!' : 'Customer link'}</span>
            </button>
          )}
          {company?.whatsapp_enabled !== 0 && (
            <button type="button" onClick={() => { setShowWaForm((s) => !s); setShowEmailForm(false); }} className="inline-flex items-center gap-1.5 h-9 px-3 rounded-md border border-emerald-300 bg-emerald-50 text-emerald-800 hover:bg-emerald-100 text-label-md">
              <MessageCircle className="w-4 h-4" /> WhatsApp
            </button>
          )}
          {can('sales.write') && (
            <button type="button" onClick={() => { setShowEmailForm((s) => !s); setShowWaForm(false); }} className={btn}>
              <Mail className="w-4 h-4" /> Email
            </button>
          )}
          <button type="button" onClick={() => openBlob(`/sales/${id}/pdf?download=1`, `${invoice.invoice_number.replace(/[^\w.-]+/g, '_')}.pdf`).catch((e) => setFeedback(e.message))} className={btn}>
            <Download className="w-4 h-4" /> PDF
          </button>
          {invoice.status === 'FINALIZED' && isRevenue && Number(invoice.grand_total || 0) >= 50000 && (
            <button
              type="button"
              onClick={() => openBlob(`/sales/${id}/eway-bill`, `eway-bill-${invoice.invoice_number.replace(/[^\w.-]+/g, '_')}.json`).catch((e) => setFeedback(e.message))}
              className={btn}
              title="Download NIC E-Way Bill JSON (required for goods > ₹50,000)"
            >
              <FileJson className="w-4 h-4 text-light-primary" /> E-Way JSON
            </button>
          )}
          {invoice.status === 'FINALIZED' && !isNonGstCompany(company) && ['TAX_INVOICE', 'EXPORT', 'CREDIT_NOTE', 'DEBIT_NOTE'].includes(invoice.doc_type) && (
            <button
              type="button"
              onClick={() => openBlob(`/sales/${id}/e-invoice`, `e-invoice-${invoice.invoice_number.replace(/[^\w.-]+/g, '_')}.json`).catch((e) => setFeedback(e.message))}
              className={btn}
              title="Download NIC GST e-Invoice (IRN) v1.1 JSON"
            >
              <FileJson className="w-4 h-4 text-light-primary" /> e-Invoice JSON
            </button>
          )}
          <button type="button" onClick={() => printDocument(company?.pdf_settings_json)} className={btn}>
            <Printer className="w-4 h-4" /> Print
          </button>
          {can('sales.write') && (
            <select
              value={resolvePdfSettings(invoice.pdf_settings_json ?? company?.pdf_settings_json).template || 'MODERN'}
              onChange={async (e) => {
                const t = e.target.value;
                const base = resolvePdfSettings(invoice.pdf_settings_json ?? company?.pdf_settings_json);
                const next = { ...base, template: t, ...(TEMPLATE_PRESETS[t] || {}) };
                await run(
                  () => apiRequest(`/sales/${id}/template`, { method: 'PATCH', body: { pdfSettingsJson: next } }),
                  `Template switched to ${TEMPLATE_META[t]?.name || t}.`
                );
                load();
              }}
              className="h-9 px-2.5 rounded-md border border-light-outline-variant bg-light-surface-container-lowest text-label-md"
              title="Switch invoice template"
            >
              {Object.keys(TEMPLATE_PRESETS).map((t) => (
                <option key={t} value={t}>{TEMPLATE_META[t]?.name || t}</option>
              ))}
            </select>
          )}
          {invoice.status === 'DRAFT' && can('sales.write') && (
            <>
              <Link to={`/sales/${invoice.id}/edit`} className={btn}>
                <Pencil className="w-3.5 h-3.5" /> Edit
              </Link>
              {pendingApproval && can('sales.approve') ? (
                <>
                  <button type="button" disabled={busy} onClick={handleReject} className={btn}>Reject</button>
                  <button type="button" disabled={busy} onClick={handleApprove} className="inline-flex items-center gap-1.5 h-9 px-4 rounded-md bg-light-primary text-light-on-primary text-label-md">
                    <CheckCircle2 className="w-4 h-4" /> Approve & finalize
                  </button>
                </>
              ) : !pendingApproval && (
                <button type="button" disabled={busy} onClick={handleFinalize} className="inline-flex items-center gap-1.5 h-9 px-4 rounded-md bg-light-primary text-light-on-primary text-label-md">
                  <CheckCircle2 className="w-4 h-4" /> Finalize
                </button>
              )}
            </>
          )}
          {meta.convertible && !['CONVERTED', 'CANCELLED'].includes(invoice.status) && can('sales.write') && (
            <>
              {['QUOTATION', 'PROFORMA'].includes(invoice.doc_type) && (
                <button type="button" disabled={busy} onClick={() => handleConvert('SALES_ORDER')} className={btn}>
                  <ArrowRightLeft className="w-3.5 h-3.5" /> To Sales Order
                </button>
              )}
              {['QUOTATION', 'PROFORMA', 'SALES_ORDER'].includes(invoice.doc_type) && (
                <button type="button" disabled={busy} onClick={() => handleConvert('DELIVERY_CHALLAN')} className={btn}>
                  <ArrowRightLeft className="w-3.5 h-3.5" /> To Delivery Challan
                </button>
              )}
              <button type="button" disabled={busy} onClick={() => handleConvert(allowedDocType(company, 'TAX_INVOICE'))} className="inline-flex items-center gap-1.5 h-9 px-4 rounded-md bg-light-primary text-light-on-primary text-label-md">
                <ArrowRightLeft className="w-4 h-4" /> {isNonGstCompany(company) ? 'Convert to Bill of Supply' : 'Convert to Invoice'}
              </button>
            </>
          )}
          {invoice.status === 'FINALIZED' && isRevenue && can('sales.write') && (
            <Link to={`/sales/new?docType=CREDIT_NOTE&returnFrom=${invoice.id}`} className={btn}>
              <Undo2 className="w-3.5 h-3.5" /> Sales Return
            </Link>
          )}
          {canApplyAdvance && (
            <button type="button" disabled={busy} onClick={handleApplyAdvance} className={btn} title="Use the customer's unadjusted advance for this invoice">
              <IndianRupee className="w-4 h-4" /> Apply advance ({formatMoney(Math.min(Number(partyAdvance), Number(invoice.balance_due)))})
            </button>
          )}
          {invoice.status === 'FINALIZED' && payable && Number(invoice.balance_due) > 0 && can('payments.write') && (
            <button type="button" onClick={() => setShowPayForm((s) => !s)} className="inline-flex items-center gap-1.5 h-9 px-4 rounded-md bg-light-primary text-light-on-primary text-label-md">
              <IndianRupee className="w-4 h-4" /> Record Payment
            </button>
          )}
          {invoice.status !== 'CANCELLED' && invoice.status !== 'DRAFT' && can('sales.cancel') && (
            <button type="button" disabled={busy} onClick={handleCancel} className={`${btn} text-light-error`}>
              <Ban className="w-4 h-4" /> Cancel
            </button>
          )}
          {invoice.status === 'DRAFT' && can('records.delete') && (
            <button type="button" disabled={busy} onClick={handleDelete} className={`${btn} text-light-error`} aria-label="Delete draft">
              <Trash2 className="w-4 h-4" />
            </button>
          )}
        </div>
      </div>

      {feedback && <div className="p-3 rounded-lg bg-light-primary-container text-light-on-primary-container text-body-sm no-print" role="status">{feedback}</div>}
      {invoice.status === 'DRAFT' && invoice.approval_status === 'PENDING' && (
        <div className="p-3 rounded-lg bg-amber-50 border border-amber-200 text-amber-900 text-body-sm no-print" role="status">
          <b>Waiting for approval.</b> {invoice.approval_reason || ''} {can('sales.approve') ? 'Approve to finalize it, or reject with a note.' : 'An owner, admin or branch manager will review it.'}
        </div>
      )}
      {invoice.status === 'DRAFT' && invoice.approval_status === 'REJECTED' && (
        <div className="p-3 rounded-lg bg-red-50 border border-red-200 text-red-900 text-body-sm no-print" role="status">
          <b>Not approved:</b> {invoice.approval_note || '—'} Edit the draft and finalize again to resubmit.
        </div>
      )}

      {showWaForm && (
        <div className="bg-light-surface-container-lowest border border-emerald-500/40 rounded-lg p-4 flex flex-col gap-3 no-print">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="font-title text-title-md flex items-center gap-2 text-emerald-700">
              <MessageCircle className="w-4 h-4" /> Send via WhatsApp
            </div>
            <div className="inline-flex rounded-md bg-light-surface-container p-1 text-label-sm">
              {['INVOICE', 'REMINDER'].map((mode) => (
                <button
                  key={mode}
                  type="button"
                  onClick={() => {
                    setWaMode(mode);
                    setWaMessage(buildWhatsAppMessage({ template: mode === 'REMINDER' ? company?.whatsapp_reminder_template : company?.whatsapp_invoice_template, mode, invoice, company: company || {}, shareUrl }));
                  }}
                  className={`px-2.5 py-1 rounded-sm ${waMode === mode ? 'bg-light-surface-container-lowest font-semibold shadow-sm' : ''}`}
                >
                  {mode === 'INVOICE' ? 'Share document' : 'Payment reminder'}
                </button>
              ))}
            </div>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-12 gap-3 items-end">
            <label className="sm:col-span-4 flex flex-col gap-1">
              <span className="font-label text-label-md">Customer WhatsApp phone</span>
              <input type="tel" value={waPhone} onChange={(e) => setWaPhone(e.target.value)} placeholder="9829011223" className="h-9 px-3 rounded-md border border-light-outline-variant bg-light-surface font-mono text-mono-sm" />
            </label>
            <div className="sm:col-span-8 flex justify-end">
              <a href={buildWhatsAppUrl({ phone: waPhone, message: waMessage })} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-2 h-9 px-4 rounded-md bg-emerald-600 hover:bg-emerald-700 text-white font-label text-label-md">
                <MessageCircle className="w-4 h-4" /> Open in WhatsApp <ExternalLink className="w-3.5 h-3.5" />
              </a>
            </div>
          </div>
          <textarea rows={4} value={waMessage} onChange={(e) => setWaMessage(e.target.value)} aria-label="WhatsApp message" className="p-2.5 rounded-md border border-light-outline-variant bg-light-surface text-body-sm" />
        </div>
      )}

      {showEmailForm && (
        <form onSubmit={handleSendEmail} className="bg-light-surface-container-lowest border border-light-primary rounded-lg p-4 grid grid-cols-1 sm:grid-cols-12 gap-3 items-end no-print">
          <label className="sm:col-span-4 flex flex-col gap-1">
            <span className="font-label text-label-md">Recipient email *</span>
            <input type="email" required value={emailTo} onChange={(e) => setEmailTo(e.target.value)} className="h-9 px-3 rounded-md border border-light-outline-variant bg-light-surface" />
          </label>
          <label className="sm:col-span-5 flex flex-col gap-1">
            <span className="font-label text-label-md">Extra message (optional)</span>
            <input type="text" value={emailMsg} onChange={(e) => setEmailMsg(e.target.value)} placeholder="Added above your email template" className="h-9 px-3 rounded-md border border-light-outline-variant bg-light-surface" />
          </label>
          <label className="sm:col-span-2 inline-flex items-center gap-2 h-9 text-body-sm">
            <input type="checkbox" checked={attachPdf} onChange={(e) => setAttachPdf(e.target.checked)} /> Attach PDF
          </label>
          <button type="submit" disabled={sendingEmail} className="sm:col-span-1 h-9 px-3 rounded-md bg-light-primary text-light-on-primary font-label text-label-md inline-flex items-center justify-center gap-1.5">
            <Send className="w-3.5 h-3.5" /> {sendingEmail ? '…' : 'Send'}
          </button>
        </form>
      )}

      {showPayForm && (
        <form onSubmit={handleRecordPayment} className="bg-light-surface-container-lowest border border-light-primary rounded-lg p-5 grid grid-cols-1 sm:grid-cols-4 gap-3 items-end no-print">
          <label className="flex flex-col gap-1">
            <span className="font-label text-label-md">Amount</span>
            <NumberInput
              step="0.01"
              min="0.01"
              max={Number(invoice.balance_due) > 0 ? Number(invoice.balance_due) : undefined}
              required
              value={payAmount}
              onChange={(e) => {
                const next = e.target.value;
                const bal = Number(invoice.balance_due || 0);
                if (bal > 0 && Number(next) > bal) setPayAmount(String(bal));
                else setPayAmount(next);
              }}
              className="h-9 px-3 rounded-md border border-light-outline-variant bg-light-surface tabular-nums"
            />
            <span className="text-label-sm text-light-on-surface-variant">Open balance: {formatMoney(invoice.balance_due, invoice.currency_code)}</span>
          </label>
          <label className="flex flex-col gap-1">
            <span className="font-label text-label-md">Payment mode</span>
            <select value={payMode} onChange={(e) => setPayMode(e.target.value)} className="h-9 px-3 rounded-md border border-light-outline-variant bg-light-surface">
              {PAYMENT_MODES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
            </select>
          </label>
          <label className="flex flex-col gap-1">
            <span className="font-label text-label-md">Reference / UTR</span>
            <input type="text" value={payRef} onChange={(e) => setPayRef(e.target.value)} className="h-9 px-3 rounded-md border border-light-outline-variant bg-light-surface font-mono text-mono-sm" />
          </label>
          <button type="submit" disabled={busy} className="h-9 px-4 rounded-md bg-success text-on-success font-label text-label-md">Save payment</button>
        </form>
      )}

      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
        <div className="xl:col-span-8 print:col-span-12 bg-white border border-light-outline-variant rounded-xl p-4 sm:p-6 shadow-sm print:border-0 print:p-0 print:shadow-none">
          <FitToWidth><TaxInvoiceSheet company={company} invoice={invoice} items={items} /></FitToWidth>
        </div>

        <div className="xl:col-span-4 flex flex-col gap-4 no-print">
          <div className="bg-light-surface-container-lowest border border-light-outline-variant rounded-lg p-5 flex flex-col gap-2 text-body-sm">
            <h3 className="font-title text-title-md">Summary</h3>
            <div className="flex justify-between">
              <span className="text-light-on-surface-variant">Total</span>
              <span className="font-medium tabular-nums">{formatMoney(invoice.grand_total, invoice.currency_code)}</span>
            </div>
            {Number(invoice.tds_amount || 0) > 0 && (
              <div className="flex justify-between text-light-error">
                <span>Less: TDS ({invoice.tds_section ? `${invoice.tds_section} @ ` : ''}{Number(invoice.tds_rate || 0)}%)</span>
                <span className="tabular-nums">−{formatMoney(invoice.tds_amount, invoice.currency_code)}</span>
              </div>
            )}
            {Number(invoice.tcs_amount || 0) > 0 && (
              <div className="flex justify-between text-light-primary">
                <span>Add: TCS ({Number(invoice.tcs_rate || 0)}%)</span>
                <span className="tabular-nums">{formatMoney(invoice.tcs_amount, invoice.currency_code)}</span>
              </div>
            )}
            {(Number(invoice.tds_amount || 0) > 0 || Number(invoice.tcs_amount || 0) > 0) && (
              <div className="flex justify-between font-semibold">
                <span>Net Receivable</span>
                <span className="tabular-nums">
                  {formatMoney(Math.max(0, Number(invoice.grand_total || 0) + Number(invoice.tcs_amount || 0) - Number(invoice.tds_amount || 0)), invoice.currency_code)}
                </span>
              </div>
            )}
            {Number(invoice.deposit_amount) > 0 && (
              <div className="flex justify-between">
                <span className="text-light-on-surface-variant">Deposit</span>
                <span className="tabular-nums">{formatMoney(invoice.deposit_amount, invoice.currency_code)}</span>
              </div>
            )}
            {invoice.doc_type === 'CREDIT_NOTE' && (Number(invoice.returns_stock) === 1 || invoice.against_invoice_id) && (
              <div className="flex flex-col gap-1 pt-2 border-t border-light-outline-variant text-[12px] text-light-on-surface-variant">
                {Number(invoice.returns_stock) === 1 && <span>Sales return — goods added back to stock.</span>}
                {invoice.against_invoice_id && (
                  <Link to={`/sales/${invoice.against_invoice_id}`} className="text-light-primary hover:underline">View original invoice</Link>
                )}
              </div>
            )}
            {isRevenue && (
              <>
                <div className="flex justify-between text-success">
                  <span>Paid</span>
                  <span className="font-medium tabular-nums">{formatMoney(invoice.paid_amount, invoice.currency_code)}</span>
                </div>
                {Number(invoice.credited_amount) > 0 && (
                  <div className="flex justify-between">
                    <span className="text-light-on-surface-variant">Credit notes / returns</span>
                    <span className="tabular-nums">{formatMoney(invoice.credited_amount, invoice.currency_code)}</span>
                  </div>
                )}
                <div className="flex justify-between pt-2 border-t border-light-outline-variant font-title text-title-md">
                  <span>Balance due</span>
                  <span className="tabular-nums text-light-primary">{formatMoney(invoice.balance_due, invoice.currency_code)}</span>
                </div>
              </>
            )}
            {linkedOthers.length > 0 && (
              <div className="pt-2 border-t border-light-outline-variant">
                <div className="font-label text-label-md mb-1">Linked documents</div>
                {linkedOthers.map((l) => (
                  <Link key={l.id} to={`/sales/${l.id}`} className="block text-light-primary hover:underline">
                    {docTitle(l.doc_type)} {l.invoice_number} · {l.status}
                  </Link>
                ))}
              </div>
            )}
          </div>

          {invoice.internal_notes && (
            <div className="bg-amber-50 border border-amber-200 rounded-lg p-4 text-body-sm text-slate-900">
              <div className="font-label text-label-md inline-flex items-center gap-1.5 mb-1"><Lock className="w-3.5 h-3.5" /> Internal notes</div>
              <p className="whitespace-pre-line">{invoice.internal_notes}</p>
            </div>
          )}

          <AttachmentsPanel entityType="SALES_INVOICE" entityId={invoice.id} canEdit={can('sales.write')} canDelete={can('records.delete')} />

          {payable && (
            <div className="bg-light-surface-container-lowest border border-light-outline-variant rounded-lg p-5 flex flex-col gap-3">
              <h3 className="font-title text-title-md">Payments</h3>
              {Number(partyAdvance) > 0 && (
                <p className="text-body-sm text-light-on-surface-variant">Customer advance not yet adjusted: <strong className="tabular-nums">{formatMoney(partyAdvance)}</strong></p>
              )}
              {payments.length === 0 ? (
                <p className="text-body-sm text-light-on-surface-variant">No payments recorded yet.</p>
              ) : (
                payments.map((p) => (
                  <div key={p.allocation_id ? `a${p.allocation_id}` : p.id} className="p-3 rounded-md bg-success-container/50 text-on-success-container text-body-sm">
                    <div className="flex items-start justify-between gap-2">
                      <div className="font-medium tabular-nums">
                        {formatMoney(p.amount)} {p.via_advance ? 'adjusted from advance' : `via ${p.payment_mode}`}
                      </div>
                      {p.via_advance && can('records.delete') && (
                        <button type="button" disabled={busy} onClick={() => handleUndoAllocation(p)} className="text-label-sm underline hover:no-underline">
                          Undo
                        </button>
                      )}
                    </div>
                    <div>{formatDate(p.payment_date)} {p.reference_no ? `· Ref: ${p.reference_no}` : ''}</div>
                    {p.via_advance && p.notes && <div className="text-label-sm opacity-80">{p.notes}</div>}
                  </div>
                ))
              )}
            </div>
          )}

          <div className="bg-light-surface-container-lowest border border-light-outline-variant rounded-lg p-5 flex flex-col gap-3">
            <h3 className="font-title text-title-md">Activity</h3>
            {auditLogs.length === 0 ? (
              <p className="text-body-sm text-light-on-surface-variant">No activity yet.</p>
            ) : (
              <div className="flex flex-col gap-2.5 text-body-sm">
                {auditLogs.map((a) => (
                  <div key={a.id} className="border-l-2 border-light-primary pl-3">
                    <div className="font-medium">{a.action.replace(/_/g, ' ')}</div>
                    <div className="text-light-on-surface-variant">{a.actor_name} · {formatDate(a.created_at)}</div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

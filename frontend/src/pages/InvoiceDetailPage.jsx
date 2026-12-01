import React, { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { ArrowLeft, CheckCircle2, Copy, ExternalLink, IndianRupee, Mail, MessageCircle, Pencil, Printer, Send } from 'lucide-react';
import { apiRequest } from '../api/client.js';
import { useAuth } from '../context/AuthContext.jsx';
import { Badge, statusVariant } from '../components/ui/Badge.jsx';
import { TaxInvoiceSheet } from '../components/invoice/TaxInvoiceSheet.jsx';
import { formatDate, formatINR } from '../utils/format.js';
import { buildWhatsAppMessage, buildWhatsAppUrl } from '../utils/whatsapp.js';

export function InvoiceDetailPage() {
  const { id } = useParams();
  const { company } = useAuth();
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [payAmount, setPayAmount] = useState('');
  const [payMode, setPayMode] = useState('UPI');
  const [payRef, setPayRef] = useState('');
  const [showPayForm, setShowPayForm] = useState(false);
  const [showEmailForm, setShowEmailForm] = useState(false);
  const [emailTo, setEmailTo] = useState('');
  const [emailMsg, setEmailMsg] = useState('');
  const [sendingEmail, setSendingEmail] = useState(false);
  const [emailFeedback, setEmailFeedback] = useState('');
  const [showWaForm, setShowWaForm] = useState(false);
  const [waMode, setWaMode] = useState('INVOICE');
  const [waPhone, setWaPhone] = useState('');
  const [waMessage, setWaMessage] = useState('');
  const [copied, setCopied] = useState(false);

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
        const link = `${window.location.origin}/preview/${res.invoice.public_token}`;
        setWaMessage(
          buildWhatsAppMessage({
            template:
              defaultMode === 'REMINDER'
                ? company?.whatsapp_reminder_template
                : company?.whatsapp_invoice_template,
            mode: defaultMode,
            invoice: res.invoice,
            company: company || {},
            shareUrl: link,
          })
        );
      })
      .catch(() => {})
      .finally(() => setLoading(false));
  };

  useEffect(() => {
    load();
  }, [id]);

  const handleFinalize = async () => {
    await apiRequest(`/sales/${id}/finalize`, { method: 'POST' });
    load();
  };

  const handleRecordPayment = async (e) => {
    e.preventDefault();
    await apiRequest('/payments', {
      method: 'POST',
      body: {
        direction: 'INCOMING',
        partyId: data.invoice.party_id,
        salesInvoiceId: data.invoice.id,
        amount: Number(payAmount),
        paymentMode: payMode,
        referenceNo: payRef,
      },
    });
    setShowPayForm(false);
    load();
  };

  const handleSendEmail = async (e) => {
    e.preventDefault();
    setSendingEmail(true);
    setEmailFeedback('');
    try {
      const res = await apiRequest(`/sales/${id}/send-email`, {
        method: 'POST',
        body: { to: emailTo, message: emailMsg },
      });
      setEmailFeedback(`Invoice emailed to ${res.sentTo}.`);
      setShowEmailForm(false);
      load();
    } catch (err) {
      setEmailFeedback(err.message);
    } finally {
      setSendingEmail(false);
    }
  };

  if (loading) return <div className="py-12 text-center text-light-on-surface-variant">Loading invoice...</div>;
  if (!data?.invoice) return <div className="py-12 text-center">Invoice not found.</div>;

  const { invoice, items, payments, auditLogs } = data;
  const shareUrl = `${window.location.origin}/preview/${invoice.public_token}`;

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-center justify-between gap-3 no-print">
        <div className="flex items-center gap-3">
          <Link to="/sales/invoices" className="inline-flex items-center gap-1.5 text-label-md text-light-on-surface-variant hover:text-light-on-surface">
            <ArrowLeft className="w-4 h-4" /> Back to Sales
          </Link>
          <span className="font-mono text-title-md text-light-primary">{invoice.invoice_number}</span>
          <Badge dot variant={statusVariant(invoice.status === 'FINALIZED' ? invoice.payment_status : invoice.status)}>
            {invoice.status === 'FINALIZED' ? invoice.payment_status : invoice.status}
          </Badge>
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
              className="inline-flex items-center gap-1.5 h-9 px-3 rounded-md border border-light-outline-variant bg-light-surface-container-lowest text-label-md"
            >
              <Copy className="w-4 h-4" />
              <span>{copied ? 'Link Copied!' : 'Customer Link'}</span>
            </button>
          )}
          {company?.whatsapp_enabled !== 0 && (
            <button
              type="button"
              onClick={() => {
                setShowWaForm((s) => !s);
                setShowEmailForm(false);
              }}
              className="inline-flex items-center gap-1.5 h-9 px-3 rounded-md border border-emerald-300 bg-emerald-50 text-emerald-800 hover:bg-emerald-100 text-label-md"
            >
              <MessageCircle className="w-4 h-4" /> WhatsApp
            </button>
          )}
          <button
            type="button"
            onClick={() => {
              setShowEmailForm((s) => !s);
              setShowWaForm(false);
            }}
            className="inline-flex items-center gap-1.5 h-9 px-3 rounded-md border border-light-outline-variant bg-light-surface-container-lowest text-label-md"
          >
            <Mail className="w-4 h-4" /> Email Invoice
          </button>
          <button
            type="button"
            onClick={() => window.print()}
            className="inline-flex items-center gap-1.5 h-9 px-3 rounded-md border border-light-outline-variant bg-light-surface-container-lowest text-label-md"
          >
            <Printer className="w-4 h-4" /> Print / PDF
          </button>
          {invoice.status === 'DRAFT' && (
            <>
              <Link
                to={`/sales/${invoice.id}/edit`}
                className="inline-flex items-center gap-1.5 h-9 px-3.5 rounded-md border border-light-outline-variant bg-light-surface-container-lowest hover:bg-light-surface-container text-label-md"
              >
                <Pencil className="w-3.5 h-3.5" /> Edit Draft
              </Link>
              <button
                type="button"
                onClick={handleFinalize}
                className="inline-flex items-center gap-1.5 h-9 px-4 rounded-md bg-light-primary text-light-on-primary text-label-md"
              >
                <CheckCircle2 className="w-4 h-4" /> Finalize Invoice
              </button>
            </>
          )}
          {invoice.status === 'FINALIZED' && Number(invoice.balance_due) > 0 && (
            <button
              type="button"
              onClick={() => setShowPayForm((s) => !s)}
              className="inline-flex items-center gap-1.5 h-9 px-4 rounded-md bg-light-primary text-light-on-primary text-label-md"
            >
              <IndianRupee className="w-4 h-4" /> Record Payment
            </button>
          )}
        </div>
      </div>

      {emailFeedback && (
        <div className="p-3 rounded-lg bg-light-primary-container text-light-on-primary-container text-body-sm no-print">
          {emailFeedback}
        </div>
      )}

      {showWaForm && (
        <div className="bg-light-surface-container-lowest border border-emerald-500/40 rounded-lg p-4 flex flex-col gap-3 no-print">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="font-title text-title-md flex items-center gap-2 text-emerald-700">
              <MessageCircle className="w-4 h-4" /> Send via WhatsApp (Deep Link)
            </div>
            <div className="inline-flex rounded-md bg-light-surface-container p-1 text-label-sm">
              <button
                type="button"
                onClick={() => {
                  setWaMode('INVOICE');
                  setWaMessage(
                    buildWhatsAppMessage({
                      template: company?.whatsapp_invoice_template,
                      mode: 'INVOICE',
                      invoice,
                      company: company || {},
                      shareUrl,
                    })
                  );
                }}
                className={`px-2.5 py-1 rounded-sm ${waMode === 'INVOICE' ? 'bg-light-surface-container-lowest font-semibold shadow-sm' : ''}`}
              >
                Invoice Share
              </button>
              <button
                type="button"
                onClick={() => {
                  setWaMode('REMINDER');
                  setWaMessage(
                    buildWhatsAppMessage({
                      template: company?.whatsapp_reminder_template,
                      mode: 'REMINDER',
                      invoice,
                      company: company || {},
                      shareUrl,
                    })
                  );
                }}
                className={`px-2.5 py-1 rounded-sm ${waMode === 'REMINDER' ? 'bg-light-surface-container-lowest font-semibold shadow-sm' : ''}`}
              >
                Payment Reminder
              </button>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-12 gap-3 items-end">
            <label className="sm:col-span-4 flex flex-col gap-1">
              <span className="font-label text-label-md">Customer WhatsApp Phone</span>
              <input
                type="tel"
                value={waPhone}
                onChange={(e) => setWaPhone(e.target.value)}
                placeholder="e.g. 9829011223 or +919829011223"
                className="h-9 px-3 rounded-md border border-light-outline-variant bg-light-surface font-mono text-mono-sm"
              />
            </label>
            <div className="sm:col-span-8 flex justify-end">
              <a
                href={buildWhatsAppUrl({ phone: waPhone, message: waMessage })}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-2 h-9 px-4 rounded-md bg-emerald-600 hover:bg-emerald-700 text-white font-label text-label-md"
              >
                <MessageCircle className="w-4 h-4" />
                <span>Open in WhatsApp</span>
                <ExternalLink className="w-3.5 h-3.5" />
              </a>
            </div>
          </div>

          <label className="flex flex-col gap-1">
            <span className="font-label text-label-sm text-light-outline">Message Text (Editable before opening WhatsApp)</span>
            <textarea
              rows={4}
              value={waMessage}
              onChange={(e) => setWaMessage(e.target.value)}
              className="p-2.5 rounded-md border border-light-outline-variant bg-light-surface text-body-sm"
            />
          </label>
        </div>
      )}

      {showEmailForm && (
        <form onSubmit={handleSendEmail} className="bg-light-surface-container-lowest border border-light-primary rounded-lg p-4 grid grid-cols-1 sm:grid-cols-12 gap-3 items-end no-print">
          <label className="sm:col-span-4 flex flex-col gap-1">
            <span className="font-label text-label-md">Recipient Email *</span>
            <input type="email" required value={emailTo} onChange={(e) => setEmailTo(e.target.value)} className="h-9 px-3 rounded-md border border-light-outline-variant bg-light-surface" />
          </label>
          <label className="sm:col-span-6 flex flex-col gap-1">
            <span className="font-label text-label-md">Message (optional)</span>
            <input type="text" value={emailMsg} onChange={(e) => setEmailMsg(e.target.value)} placeholder="Please find your Tax Invoice attached below." className="h-9 px-3 rounded-md border border-light-outline-variant bg-light-surface" />
          </label>
          <button type="submit" disabled={sendingEmail} className="sm:col-span-2 h-9 px-4 rounded-md bg-light-primary text-light-on-primary font-label text-label-md inline-flex items-center justify-center gap-1.5">
            <Send className="w-3.5 h-3.5" /> {sendingEmail ? 'Sending...' : 'Send'}
          </button>
        </form>
      )}

      {showPayForm && (
        <form onSubmit={handleRecordPayment} className="bg-light-surface-container-lowest border border-light-primary rounded-lg p-5 grid grid-cols-1 sm:grid-cols-4 gap-3 items-end no-print">
          <label className="flex flex-col gap-1">
            <span className="font-label text-label-md">Amount (₹)</span>
            <input type="number" step="0.01" required value={payAmount} onChange={(e) => setPayAmount(e.target.value)} className="h-9 px-3 rounded-md border border-light-outline-variant bg-light-surface tabular-nums" />
          </label>
          <label className="flex flex-col gap-1">
            <span className="font-label text-label-md">Payment Mode</span>
            <select value={payMode} onChange={(e) => setPayMode(e.target.value)} className="h-9 px-3 rounded-md border border-light-outline-variant bg-light-surface">
              <option value="UPI">UPI</option>
              <option value="NEFT_RTGS">NEFT / RTGS</option>
              <option value="BANK_TRANSFER">Bank Transfer</option>
              <option value="CASH">Cash</option>
              <option value="CARD">Card</option>
            </select>
          </label>
          <label className="flex flex-col gap-1">
            <span className="font-label text-label-md">Reference / UTR</span>
            <input type="text" value={payRef} onChange={(e) => setPayRef(e.target.value)} placeholder="UPI/532819204" className="h-9 px-3 rounded-md border border-light-outline-variant bg-light-surface font-mono text-mono-sm" />
          </label>
          <button type="submit" className="h-9 px-4 rounded-md bg-success text-on-success font-label text-label-md">
            Save Receipt
          </button>
        </form>
      )}

      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
        {/* Printable Boxed Tax Invoice Sheet */}
        <div className="xl:col-span-8 print:col-span-12 bg-white border border-light-outline-variant rounded-xl p-4 sm:p-6 shadow-sm print:border-0 print:p-0 print:shadow-none">
          <TaxInvoiceSheet company={company} invoice={invoice} items={items} />
        </div>

        {/* Right Column: Payment Timeline & Audit History */}
        <div className="xl:col-span-4 flex flex-col gap-4 no-print">
          <div className="bg-light-surface-container-lowest border border-light-outline-variant rounded-lg p-5 flex flex-col gap-2 text-body-sm">
            <h3 className="font-title text-title-md">Payment Summary</h3>
            <div className="flex justify-between">
              <span className="text-light-on-surface-variant">Grand Total</span>
              <span className="font-medium tabular-nums">{formatINR(invoice.grand_total)}</span>
            </div>
            <div className="flex justify-between text-success">
              <span>Paid Amount</span>
              <span className="font-medium tabular-nums">{formatINR(invoice.paid_amount)}</span>
            </div>
            <div className="flex justify-between pt-2 border-t border-light-outline-variant font-title text-title-md">
              <span>Balance Due</span>
              <span className="tabular-nums text-light-primary">{formatINR(invoice.balance_due)}</span>
            </div>
          </div>

          <div className="bg-light-surface-container-lowest border border-light-outline-variant rounded-lg p-5 flex flex-col gap-3">
            <h3 className="font-title text-title-md">Payment Timeline</h3>
            {payments.length === 0 ? (
              <p className="text-body-sm text-light-on-surface-variant">No payments recorded yet.</p>
            ) : (
              payments.map((p) => (
                <div key={p.id} className="p-3 rounded-md bg-success-container/50 text-on-success-container text-body-sm">
                  <div className="font-medium tabular-nums">{formatINR(p.amount)} via {p.payment_mode}</div>
                  <div>{formatDate(p.payment_date)} {p.reference_no ? `· Ref: ${p.reference_no}` : ''}</div>
                </div>
              ))
            )}
          </div>

          <div className="bg-light-surface-container-lowest border border-light-outline-variant rounded-lg p-5 flex flex-col gap-3">
            <h3 className="font-title text-title-md">Activity & Audit History</h3>
            {auditLogs.length === 0 ? (
              <p className="text-body-sm text-light-on-surface-variant">No audit events logged yet.</p>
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

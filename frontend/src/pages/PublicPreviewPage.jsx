import React, { useEffect, useMemo, useState } from 'react';
import { useParams } from 'react-router-dom';
import QRCode from 'qrcode';
import { CheckCircle2, Copy, CreditCard, Download, ExternalLink, PenLine, Printer, Smartphone } from 'lucide-react';
import { apiRequest } from '../api/client.js';
import { TaxInvoiceSheet } from '../components/invoice/TaxInvoiceSheet.jsx';
import { FitToWidth } from '../components/invoice/FitToWidth.jsx';
import { SignaturePad } from '../components/common/SignaturePad.jsx';
import { formatMoney, setFormatSettings } from '../utils/format.js';
import { printDocument } from '../utils/print.js';
import { docTitle } from '../utils/docTypes.js';

const NON_PAYABLE_DOCS = ['QUOTATION', 'DELIVERY_CHALLAN', 'CREDIT_NOTE'];

export function PublicPreviewPage() {
  const { token } = useParams();
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [signName, setSignName] = useState('');
  const [signature, setSignature] = useState(null);
  const [agree, setAgree] = useState(false);
  const [signing, setSigning] = useState(false);
  const [signError, setSignError] = useState('');

  const [showPayPanel, setShowPayPanel] = useState(false);
  const [upiQr, setUpiQr] = useState('');
  const [copiedUpi, setCopiedUpi] = useState(false);
  const [claimUtr, setClaimUtr] = useState('');
  const [claimMode, setClaimMode] = useState('UPI');
  const [claimName, setClaimName] = useState('');
  const [claimBusy, setClaimBusy] = useState(false);
  const [claimDone, setClaimDone] = useState(null);
  const [claimError, setClaimError] = useState('');

  const load = () =>
    apiRequest(`/sales/public/${token}`)
      .then((d) => {
        // Format amounts/dates with the issuing company's preferences.
        setFormatSettings({
          currency_code: d.invoice.company_currency_code,
          decimal_places: d.invoice.decimal_places,
          number_system: d.invoice.number_system,
          date_format: d.invoice.date_format,
          show_currency_symbol: d.invoice.show_currency_symbol,
          show_currency_code: d.invoice.show_currency_code,
        });
        setData(d);
      })
      .catch((err) => setError(err.message));

  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [token]);

  const invoice = data?.invoice || null;
  const upiDeepLink = useMemo(() => {
    if (!invoice?.upi_id || !String(invoice.upi_id).includes('@')) return '';
    const amt = Number(invoice.balance_due || invoice.grand_total || 0);
    const params = new URLSearchParams({
      pa: String(invoice.upi_id).trim(),
      pn: invoice.company_name || 'Merchant',
      cu: 'INR',
      tn: `Payment for ${invoice.invoice_number || 'Invoice'}`,
    });
    if (amt > 0) params.set('am', amt.toFixed(2));
    return `upi://pay?${params.toString()}`;
  }, [invoice]);

  useEffect(() => {
    if (!upiDeepLink) {
      setUpiQr('');
      return;
    }
    QRCode.toDataURL(upiDeepLink, { width: 180, margin: 1 })
      .then(setUpiQr)
      .catch(() => setUpiQr(''));
  }, [upiDeepLink]);

  const handleSign = async (e) => {
    e.preventDefault();
    setSignError('');
    if (!signature) return setSignError('Please draw your signature.');
    setSigning(true);
    try {
      await apiRequest(`/sales/public/${token}/sign`, { method: 'POST', body: { name: signName, signature } });
      await load();
    } catch (err) {
      setSignError(err.message);
    } finally {
      setSigning(false);
    }
  };

  const handleReportPayment = async (e) => {
    e.preventDefault();
    setClaimError('');
    setClaimBusy(true);
    try {
      const res = await apiRequest(`/sales/public/${token}/payment-claim`, {
        method: 'POST',
        body: {
          utr: claimUtr,
          paymentMode: claimMode,
          payerName: claimName,
          amount: Number(invoice.balance_due || invoice.grand_total || 0),
        },
      });
      setClaimDone(res);
      setClaimUtr('');
    } catch (err) {
      setClaimError(err.message);
    } finally {
      setClaimBusy(false);
    }
  };

  if (error) return <div className="min-h-screen flex items-center justify-center text-light-error">{error}</div>;
  if (!data) return <div className="min-h-screen flex items-center justify-center text-light-on-surface-variant">Loading document…</div>;

  const { items, signable } = data;
  const canSign = signable && !invoice.customer_signed_at && invoice.status !== 'CANCELLED';
  const title = docTitle(invoice.doc_type);
  const balanceDue = Number(invoice.balance_due || 0);
  const canPay =
    invoice.status === 'FINALIZED' &&
    balanceDue > 0 &&
    !NON_PAYABLE_DOCS.includes(invoice.doc_type);
  const paymentLink = String(invoice.payment_link_url || '').trim();
  const hasBankInfo = Boolean(invoice.bank_account_no || invoice.upi_id || paymentLink);

  return (
    <div className="min-h-screen bg-light-surface py-4 px-2 sm:py-8 sm:px-4">
      <div className="max-w-4xl mx-auto flex flex-col gap-4">
        <div className="flex flex-wrap items-center justify-between gap-3 no-print">
          <div>
            <div className="text-label-md text-light-on-surface-variant">{invoice.company_name}</div>
            <h1 className="font-headline text-headline-sm">{title} {invoice.invoice_number}</h1>
          </div>
          <div className="flex flex-wrap gap-2">
            {canPay && (
              <button
                type="button"
                onClick={() => setShowPayPanel((p) => !p)}
                className="inline-flex items-center gap-2 h-9 px-4 rounded-md bg-success text-white hover:opacity-95 font-label text-label-md shadow-sm"
              >
                <CreditCard className="w-4 h-4" />
                Pay Now ({formatMoney(balanceDue, invoice.currency_code)})
              </button>
            )}
            <a href={`/api/sales/public/${token}/pdf`} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-2 h-9 px-4 rounded-md border border-light-outline-variant bg-light-surface-container-lowest font-label text-label-md">
              <Download className="w-4 h-4" /> Download PDF
            </a>
            <button type="button" onClick={() => printDocument(invoice.pdf_settings_json)} className="inline-flex items-center gap-2 h-9 px-4 rounded-md bg-light-primary text-light-on-primary font-label text-label-md">
              <Printer className="w-4 h-4" /> Print
            </button>
          </div>
        </div>

        {/* Pay Now Panel */}
        {canPay && (showPayPanel || hasBankInfo) && (
          <div className="bg-light-surface-container-lowest border border-light-outline-variant rounded-xl p-5 flex flex-col gap-4 no-print">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <div className="text-label-sm font-label text-light-on-surface-variant uppercase tracking-wide">
                  Amount Payable
                </div>
                <div className="font-headline text-headline-md tabular-nums text-light-primary">
                  {formatMoney(balanceDue, invoice.currency_code)}
                </div>
              </div>
              <div className="flex flex-wrap gap-2">
                {paymentLink && (
                  <a
                    href={paymentLink}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-2 h-10 px-5 rounded-lg bg-light-primary text-light-on-primary font-label text-label-md hover:opacity-95"
                  >
                    <ExternalLink className="w-4 h-4" /> Pay Online via Gateway
                  </a>
                )}
                {upiDeepLink && (
                  <a
                    href={upiDeepLink}
                    className="inline-flex items-center gap-2 h-10 px-4 rounded-lg bg-emerald-600 text-white font-label text-label-md hover:bg-emerald-700"
                  >
                    <Smartphone className="w-4 h-4" /> Pay via UPI App
                  </a>
                )}
                <button
                  type="button"
                  onClick={() => setShowPayPanel((p) => !p)}
                  className="h-10 px-4 rounded-lg border border-light-outline-variant bg-light-surface font-label text-label-md"
                >
                  {showPayPanel ? 'Hide Payment Details' : 'UPI QR / Bank Transfer / Submit UTR'}
                </button>
              </div>
            </div>

            {showPayPanel && (
              <div className="pt-4 border-t border-light-outline-variant grid grid-cols-1 md:grid-cols-2 gap-5">
                <div className="flex flex-col gap-3">
                  {upiQr && (
                    <div className="flex items-center gap-4 p-3.5 rounded-lg bg-light-surface border border-light-outline-variant">
                      <img src={upiQr} alt="UPI QR" className="w-28 h-28 rounded bg-white p-1 border border-light-outline-variant" />
                      <div className="min-w-0 flex flex-col gap-1.5 text-body-sm">
                        <div className="font-semibold">Scan &amp; Pay with any UPI app</div>
                        <div className="font-mono text-mono-sm break-all">{invoice.upi_id}</div>
                        <button
                          type="button"
                          onClick={() => {
                            navigator.clipboard?.writeText(invoice.upi_id || '');
                            setCopiedUpi(true);
                            setTimeout(() => setCopiedUpi(false), 1800);
                          }}
                          className="self-start inline-flex items-center gap-1 h-7 px-2.5 rounded border border-light-outline-variant bg-light-surface-container-lowest text-label-sm"
                        >
                          <Copy className="w-3 h-3" /> {copiedUpi ? 'Copied UPI!' : 'Copy UPI ID'}
                        </button>
                      </div>
                    </div>
                  )}

                  {invoice.bank_account_no && (
                    <div className="p-3.5 rounded-lg bg-light-surface border border-light-outline-variant text-body-sm flex flex-col gap-1">
                      <div className="font-semibold mb-0.5">Bank Transfer (NEFT / IMPS / RTGS)</div>
                      {invoice.bank_name && <div>Bank: <strong>{invoice.bank_name}</strong>{invoice.bank_branch ? ` (${invoice.bank_branch})` : ''}</div>}
                      <div>Account No: <strong className="font-mono">{invoice.bank_account_no}</strong></div>
                      {invoice.bank_ifsc && <div>IFSC: <strong className="font-mono">{invoice.bank_ifsc}</strong></div>}
                    </div>
                  )}

                  {!upiQr && !invoice.bank_account_no && !paymentLink && (
                    <div className="p-3.5 rounded-lg bg-light-surface border border-light-outline-variant text-body-sm text-light-on-surface-variant">
                      Contact {invoice.company_name} for payment instructions, then submit your payment reference here.
                    </div>
                  )}
                </div>

                <form onSubmit={handleReportPayment} className="p-4 rounded-lg bg-light-surface border border-light-outline-variant flex flex-col gap-3">
                  <div className="font-title text-title-sm">Already Paid? Submit UTR / Reference #</div>
                  {claimDone ? (
                    <div className="p-3 rounded-lg bg-success-container text-on-success-container text-body-sm flex items-center gap-2">
                      <CheckCircle2 className="w-4 h-4 shrink-0" />
                      <span>Payment reference <strong>{claimDone.utr}</strong> submitted to {invoice.company_name}.</span>
                    </div>
                  ) : (
                    <>
                      <div className="grid grid-cols-2 gap-2.5">
                        <select value={claimMode} onChange={(e) => setClaimMode(e.target.value)} className="h-9 px-2.5 rounded-md border border-light-outline-variant bg-light-surface-container-lowest text-body-sm">
                          <option value="UPI">UPI</option>
                          <option value="NEFT_RTGS">NEFT / RTGS</option>
                          <option value="BANK_TRANSFER">Bank Transfer</option>
                          <option value="CARD">Card / Gateway</option>
                          <option value="CASH">Cash</option>
                        </select>
                        <input
                          type="text"
                          value={claimName}
                          onChange={(e) => setClaimName(e.target.value)}
                          placeholder="Your Name (optional)"
                          className="h-9 px-2.5 rounded-md border border-light-outline-variant bg-light-surface-container-lowest text-body-sm"
                        />
                      </div>
                      <input
                        type="text"
                        required
                        minLength={3}
                        value={claimUtr}
                        onChange={(e) => setClaimUtr(e.target.value)}
                        placeholder="Enter UTR / Transaction Ref #"
                        className="h-9 px-3 rounded-md border border-light-outline-variant bg-light-surface-container-lowest font-mono text-mono-sm"
                      />
                      {claimError && <p className="text-body-sm text-light-error">{claimError}</p>}
                      <button
                        type="submit"
                        disabled={claimBusy}
                        className="self-start h-9 px-4 rounded-md bg-light-primary text-light-on-primary font-label text-label-md disabled:opacity-60"
                      >
                        {claimBusy ? 'Submitting...' : 'Notify Merchant of Payment'}
                      </button>
                    </>
                  )}
                </form>
              </div>
            )}
          </div>
        )}

        {invoice.status === 'FINALIZED' && !NON_PAYABLE_DOCS.includes(invoice.doc_type) && balanceDue <= 0 && (
          <div className="p-3 rounded-lg bg-success-container text-on-success-container text-body-sm inline-flex items-center gap-2 no-print" role="status">
            <CheckCircle2 className="w-4 h-4" /> Paid in Full
          </div>
        )}

        {invoice.customer_signed_at && (
          <div className="p-3 rounded-lg bg-success-container text-on-success-container text-body-sm inline-flex items-center gap-2 no-print" role="status">
            <CheckCircle2 className="w-4 h-4" /> Accepted and e-signed by {invoice.customer_signed_name}.
          </div>
        )}

        <div className="bg-white border border-light-outline-variant rounded-xl p-2 sm:p-7 shadow-sm">
          <FitToWidth><TaxInvoiceSheet invoice={invoice} items={items} /></FitToWidth>
        </div>

        {canSign && (
          <form onSubmit={handleSign} className="bg-light-surface-container-lowest border border-light-outline-variant rounded-xl p-5 flex flex-col gap-3 no-print">
            <h2 className="font-title text-title-lg inline-flex items-center gap-2">
              <PenLine className="w-5 h-5" /> Accept & e-sign this {title.toLowerCase()}
            </h2>
            <label className="flex flex-col gap-1 max-w-sm">
              <span className="font-label text-label-md">Your full name</span>
              <input type="text" required minLength={2} value={signName} onChange={(e) => setSignName(e.target.value)} className="h-9 px-3 rounded-md border border-light-outline-variant bg-light-surface" />
            </label>
            <div className="max-w-md">
              <span className="font-label text-label-md">Signature</span>
              <SignaturePad onChange={setSignature} />
            </div>
            <label className="inline-flex items-start gap-2 text-body-sm">
              <input type="checkbox" checked={agree} onChange={(e) => setAgree(e.target.checked)} className="mt-0.5" required />
              <span>I accept this {title.toLowerCase()} from {invoice.company_name} and agree that my electronic signature is binding.</span>
            </label>
            {signError && <p className="text-body-sm text-light-error" role="alert">{signError}</p>}
            <button type="submit" disabled={signing || !agree} className="self-start h-10 px-5 rounded-md bg-light-primary text-light-on-primary font-label text-label-lg disabled:opacity-60">
              {signing ? 'Signing…' : 'Accept & Sign'}
            </button>
          </form>
        )}
      </div>
    </div>
  );
}

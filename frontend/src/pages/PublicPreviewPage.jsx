import React, { useEffect, useState } from 'react';
import { useParams } from 'react-router-dom';
import { CheckCircle2, Download, PenLine, Printer } from 'lucide-react';
import { apiRequest } from '../api/client.js';
import { TaxInvoiceSheet } from '../components/invoice/TaxInvoiceSheet.jsx';
import { SignaturePad } from '../components/common/SignaturePad.jsx';
import { setFormatSettings } from '../utils/format.js';
import { printDocument } from '../utils/print.js';
import { docTitle } from '../utils/docTypes.js';

export function PublicPreviewPage() {
  const { token } = useParams();
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [signName, setSignName] = useState('');
  const [signature, setSignature] = useState(null);
  const [agree, setAgree] = useState(false);
  const [signing, setSigning] = useState(false);
  const [signError, setSignError] = useState('');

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

  if (error) return <div className="min-h-screen flex items-center justify-center text-light-error">{error}</div>;
  if (!data) return <div className="min-h-screen flex items-center justify-center text-light-on-surface-variant">Loading document…</div>;

  const { invoice, items, signable } = data;
  const canSign = signable && !invoice.customer_signed_at && invoice.status !== 'CANCELLED';
  const title = docTitle(invoice.doc_type);

  return (
    <div className="min-h-screen bg-light-surface py-8 px-4">
      <div className="max-w-4xl mx-auto flex flex-col gap-4">
        <div className="flex flex-wrap items-center justify-between gap-3 no-print">
          <div>
            <div className="text-label-md text-light-on-surface-variant">{invoice.company_name}</div>
            <h1 className="font-headline text-headline-sm">{title} {invoice.invoice_number}</h1>
          </div>
          <div className="flex gap-2">
            <a href={`/api/sales/public/${token}/pdf`} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-2 h-9 px-4 rounded-md border border-light-outline-variant bg-light-surface-container-lowest font-label text-label-md">
              <Download className="w-4 h-4" /> Download PDF
            </a>
            <button type="button" onClick={() => printDocument(invoice.pdf_settings_json)} className="inline-flex items-center gap-2 h-9 px-4 rounded-md bg-light-primary text-light-on-primary font-label text-label-md">
              <Printer className="w-4 h-4" /> Print
            </button>
          </div>
        </div>

        {invoice.customer_signed_at && (
          <div className="p-3 rounded-lg bg-success-container text-on-success-container text-body-sm inline-flex items-center gap-2 no-print" role="status">
            <CheckCircle2 className="w-4 h-4" /> Accepted and e-signed by {invoice.customer_signed_name}.
          </div>
        )}

        <div className="bg-white border border-light-outline-variant rounded-xl p-4 sm:p-7 shadow-sm">
          <TaxInvoiceSheet invoice={invoice} items={items} />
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

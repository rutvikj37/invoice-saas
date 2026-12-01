import React, { useEffect, useState } from 'react';
import { useParams } from 'react-router-dom';
import { Printer } from 'lucide-react';
import { apiRequest } from '../api/client.js';
import { TaxInvoiceSheet } from '../components/invoice/TaxInvoiceSheet.jsx';

export function PublicPreviewPage() {
  const { token } = useParams();
  const [data, setData] = useState(null);
  const [error, setError] = useState('');

  useEffect(() => {
    apiRequest(`/sales/public/${token}`)
      .then(setData)
      .catch((err) => setError(err.message));
  }, [token]);

  if (error) return <div className="min-h-screen flex items-center justify-center text-light-error">{error}</div>;
  if (!data) return <div className="min-h-screen flex items-center justify-center text-light-on-surface-variant">Loading invoice...</div>;

  const { invoice, items } = data;

  return (
    <div className="min-h-screen bg-light-surface py-8 px-4">
      <div className="max-w-4xl mx-auto flex flex-col gap-4">
        <div className="flex justify-end no-print">
          <button
            type="button"
            onClick={() => window.print()}
            className="inline-flex items-center gap-2 h-9 px-4 rounded-md bg-light-primary text-light-on-primary font-label text-label-md"
          >
            <Printer className="w-4 h-4" /> Print / Save PDF
          </button>
        </div>

        <div className="bg-white border border-light-outline-variant rounded-xl p-4 sm:p-7 shadow-sm">
          <TaxInvoiceSheet invoice={invoice} items={items} />
        </div>
      </div>
    </div>
  );
}

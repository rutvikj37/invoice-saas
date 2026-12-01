import React, { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { ArrowRightLeft, Download, FilePlus2, MessageCircle, Search } from 'lucide-react';
import { apiRequest } from '../api/client.js';
import { useAuth } from '../context/AuthContext.jsx';
import { Badge, statusVariant } from '../components/ui/Badge.jsx';
import { formatDate, formatINR } from '../utils/format.js';
import { buildWhatsAppMessage, buildWhatsAppUrl } from '../utils/whatsapp.js';

export function SalesListPage({ mode = 'SALES' }) {
  const navigate = useNavigate();
  const { company } = useAuth();
  const [invoices, setInvoices] = useState([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('ALL');
  const [paymentFilter, setPaymentFilter] = useState('ALL');
  const [noteTypeFilter, setNoteTypeFilter] = useState('CREDIT_NOTE');

  const docTypeQuery = mode === 'SALES' ? 'SALES' : mode === 'QUOTATION' ? 'QUOTATION' : noteTypeFilter;

  const load = () => {
    setLoading(true);
    const params = new URLSearchParams();
    params.set('docType', docTypeQuery);
    if (statusFilter !== 'ALL') params.set('status', statusFilter);
    if (paymentFilter !== 'ALL') params.set('paymentStatus', paymentFilter);
    if (search.trim()) params.set('search', search.trim());

    apiRequest(`/sales?${params.toString()}`)
      .then((d) => setInvoices(d.invoices || []))
      .catch(() => {})
      .finally(() => setLoading(false));
  };

  useEffect(() => {
    load();
  }, [docTypeQuery, statusFilter, paymentFilter]);

  const handleConvertQuotation = async (id) => {
    try {
      const res = await apiRequest(`/sales/${id}/convert-to-invoice`, { method: 'POST' });
      navigate(`/sales/${res.invoiceId}`);
    } catch (err) {
      alert(err.message);
    }
  };

  const handleExportCsv = async () => {
    const csv = await apiRequest('/reports/export/csv?type=sales');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'techx-sales-register.csv';
    a.click();
    URL.revokeObjectURL(url);
  };

  const title =
    mode === 'SALES'
      ? 'Sales Invoices'
      : mode === 'QUOTATION'
      ? 'Quotations & Estimates'
      : 'Credit & Debit Notes';

  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="font-headline text-headline-lg">{title}</h1>
          <p className="text-body-md text-light-on-surface-variant">
            Manage finalized GST documents, drafts, payments, and CA exports.
          </p>
        </div>
        <div className="flex items-center gap-2.5">
          <button
            type="button"
            onClick={handleExportCsv}
            className="inline-flex items-center gap-2 h-10 px-4 rounded-md border border-light-outline-variant bg-light-surface-container-lowest hover:bg-light-surface-container font-label text-label-md"
          >
            <Download className="w-4 h-4" />
            <span>Export CSV</span>
          </button>
          <Link
            to={`/sales/new?docType=${mode === 'QUOTATION' ? 'QUOTATION' : mode === 'NOTES' ? noteTypeFilter : 'TAX_INVOICE'}`}
            className="inline-flex items-center gap-2 h-10 px-4 rounded-md bg-light-primary text-light-on-primary hover:bg-light-on-primary-container font-label text-label-md"
          >
            <FilePlus2 className="w-4 h-4" />
            <span>{mode === 'QUOTATION' ? 'New Quotation' : mode === 'NOTES' ? 'New Note' : 'Create Invoice'}</span>
          </Link>
        </div>
      </div>

      {/* Filters */}
      <div className="bg-light-surface-container-lowest border border-light-outline-variant rounded-lg p-4 flex flex-wrap items-center gap-3">
        {mode === 'NOTES' && (
          <div className="flex rounded-md bg-light-surface-container p-1">
            <button
              type="button"
              onClick={() => setNoteTypeFilter('CREDIT_NOTE')}
              className={`px-3 py-1 rounded-sm font-label text-label-md ${noteTypeFilter === 'CREDIT_NOTE' ? 'bg-light-surface-container-lowest shadow-sm' : ''}`}
            >
              Credit Notes
            </button>
            <button
              type="button"
              onClick={() => setNoteTypeFilter('DEBIT_NOTE')}
              className={`px-3 py-1 rounded-sm font-label text-label-md ${noteTypeFilter === 'DEBIT_NOTE' ? 'bg-light-surface-container-lowest shadow-sm' : ''}`}
            >
              Debit Notes
            </button>
          </div>
        )}

        <div className="relative flex-1 min-w-[220px]">
          <Search className="w-4 h-4 text-light-outline absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && load()}
            placeholder="Search invoice # or customer GSTIN..."
            className="w-full h-9 pl-9 pr-3 rounded-md border border-light-outline-variant bg-light-surface text-body-sm"
          />
        </div>

        <select
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value)}
          className="h-9 px-3 rounded-md border border-light-outline-variant bg-light-surface text-body-sm"
        >
          <option value="ALL">Status: All</option>
          <option value="FINALIZED">Finalized</option>
          <option value="DRAFT">Draft</option>
          <option value="CONVERTED">Converted</option>
          <option value="CANCELLED">Cancelled</option>
        </select>

        {mode === 'SALES' && (
          <select
            value={paymentFilter}
            onChange={(e) => setPaymentFilter(e.target.value)}
            className="h-9 px-3 rounded-md border border-light-outline-variant bg-light-surface text-body-sm"
          >
            <option value="ALL">Payment: All</option>
            <option value="PAID">Paid</option>
            <option value="PARTIAL">Partial</option>
            <option value="UNPAID">Unpaid</option>
            <option value="OVERDUE">Overdue</option>
          </select>
        )}

        <button
          type="button"
          onClick={load}
          className="h-9 px-4 rounded-md border border-light-outline-variant bg-light-surface hover:bg-light-surface-container font-label text-label-md"
        >
          Apply
        </button>
      </div>

      {/* Table */}
      <div className="bg-light-surface-container-lowest border border-light-outline-variant rounded-lg overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="bg-light-surface-container border-b border-light-outline-variant">
                <th className="px-4 py-3 font-label text-label-md text-light-on-surface-variant">Document #</th>
                <th className="px-4 py-3 font-label text-label-md text-light-on-surface-variant">Date</th>
                <th className="px-4 py-3 font-label text-label-md text-light-on-surface-variant">Customer & GSTIN</th>
                <th className="px-4 py-3 font-label text-label-md text-light-on-surface-variant text-right">Total</th>
                <th className="px-4 py-3 font-label text-label-md text-light-on-surface-variant text-right">Balance</th>
                <th className="px-4 py-3 font-label text-label-md text-light-on-surface-variant">Status</th>
                <th className="px-4 py-3 font-label text-label-md text-light-on-surface-variant text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-light-outline-variant">
              {loading ? (
                <tr><td colSpan={7} className="px-4 py-8 text-center text-body-sm text-light-on-surface-variant">Loading documents...</td></tr>
              ) : invoices.length === 0 ? (
                <tr><td colSpan={7} className="px-4 py-8 text-center text-body-sm text-light-on-surface-variant">No documents found.</td></tr>
              ) : (
                invoices.map((inv) => (
                  <tr key={inv.id} className="hover:bg-light-surface-container-low">
                    <td className="px-4 py-3.5 font-mono text-mono-sm">
                      <Link to={`/sales/${inv.id}`} className="text-light-primary hover:underline">
                        {inv.invoice_number}
                      </Link>
                    </td>
                    <td className="px-4 py-3.5 text-body-sm text-light-on-surface-variant tabular-nums">
                      {formatDate(inv.invoice_date)}
                    </td>
                    <td className="px-4 py-3.5">
                      <div className="text-body-md font-medium">{inv.party_name}</div>
                      <div className="font-mono text-mono-sm text-light-outline">{inv.party_gstin || 'Unregistered / B2C'}</div>
                    </td>
                    <td className="px-4 py-3.5 text-right font-medium tabular-nums">{formatINR(inv.grand_total)}</td>
                    <td className="px-4 py-3.5 text-right tabular-nums text-body-sm">
                      {formatINR(inv.balance_due)}
                    </td>
                    <td className="px-4 py-3.5">
                      <Badge dot variant={statusVariant(inv.status === 'FINALIZED' && mode === 'SALES' ? inv.payment_status : inv.status)}>
                        {inv.status === 'FINALIZED' && mode === 'SALES' ? inv.payment_status : inv.status}
                      </Badge>
                    </td>
                    <td className="px-4 py-3.5 text-right">
                      <div className="inline-flex items-center gap-2">
                        <Link to={`/sales/${inv.id}`} className="px-2.5 py-1 rounded border border-light-outline-variant text-label-sm hover:bg-light-surface-container">
                          Open
                        </Link>
                        {company?.whatsapp_enabled !== 0 && inv.public_token && (
                          <a
                            href={buildWhatsAppUrl({
                              phone: inv.party_phone,
                              message: buildWhatsAppMessage({
                                template:
                                  inv.payment_status === 'OVERDUE'
                                    ? company?.whatsapp_reminder_template
                                    : company?.whatsapp_invoice_template,
                                mode: inv.payment_status === 'OVERDUE' ? 'REMINDER' : 'INVOICE',
                                invoice: inv,
                                company: company || {},
                                shareUrl: `${window.location.origin}/preview/${inv.public_token}`,
                              }),
                            })}
                            target="_blank"
                            rel="noopener noreferrer"
                            title={inv.payment_status === 'OVERDUE' ? 'Send Overdue Reminder on WhatsApp' : 'Send on WhatsApp'}
                            className="inline-flex items-center gap-1 px-2 py-1 rounded border border-emerald-300 bg-emerald-50 text-emerald-800 hover:bg-emerald-100 text-label-sm"
                          >
                            <MessageCircle className="w-3 h-3" /> WA
                          </a>
                        )}
                        {inv.status === 'DRAFT' && (
                          <Link to={`/sales/${inv.id}/edit`} className="px-2.5 py-1 rounded border border-light-primary/40 text-light-primary text-label-sm hover:bg-light-primary-container">
                            Edit
                          </Link>
                        )}
                        {mode === 'QUOTATION' && inv.status !== 'CONVERTED' && (
                          <button
                            type="button"
                            onClick={() => handleConvertQuotation(inv.id)}
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-light-primary-container text-light-primary text-label-sm hover:bg-light-primary hover:text-light-on-primary"
                          >
                            <ArrowRightLeft className="w-3 h-3" /> Convert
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
      </div>
    </div>
  );
}

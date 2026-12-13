import React, { useEffect, useMemo, useState } from 'react';
import { confirmAction, toast, loadError } from '../components/ui/feedback.jsx';
import { Link, useSearchParams } from 'react-router-dom';
import { AlertTriangle, CheckCircle2, Download, FileCode2, FileJson, FileUp, Info, XCircle } from 'lucide-react';
import { apiRequest, openBlob } from '../api/client.js';
import { Badge } from '../components/ui/Badge.jsx';
import { formatDate, formatINR } from '../utils/format.js';
import { BusinessReports } from '../components/reports/BusinessReports.jsx';
import { BranchComparison } from '../components/reports/BranchComparison.jsx';
import { getActiveBranchId } from '../api/client.js';
import { useBranches } from '../utils/branches.js';

function triggerDownload(content, filename, mimeType) {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

const GST_TABS = ['GSTR1', 'GSTR3B', 'GSTR2B', 'HSN', 'SALES', 'PURCHASES'];

function GstReports({ initialTab = 'GSTR1' }) {
  const [data, setData] = useState(null);
  const [tab, setTab] = useState(GST_TABS.includes(initialTab) ? initialTab : 'GSTR1'); // GSTR1 | GSTR3B | GSTR2B | HSN | SALES | PURCHASES
  useEffect(() => {
    if (GST_TABS.includes(initialTab)) setTab(initialTab);
  }, [initialTab]);
  const [g2bFrom, setG2bFrom] = useState('');
  const [g2bTo, setG2bTo] = useState('');
  const [g2bBusy, setG2bBusy] = useState(false);
  const [g2bErr, setG2bErr] = useState('');
  const [g2bResult, setG2bResult] = useState(null);
  const [fixBusy, setFixBusy] = useState(null);
  const applyFix = async (row, idx) => {
    const a = row.suggestion?.action;
    if (!a) return;
    const what = a.type === 'SET_INVOICE_NO' ? `Change supplier invoice no. on ${row.bookBillNumber} from "${row.bookInvoiceNumber}" to "${a.value}"?` : `Change ${row.supplierName}'s GSTIN to ${a.value}?`;
    if (!await confirmAction(what)) return;
    setFixBusy(idx);
    try {
      const res = await apiRequest('/reports/gstr2b/apply-fix', { method: 'POST', body: a });
      setG2bResult((prev) => {
        const rows = prev.rows.map((r) => (r === row ? { ...r, status: 'MATCHED', fixed: true, suggestion: { text: `Fixed: ${res.message}` } } : r));
        const count = (st) => rows.filter((r) => r.status === st).length;
        return { ...prev, rows, summary: { ...prev.summary, matchedCount: count('MATCHED'), probableCount: count('PROBABLE_MATCH') } };
      });
    } catch (err) {
      toast.error(err.message || 'Could not apply the fix.');
    } finally {
      setFixBusy(null);
    }
  };
  const [g2bFilter, setG2bFilter] = useState('ALL');
  const [zipBusy, setZipBusy] = useState(false);

  const g2bFilteredRows = useMemo(() => {
    const rows = g2bResult?.rows || [];
    if (g2bFilter === 'ALL') return rows;
    return rows.filter((r) => r.status === g2bFilter);
  }, [g2bResult, g2bFilter]);

  const handleGstr2bUpload = async (file) => {
    if (!file) return;
    setG2bErr('');
    setG2bBusy(true);
    try {
      const fd = new FormData();
      fd.append('file', file);
      if (g2bFrom) fd.append('fromDate', g2bFrom);
      if (g2bTo) fd.append('toDate', g2bTo);
      if (gstin) fd.append('gstin', gstin);
      const res = await apiRequest('/reports/gstr2b/reconcile', {
        method: 'POST',
        body: fd,
        isFormData: true,
      });
      setG2bResult(res);
    } catch (err) {
      setG2bErr(err.message);
    } finally {
      setG2bBusy(false);
    }
  };

  const handleRunSample2b = async () => {
    setG2bErr('');
    setG2bBusy(true);
    try {
      const sampleRows = (data?.purchaseRegister || []).slice(0, 5).map((r) => ({
        gstin: r.vendor_gstin || '27AABCB3456D1Z4',
        supplierName: r.vendor_name,
        invoiceNumber: r.vendor_invoice_no,
        invoiceDate: String(r.bill_date || '').slice(0, 10),
        taxable: Number(r.taxable_total || 0),
        cgst: Number(r.cgst_total || 0),
        sgst: Number(r.sgst_total || 0),
        igst: Number(r.igst_total || 0),
        grandTotal: Number(r.grand_total || 0),
      }));
      sampleRows.push({
        gstin: '27AAACT9999K1Z2',
        supplierName: 'Sample Unrecorded Supplier Pvt Ltd',
        invoiceNumber: 'SUP/25-26/884',
        invoiceDate: new Date().toISOString().slice(0, 10),
        taxable: 10000,
        cgst: 900,
        sgst: 900,
        igst: 0,
        grandTotal: 11800,
      });
      const res = await apiRequest('/reports/gstr2b/reconcile', {
        method: 'POST',
        body: {
          rows: sampleRows,
          gstin: gstin || undefined,
          fromDate: g2bFrom || undefined,
          toDate: g2bTo || undefined,
        },
      });
      setG2bResult(res);
    } catch (err) {
      setG2bErr(err.message);
    } finally {
      setG2bBusy(false);
    }
  };

  const exportG2bCsv = () => {
    if (!g2bResult?.rows?.length) return;
    const header = 'Status,GSTIN,Supplier,Invoice No,Date,2B Taxable,2B ITC,Book Bill #,Book Taxable,Book ITC,ITC Variance,What to do\n';
    const body = g2bResult.rows
      .map(
        (r) =>
          `"${r.status}","${r.gstin || ''}","${r.supplierName || ''}","${r.invoiceNumber || ''}","${r.invoiceDate || ''}",${r.twoBTaxable},${r.twoBItc},"${r.bookBillNumber || ''}",${r.bookTaxable},${r.bookItc},${r.itcVariance},"${String(r.suggestion?.text || '').replace(/"/g, '""')}"`
      )
      .join('\n');
    triggerDownload(header + body, 'techx-gstr2b-reconciliation.csv', 'text/csv;charset=utf-8;');
  };

  const [gstMonth, setGstMonth] = useState(() => new Date().toISOString().slice(0, 7));
  // GST is filed per GSTIN: with branches in several states, pick the registration to report on.
  const [regs, setRegs] = useState(null);
  const [gstin, setGstin] = useState('');
  useEffect(() => {
    apiRequest('/reports/gst-registrations')
      .then((r) => {
        const list = r.registrations || [];
        setRegs(list);
        if (list.length > 1) {
          const active = getActiveBranchId();
          const mine = list.find((g) => g.branches.some((b) => String(b.id) === String(active)));
          setGstin((mine || list[0]).gstin || '');
        }
      })
      .catch(() => setRegs([]));
  }, []);
  const multiReg = (regs || []).length > 1;
  const gq = gstin ? `gstin=${encodeURIComponent(gstin)}` : 'branchId=all';
  const regTag = gstin && multiReg ? `-${gstin}` : '';
  useEffect(() => {
    if (regs === null) return;
    setData(null);
    apiRequest(`/reports/gstr1?month=${gstMonth}&${gq}`).then(setData).catch(loadError);
    setCheck(null);
    apiRequest(`/reports/gstr1/check?month=${gstMonth}&${gq}`).then(setCheck).catch(() => {});
  }, [gstMonth, gq, regs]);
  const [check, setCheck] = useState(null);
  const [showAllIssues, setShowAllIssues] = useState(false);
  const fyStart = () => {
    const d = new Date();
    const y = d.getMonth() >= 3 ? d.getFullYear() : d.getFullYear() - 1;
    return `${y}-04-01`;
  };
  const [tally, setTally] = useState({ open: false, from: fyStart(), to: new Date().toISOString().slice(0, 10), type: 'all', busy: false });

  const exportCsv = async (type) => {
    const csv = await apiRequest(`/reports/export/csv?type=${type}&${gq}`, { rawText: true });
    triggerDownload(csv, `techx-${type}-register${regTag}.csv`, 'text/csv;charset=utf-8;');
  };

  const exportGstr1Json = async () => {
    if (multiReg && !gstin) {
      toast.error('Pick one GST registration first: each GSTIN files its own GSTR-1.');
      return;
    }
    const jsonText = await apiRequest(`/reports/gstr1/json?month=${gstMonth}&${gq}`, { rawText: true });
    triggerDownload(jsonText, `gstr1${regTag}-${gstMonth}.json`, 'application/json;charset=utf-8;');
  };

  const exportEinvoiceJson = async () => {
    if (multiReg && !gstin) {
      toast.error('Pick one GST registration first: e-invoices are generated per GSTIN.');
      return;
    }
    const jsonText = await apiRequest(`/reports/export/einvoice?${gq}`, { rawText: true });
    triggerDownload(jsonText, `techx-einvoice-irn${regTag}.json`, 'application/json;charset=utf-8;');
  };

  const exportTallyXml = async (part = 'all') => {
    setTally((t) => ({ ...t, busy: true }));
    try {
      const q = new URLSearchParams({ type: tally.type, part, from: tally.from, to: tally.to, ...(gstin ? { gstin } : { branchId: 'all' }) });
      const xml = await apiRequest(`/reports/export/tally-xml?${q}`, { rawText: true });
      triggerDownload(xml, `tally-${part === 'masters' ? 'ledgers' : tally.type}${regTag}-${tally.from}-to-${tally.to}.xml`, 'application/xml;charset=utf-8;');
    } catch (err) {
      toast.error(err.message || 'Unable to export Tally XML.');
    } finally {
      setTally((t) => ({ ...t, busy: false }));
    }
  };

  const exportInvoicesZip = async () => {
    setZipBusy(true);
    try {
      await openBlob(`/reports/export/invoices-zip?${gq}`, `techx-finalized-invoices${regTag}.zip`);
    } catch (err) {
      toast.error(err.message || 'Unable to export PDF ZIP.');
    } finally {
      setZipBusy(false);
    }
  };

  if (!data) return <div className="py-12 text-center text-light-on-surface-variant">Loading GST reports...</div>;

  const g3b = data.gstr3b || {
    outward: { taxable: 0, cgst: 0, sgst: 0, igst: 0, totalTax: 0 },
    itc: { cgst: 0, sgst: 0, igst: 0, totalItc: 0 },
    netPayable: { cgst: 0, sgst: 0, igst: 0, totalPayable: 0 },
  };
  const hsnList = data.hsnSummary || [];

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div>
          <h2 className="font-headline text-headline-md">GST Returns</h2>
          <p className="text-body-md text-light-on-surface-variant">
            GSTR-1, GSTR-3B ITC offset, HSN Table 12 summary, GST portal JSON, and Tally XML exports.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <button type="button" onClick={() => exportCsv('sales')} className="inline-flex items-center gap-1.5 h-9 px-3.5 rounded-md border border-light-outline-variant bg-light-surface-container-lowest font-label text-label-md">
            <Download className="w-4 h-4" /> Sales CSV
          </button>
          <button type="button" onClick={() => exportCsv('purchases')} className="inline-flex items-center gap-1.5 h-9 px-3.5 rounded-md border border-light-outline-variant bg-light-surface-container-lowest font-label text-label-md">
            <Download className="w-4 h-4" /> Purchase CSV
          </button>
          <button type="button" onClick={exportGstr1Json} className="inline-flex items-center gap-1.5 h-9 px-3.5 rounded-md border border-light-outline-variant bg-light-surface-container-lowest font-label text-label-md">
            <FileJson className="w-4 h-4 text-light-primary" /> GSTR-1 JSON
          </button>
          <button type="button" onClick={exportEinvoiceJson} className="inline-flex items-center gap-1.5 h-9 px-3.5 rounded-md border border-light-outline-variant bg-light-surface-container-lowest font-label text-label-md">
            <FileJson className="w-4 h-4 text-light-primary" /> e-Invoice (IRN) JSON
          </button>
          <button type="button" onClick={() => setTally((t) => ({ ...t, open: !t.open }))} className="inline-flex items-center gap-1.5 h-9 px-3.5 rounded-md bg-light-primary text-light-on-primary font-label text-label-md">
            <FileCode2 className="w-4 h-4" /> Tally Prime XML
          </button>
          <button
            type="button"
            disabled={zipBusy}
            onClick={exportInvoicesZip}
            className="inline-flex items-center gap-1.5 h-9 px-3.5 rounded-md border border-light-outline-variant bg-light-surface-container-lowest font-label text-label-md disabled:opacity-60"
          >
            <Download className="w-4 h-4 text-light-primary" /> {zipBusy ? 'Zipping PDFs...' : 'All PDFs (ZIP)'}
          </button>
        </div>
      </div>

      {tally.open && (
        <div className="bg-light-surface-container-lowest border border-light-outline-variant rounded-lg p-4 flex flex-col gap-3">
          <div>
            <div className="font-title text-title-md">Export to Tally Prime (for your CA)</div>
            <p className="text-body-sm text-light-on-surface-variant">
              One XML file with the ledgers (customers, suppliers, GST, bank / cash, expense heads) and the vouchers (sales, purchases, returns, receipts, payments, expenses) with bill-wise references.
              In Tally Prime: <strong>Import → Transactions</strong>, pick the file, and choose <em>Ignore duplicates</em> for existing ledgers.
            </p>
          </div>
          <div className="flex flex-wrap items-end gap-3">
            <label className="flex flex-col gap-1 font-label text-label-sm">From
              <input type="date" value={tally.from} onChange={(e) => setTally({ ...tally, from: e.target.value })} className="h-9 px-3 rounded-md border border-light-outline-variant bg-light-surface text-body-sm" />
            </label>
            <label className="flex flex-col gap-1 font-label text-label-sm">To
              <input type="date" value={tally.to} onChange={(e) => setTally({ ...tally, to: e.target.value })} className="h-9 px-3 rounded-md border border-light-outline-variant bg-light-surface text-body-sm" />
            </label>
            <label className="flex flex-col gap-1 font-label text-label-sm">Include
              <select value={tally.type} onChange={(e) => setTally({ ...tally, type: e.target.value })} className="h-9 px-3 rounded-md border border-light-outline-variant bg-light-surface text-body-sm">
                <option value="all">Everything</option>
                <option value="sales">Sales &amp; notes only</option>
                <option value="purchases">Purchases &amp; returns only</option>
                <option value="payments">Receipts, payments &amp; expenses only</option>
              </select>
            </label>
            <button type="button" disabled={tally.busy} onClick={() => exportTallyXml('all')} className="inline-flex items-center gap-1.5 h-9 px-3.5 rounded-md bg-light-primary text-light-on-primary font-label text-label-md disabled:opacity-60">
              <Download className="w-4 h-4" /> {tally.busy ? 'Preparing…' : 'Download XML'}
            </button>
            <button type="button" disabled={tally.busy} onClick={() => exportTallyXml('masters')} className="inline-flex items-center gap-1.5 h-9 px-3.5 rounded-md border border-light-outline-variant font-label text-label-md disabled:opacity-60">
              Ledgers only
            </button>
          </div>
          <p className="text-body-sm text-light-on-surface-variant">If Tally says a ledger does not exist, import the <em>Ledgers only</em> file first (Import → Masters), then the full file.</p>
        </div>
      )}

      <div className="flex flex-wrap items-center gap-3">
        <label className="flex items-center gap-2 font-label text-label-md">
          Return period
          <input type="month" value={gstMonth} onChange={(e) => e.target.value && setGstMonth(e.target.value)} className="h-9 px-3 rounded-md border border-light-outline-variant bg-light-surface text-body-sm" />
        </label>
        {multiReg && (
          <label className="flex items-center gap-2 font-label text-label-md">
            GST registration
            <select value={gstin} onChange={(e) => setGstin(e.target.value)} className="h-9 px-3 rounded-md border border-light-outline-variant bg-light-surface text-body-sm max-w-[360px]">
              {regs.map((g) => (
                <option key={g.gstin || 'none'} value={g.gstin || ''} disabled={!g.gstin}>
                  {g.gstin || 'No GSTIN'} · {g.stateName || g.stateCode || ''} · {g.branches.map((b) => b.name).join(', ')}
                </option>
              ))}
              <option value="">All registrations (combined, view only)</option>
            </select>
          </label>
        )}
        <span className="text-body-sm text-light-on-surface-variant">
          GSTR-1, GSTR-3B, HSN and the JSON export cover only documents dated in this month
          {multiReg ? (gstin ? `, for the branches filing under ${gstin}. Exports above follow this registration.` : '. Combined figures are for review only: file each GSTIN separately.') : '.'}
        </span>
      </div>

      {check && (
        <div className={`p-4 rounded-lg border flex flex-col gap-2 text-body-sm ${check.errors ? 'border-light-error/40 bg-light-error/5' : check.warnings ? 'border-warning/40 bg-warning/5' : 'border-success/40 bg-success/5'}`}>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 font-title text-title-sm">
              {check.errors ? <XCircle className="w-5 h-5 text-light-error" /> : check.warnings ? <AlertTriangle className="w-5 h-5 text-warning" /> : <CheckCircle2 className="w-5 h-5 text-success" />}
              {check.errors
                ? `GSTR-1 check: ${check.errors} problem${check.errors > 1 ? 's' : ''} the GST portal will reject`
                : check.warnings
                  ? `GSTR-1 check: ready to file, ${check.warnings} thing${check.warnings > 1 ? 's' : ''} to review`
                  : `GSTR-1 check: no problems in ${check.documents} document${check.documents === 1 ? '' : 's'}. Ready to file.`}
            </div>
            <button type="button" onClick={exportGstr1Json} className="inline-flex items-center gap-1.5 h-8 px-3 rounded-md bg-light-primary text-light-on-primary font-label text-label-sm">
              <FileJson className="w-4 h-4" /> {check.errors ? 'Download JSON anyway' : 'Download GSTR-1 JSON'}
            </button>
          </div>
          {check.issues.length > 0 && (
            <ul className="flex flex-col divide-y divide-light-outline-variant">
              {(showAllIssues ? check.issues : check.issues.slice(0, 6)).map((i, idx) => (
                <li key={idx} className="py-2 flex flex-col sm:flex-row sm:items-start gap-1 sm:gap-3">
                  <span className={`shrink-0 text-label-sm font-semibold ${i.level === 'error' ? 'text-light-error' : 'text-warning'}`}>{i.level === 'error' ? 'Fix' : 'Check'}</span>
                  <span className="shrink-0 font-mono text-mono-sm sm:w-36 truncate">{i.ref}</span>
                  <span className="flex-1">
                    {i.message} <span className="text-light-on-surface-variant">{i.fix}</span>
                  </span>
                  {i.link && <Link to={i.link} className="shrink-0 text-light-primary font-label text-label-sm hover:underline">Open →</Link>}
                </li>
              ))}
            </ul>
          )}
          {check.issues.length > 6 && (
            <button type="button" onClick={() => setShowAllIssues((v) => !v)} className="self-start text-light-primary font-label text-label-sm hover:underline">
              {showAllIssues ? 'Show fewer' : `Show all ${check.issues.length}`}
            </button>
          )}
          <p className="text-light-on-surface-variant">Upload the JSON at gst.gov.in → Returns → GSTR-1 → Prepare offline → Upload. Includes B2B, B2CL, B2CS, credit / debit notes, exports, nil-rated, HSN (B2B and B2C tabs) and Table 13 documents issued.</p>
        </div>
      )}

      <div className="grid grid-cols-1 sm:grid-cols-4 gap-4">
        <div className="bg-light-surface-container-lowest border border-light-outline-variant rounded-lg p-4">
          <div className="font-label text-label-md text-light-on-surface-variant">Taxable Outward</div>
          <div className="font-headline text-headline-md tabular-nums mt-1">{formatINR(data.summary.taxableOutward)}</div>
        </div>
        <div className="bg-light-surface-container-lowest border border-light-outline-variant rounded-lg p-4">
          <div className="font-label text-label-md text-light-on-surface-variant">Output GST Total</div>
          <div className="font-headline text-headline-md tabular-nums mt-1">{formatINR(g3b.outward.totalTax)}</div>
        </div>
        <div className="bg-light-surface-container-lowest border border-light-outline-variant rounded-lg p-4">
          <div className="font-label text-label-md text-light-on-surface-variant">Eligible Input ITC</div>
          <div className="font-headline text-headline-md tabular-nums text-success mt-1">{formatINR(g3b.itc.totalItc)}</div>
        </div>
        <div className="bg-light-surface-container-lowest border border-light-outline-variant rounded-lg p-4">
          <div className="font-label text-label-md text-light-on-surface-variant">Net GSTR-3B Payable</div>
          <div className="font-headline text-headline-md tabular-nums text-light-primary mt-1">{formatINR(g3b.netPayable.totalPayable)}</div>
        </div>
      </div>

      <div className="flex flex-wrap rounded-md bg-light-surface-container p-1 w-fit gap-1">
        {[
          { id: 'GSTR1', label: 'GSTR-1 Categories' },
          { id: 'GSTR3B', label: 'GSTR-3B Summary' },
          { id: 'GSTR2B', label: 'GSTR-2B Reconcile' },
          { id: 'HSN', label: `HSN Summary (${hsnList.length})` },
          { id: 'SALES', label: `Sales (${data.salesRegister.length})` },
          { id: 'PURCHASES', label: `Purchases (${data.purchaseRegister.length})` },
        ].map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => setTab(t.id)}
            className={`px-3.5 py-1.5 rounded-sm font-label text-label-md ${tab === t.id ? 'bg-light-surface-container-lowest shadow-sm text-light-on-surface' : 'text-light-on-surface-variant'}`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {tab === 'GSTR1' && (
        <div className="bg-light-surface-container-lowest border border-light-outline-variant rounded-lg overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="bg-light-surface-container border-b border-light-outline-variant">
                <th className="px-4 py-3 font-label text-label-md">GSTR-1 Table</th>
                <th className="px-4 py-3 font-label text-label-md text-right">Records</th>
                <th className="px-4 py-3 font-label text-label-md text-right">Taxable Value</th>
                <th className="px-4 py-3 font-label text-label-md text-right">CGST</th>
                <th className="px-4 py-3 font-label text-label-md text-right">SGST</th>
                <th className="px-4 py-3 font-label text-label-md text-right">IGST</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-light-outline-variant">
              {data.categories.map((c) => (
                <tr key={c.table}>
                  <td className="px-4 py-3.5 font-medium">{c.table}</td>
                  <td className="px-4 py-3.5 text-right tabular-nums">{c.records}</td>
                  <td className="px-4 py-3.5 text-right tabular-nums">{formatINR(c.taxable)}</td>
                  <td className="px-4 py-3.5 text-right tabular-nums">{formatINR(c.cgst)}</td>
                  <td className="px-4 py-3.5 text-right tabular-nums">{formatINR(c.sgst)}</td>
                  <td className="px-4 py-3.5 text-right tabular-nums">{formatINR(c.igst)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {tab === 'GSTR3B' && (
        <div className="bg-light-surface-container-lowest border border-light-outline-variant rounded-lg overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="bg-light-surface-container border-b border-light-outline-variant">
                <th className="px-4 py-3 font-label text-label-md">GSTR-3B Section</th>
                <th className="px-4 py-3 font-label text-label-md text-right">CGST</th>
                <th className="px-4 py-3 font-label text-label-md text-right">SGST</th>
                <th className="px-4 py-3 font-label text-label-md text-right">IGST</th>
                <th className="px-4 py-3 font-label text-label-md text-right">Total</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-light-outline-variant">
              {g3b.table31 && (
                <>
                  <tr>
                    <td className="px-4 py-3.5 text-body-sm text-light-on-surface-variant" colSpan={5}>
                      3.1(a) taxable value {formatINR(g3b.table31.a_taxable.taxable)} · 3.1(b) zero-rated (exports) {formatINR(g3b.table31.b_zeroRated.taxable)} · 3.1(c) nil / exempt {formatINR(g3b.table31.c_nilExempt.taxable)}
                      {(g3b.table31.advances11A?.amount > 0 || g3b.table31.advancesAdjusted11B?.amount > 0) && <> · Advances for services: received {formatINR(g3b.table31.advances11A.amount)} (11A tax {formatINR(g3b.table31.advances11A.cgst + g3b.table31.advances11A.sgst + g3b.table31.advances11A.igst)}), adjusted {formatINR(g3b.table31.advancesAdjusted11B.amount)} (11B), net tax included in 3.1(a)</>}
                      {g3b.table31.d_reverseCharge?.total > 0 && <> · 3.1(d) reverse charge: value {formatINR(g3b.table31.d_reverseCharge.taxable)}, tax {formatINR(g3b.table31.d_reverseCharge.total)} (paid in cash, included in payable)</>}
                    </td>
                  </tr>
                </>
              )}
              <tr>
                <td className="px-4 py-3.5 font-medium">3.1(a) Outward Taxable Supplies (Output GST)</td>
                <td className="px-4 py-3.5 text-right tabular-nums">{formatINR(g3b.outward.cgst)}</td>
                <td className="px-4 py-3.5 text-right tabular-nums">{formatINR(g3b.outward.sgst)}</td>
                <td className="px-4 py-3.5 text-right tabular-nums">{formatINR(g3b.outward.igst)}</td>
                <td className="px-4 py-3.5 text-right tabular-nums font-semibold">{formatINR(g3b.outward.totalTax)}</td>
              </tr>
              <tr>
                <td className="px-4 py-3.5 font-medium text-success">
                  4(C) Net ITC (bills &amp; eligible expenses{Number(g3b.itcReversedOnPurchaseReturns || 0) > 0 ? `, less ${formatINR(g3b.itcReversedOnPurchaseReturns)} reversed on purchase returns` : ''})
                </td>
                <td className="px-4 py-3.5 text-right tabular-nums text-success">{formatINR(g3b.itc.cgst)}</td>
                <td className="px-4 py-3.5 text-right tabular-nums text-success">{formatINR(g3b.itc.sgst)}</td>
                <td className="px-4 py-3.5 text-right tabular-nums text-success">{formatINR(g3b.itc.igst)}</td>
                <td className="px-4 py-3.5 text-right tabular-nums font-semibold text-success">{formatINR(g3b.itc.totalItc)}</td>
              </tr>
              <tr className="bg-light-surface-container/60">
                <td className="px-4 py-3.5 font-semibold">6.1 Tax payable in cash (after Sec 49 set-off)</td>
                <td className="px-4 py-3.5 text-right tabular-nums font-semibold">{formatINR(g3b.netPayable.cgst)}</td>
                <td className="px-4 py-3.5 text-right tabular-nums font-semibold">{formatINR(g3b.netPayable.sgst)}</td>
                <td className="px-4 py-3.5 text-right tabular-nums font-semibold">{formatINR(g3b.netPayable.igst)}</td>
                <td className="px-4 py-3.5 text-right tabular-nums font-bold text-light-primary">{formatINR(g3b.netPayable.totalPayable)}</td>
              </tr>
              {g3b.creditCarriedForward && g3b.creditCarriedForward.total > 0 && (
                <tr>
                  <td className="px-4 py-3.5 font-medium">ITC carried forward to next month</td>
                  <td className="px-4 py-3.5 text-right tabular-nums">{formatINR(g3b.creditCarriedForward.cgst)}</td>
                  <td className="px-4 py-3.5 text-right tabular-nums">{formatINR(g3b.creditCarriedForward.sgst)}</td>
                  <td className="px-4 py-3.5 text-right tabular-nums">{formatINR(g3b.creditCarriedForward.igst)}</td>
                  <td className="px-4 py-3.5 text-right tabular-nums font-semibold">{formatINR(g3b.creditCarriedForward.total)}</td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      )}

      {tab === 'HSN' && (
        <div className="bg-light-surface-container-lowest border border-light-outline-variant rounded-lg overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="bg-light-surface-container border-b border-light-outline-variant">
                <th className="px-4 py-3 font-label text-label-md">HSN / SAC</th>
                <th className="px-4 py-3 font-label text-label-md">UQC</th>
                <th className="px-4 py-3 font-label text-label-md text-right">GST %</th>
                <th className="px-4 py-3 font-label text-label-md text-right">Total Qty</th>
                <th className="px-4 py-3 font-label text-label-md text-right">Taxable</th>
                <th className="px-4 py-3 font-label text-label-md text-right">CGST</th>
                <th className="px-4 py-3 font-label text-label-md text-right">SGST</th>
                <th className="px-4 py-3 font-label text-label-md text-right">IGST</th>
                <th className="px-4 py-3 font-label text-label-md text-right">Total Value</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-light-outline-variant">
              {hsnList.length === 0 ? (
                <tr><td colSpan={9} className="px-4 py-8 text-center text-body-sm text-light-on-surface-variant">No finalized HSN rows yet.</td></tr>
              ) : (
                hsnList.map((h, i) => (
                  <tr key={i}>
                    <td className="px-4 py-3 font-mono text-mono-sm font-medium">{h.hsn_sac}</td>
                    <td className="px-4 py-3 text-body-sm">{h.unit}</td>
                    <td className="px-4 py-3 text-right tabular-nums">{h.gst_rate}%</td>
                    <td className="px-4 py-3 text-right tabular-nums">{h.qty}</td>
                    <td className="px-4 py-3 text-right tabular-nums">{formatINR(h.taxable_value)}</td>
                    <td className="px-4 py-3 text-right tabular-nums">{formatINR(h.cgst)}</td>
                    <td className="px-4 py-3 text-right tabular-nums">{formatINR(h.sgst)}</td>
                    <td className="px-4 py-3 text-right tabular-nums">{formatINR(h.igst)}</td>
                    <td className="px-4 py-3 text-right tabular-nums font-medium">{formatINR(h.total_value)}</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      )}

      {tab === 'SALES' && (
        <div className="bg-light-surface-container-lowest border border-light-outline-variant rounded-lg overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="bg-light-surface-container border-b border-light-outline-variant">
                <th className="px-4 py-3 font-label text-label-md">Invoice #</th>
                <th className="px-4 py-3 font-label text-label-md">Date</th>
                <th className="px-4 py-3 font-label text-label-md">Customer</th>
                <th className="px-4 py-3 font-label text-label-md text-right">Taxable</th>
                <th className="px-4 py-3 font-label text-label-md text-right">Total</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-light-outline-variant">
              {data.salesRegister.map((r) => (
                <tr key={r.id}>
                  <td className="px-4 py-3 font-mono text-mono-sm text-light-primary">{r.invoice_number}</td>
                  <td className="px-4 py-3 text-body-sm">{formatDate(r.invoice_date)}</td>
                  <td className="px-4 py-3">{r.party_name}</td>
                  <td className="px-4 py-3 text-right tabular-nums">{formatINR(r.taxable_total)}</td>
                  <td className="px-4 py-3 text-right tabular-nums font-medium">{formatINR(r.grand_total)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {tab === 'PURCHASES' && (
        <div className="bg-light-surface-container-lowest border border-light-outline-variant rounded-lg overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="bg-light-surface-container border-b border-light-outline-variant">
                <th className="px-4 py-3 font-label text-label-md">Bill #</th>
                <th className="px-4 py-3 font-label text-label-md">Date</th>
                <th className="px-4 py-3 font-label text-label-md">Vendor</th>
                <th className="px-4 py-3 font-label text-label-md text-right">Taxable</th>
                <th className="px-4 py-3 font-label text-label-md text-right">ITC GST</th>
                <th className="px-4 py-3 font-label text-label-md text-right">Total</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-light-outline-variant">
              {data.purchaseRegister.map((r) => (
                <tr key={r.id}>
                  <td className="px-4 py-3 font-mono text-mono-sm">{r.bill_number}</td>
                  <td className="px-4 py-3 text-body-sm">{formatDate(r.bill_date)}</td>
                  <td className="px-4 py-3">{r.vendor_name}</td>
                  <td className="px-4 py-3 text-right tabular-nums">{formatINR(r.taxable_total)}</td>
                  <td className="px-4 py-3 text-right tabular-nums text-success">
                    {formatINR(Number(r.cgst_total) + Number(r.sgst_total) + Number(r.igst_total))}
                  </td>
                  <td className="px-4 py-3 text-right tabular-nums font-medium">{formatINR(r.grand_total)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {tab === 'GSTR2B' && (
        <div className="flex flex-col gap-4">
          <div className="bg-light-surface-container-lowest border border-light-outline-variant rounded-xl p-5 flex flex-col gap-4">
            <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
              <div>
                <h3 className="font-title text-title-md">GSTR-2B ITC Reconciliation</h3>
                <p className="text-body-sm text-light-on-surface-variant">
                  Upload official GSTN GSTR-2B JSON or Excel/CSV to match supplier invoices against your approved Purchase Bills.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <input
                  type="date"
                  value={g2bFrom}
                  onChange={(e) => setG2bFrom(e.target.value)}
                  className="h-9 px-2.5 rounded-md border border-light-outline-variant bg-light-surface text-body-sm"
                  title="Optional books From Date"
                />
                <input
                  type="date"
                  value={g2bTo}
                  onChange={(e) => setG2bTo(e.target.value)}
                  className="h-9 px-2.5 rounded-md border border-light-outline-variant bg-light-surface text-body-sm"
                  title="Optional books To Date"
                />
                <label className="h-9 px-3.5 rounded-md bg-light-primary text-light-on-primary font-label text-label-md inline-flex items-center gap-1.5 cursor-pointer">
                  <FileUp className="w-4 h-4" />
                  <span>{g2bBusy ? 'Matching...' : 'Upload GSTR-2B (.json / .xlsx / .csv)'}</span>
                  <input
                    type="file"
                    accept=".json,.csv,.xlsx,application/json,text/csv"
                    className="hidden"
                    onChange={(e) => {
                      const f = e.target.files?.[0];
                      if (f) handleGstr2bUpload(f);
                      e.target.value = '';
                    }}
                  />
                </label>
                <button
                  type="button"
                  disabled={g2bBusy}
                  onClick={handleRunSample2b}
                  className="h-9 px-3 rounded-md border border-light-outline-variant bg-light-surface hover:bg-light-surface-container font-label text-label-sm"
                >
                  Run Sample Demo
                </button>
                {g2bResult?.rows?.length > 0 && (
                  <button
                    type="button"
                    onClick={exportG2bCsv}
                    className="h-9 px-3 rounded-md border border-light-outline-variant bg-light-surface hover:bg-light-surface-container font-label text-label-sm inline-flex items-center gap-1"
                  >
                    <Download className="w-3.5 h-3.5" /> Export CSV
                  </button>
                )}
              </div>
            </div>
            {g2bErr && <div className="p-3 rounded-md bg-light-error-container text-light-on-error-container text-body-sm">{g2bErr}</div>}
          </div>

          {g2bResult && (
            <>
              <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
                <div className="bg-light-surface-container-lowest border border-light-outline-variant rounded-xl p-4">
                  <div className="text-label-sm font-label text-light-on-surface-variant">Matched Invoices</div>
                  <div className="font-headline text-headline-md text-success mt-1 tabular-nums">{g2bResult.summary.matchedCount}</div>
                </div>
                <div className="bg-light-surface-container-lowest border border-light-outline-variant rounded-xl p-4">
                  <div className="text-label-sm font-label text-light-on-surface-variant">Amount Mismatch</div>
                  <div className="font-headline text-headline-md text-warning mt-1 tabular-nums">{g2bResult.summary.mismatchCount}</div>
                </div>
                <div className="bg-light-surface-container-lowest border border-light-outline-variant rounded-xl p-4">
                  <div className="text-label-sm font-label text-light-on-surface-variant">Missing in Books / 2B</div>
                  <div className="font-headline text-headline-md mt-1 tabular-nums">
                    {g2bResult.summary.missingInBooksCount} / {g2bResult.summary.missingIn2bCount}
                  </div>
                </div>
                <div className="bg-light-surface-container-lowest border border-light-outline-variant rounded-xl p-4">
                  <div className="text-label-sm font-label text-light-on-surface-variant">ITC at Risk / Variance</div>
                  <div className="font-headline text-headline-md text-light-error mt-1 tabular-nums">{formatINR(g2bResult.summary.itcAtRisk)}</div>
                </div>
              </div>

              <div className="flex flex-wrap gap-1.5">
                {[
                  { id: 'ALL', label: `All (${g2bResult.rows.length})` },
                  { id: 'MATCHED', label: `Matched (${g2bResult.summary.matchedCount})` },
                  { id: 'PROBABLE_MATCH', label: `Probable match (${g2bResult.summary.probableCount || 0})` },
                  { id: 'AMOUNT_MISMATCH', label: `Mismatch (${g2bResult.summary.mismatchCount})` },
                  { id: 'MISSING_IN_BOOKS', label: `Missing in Books (${g2bResult.summary.missingInBooksCount})` },
                  { id: 'MISSING_IN_2B', label: `Missing in 2B (${g2bResult.summary.missingIn2bCount})` },
                ].map((f) => (
                  <button
                    key={f.id}
                    type="button"
                    onClick={() => setG2bFilter(f.id)}
                    className={`h-8 px-3 rounded-full text-label-sm font-label border ${
                      g2bFilter === f.id
                        ? 'bg-light-primary text-light-on-primary border-light-primary'
                        : 'bg-light-surface text-light-on-surface-variant border-light-outline-variant'
                    }`}
                  >
                    {f.label}
                  </button>
                ))}
              </div>

              <div className="bg-light-surface-container-lowest border border-light-outline-variant rounded-lg overflow-x-auto">
                <table className="w-full text-left border-collapse text-body-sm">
                  <thead className="bg-light-surface-container border-b border-light-outline-variant text-label-sm font-label text-light-on-surface-variant">
                    <tr>
                      <th className="p-3">Status</th>
                      <th className="p-3">Supplier & GSTIN</th>
                      <th className="p-3">Supplier Inv #</th>
                      <th className="p-3">Book Bill #</th>
                      <th className="p-3 text-right">2B ITC</th>
                      <th className="p-3 text-right">Book ITC</th>
                      <th className="p-3 text-right">Variance</th>
                      <th className="p-3 min-w-[260px]">What to do</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-light-outline-variant">
                    {g2bFilteredRows.length === 0 ? (
                      <tr><td colSpan={8} className="p-6 text-center text-light-on-surface-variant">No rows match this status.</td></tr>
                    ) : (
                      g2bFilteredRows.map((r, i) => (
                        <tr key={i}>
                          <td className="p-3">
                            <Badge variant={r.status === 'MATCHED' ? 'success' : ['AMOUNT_MISMATCH', 'PROBABLE_MATCH'].includes(r.status) ? 'warning' : 'error'}>
                              {r.fixed ? 'FIXED' : r.status.replace(/_/g, ' ')}
                            </Badge>
                          </td>
                          <td className="p-3">
                            <div className="font-medium">{r.supplierName || '—'}</div>
                            <div className="font-mono text-mono-sm text-light-outline">{r.gstin || '—'}</div>
                          </td>
                          <td className="p-3 font-mono text-mono-sm">
                            {r.invoiceNumber}
                            {r.docKind === 'CREDIT_NOTE' && <span className="ml-1 rounded bg-amber-100 px-1 font-label text-[10px] text-amber-800" title="Supplier credit note / purchase return: reduces ITC">CN</span>}
                            {r.docKind === 'DEBIT_NOTE' && <span className="ml-1 rounded bg-sky-100 px-1 font-label text-[10px] text-sky-800" title="Supplier debit note: adds ITC">DN</span>}
                          </td>
                          <td className="p-3 font-mono text-mono-sm">{r.bookBillNumber || '—'}</td>
                          <td className="p-3 text-right tabular-nums">{formatINR(r.twoBItc)}</td>
                          <td className="p-3 text-right tabular-nums">{formatINR(r.bookItc)}</td>
                          <td className="p-3 text-right tabular-nums font-medium">{formatINR(r.itcVariance)}</td>
                          <td className="p-3 text-body-sm">
                            <div className="text-light-on-surface-variant">{r.suggestion?.text}</div>
                            {r.suggestion?.action?.link && (
                              <Link to={r.suggestion.action.link} className="inline-block mt-1 text-light-primary font-label text-label-sm hover:underline">{r.suggestion.action.label} →</Link>
                            )}
                            {r.suggestion?.action && !r.suggestion.action.link && (
                              <button type="button" disabled={fixBusy === i} onClick={() => applyFix(r, i)} className="mt-1 h-7 px-2.5 rounded-md bg-light-primary text-light-on-primary font-label text-label-sm disabled:opacity-60">
                                {fixBusy === i ? 'Fixing…' : r.suggestion.action.label}
                              </button>
                            )}
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </>
          )}
        </div>
      )}
    </div>
  );
}


export function ReportsPage() {
  // Sidebar links open a specific screen: ?view=gst&tab=GSTR1 | GSTR3B | GSTR2B, ?view=business&report=balance-sheet
  const [params, setParams] = useSearchParams();
  const { branches } = useBranches();
  const showBranches = branches.length > 1;
  const raw = String(params.get('view') || 'business').toUpperCase();
  const view = raw === 'GST' ? 'GST' : raw === 'BRANCHES' && showBranches ? 'BRANCHES' : 'BUSINESS';
  const setView = (v) => setParams({ view: v.toLowerCase() });
  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 no-print">
        <div>
          <h1 className="font-headline text-headline-lg">Reports</h1>
          <p className="text-body-md text-light-on-surface-variant">Business reports, Balance Sheet, Trading P&L, cash & bank book, plus GST returns (GSTR-1, GSTR-3B, GSTR-2B, HSN) and Tally / portal exports.</p>
        </div>
        <div className="inline-flex rounded-md bg-light-surface-container p-1 text-label-md" role="tablist">
          {[['BUSINESS', 'Business reports'], ...(showBranches ? [['BRANCHES', 'Branch comparison']] : []), ['GST', 'GST returns & exports']].map(([v, l]) => (
            <button key={v} type="button" role="tab" aria-selected={view === v} onClick={() => setView(v)} className={`px-3 py-1.5 rounded-sm ${view === v ? 'bg-light-surface-container-lowest shadow-sm font-semibold' : ''}`}>{l}</button>
          ))}
        </div>
      </div>
      {view === 'BRANCHES' ? <BranchComparison /> : view === 'BUSINESS' ? <BusinessReports initialReport={params.get('report') || 'summary'} /> : <GstReports initialTab={String(params.get('tab') || 'GSTR1').toUpperCase()} />}
    </div>
  );
}

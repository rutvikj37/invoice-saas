import React, { useEffect, useState } from 'react';
import { Download, FileCode2, FileJson, Info } from 'lucide-react';
import { apiRequest } from '../api/client.js';
import { formatDate, formatINR } from '../utils/format.js';
import { BusinessReports } from '../components/reports/BusinessReports.jsx';

function triggerDownload(content, filename, mimeType) {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

function GstReports() {
  const [data, setData] = useState(null);
  const [tab, setTab] = useState('GSTR1'); // GSTR1 | GSTR3B | HSN | SALES | PURCHASES

  useEffect(() => {
    apiRequest('/reports/gstr1').then(setData).catch(() => {});
  }, []);

  const exportCsv = async (type) => {
    const csv = await apiRequest(`/reports/export/csv?type=${type}`, { rawText: true });
    triggerDownload(csv, `techx-${type}-register.csv`, 'text/csv;charset=utf-8;');
  };

  const exportGstr1Json = async () => {
    const jsonText = await apiRequest('/reports/gstr1/json', { rawText: true });
    triggerDownload(jsonText, 'techx-gstr1-export.json', 'application/json;charset=utf-8;');
  };

  const exportTallyXml = async () => {
    const xml = await apiRequest('/reports/export/tally-xml', { rawText: true });
    triggerDownload(xml, 'techx-tally-vouchers.xml', 'application/xml;charset=utf-8;');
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
          <button type="button" onClick={exportTallyXml} className="inline-flex items-center gap-1.5 h-9 px-3.5 rounded-md bg-light-primary text-light-on-primary font-label text-label-md">
            <FileCode2 className="w-4 h-4" /> Tally XML
          </button>
        </div>
      </div>

      <div className="p-4 rounded-lg bg-info-container text-on-info-container flex items-start gap-3 text-body-sm">
        <Info className="w-5 h-5 shrink-0 mt-0.5" />
        <div>
          <strong>GSTR-1 / GSTR-3B & Tally Preparation:</strong> Organizes your finalized outward supplies, HSN codes, and approved input tax credit (ITC) for CA review and offline GSTN/Tally import.
        </div>
      </div>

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
        <div className="bg-light-surface-container-lowest border border-light-outline-variant rounded-lg overflow-hidden">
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
        <div className="bg-light-surface-container-lowest border border-light-outline-variant rounded-lg overflow-hidden">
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
              <tr>
                <td className="px-4 py-3.5 font-medium">3.1(a) Outward Taxable Supplies (Output GST)</td>
                <td className="px-4 py-3.5 text-right tabular-nums">{formatINR(g3b.outward.cgst)}</td>
                <td className="px-4 py-3.5 text-right tabular-nums">{formatINR(g3b.outward.sgst)}</td>
                <td className="px-4 py-3.5 text-right tabular-nums">{formatINR(g3b.outward.igst)}</td>
                <td className="px-4 py-3.5 text-right tabular-nums font-semibold">{formatINR(g3b.outward.totalTax)}</td>
              </tr>
              <tr>
                <td className="px-4 py-3.5 font-medium text-success">4(A) Eligible ITC (Purchase Bills &amp; ITC Expenses)</td>
                <td className="px-4 py-3.5 text-right tabular-nums text-success">{formatINR(g3b.itc.cgst)}</td>
                <td className="px-4 py-3.5 text-right tabular-nums text-success">{formatINR(g3b.itc.sgst)}</td>
                <td className="px-4 py-3.5 text-right tabular-nums text-success">{formatINR(g3b.itc.igst)}</td>
                <td className="px-4 py-3.5 text-right tabular-nums font-semibold text-success">{formatINR(g3b.itc.totalItc)}</td>
              </tr>
              <tr className="bg-light-surface-container/60">
                <td className="px-4 py-3.5 font-semibold">6.1 Net Tax Payable (After ITC Offset)</td>
                <td className="px-4 py-3.5 text-right tabular-nums font-semibold">{formatINR(g3b.netPayable.cgst)}</td>
                <td className="px-4 py-3.5 text-right tabular-nums font-semibold">{formatINR(g3b.netPayable.sgst)}</td>
                <td className="px-4 py-3.5 text-right tabular-nums font-semibold">{formatINR(g3b.netPayable.igst)}</td>
                <td className="px-4 py-3.5 text-right tabular-nums font-bold text-light-primary">{formatINR(g3b.netPayable.totalPayable)}</td>
              </tr>
            </tbody>
          </table>
        </div>
      )}

      {tab === 'HSN' && (
        <div className="bg-light-surface-container-lowest border border-light-outline-variant rounded-lg overflow-hidden">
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
        <div className="bg-light-surface-container-lowest border border-light-outline-variant rounded-lg overflow-hidden">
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
        <div className="bg-light-surface-container-lowest border border-light-outline-variant rounded-lg overflow-hidden">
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
    </div>
  );
}


export function ReportsPage() {
  const [view, setView] = useState('BUSINESS');
  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 no-print">
        <div>
          <h1 className="font-headline text-headline-lg">Reports</h1>
          <p className="text-body-md text-light-on-surface-variant">22 business reports plus GST returns (GSTR-1, GSTR-3B, HSN) and Tally / portal exports.</p>
        </div>
        <div className="inline-flex rounded-md bg-light-surface-container p-1 text-label-md" role="tablist">
          {[['BUSINESS', 'Business reports'], ['GST', 'GST returns & exports']].map(([v, l]) => (
            <button key={v} type="button" role="tab" aria-selected={view === v} onClick={() => setView(v)} className={`px-3 py-1.5 rounded-sm ${view === v ? 'bg-light-surface-container-lowest shadow-sm font-semibold' : ''}`}>{l}</button>
          ))}
        </div>
      </div>
      {view === 'BUSINESS' ? <BusinessReports /> : <GstReports />}
    </div>
  );
}

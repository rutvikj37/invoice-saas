import React, { useEffect, useMemo, useState } from 'react';
import { confirmAction, toast, loadError } from '../ui/feedback.jsx';
import { BarChart3, Download, Mail, Printer, Send } from 'lucide-react';
import { apiRequest, downloadText } from '../../api/client.js';
import { useAuth } from '../../context/AuthContext.jsx';
import { Modal } from '../common/Modal.jsx';
import { formatDateSlash, formatMoney, formatNumberIN } from '../../utils/format.js';
import { BranchFilter, branchName, branchParam, useReportBranch } from './BranchFilter.jsx';

function ymd(d) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

export function presetRange(key) {
  const now = new Date();
  const y = now.getFullYear();
  const m = now.getMonth();
  const fyStart = m >= 3 ? y : y - 1;
  const q = Math.floor(((m + 9) % 12) / 3); // FY quarter index 0..3
  const qStartMonth = (3 + q * 3) % 12;
  const qStartYear = qStartMonth >= 3 ? fyStart : fyStart + 1;
  switch (key) {
    case 'THIS_MONTH': return [ymd(new Date(y, m, 1)), ymd(new Date(y, m + 1, 0))];
    case 'LAST_MONTH': return [ymd(new Date(y, m - 1, 1)), ymd(new Date(y, m, 0))];
    case 'THIS_QUARTER': return [ymd(new Date(qStartYear, qStartMonth, 1)), ymd(new Date(qStartYear, qStartMonth + 3, 0))];
    case 'LAST_FY': return [`${fyStart - 1}-04-01`, `${fyStart}-03-31`];
    case 'THIS_FY':
    default: return [`${fyStart}-04-01`, `${fyStart + 1}-03-31`];
  }
}

export const PRESETS = [
  ['THIS_MONTH', 'This month'],
  ['LAST_MONTH', 'Last month'],
  ['THIS_QUARTER', 'This quarter'],
  ['THIS_FY', 'This FY'],
  ['LAST_FY', 'Last FY'],
  ['CUSTOM', 'Custom'],
];

function cellValue(col, v) {
  if (v === null || v === undefined || v === '') return '';
  if (col.type === 'money') return formatMoney(v);
  if (col.type === 'number') return Number(v).toLocaleString('en-IN', { maximumFractionDigits: 3 });
  if (col.type === 'percent') return `${formatNumberIN(v)}%`;
  if (col.type === 'date') return formatDateSlash(v);
  return String(v);
}

export function BusinessReports({ initialReport = 'summary' }) {
  const { company, user } = useAuth();
  const [catalog, setCatalog] = useState([]);
  const [active, setActive] = useState(initialReport);
  useEffect(() => {
    if (initialReport) setActive(initialReport);
  }, [initialReport]);
  const [preset, setPreset] = useState('THIS_FY');
  const [range, setRange] = useState(presetRange('THIS_FY'));
  const [report, setReport] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [emailOpen, setEmailOpen] = useState(false);
  const [emailTo, setEmailTo] = useState(company?.email || user?.email || '');
  const [emailMsg, setEmailMsg] = useState('');
  const { branchId, setBranchId, branches, access } = useReportBranch();
  const bq = branchParam(branchId);

  useEffect(() => {
    apiRequest('/reports/business/catalog').then((d) => setCatalog(d.catalog || [])).catch(loadError);
  }, []);

  useEffect(() => {
    setLoading(true);
    setError('');
    apiRequest(`/reports/business/${active}?from=${range[0]}&to=${range[1]}&${bq}`)
      .then((d) => setReport(d.report))
      .catch((e) => setError(e.message))
      .finally(() => setLoading(false));
  }, [active, range, bq]);

  const title = useMemo(() => catalog.flatMap((g) => g.reports).find((r) => r.key === active)?.title || 'Report', [catalog, active]);

  const exportCsv = async () => {
    const csv = await apiRequest(`/reports/business/${active}?from=${range[0]}&to=${range[1]}&format=csv&${bq}`, { rawText: true });
    const code = branchId !== 'all' && !report?.companyWide ? `-${branches.find((b) => String(b.id) === String(branchId))?.code || branchId}` : '';
    downloadText(csv, `${active}${code}-${range[0]}-to-${range[1]}.csv`);
  };

  const sendEmail = async () => {
    setEmailMsg('');
    try {
      const r = await apiRequest(`/reports/business/${active}/email`, { method: 'POST', body: { to: emailTo, from: range[0], toDate: range[1], branchId } });
      setEmailMsg(`Sent to ${r.sentTo}.`);
      setTimeout(() => setEmailOpen(false), 1200);
    } catch (e) {
      setEmailMsg(e.message);
    }
  };

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
      <nav className="lg:col-span-3 bg-light-surface-container-lowest border border-light-outline-variant rounded-lg p-3 flex flex-col gap-3 no-print" aria-label="Reports">
        {catalog.map((g) => (
          <div key={g.group}>
            <div className="px-2 pb-1 font-label text-label-sm text-light-outline uppercase tracking-wide">{g.group}</div>
            {g.reports.map((r) => (
              <button
                key={r.key}
                type="button"
                onClick={() => setActive(r.key)}
                aria-current={active === r.key ? 'page' : undefined}
                className={`w-full text-left px-2.5 py-1.5 rounded-md text-body-sm ${active === r.key ? 'bg-light-primary-container text-light-on-primary-container font-medium' : 'hover:bg-light-surface-container'}`}
              >
                {r.title}
              </button>
            ))}
          </div>
        ))}
      </nav>

      <section className="lg:col-span-9 flex flex-col gap-4">
        <div className="bg-light-surface-container-lowest border border-light-outline-variant rounded-lg p-4 flex flex-wrap items-end justify-between gap-3 no-print">
          <div className="flex flex-wrap items-end gap-2">
            <label className="flex flex-col gap-1">
              <span className="font-label text-label-sm">Period</span>
              <select
                value={preset}
                onChange={(e) => {
                  setPreset(e.target.value);
                  if (e.target.value !== 'CUSTOM') setRange(presetRange(e.target.value));
                }}
                className="h-9 px-3 rounded-md border border-light-outline-variant bg-light-surface text-body-sm"
              >
                {PRESETS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
              </select>
            </label>
            <BranchFilter value={branchId} onChange={setBranchId} branches={branches} access={access} />
            <label className="flex flex-col gap-1">
              <span className="font-label text-label-sm">From</span>
              <input type="date" value={range[0]} onChange={(e) => { setPreset('CUSTOM'); setRange([e.target.value, range[1]]); }} className="h-9 px-3 rounded-md border border-light-outline-variant bg-light-surface text-body-sm" />
            </label>
            <label className="flex flex-col gap-1">
              <span className="font-label text-label-sm">To</span>
              <input type="date" value={range[1]} onChange={(e) => { setPreset('CUSTOM'); setRange([range[0], e.target.value]); }} className="h-9 px-3 rounded-md border border-light-outline-variant bg-light-surface text-body-sm" />
            </label>
          </div>
          <div className="flex gap-2">
            <button type="button" onClick={exportCsv} className="inline-flex items-center gap-1.5 h-9 px-3 rounded-md border border-light-outline-variant text-label-md"><Download className="w-4 h-4" /> CSV</button>
            <button type="button" onClick={() => window.print()} className="inline-flex items-center gap-1.5 h-9 px-3 rounded-md border border-light-outline-variant text-label-md"><Printer className="w-4 h-4" /> Print / PDF</button>
            <button type="button" onClick={() => { setEmailMsg(''); setEmailOpen(true); }} className="inline-flex items-center gap-1.5 h-9 px-3 rounded-md bg-light-primary text-light-on-primary text-label-md"><Mail className="w-4 h-4" /> Email</button>
          </div>
        </div>

        <div className="bg-light-surface-container-lowest border border-light-outline-variant rounded-lg overflow-hidden">
          <div className="px-5 py-4 border-b border-light-outline-variant">
            <h2 className="font-title text-title-lg inline-flex items-center gap-2"><BarChart3 className="w-5 h-5" /> {title}</h2>
            <p className="text-body-sm text-light-on-surface-variant">{company?.legal_name}{branches.length > 1 ? ` · ${report?.companyWide ? 'Whole company' : branchName(branches, branchId, access)}` : ''} · {formatDateSlash(range[0])} – {formatDateSlash(range[1])}{report?.note ? ` · ${report.note}` : ''}</p>
          </div>
          {error ? (
            <p className="p-5 text-body-sm text-light-error" role="alert">{error}</p>
          ) : loading && !report ? (
            <p className="p-5 text-body-sm text-light-on-surface-variant">Loading…</p>
          ) : report ? (
            <div className={`overflow-x-auto ${loading ? 'opacity-60' : ''}`}>
              <table className="w-full text-left border-collapse text-body-sm">
                <thead>
                  <tr className="bg-light-surface-container">
                    {report.columns.map((c) => (
                      <th key={c.key} className={`px-4 py-2.5 font-label text-label-md text-light-on-surface-variant whitespace-nowrap ${['money', 'number', 'percent'].includes(c.type) ? 'text-right' : ''}`}>{c.label}</th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-light-outline-variant">
                  {report.rows.length === 0 ? (
                    <tr><td colSpan={report.columns.length} className="px-4 py-8 text-center text-light-on-surface-variant">No data for this period.</td></tr>
                  ) : (
                    report.rows.map((r, i) => (
                      <tr key={i} className={r.section ? 'bg-light-surface-container-low' : ''}>
                        {report.columns.map((c) => (
                          <td
                            key={c.key}
                            className={`px-4 py-2 tabular-nums ${['money', 'number', 'percent'].includes(c.type) ? 'text-right' : ''} ${r.bold || r.section ? 'font-semibold' : ''} ${c.type === 'money' && Number(r[c.key]) < 0 ? 'text-light-error' : ''}`}
                          >
                            {r.type === 'number' && c.key === 'value' ? Number(r[c.key]).toLocaleString('en-IN') : cellValue(c, r[c.key])}
                          </td>
                        ))}
                      </tr>
                    ))
                  )}
                </tbody>
                {report.totals && report.rows.length > 0 && (
                  <tfoot>
                    <tr className="border-t-2 border-light-outline font-semibold bg-light-surface-container-low">
                      {report.columns.map((c) => (
                        <td key={c.key} className={`px-4 py-2.5 tabular-nums ${['money', 'number', 'percent'].includes(c.type) ? 'text-right' : ''}`}>{cellValue(c, report.totals[c.key])}</td>
                      ))}
                    </tr>
                  </tfoot>
                )}
              </table>
            </div>
          ) : null}
        </div>
      </section>

      <Modal
        open={emailOpen}
        title={`Email ${title}`}
        onClose={() => setEmailOpen(false)}
        footer={
          <>
            <button type="button" onClick={() => setEmailOpen(false)} className="h-9 px-4 rounded-md border border-light-outline-variant text-label-md">Cancel</button>
            <button type="button" onClick={sendEmail} className="inline-flex items-center gap-1.5 h-9 px-4 rounded-md bg-light-primary text-light-on-primary text-label-md"><Send className="w-3.5 h-3.5" /> Send</button>
          </>
        }
      >
        <label className="flex flex-col gap-1">
          <span className="font-label text-label-md">Send to</span>
          <input type="email" value={emailTo} onChange={(e) => setEmailTo(e.target.value)} className="h-9 px-3 rounded-md border border-light-outline-variant bg-light-surface" />
        </label>
        <p className="mt-2 text-body-sm text-light-on-surface-variant">The report is sent as a table in the email with a CSV attached.</p>
        {emailMsg && <p className="mt-2 text-body-sm" role="status">{emailMsg}</p>}
      </Modal>
    </div>
  );
}

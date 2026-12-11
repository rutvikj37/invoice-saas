import React, { useEffect, useState } from 'react';
import { confirmAction, toast, loadError } from '../ui/feedback.jsx';
import { CalendarClock } from 'lucide-react';
import { apiRequest } from '../../api/client.js';
import { Toggle } from '../common/Modal.jsx';
import { formatDate } from '../../utils/format.js';

/**
 * Financial year: shows the current FY, turns automatic 1 April rollover on/off,
 * and lets the owner start the next FY by hand (previewing every series).
 */
export function FinancialYearPanel({ canManage, autoValue, onAutoChange, onRolled }) {
  const [info, setInfo] = useState(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');
  const [showPreview, setShowPreview] = useState(false);

  const load = () => apiRequest('/company/financial-year').then(setInfo).catch((e) => setMsg(e.message));
  useEffect(() => {
    load();
  }, []);

  const rollover = async () => {
    if (!info) return;
    if (!await confirmAction(`Start ${info.nextFinancialYear} now?\n\nNew documents will be numbered in ${info.nextFinancialYear}, and every series with {FY} in its prefix restarts at 1. Documents already issued are not changed.`)) return;
    setBusy(true);
    setMsg('');
    try {
      const r = await apiRequest('/company/financial-year/rollover', { method: 'POST', body: { toFy: info.nextFinancialYear } });
      setMsg(`Started ${r.toFy}. ${r.reset.length} series restarted${r.kept.length ? `, ${r.kept.length} kept counting (no {FY} in prefix)` : ''}.`);
      onRolled?.(r.company);
      load();
    } catch (e) {
      setMsg(e.message);
    } finally {
      setBusy(false);
    }
  };

  if (!info) return null;
  const nextIsFuture = info.nextFinancialYear && info.todayFinancialYear && info.nextFinancialYear > info.todayFinancialYear;

  return (
    <div className="rounded-lg border border-light-outline-variant p-4 flex flex-col gap-3">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex items-start gap-3">
          <CalendarClock className="w-5 h-5 text-light-primary mt-0.5" />
          <div>
            <div className="font-title text-title-sm">Financial year: {info.financialYear}</div>
            <div className="text-body-sm text-light-on-surface-variant">
              Today falls in {info.todayFinancialYear}. Documents always take the FY of their own date — a 28 March invoice entered in April stays in the old year with the old year's numbering.
            </div>
          </div>
        </div>
        {canManage && (
          <button
            type="button"
            disabled={busy}
            onClick={rollover}
            className="h-9 px-4 rounded-md border border-light-outline-variant text-label-md disabled:opacity-50"
            title={nextIsFuture ? 'Only needed if you want to start early' : ''}
          >
            {busy ? 'Starting…' : `Start ${info.nextFinancialYear}`}
          </button>
        )}
      </div>

      {info.behind && (
        <div className="p-2.5 rounded-md bg-warning/10 border border-warning/30 text-body-sm">
          Your company is still in {info.financialYear} but today is in {info.todayFinancialYear}. {canManage ? 'Turn on automatic rollover or start the new year now.' : 'Ask the owner to start the new year.'}
        </div>
      )}

      <Toggle
        checked={Boolean(autoValue)}
        disabled={!canManage}
        onChange={onAutoChange}
        label="Start the new financial year automatically on 1 April"
        description="On the first login on or after 1 April the FY moves forward and every series with {FY} in its prefix restarts at 001. Save settings to apply."
      />

      <button type="button" onClick={() => setShowPreview((v) => !v)} className="self-start text-label-sm text-light-primary underline">
        {showPreview ? 'Hide' : 'Show'} what changes in {info.nextFinancialYear}
      </button>
      {showPreview && (
        <div className="overflow-x-auto border border-light-outline-variant rounded-md">
          <table className="w-full text-body-sm min-w-[480px]">
            <thead className="bg-light-surface-container text-left text-label-md">
              <tr>
                <th className="px-3 py-2">Series</th>
                <th className="px-3 py-2">Next number now</th>
                <th className="px-3 py-2">First number in {info.nextFinancialYear}</th>
              </tr>
            </thead>
            <tbody>
              {info.series.map((s) => (
                <tr key={s.series} className="border-t border-light-outline-variant">
                  <td className="px-3 py-1.5">{s.series}</td>
                  <td className="px-3 py-1.5 font-mono text-mono-sm">{s.nextNumber}</td>
                  <td className="px-3 py-1.5 font-mono text-mono-sm">
                    {s.afterRollover}
                    {!s.resetsEachYear && <span className="ml-2 font-sans text-label-sm text-warning">keeps counting — add {'{FY}'} to the prefix to restart yearly</span>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {info.history?.length > 0 && (
        <div className="text-body-sm text-light-on-surface-variant">
          Past rollovers:{' '}
          {info.history.map((h) => `${h.from_fy || '—'} → ${h.to_fy} (${h.trigger_type === 'AUTO' ? 'automatic' : h.by_name || 'manual'}, ${formatDate(h.created_at)})`).join('; ')}
        </div>
      )}
      {msg && <div className="text-body-sm">{msg}</div>}
    </div>
  );
}

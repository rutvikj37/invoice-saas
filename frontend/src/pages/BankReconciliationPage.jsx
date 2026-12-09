import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowLeft, Save, Upload } from 'lucide-react';
import { apiRequest } from '../api/client.js';
import { formatINR } from '../utils/format.js';

const today = () => new Date(Date.now() + 330 * 60000).toISOString().slice(0, 10);
const key = (l) => `${l.source}:${l.sourceId}`;

/** Turns "05/11/2026", "5-Nov-2026", "2026-11-05" into 2026-11-05. */
function parseDate(v) {
  const s = String(v || '').trim();
  let m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
  if (m) return `${m[1]}-${m[2].padStart(2, '0')}-${m[3].padStart(2, '0')}`;
  m = s.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{2,4})/);
  if (m) return `${m[3].length === 2 ? `20${m[3]}` : m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`;
  const d = new Date(s);
  return Number.isNaN(d.getTime()) ? null : new Date(d.getTime() + 330 * 60000).toISOString().slice(0, 10);
}
const num = (v) => Number(String(v || '').replace(/[^0-9.-]/g, '')) || 0;

/** Reads a bank statement CSV: finds the date, debit/withdrawal and credit/deposit (or amount) columns. */
function parseStatement(text) {
  const rows = text.split(/\r?\n/).map((r) => r.split(/,(?=(?:[^"]*"[^"]*")*[^"]*$)/).map((c) => c.replace(/^"|"$/g, '').trim()));
  const hi = rows.findIndex((r) => r.some((c) => /date/i.test(c)) && r.some((c) => /debit|withdraw|credit|deposit|amount/i.test(c)));
  if (hi < 0) throw new Error('Could not find the Date and Debit/Credit columns in this file.');
  const h = rows[hi].map((c) => c.toLowerCase());
  const di = h.findIndex((c) => c.includes('date') && !c.includes('value'));
  const dr = h.findIndex((c) => /debit|withdraw/.test(c));
  const cr = h.findIndex((c) => /credit|deposit/.test(c));
  const am = h.findIndex((c) => /^amount|amount$/.test(c));
  const out = [];
  for (const r of rows.slice(hi + 1)) {
    const date = parseDate(r[di]);
    if (!date) continue;
    const inflow = cr >= 0 ? num(r[cr]) : am >= 0 && num(r[am]) > 0 ? num(r[am]) : 0;
    const outflow = dr >= 0 ? num(r[dr]) : am >= 0 && num(r[am]) < 0 ? -num(r[am]) : 0;
    if (inflow || outflow) out.push({ date, inflow: Math.abs(inflow), outflow: Math.abs(outflow) });
  }
  return out;
}

export function BankReconciliationPage() {
  const [accounts, setAccounts] = useState([]);
  const [accountId, setAccountId] = useState('');
  const [asOf, setAsOf] = useState(today());
  const [data, setData] = useState(null);
  const [dates, setDates] = useState({});
  const [showCleared, setShowCleared] = useState(false);
  const [msg, setMsg] = useState('');
  const [busy, setBusy] = useState(false);
  const fileRef = useRef(null);

  useEffect(() => {
    apiRequest('/accounts')
      .then((r) => {
        const money = (r.accounts || []).filter((a) => a.kind === 'BANK' || a.kind === 'CASH');
        setAccounts(money);
        const bank = money.find((a) => a.kind === 'BANK') || money[0];
        if (bank) setAccountId(String(bank.id));
      })
      .catch((e) => setMsg(e.message));
  }, []);

  const load = () => {
    if (!accountId) return;
    setData(null);
    apiRequest(`/accounts/${accountId}/reconcile?asOf=${asOf}`)
      .then((r) => {
        setData(r);
        setDates(Object.fromEntries(r.lines.map((l) => [key(l), l.bankDate || ''])));
      })
      .catch((e) => setMsg(e.message));
  };
  useEffect(load, [accountId, asOf]); // eslint-disable-line react-hooks/exhaustive-deps

  const totals = useMemo(() => {
    if (!data) return null;
    const open = data.lines.filter((l) => !dates[key(l)]);
    const inn = open.reduce((t, l) => t + l.inflow, 0);
    const out = open.reduce((t, l) => t + l.outflow, 0);
    return { inn, out, bank: data.booksBalance - inn + out };
  }, [data, dates]);
  const dirty = data && data.lines.some((l) => (l.bankDate || '') !== (dates[key(l)] || ''));

  const save = async () => {
    setBusy(true);
    setMsg('');
    try {
      const items = data.lines.filter((l) => (l.bankDate || '') !== (dates[key(l)] || '')).map((l) => ({ source: l.source, sourceId: l.sourceId, bankDate: dates[key(l)] || null }));
      const r = await apiRequest(`/accounts/${accountId}/reconcile`, { method: 'POST', body: { items } });
      setMsg(`Saved ${r.saved} bank date(s).`);
      load();
    } catch (e) {
      setMsg(e.message);
    } finally {
      setBusy(false);
    }
  };

  // Match statement lines to uncleared book entries: same amount and direction, date within 7 days.
  const importStatement = async (file) => {
    setMsg('');
    try {
      const stmt = parseStatement(await file.text());
      const next = { ...dates };
      const used = new Set();
      let matched = 0;
      for (const s of stmt) {
        const cand = data.lines
          .filter((l) => !next[key(l)] && !used.has(key(l)))
          .filter((l) => (s.inflow ? Math.abs(l.inflow - s.inflow) < 0.01 : Math.abs(l.outflow - s.outflow) < 0.01))
          .map((l) => ({ l, gap: Math.abs(new Date(s.date) - new Date(l.date)) / 86400000 }))
          .filter((c) => c.gap <= 7 && s.date >= c.l.date.slice(0, 10))
          .sort((a, b) => a.gap - b.gap)[0];
        if (cand) {
          next[key(cand.l)] = s.date;
          used.add(key(cand.l));
          matched += 1;
        }
      }
      setDates(next);
      setMsg(`Read ${stmt.length} statement line(s); matched ${matched}. Check them and tap Save.`);
    } catch (e) {
      setMsg(e.message);
    } finally {
      if (fileRef.current) fileRef.current.value = '';
    }
  };

  const shown = (data?.lines || []).filter((l) => showCleared || !l.bankDate);

  return (
    <div className="flex flex-col gap-5">
      <div>
        <Link to="/accounts" className="inline-flex items-center gap-1.5 text-label-md text-light-on-surface-variant hover:text-light-on-surface">
          <ArrowLeft className="w-4 h-4" /> Accounts
        </Link>
      </div>
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="font-headline text-headline-lg">Bank Reconciliation</h1>
          <p className="text-body-md text-light-on-surface-variant">Enter the date each entry appears in your bank statement, or import the statement to match automatically.</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <select value={accountId} onChange={(e) => setAccountId(e.target.value)} className="h-9 px-2.5 rounded-md border border-light-outline-variant bg-light-surface text-body-sm" aria-label="Account">
            {accounts.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
          </select>
          <input type="date" value={asOf} onChange={(e) => setAsOf(e.target.value)} className="h-9 px-2.5 rounded-md border border-light-outline-variant bg-light-surface text-body-sm" aria-label="As on date" />
          <input ref={fileRef} type="file" accept=".csv,text/csv" className="hidden" onChange={(e) => e.target.files?.[0] && importStatement(e.target.files[0])} />
          <button type="button" disabled={!data} onClick={() => fileRef.current?.click()} className="inline-flex items-center gap-1.5 h-9 px-3 rounded-md border border-light-outline-variant text-label-md disabled:opacity-60">
            <Upload className="w-4 h-4" /> Import statement (CSV)
          </button>
          <button type="button" disabled={!dirty || busy} onClick={save} className="inline-flex items-center gap-1.5 h-9 px-4 rounded-md bg-light-primary text-light-on-primary text-label-md disabled:opacity-50">
            <Save className="w-4 h-4" /> {busy ? 'Saving…' : 'Save'}
          </button>
        </div>
      </div>

      {msg && <div className="p-3 rounded-lg bg-light-surface-container text-body-sm">{msg}</div>}
      {!data && <div className="py-12 text-center text-light-on-surface-variant">{accounts.length || msg ? 'Loading…' : 'Add a bank account under Accounts first.'}</div>}

      {data && totals && (
        <>
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            {[
              ['Balance as per books', data.booksBalance],
              ['Less: deposits not yet in bank', totals.inn],
              ['Add: payments not yet cleared', totals.out],
              ['Balance as per bank', totals.bank, true],
            ].map(([label, v, strong]) => (
              <div key={label} className={`p-3.5 rounded-lg border ${strong ? 'border-light-primary bg-light-primary-container/40' : 'border-light-outline-variant bg-light-surface-container-lowest'}`}>
                <div className="text-label-md text-light-on-surface-variant">{label}</div>
                <div className="font-title text-title-md tabular-nums mt-0.5">{formatINR(v)}</div>
              </div>
            ))}
          </div>
          <p className="text-label-sm text-light-on-surface-variant -mt-2">Compare "Balance as per bank" with the closing balance on your bank statement for {asOf}. If they match, your books are reconciled.</p>

          <label className="inline-flex items-center gap-2 text-body-sm">
            <input type="checkbox" checked={showCleared} onChange={(e) => setShowCleared(e.target.checked)} /> Show cleared entries too
          </label>

          <div className="border border-light-outline-variant rounded-lg overflow-x-auto bg-light-surface-container-lowest">
            <table className="w-full text-body-sm min-w-[720px]">
              <thead className="bg-light-surface-container">
                <tr>
                  <th className="text-left px-3 py-2.5 font-label text-label-md">Date</th>
                  <th className="text-left px-3 py-2.5 font-label text-label-md">Particulars</th>
                  <th className="text-right px-3 py-2.5 font-label text-label-md">Deposit</th>
                  <th className="text-right px-3 py-2.5 font-label text-label-md">Withdrawal</th>
                  <th className="text-left px-3 py-2.5 font-label text-label-md w-44">Bank date</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-light-outline-variant">
                {shown.length === 0 && (
                  <tr><td colSpan={5} className="px-3 py-8 text-center text-light-on-surface-variant">Everything up to {asOf} is cleared.</td></tr>
                )}
                {shown.map((l) => (
                  <tr key={key(l)} className={dates[key(l)] ? 'bg-success/5' : ''}>
                    <td className="px-3 py-2 tabular-nums whitespace-nowrap">{l.date}</td>
                    <td className="px-3 py-2">
                      <div>{l.type}</div>
                      <div className="text-label-sm text-light-on-surface-variant">{l.particulars}</div>
                    </td>
                    <td className="px-3 py-2 text-right tabular-nums">{l.inflow ? formatINR(l.inflow) : ''}</td>
                    <td className="px-3 py-2 text-right tabular-nums">{l.outflow ? formatINR(l.outflow) : ''}</td>
                    <td className="px-3 py-2">
                      <div className="flex items-center gap-1.5">
                        <input
                          type="date"
                          value={dates[key(l)] || ''}
                          min={l.date}
                          onChange={(e) => setDates((d) => ({ ...d, [key(l)]: e.target.value }))}
                          className="h-8 px-2 rounded-md border border-light-outline-variant bg-light-surface text-body-sm"
                          aria-label="Bank date"
                        />
                        {!dates[key(l)] && (
                          <button type="button" onClick={() => setDates((d) => ({ ...d, [key(l)]: l.date }))} className="text-label-sm text-light-primary">Same day</button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </div>
  );
}

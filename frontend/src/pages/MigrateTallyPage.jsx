import React, { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  AlertTriangle, ArrowLeft, CheckCircle2, ChevronDown, ChevronRight, FileCode2, Info, Loader2, RefreshCw, Upload, X,
} from 'lucide-react';
import { apiRequest } from '../api/client.js';
import { useAuth } from '../context/AuthContext.jsx';
import { formatDate, formatINR } from '../utils/format.js';

const STOCK_MODES = [
  ['OPENING', 'Opening stock from Tally', 'New items start with the opening balance in your Tally masters. Imported invoices and bills do not move stock.'],
  ['CLOSING', 'Closing stock (opening + imported transactions)', 'New items get Tally opening stock plus imported purchases minus imported sales — use this when you import the full year so far.'],
  ['NONE', "Don't set stock", 'Items are created with zero stock; you enter quantities yourself later.'],
];

const INCLUDE = [
  ['masters', 'Customers, suppliers & items'],
  ['sales', 'Sales invoices'],
  ['notes', 'Credit & debit notes'],
  ['purchases', 'Purchase bills'],
  ['payments', 'Receipts & payments'],
];

function StatCard({ label, create, existing, existingLabel = 'already here' }) {
  return (
    <div className="bg-light-surface-container-lowest border border-light-outline-variant rounded-lg p-4">
      <div className="text-label-md text-light-on-surface-variant">{label}</div>
      <div className="font-headline text-headline-sm tabular-nums">{create}</div>
      <div className="text-body-sm text-light-on-surface-variant">to create{existing ? ` · ${existing} ${existingLabel}` : ''}</div>
    </div>
  );
}

export function MigrateTallyPage() {
  const { can } = useAuth();
  const [files, setFiles] = useState([]);
  const [options, setOptions] = useState({ from: '', to: '', stockMode: 'OPENING', include: Object.fromEntries(INCLUDE.map(([k]) => [k, true])) });
  const [preview, setPreview] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [job, setJob] = useState(null);
  const [showHelp, setShowHelp] = useState(true);
  const [showWarnings, setShowWarnings] = useState(false);
  const [dragging, setDragging] = useState(false);
  const inputRef = useRef(null);
  const pollRef = useRef(null);

  useEffect(() => () => clearInterval(pollRef.current), []);

  if (!can('settings.manage')) {
    return <div className="py-12 text-center text-light-on-surface-variant">Only the workspace owner or an admin can migrate data from Tally.</div>;
  }

  const addFiles = (list) => {
    const xml = Array.from(list || []).filter((f) => /\.xml$/i.test(f.name));
    if (Array.from(list || []).length && !xml.length) setError('Please choose the .xml file(s) exported from Tally.');
    setFiles((prev) => [...prev, ...xml.filter((f) => !prev.some((p) => p.name === f.name && p.size === f.size))].slice(0, 6));
    setPreview(null);
    setJob(null);
  };

  const formData = () => {
    const fd = new FormData();
    files.forEach((f) => fd.append('files', f));
    fd.append('options', JSON.stringify(options));
    return fd;
  };

  const runPreview = async () => {
    setError('');
    setLoading(true);
    setPreview(null);
    try {
      setPreview(await apiRequest('/imports/tally/preview', { method: 'POST', body: formData(), isFormData: true }));
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  };

  const startImport = async () => {
    setError('');
    setLoading(true);
    try {
      const res = await apiRequest('/imports/tally/start', { method: 'POST', body: formData(), isFormData: true });
      setJob({ id: res.jobId, status: 'RUNNING', done: 0, total: res.total, phase: 'Starting' });
      clearInterval(pollRef.current);
      pollRef.current = setInterval(async () => {
        try {
          const { job: j } = await apiRequest(`/imports/tally/jobs/${res.jobId}`);
          setJob(j);
          if (j.status !== 'RUNNING') clearInterval(pollRef.current);
        } catch (e) {
          clearInterval(pollRef.current);
          setError(e.message);
        }
      }, 1200);
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  };

  const setOpt = (patch) => {
    setOptions((o) => ({ ...o, ...patch }));
    setPreview(null);
  };

  const running = job?.status === 'RUNNING';
  const pct = job?.total ? Math.round((job.done / job.total) * 100) : 0;
  const c = preview?.counts;

  return (
    <div className="max-w-5xl mx-auto flex flex-col gap-5">
      <div className="flex items-center gap-3">
        <Link to="/settings" className="inline-flex items-center gap-1.5 text-label-md text-light-on-surface-variant hover:text-light-on-surface">
          <ArrowLeft className="w-4 h-4" /> Settings
        </Link>
      </div>
      <div>
        <h1 className="font-headline text-headline-lg">Migrate from Tally</h1>
        <p className="text-body-md text-light-on-surface-variant">
          Bring customers, suppliers, stock items, invoices, credit notes, purchase bills and payments from TallyPrime or Tally.ERP 9.
          Original invoice numbers and dates are kept, stock is not double-counted, and paid / unpaid status follows your Tally receipts.
        </p>
      </div>

      {/* Step 1: export */}
      <section className="bg-light-surface-container-lowest border border-light-outline-variant rounded-lg">
        <button type="button" onClick={() => setShowHelp((s) => !s)} className="w-full flex items-center justify-between px-5 py-4 text-left" aria-expanded={showHelp}>
          <span className="font-title text-title-lg">1. Export your data from Tally as XML</span>
          {showHelp ? <ChevronDown className="w-4 h-4" /> : <ChevronRight className="w-4 h-4" />}
        </button>
        {showHelp && (
          <div className="px-5 pb-5 grid grid-cols-1 md:grid-cols-2 gap-5 text-body-sm">
            <div>
              <div className="font-label text-label-lg mb-1.5">TallyPrime</div>
              <ol className="list-decimal pl-5 space-y-1.5">
                <li><strong>Masters:</strong> on the Gateway of Tally press <kbd className="px-1 rounded border">Alt</kbd>+<kbd className="px-1 rounded border">E</kbd> (Export) → <em>Masters</em> → choose <em>All Masters</em>, set <em>File format</em> to <strong>XML (Data Interchange)</strong> → Export.</li>
                <li><strong>Transactions:</strong> open <em>Day Book</em>, press <kbd className="px-1 rounded border">F2</kbd> to pick the period (for example 1-Apr to today), then <kbd className="px-1 rounded border">Alt</kbd>+<kbd className="px-1 rounded border">E</kbd> → <em>Current</em>, format <strong>XML (Data Interchange)</strong> → Export.</li>
              </ol>
            </div>
            <div>
              <div className="font-label text-label-lg mb-1.5">Tally.ERP 9</div>
              <ol className="list-decimal pl-5 space-y-1.5">
                <li><strong>Masters:</strong> Gateway → <em>Display</em> → <em>List of Accounts</em> → <kbd className="px-1 rounded border">Alt</kbd>+<kbd className="px-1 rounded border">E</kbd>, format <strong>XML (Data Interchange)</strong>.</li>
                <li><strong>Transactions:</strong> Gateway → <em>Display</em> → <em>Day Book</em> → <kbd className="px-1 rounded border">F2</kbd> to set the period → <kbd className="px-1 rounded border">Alt</kbd>+<kbd className="px-1 rounded border">E</kbd>, format <strong>XML (Data Interchange)</strong>.</li>
              </ol>
            </div>
            <div className="md:col-span-2 p-3 rounded-md bg-info-container text-on-info-container flex gap-2">
              <Info className="w-4 h-4 shrink-0 mt-0.5" />
              <span>
                Upload both files together. Menu names can differ slightly between Tally versions — what matters is the <strong>XML</strong> format.
                You can import more than once: anything already imported is recognised and skipped.
              </span>
            </div>
          </div>
        )}
      </section>

      {/* Step 2: upload & options */}
      <section className="bg-light-surface-container-lowest border border-light-outline-variant rounded-lg p-5 flex flex-col gap-4">
        <h2 className="font-title text-title-lg">2. Upload and choose what to bring over</h2>
        <div
          onDragOver={(e) => { e.preventDefault(); setDragging(true); }}
          onDragLeave={() => setDragging(false)}
          onDrop={(e) => { e.preventDefault(); setDragging(false); addFiles(e.dataTransfer.files); }}
          className={`rounded-lg border-2 border-dashed p-6 text-center ${dragging ? 'border-light-primary bg-light-primary-container/30' : 'border-light-outline-variant'}`}
        >
          <FileCode2 className="w-8 h-8 mx-auto text-light-outline" />
          <p className="text-body-md mt-2">Drag your Tally <strong>.xml</strong> files here, or</p>
          <button type="button" onClick={() => inputRef.current?.click()} className="mt-2 inline-flex items-center gap-2 h-9 px-4 rounded-md border border-light-outline-variant font-label text-label-md hover:bg-light-surface-container">
            <Upload className="w-4 h-4" /> Choose files
          </button>
          <input ref={inputRef} type="file" accept=".xml,text/xml,application/xml" multiple className="hidden" onChange={(e) => { addFiles(e.target.files); e.target.value = ''; }} />
          <p className="text-body-sm text-light-on-surface-variant mt-2">Up to 6 files, 80 MB each.</p>
        </div>
        {files.length > 0 && (
          <ul className="flex flex-col gap-1.5">
            {files.map((f) => (
              <li key={`${f.name}-${f.size}`} className="flex items-center justify-between px-3 py-2 rounded-md bg-light-surface border border-light-outline-variant text-body-sm">
                <span className="truncate">{f.name} <span className="text-light-outline">· {(f.size / 1024 / 1024).toFixed(2)} MB</span></span>
                <button type="button" aria-label={`Remove ${f.name}`} disabled={running} onClick={() => { setFiles((p) => p.filter((x) => x !== f)); setPreview(null); }} className="p-1 rounded hover:bg-light-surface-container">
                  <X className="w-3.5 h-3.5" />
                </button>
              </li>
            ))}
          </ul>
        )}

        <div className="grid grid-cols-1 md:grid-cols-3 gap-5">
          <div>
            <div className="font-label text-label-md mb-1.5">Include</div>
            {INCLUDE.map(([k, label]) => (
              <label key={k} className="flex items-center gap-2 py-1 text-body-sm">
                <input type="checkbox" checked={options.include[k]} onChange={(e) => setOpt({ include: { ...options.include, [k]: e.target.checked } })} />
                {label}
              </label>
            ))}
          </div>
          <div>
            <div className="font-label text-label-md mb-1.5">Period (optional)</div>
            <div className="flex flex-col gap-2">
              <label className="flex items-center gap-2 text-body-sm">
                <span className="w-10">From</span>
                <input type="date" value={options.from} onChange={(e) => setOpt({ from: e.target.value })} className="h-9 px-3 rounded-md border border-light-outline-variant bg-light-surface text-body-sm flex-1" />
              </label>
              <label className="flex items-center gap-2 text-body-sm">
                <span className="w-10">To</span>
                <input type="date" value={options.to} onChange={(e) => setOpt({ to: e.target.value })} className="h-9 px-3 rounded-md border border-light-outline-variant bg-light-surface text-body-sm flex-1" />
              </label>
              <p className="text-body-sm text-light-on-surface-variant">Leave empty to import every voucher in the file.</p>
            </div>
          </div>
          <div>
            <div className="font-label text-label-md mb-1.5">Stock quantities for new items</div>
            {STOCK_MODES.map(([v, label, desc]) => (
              <label key={v} className="flex items-start gap-2 py-1 text-body-sm">
                <input type="radio" name="stockMode" checked={options.stockMode === v} onChange={() => setOpt({ stockMode: v })} className="mt-1" />
                <span>
                  <span className="font-medium">{label}</span>
                  <span className="block text-light-on-surface-variant">{desc}</span>
                </span>
              </label>
            ))}
          </div>
        </div>

        <div className="flex justify-end">
          <button type="button" disabled={!files.length || loading || running} onClick={runPreview} className="inline-flex items-center gap-2 h-10 px-5 rounded-md bg-light-primary text-light-on-primary font-label text-label-lg disabled:opacity-50">
            {loading && !preview ? <Loader2 className="w-4 h-4 animate-spin" /> : <RefreshCw className="w-4 h-4" />}
            {loading && !preview ? 'Reading Tally data…' : 'Preview import'}
          </button>
        </div>
      </section>

      {error && (
        <div className="p-3.5 rounded-lg bg-light-error-container text-light-on-error-container text-body-sm flex gap-2" role="alert">
          <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" /> {error}
        </div>
      )}

      {/* Step 3: preview */}
      {preview && !job && (
        <section className="flex flex-col gap-4">
          <div className="flex flex-wrap items-end justify-between gap-3">
            <div>
              <h2 className="font-title text-title-lg">3. Check the preview</h2>
              <p className="text-body-sm text-light-on-surface-variant">
                {preview.companyInFile ? <>Tally company: <strong>{preview.companyInFile}</strong> · </> : null}
                {preview.period?.from ? `Vouchers from ${formatDate(preview.period.from)} to ${formatDate(preview.period.to)}` : 'No vouchers in range'}
                {' · '}Nothing has been saved yet.
              </p>
            </div>
          </div>

          <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
            <StatCard label="Customers" create={c.customers.create} existing={c.customers.existing} />
            <StatCard label="Suppliers" create={c.suppliers.create} existing={c.suppliers.existing} />
            <StatCard label="Items" create={c.items.create} existing={c.items.existing} />
            <StatCard label="Sales invoices" create={c.invoices.create} existing={c.invoices.alreadyImported} existingLabel="already imported" />
            <StatCard label="Credit / debit notes" create={c.notes.create} existing={c.notes.alreadyImported} existingLabel="already imported" />
            <StatCard label="Purchase bills" create={c.bills.create} existing={c.bills.alreadyImported} existingLabel="already imported" />
            {c.purchaseReturns && (c.purchaseReturns.create > 0 || c.purchaseReturns.alreadyImported > 0) && (
              <StatCard label="Purchase returns" create={c.purchaseReturns.create} existing={c.purchaseReturns.alreadyImported} existingLabel="already imported" />
            )}
            <StatCard label="Receipts & payments" create={c.payments.create} existing={c.payments.alreadyImported} existingLabel="already imported" />
            <div className="bg-light-surface-container-lowest border border-light-outline-variant rounded-lg p-4 text-body-sm">
              <div className="text-label-md text-light-on-surface-variant">Totals in file</div>
              <div>Sales <strong className="tabular-nums">{formatINR(preview.totals.sales)}</strong></div>
              <div>Purchases <strong className="tabular-nums">{formatINR(preview.totals.purchases)}</strong></div>
              <div>Received <strong className="tabular-nums">{formatINR(preview.totals.received)}</strong></div>
            </div>
          </div>

          <div className={`p-3.5 rounded-lg text-body-sm flex gap-2 ${preview.mismatches ? 'bg-warning-container text-on-warning-container' : 'bg-success-container text-on-success-container'}`}>
            {preview.mismatches ? <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" /> : <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />}
            <span>
              {preview.mismatches
                ? `${preview.mismatches} document(s) recalculate to a different total than Tally (more than ₹1). They will still be imported with GST recalculated — see the warnings below.`
                : 'Every document’s GST and total match Tally (differences of up to ₹1 are kept as round-off).'}
              {' '}{c.payments.linked} payment(s) will be matched to their invoice or bill.
            </span>
          </div>

          {Object.keys(preview.skipped || {}).length > 0 && (
            <div className="bg-light-surface-container-lowest border border-light-outline-variant rounded-lg p-4 text-body-sm">
              <div className="font-label text-label-md mb-1">Not imported</div>
              <ul className="list-disc pl-5 space-y-0.5">
                {Object.entries(preview.skipped).map(([reason, n]) => <li key={reason}>{reason}: {n}</li>)}
              </ul>
            </div>
          )}

          {preview.warningCount > 0 && (
            <div className="bg-light-surface-container-lowest border border-light-outline-variant rounded-lg">
              <button type="button" onClick={() => setShowWarnings((s) => !s)} className="w-full flex items-center justify-between px-4 py-3 text-left font-label text-label-md" aria-expanded={showWarnings}>
                <span>{preview.warningCount} warning(s) to review</span>
                {showWarnings ? <ChevronDown className="w-4 h-4" /> : <ChevronRight className="w-4 h-4" />}
              </button>
              {showWarnings && (
                <ul className="px-4 pb-4 flex flex-col gap-1 text-body-sm max-h-72 overflow-y-auto">
                  {preview.warnings.map((w, i) => (
                    <li key={i} className={w.level === 'error' ? 'text-light-error' : ''}><strong>{w.ref}:</strong> {w.message}</li>
                  ))}
                  {preview.warningCount > preview.warnings.length && <li className="text-light-outline">…and {preview.warningCount - preview.warnings.length} more.</li>}
                </ul>
              )}
            </div>
          )}

          {preview.sample?.length > 0 && (
            <div className="bg-light-surface-container-lowest border border-light-outline-variant rounded-lg overflow-x-auto">
              <table className="w-full text-left border-collapse text-body-sm">
                <thead>
                  <tr className="bg-light-surface-container">
                    {['Date', 'Type', 'Number', 'Party', 'Lines', 'Total', 'Check'].map((h) => <th key={h} className="px-4 py-2.5 font-label text-label-md text-light-on-surface-variant">{h}</th>)}
                  </tr>
                </thead>
                <tbody className="divide-y divide-light-outline-variant">
                  {preview.sample.map((d, i) => (
                    <tr key={i}>
                      <td className="px-4 py-2">{formatDate(d.date)}</td>
                      <td className="px-4 py-2">{d.type.replace('_', ' ').toLowerCase()}</td>
                      <td className="px-4 py-2 font-mono">{d.number}</td>
                      <td className="px-4 py-2">{d.party}</td>
                      <td className="px-4 py-2 tabular-nums">{d.lines}</td>
                      <td className="px-4 py-2 tabular-nums">{formatINR(d.total)}</td>
                      <td className="px-4 py-2">{d.duplicate ? 'Already imported' : d.reconciled ? '✓ matches Tally' : `Tally ${formatINR(d.tallyTotal)}`}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <p className="px-4 py-2 text-body-sm text-light-on-surface-variant">First {preview.sample.length} documents by date.</p>
            </div>
          )}

          <div className="flex justify-end gap-2">
            <button type="button" disabled={loading} onClick={startImport} className="inline-flex items-center gap-2 h-10 px-5 rounded-md bg-light-primary text-light-on-primary font-label text-label-lg disabled:opacity-50">
              <Upload className="w-4 h-4" /> Import into this company
            </button>
          </div>
        </section>
      )}

      {/* Step 4: progress & result */}
      {job && (
        <section className="bg-light-surface-container-lowest border border-light-outline-variant rounded-lg p-5 flex flex-col gap-4" aria-live="polite">
          <div className="flex items-center justify-between gap-3">
            <h2 className="font-title text-title-lg">
              {running ? 'Importing…' : job.status === 'COMPLETED' ? 'Import finished' : 'Import stopped'}
            </h2>
            <span className="text-body-sm text-light-on-surface-variant">{job.phase} · {job.done} / {job.total}</span>
          </div>
          <div className="h-2.5 rounded-full bg-light-surface-container overflow-hidden" role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100}>
            <div className="h-full bg-light-primary transition-all" style={{ width: `${pct}%` }} />
          </div>
          {!running && job.created && (
            <>
              <div className="grid grid-cols-2 md:grid-cols-4 gap-3 text-body-sm">
                {[
                  ['Customers', job.created.customers, '/parties'],
                  ['Suppliers', job.created.suppliers, '/parties'],
                  ['Items', job.created.items, '/items'],
                  ['Invoices', job.created.invoices, '/sales/invoices'],
                  ['Credit / debit notes', job.created.notes, '/sales/credit-notes'],
                  ['Purchase bills', job.created.bills, '/purchases/bills'],
                  ['Purchase returns', job.created.purchaseReturns || 0, '/purchases/returns'],
                  ['Payments', job.created.payments, '/payments'],
                ].map(([label, n, to]) => (
                  <Link key={label} to={to} className="p-3 rounded-md border border-light-outline-variant hover:bg-light-surface-container">
                    <div className="text-light-on-surface-variant">{label}</div>
                    <div className="font-headline text-headline-sm tabular-nums">{n}</div>
                  </Link>
                ))}
                <div className="p-3 rounded-md border border-light-outline-variant">
                  <div className="text-light-on-surface-variant">Skipped</div>
                  <div className="tabular-nums">{job.skipped.duplicates} already imported · {job.skipped.failed} failed</div>
                </div>
              </div>
              {job.errors?.length > 0 && (
                <div className="p-3.5 rounded-lg bg-light-error-container text-light-on-error-container text-body-sm">
                  <div className="font-label text-label-md mb-1">Could not import</div>
                  <ul className="list-disc pl-5 max-h-60 overflow-y-auto space-y-0.5">
                    {job.errors.map((e, i) => <li key={i}><strong>{e.ref}:</strong> {e.message}</li>)}
                  </ul>
                </div>
              )}
              <p className="text-body-sm text-light-on-surface-variant">
                Imported documents keep their Tally numbers and dates and are marked “Imported from Tally” in their internal notes. Your own invoice numbering continues unchanged.
                Running the import again with the same files only adds what is missing.
              </p>
              <div className="flex justify-end">
                <button type="button" onClick={() => { setJob(null); setPreview(null); setFiles([]); }} className="h-9 px-4 rounded-md border border-light-outline-variant font-label text-label-md">
                  Import more files
                </button>
              </div>
            </>
          )}
        </section>
      )}
    </div>
  );
}

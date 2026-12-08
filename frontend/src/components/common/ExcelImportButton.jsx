import React, { useEffect, useRef, useState } from 'react';
import { AlertCircle, CheckCircle2, Download, FileSpreadsheet, Upload } from 'lucide-react';
import { apiRequest, openBlob } from '../../api/client.js';
import { Modal } from './Modal.jsx';

/**
 * Reusable Excel/CSV Import trigger button + modal with sample .xlsx download
 * and exact column field reference.
 */
export function ExcelImportButton({
  entity,
  label = 'Import Excel',
  onImported,
  queryParams = {},
  className = '',
}) {
  const [open, setOpen] = useState(false);
  const [meta, setMeta] = useState(null);
  const [file, setFile] = useState(null);
  const [loading, setLoading] = useState(false);
  const [downloading, setDownloading] = useState(false);
  const [error, setError] = useState('');
  const [result, setResult] = useState(null);
  // Invoices / bills being imported usually describe past transactions.
  const [historical, setHistorical] = useState(true);
  const supportsHistorical = entity === 'sales_invoices' || entity === 'purchase_bills';
  const inputRef = useRef(null);

  useEffect(() => {
    if (!open || meta) return;
    apiRequest(`/imports/meta?entity=${encodeURIComponent(entity)}`)
      .then(setMeta)
      .catch((e) => setError(e.message));
  }, [open, entity, meta]);

  const qs = new URLSearchParams(queryParams).toString();
  const suffix = qs ? `?${qs}` : '';

  const handleDownloadSample = async () => {
    setError('');
    setDownloading(true);
    try {
      await openBlob(`/imports/${entity}/sample${suffix}`, meta?.filename || `${entity}-sample.xlsx`);
    } catch (e) {
      setError(e.message);
    } finally {
      setDownloading(false);
    }
  };

  const handleImport = async (e) => {
    e.preventDefault();
    if (!file) return setError('Please choose an .xlsx or .csv file first.');
    setError('');
    setResult(null);
    setLoading(true);
    try {
      const fd = new FormData();
      fd.append('file', file);
      Object.entries(queryParams).forEach(([k, v]) => {
        if (v !== undefined && v !== null) fd.append(k, String(v));
      });
      if (supportsHistorical) fd.append('historical', historical ? 'true' : 'false');
      const res = await apiRequest(`/imports/${entity}${suffix}`, {
        method: 'POST',
        body: fd,
        isFormData: true,
      });
      setResult(res);
      if (res.importedCount > 0) {
        onImported?.(res);
      }
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  };

  const close = () => {
    setOpen(false);
    setFile(null);
    setError('');
    setResult(null);
  };

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className={`inline-flex items-center gap-2 h-10 px-4 rounded-md border border-light-outline-variant bg-light-surface-container-lowest hover:bg-light-surface-container font-label text-label-md ${className}`}
      >
        <FileSpreadsheet className="w-4 h-4 text-emerald-700" />
        <span>{label}</span>
      </button>

      <Modal open={open} onClose={close} title={`Import ${meta?.label || entity} from Excel`} width="max-w-3xl">
        <div className="flex flex-col gap-5">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 p-4 rounded-lg bg-light-surface border border-light-outline-variant">
            <div>
              <div className="font-semibold text-[13.5px] text-light-on-surface">1. Download Sample Excel Template (.xlsx)</div>
              <p className="text-[12px] text-light-on-surface-variant mt-0.5">
                Includes pre-filled sample data in <strong>Data</strong> sheet and exact field rules in <strong>Field Guide</strong> sheet.
              </p>
            </div>
            <button
              type="button"
              onClick={handleDownloadSample}
              disabled={downloading}
              className="shrink-0 inline-flex items-center gap-2 h-9 px-3.5 rounded-md border border-light-outline-variant bg-light-surface-container-lowest hover:bg-light-surface-container text-[12.5px] font-semibold text-light-on-surface"
            >
              <Download className="w-4 h-4 text-emerald-700" />
              {downloading ? 'Downloading…' : 'Download Sample (.xlsx)'}
            </button>
          </div>

          <form onSubmit={handleImport} className="flex flex-col gap-3 p-4 rounded-lg border border-light-outline-variant bg-light-surface-container-lowest">
            <div className="font-semibold text-[13.5px] text-light-on-surface">2. Upload Your Filled Excel (.xlsx) or CSV (.csv)</div>
            {supportsHistorical && (
              <label className="flex items-start gap-2 text-[12.5px] text-light-on-surface">
                <input type="checkbox" checked={historical} onChange={(e) => setHistorical(e.target.checked)} className="mt-0.5" />
                <span>
                  <strong>These are past documents</strong> (e.g. moving from another software): keep their numbers under their own financial year and
                  don’t change stock. Untick only for new {entity === 'purchase_bills' ? 'bills whose goods should be added to stock' : 'sales that should reduce stock now'}.
                </span>
              </label>
            )}
            <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-3">
              <input
                ref={inputRef}
                type="file"
                accept=".xlsx,.csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,text/csv"
                onChange={(e) => {
                  setFile(e.target.files?.[0] || null);
                  setError('');
                  setResult(null);
                }}
                className="flex-1 text-[12.5px] text-light-on-surface-variant file:mr-3 file:py-2 file:px-3.5 file:rounded-md file:border file:border-light-outline-variant file:text-[12.5px] file:font-semibold file:bg-light-surface file:text-light-on-surface hover:file:bg-light-surface-container"
              />
              <button
                type="submit"
                disabled={loading || !file}
                className="inline-flex items-center justify-center gap-2 h-9 px-4 rounded-md bg-light-primary text-light-on-primary font-label text-label-md disabled:opacity-50"
              >
                <Upload className="w-4 h-4" />
                {loading ? 'Importing…' : 'Import Now'}
              </button>
            </div>
          </form>

          {error && (
            <div className="p-3 rounded-lg bg-red-50 border border-red-200 text-red-800 text-[12.5px] flex items-start gap-2">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{error}</span>
            </div>
          )}

          {result && (
            <div className={`p-3.5 rounded-lg border text-[12.5px] flex flex-col gap-2 ${result.importedCount > 0 ? 'bg-emerald-50 border-emerald-200 text-emerald-900' : 'bg-amber-50 border-amber-200 text-amber-900'}`}>
              <div className="font-semibold flex items-center gap-2">
                <CheckCircle2 className="w-4 h-4" />
                Imported {result.importedCount} record(s)
                {result.skippedCount > 0 ? ` · ${result.skippedCount} row(s) skipped` : ''}
              </div>
              {result.errors?.length > 0 && (
                <ul className="list-disc pl-5 text-[12px] space-y-0.5 max-h-36 overflow-y-auto">
                  {result.errors.map((er, idx) => (
                    <li key={idx}>
                      <strong>Row {er.row}:</strong> {er.message}
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}

          {meta?.fields?.length > 0 && (
            <div className="flex flex-col gap-2">
              <div className="font-semibold text-[13px] text-light-on-surface">Excel Column Field Names Reference</div>
              <div className="border border-light-outline-variant rounded-lg overflow-x-auto max-h-64 overflow-y-auto">
                <table className="w-full text-left border-collapse text-[12px]">
                  <thead className="bg-light-surface-container sticky top-0">
                    <tr>
                      <th className="px-3 py-2 font-semibold text-light-on-surface-variant">Field Name (Column Header)</th>
                      <th className="px-3 py-2 font-semibold text-light-on-surface-variant">Required</th>
                      <th className="px-3 py-2 font-semibold text-light-on-surface-variant">Example</th>
                      <th className="px-3 py-2 font-semibold text-light-on-surface-variant">Notes</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-light-outline-variant">
                    {meta.fields.map((f) => (
                      <tr key={f.key} className="hover:bg-light-surface">
                        <td className="px-3 py-1.5 font-mono text-[11.5px] font-semibold text-light-on-surface">{f.key}</td>
                        <td className="px-3 py-1.5">
                          <span className={`inline-block px-1.5 py-0.5 rounded text-[10.5px] font-semibold ${f.required ? 'bg-red-100 text-red-800' : 'bg-light-surface-container text-light-on-surface-variant'}`}>
                            {f.required ? 'REQUIRED' : 'Optional'}
                          </span>
                        </td>
                        <td className="px-3 py-1.5 font-mono text-[11px] text-light-on-surface-variant">{f.example || '—'}</td>
                        <td className="px-3 py-1.5 text-light-on-surface-variant">{f.description}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      </Modal>
    </>
  );
}

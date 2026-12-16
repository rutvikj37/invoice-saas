import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { confirmAction, toast, loadError } from '../components/ui/feedback.jsx';
import { Link, useNavigate } from 'react-router-dom';
import {
  AlertTriangle,
  Ban,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Cpu,
  Eye,
  FileText,
  FileUp,
  Layers,
  LayoutGrid,
  List,
  Loader2,
  Plus,
  RefreshCw,
  ShieldAlert,
  Trash2,
  UserPlus,
  XCircle,
} from 'lucide-react';
import { apiRequest, getToken } from '../api/client.js';
import { ItemPicker } from '../components/invoice/ItemPicker.jsx';
import { useAuth } from '../context/AuthContext.jsx';
import { Badge, statusVariant } from '../components/ui/Badge.jsx';
import { formatINR, INDIAN_STATES } from '../utils/format.js';
import { NumberInput } from '../components/common/NumberInput.jsx';

function safeParse(val, fallback) {
  if (!val) return fallback;
  if (typeof val === 'string') {
    try {
      return JSON.parse(val);
    } catch {
      return fallback;
    }
  }
  return val;
}

function uploadWithProgress(files, { allowDuplicate = false } = {}, onProgress) {
  return new Promise((resolve, reject) => {
    const fd = new FormData();
    files.forEach((f) => fd.append('files', f));
    if (allowDuplicate) fd.append('allowDuplicate', 'true');

    const xhr = new XMLHttpRequest();
    xhr.open('POST', '/api/purchases/scans/upload');
    const token = getToken();
    if (token) xhr.setRequestHeader('Authorization', `Bearer ${token}`);

    xhr.upload.onprogress = (evt) => {
      if (evt.lengthComputable && onProgress) {
        onProgress(Math.round((evt.loaded / evt.total) * 100));
      }
    };
    xhr.onload = () => {
      let data = {};
      try {
        data = JSON.parse(xhr.responseText || '{}');
      } catch {
        data = {};
      }
      if (xhr.status >= 200 && xhr.status < 300) {
        resolve(data);
      } else {
        const err = new Error(data.error || `Upload failed (${xhr.status})`);
        err.status = xhr.status;
        err.data = data;
        reject(err);
      }
    };
    xhr.onerror = () => reject(new Error('Network error during file upload.'));
    xhr.send(fd);
  });
}

export function PurchaseScannerPage() {
  const navigate = useNavigate();
  const { refreshMe } = useAuth();
  const fileInputRef = useRef(null);

  const [scans, setScans] = useState([]);
  const [batches, setBatches] = useState([]);
  const [vendors, setVendors] = useState([]);
  const [catalogItems, setCatalogItems] = useState([]);
  const [ocrHealth, setOcrHealth] = useState(null);

  const [activeScan, setActiveScan] = useState(null);
  const [activePages, setActivePages] = useState([]);
  const [selectedPageIdx, setSelectedPageIdx] = useState(0);
  const [leftTab, setLeftTab] = useState('preview'); // preview | pages | telemetry
  const [editForm, setEditForm] = useState(null);

  const [dragActive, setDragActive] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [uploadProgress, setUploadProgress] = useState(0);
  const [submitting, setSubmitting] = useState(false);
  const [creatingVendor, setCreatingVendor] = useState(false);

  const [error, setError] = useState('');
  const [duplicateAlert, setDuplicateAlert] = useState(null);
  const [batchFeedback, setBatchFeedback] = useState(null);

  const [statusFilter, setStatusFilter] = useState('PENDING');
  const [viewMode, setViewMode] = useState('cards'); // cards | table
  const [selectedIds, setSelectedIds] = useState([]);
  const [autoCreateVendors, setAutoCreateVendors] = useState(true);
  const [autoCreateItems, setAutoCreateItems] = useState(false);
  const [bulkBusy, setBulkBusy] = useState(false);
  const [retryingAll, setRetryingAll] = useState(false);
  const [actionNotice, setActionNotice] = useState(null);

  const matchCatalogItemId = useCallback((itemName, listOverride) => {
    const list = listOverride || catalogItems;
    const key = String(itemName || '').trim().toLowerCase();
    if (!key) return null;
    const singular = key.replace(/s$/, '');
    const found = list.find((c) => {
      const cname = String(c.name || '').trim().toLowerCase();
      return cname === key || cname.replace(/s$/, '') === singular;
    });
    return found ? found.id : null;
  }, [catalogItems]);

  const buildEditForm = useCallback((scan, vendorList, itemListOverride) => {
    const ex = safeParse(scan?.extracted_json, {});
    const vList = vendorList || vendors;
    const defaultVendorId = scan?.matched_vendor_id || '';
    const matchedV = vList.find((v) => String(v.id) === String(defaultVendorId));
    return {
      vendorId: String(defaultVendorId),
      vendorInvoiceNo: ex.invoiceNumber || '',
      billDate: ex.invoiceDate || new Date().toISOString().slice(0, 10),
      dueDate: ex.dueDate || ex.invoiceDate || new Date().toISOString().slice(0, 10),
      stateCode: ex.placeOfSupplyCode || ex.stateCode || matchedV?.state_code || '27',
      discountTotal: Math.abs(Number(ex.discountTotal || 0)),
      notes: '',
      items:
        Array.isArray(ex.items) && ex.items.length > 0
          ? ex.items.map((it) => ({
            itemId: it.itemId || matchCatalogItemId(it.itemName, itemListOverride),
            itemName: it.itemName || '',
            hsnSac: it.hsnSac || '',
            qty: Number(it.qty || 1),
            unit: it.unit || 'Nos',
            rate: Number(it.rate || 0),
            discountPct: Number(it.discountPct || 0),
            gstRate: Number(it.gstRate ?? 18),
          }))
          : [{ itemId: null, itemName: '', hsnSac: '', qty: 1, unit: 'Nos', rate: 0, discountPct: 0, gstRate: 18 }],
    };
  }, [vendors, matchCatalogItemId]);

  const loadScanDetails = useCallback(async (scan, vendorListOverride, itemListOverride) => {
    if (!scan) return;
    setActiveScan(scan);
    setSelectedPageIdx(0);
    setEditForm(buildEditForm(scan, vendorListOverride, itemListOverride));
    try {
      const detail = await apiRequest(`/purchases/scans/${scan.id}`);
      if (detail.scan) {
        setActiveScan(detail.scan);
        setEditForm(buildEditForm(detail.scan, vendorListOverride, itemListOverride));
      }
      setActivePages(detail.pages || []);
    } catch {
      setActivePages([]);
    }
  }, [buildEditForm]);

  const loadAll = useCallback(async (preserveActiveId = null) => {
    try {
      const [sRes, vRes, iRes, hRes] = await Promise.all([
        apiRequest('/purchases/scans'),
        apiRequest('/parties?type=VENDOR'),
        apiRequest('/items').catch(() => ({ items: [] })),
        apiRequest('/purchases/ocr-health').catch(() => null),
      ]);
      const list = sRes.scans || [];
      const vList = vRes.parties || [];
      const iList = iRes.items || [];
      setScans(list);
      setBatches(sRes.batches || []);
      setVendors(vList);
      setCatalogItems(iList);
      setSelectedIds((prev) => prev.filter((id) => list.some((s) => s.id === id && s.status === 'READY_FOR_REVIEW')));
      if (hRes) setOcrHealth(hRes);

      const targetId = preserveActiveId === 'NEXT_PENDING' ? null : (preserveActiveId || activeScan?.id);
      const found = targetId ? list.find((x) => x.id === targetId) : null;
      const nextActive =
        (found && (preserveActiveId === found.id || found.status !== 'APPROVED') ? found : null) ||
        list.find((x) => x.status === 'READY_FOR_REVIEW') ||
        list.find((x) => ['QUEUED', 'PROCESSING'].includes(x.status)) ||
        null;
      if (nextActive) {
        await loadScanDetails(nextActive, vList, iList);
      } else {
        setActiveScan(null);
        setEditForm(null);
        setActivePages([]);
      }
    } catch {
      // handled gracefully
    }
  }, [activeScan?.id, loadScanDetails]);

  useEffect(() => {
    loadAll();
  }, []);

  // Poll automatically while any scan is QUEUED or PROCESSING
  useEffect(() => {
    const hasPending = scans.some((s) => ['QUEUED', 'PROCESSING'].includes(s.status));
    if (!hasPending) return;
    const timer = setInterval(() => {
      loadAll(activeScan?.id).then(() => {
        refreshMe().catch(() => { });
        window.dispatchEvent(new Event('techx:notifications-refresh'));
      });
    }, 2500);
    return () => clearInterval(timer);
  }, [scans, activeScan?.id, loadAll, refreshMe]);

  const handleFilesSelected = async (fileList, { allowDuplicate = false } = {}) => {
    const files = Array.from(fileList || []);
    if (!files.length) return;
    setError('');
    setDuplicateAlert(null);
    setBatchFeedback(null);
    setUploading(true);
    setUploadProgress(5);

    try {
      const res = await uploadWithProgress(files, { allowDuplicate }, setUploadProgress);
      await refreshMe();
      if (res.duplicates?.length || res.rejected?.length) {
        setBatchFeedback({
          uploadedCount: res.scans?.length || 0,
          duplicates: res.duplicates || [],
          rejected: res.rejected || [],
        });
      }
      setStatusFilter('PENDING');
      await loadAll(res.scan?.id || res.scans?.[0]?.id);
    } catch (err) {
      if (err.status === 409 && err.data?.code === 'DUPLICATE_DOCUMENT') {
        setDuplicateAlert({ files, message: err.message, duplicates: err.data.duplicates || [] });
      } else {
        setError(err.message);
      }
    } finally {
      setUploading(false);
      setUploadProgress(0);
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  const handleQuickCreateVendor = async () => {
    if (!activeScan) return;
    const ex = safeParse(activeScan.extracted_json, {});
    const gstin = (ex.vendorGstin || '').trim().toUpperCase();
    const name = (ex.vendorName || '').trim() || 'Extracted Supplier';
    setCreatingVendor(true);
    setError('');
    try {
      const created = await apiRequest('/parties', {
        method: 'POST',
        body: {
          type: 'VENDOR',
          name,
          gstin,
          stateCode: (gstin && gstin.slice(0, 2)) || editForm?.stateCode || '27',
        },
      });
      if (created.party) {
        const nextVendors = [...vendors, created.party];
        setVendors(nextVendors);
        setEditForm((prev) => ({
          ...prev,
          vendorId: String(created.party.id),
          stateCode: created.party.state_code || prev.stateCode,
        }));
      }
    } catch (err) {
      const existing = err.status === 409 && err.data?.party;
      if (existing) {
        // Vendor with this GSTIN already exists: select it rather than creating a duplicate.
        setVendors((prev) => (prev.some((v) => String(v.id) === String(existing.id)) ? prev : [...prev, existing]));
        setEditForm((prev) => ({ ...prev, vendorId: String(existing.id), stateCode: existing.state_code || prev.stateCode }));
      } else {
        setError(err.message);
      }
    } finally {
      setCreatingVendor(false);
    }
  };

  const handleApprove = async ({ stayInQueue = true } = {}) => {
    if (!activeScan || !editForm) return;
    if (!editForm.vendorId) {
      setError('Please select a vendor or click "Create Extracted Vendor" first.');
      return;
    }
    const cleanInvoiceNo = String(editForm.vendorInvoiceNo || '').trim();
    if (cleanInvoiceNo.length < 2 || cleanInvoiceNo.length > 50 || !/^[A-Za-z0-9][A-Za-z0-9/\-. #]*$/.test(cleanInvoiceNo)) {
      setError('Vendor invoice number must be 2–50 characters and use letters, numbers, spaces, or / - . # only.');
      return;
    }
    const blankLine = (editForm.items || []).findIndex((it) => !String(it.itemName || '').trim());
    if (blankLine >= 0) {
      setError(`Line ${blankLine + 1}: Item / product name is required.`);
      return;
    }
    setError('');
    setSubmitting(true);
    try {
      const res = await apiRequest('/purchases/bills', {
        method: 'POST',
        body: {
          vendorId: Number(editForm.vendorId),
          vendorInvoiceNo: cleanInvoiceNo,
          billDate: editForm.billDate,
          dueDate: editForm.dueDate,
          placeOfSupplyCode: editForm.stateCode,
          entrySource: 'AI_SCAN',
          aiScanId: activeScan.id,
          discountTotal: Math.abs(Number(editForm.discountTotal || 0)),
          autoCreateItems,
          notes: editForm.notes,
          items: editForm.items.map((it) => ({ ...it, itemName: String(it.itemName || '').trim() })),
        },
      });
      if (!stayInQueue) {
        navigate('/purchases/bills');
        return;
      }
      const nextPending = scans.find((s) => s.id !== activeScan.id && s.status === 'READY_FOR_REVIEW');
      setActionNotice({
        type: 'success',
        text: `Posted Purchase Bill ${res.bill?.bill_number || editForm.vendorInvoiceNo}. ${nextPending ? 'Loaded next invoice awaiting review.' : 'All pending reviews complete!'}`,
      });
      await loadAll(nextPending ? nextPending.id : 'NEXT_PENDING');
    } catch (err) {
      setError(err.message);
    } finally {
      setSubmitting(false);
    }
  };

  const handleCancelQueued = async (scanId) => {
    setError('');
    try {
      await apiRequest(`/purchases/scans/${scanId}/cancel`, { method: 'POST' });
      await refreshMe();
      await loadAll();
    } catch (err) {
      setError(err.message);
    }
  };

  const handleRetry = async (scanId) => {
    setError('');
    try {
      await apiRequest(`/purchases/scans/${scanId}/retry`, { method: 'POST' });
      await refreshMe();
      await loadAll(scanId);
    } catch (err) {
      setError(err.message);
    }
  };

  const handleRetryAllFailed = async () => {
    setError('');
    setRetryingAll(true);
    try {
      const res = await apiRequest('/purchases/scans/retry-failed', { method: 'POST' });
      await refreshMe();
      setActionNotice({
        type: 'info',
        text: `Re-queued ${res.retriedCount || 0} failed/cancelled invoice(s) for extraction (${res.creditsUsed || 0} credit(s)).`,
      });
      await loadAll();
    } catch (err) {
      setError(err.message);
    } finally {
      setRetryingAll(false);
    }
  };

  const handleReject = async () => {
    if (!activeScan) return;
    const rejectedId = activeScan.id;
    await apiRequest(`/purchases/scans/${rejectedId}/reject`, { method: 'POST' });
    const nextPending = scans.find((s) => s.id !== rejectedId && s.status === 'READY_FOR_REVIEW');
    setActionNotice({
      type: 'info',
      text: `Marked #${rejectedId} as Rejected. ${nextPending ? 'Loaded next invoice awaiting review.' : ''}`,
    });
    await loadAll(nextPending ? nextPending.id : 'NEXT_PENDING');
  };

  const handleDeleteScan = async (scanId) => {
    if (!await confirmAction('Remove this scan from the list? This cannot be undone. A purchase bill already created from it is kept.')) return;
    setError('');
    try {
      await apiRequest(`/purchases/scans/${scanId}`, { method: 'DELETE' });
      await refreshMe();
      await loadAll(activeScan?.id === scanId ? 'NEXT_PENDING' : activeScan?.id);
    } catch (err) {
      setError(err.message);
    }
  };

  const handleClearQueue = async (scope = 'finished') => {
    setError('');
    try {
      await apiRequest('/purchases/scans/clear', { method: 'POST', body: { scope } });
      await refreshMe();
      await loadAll('NEXT_PENDING');
    } catch (err) {
      setError(err.message);
    }
  };

  const handleBulkApprove = async ({ onlyMathVerified = false, explicitIds = null } = {}) => {
    const idsToApprove = explicitIds || selectedIds;
    if (!idsToApprove.length) return;
    setError('');
    setBulkBusy(true);
    try {
      const res = await apiRequest('/purchases/scans/bulk-approve', {
        method: 'POST',
        body: {
          scanIds: idsToApprove,
          autoCreateVendors,
          autoCreateItems,
          onlyMathVerified,
        },
      });
      setSelectedIds([]);
      const skippedMsg =
        res.skippedCount > 0
          ? ` Skipped ${res.skippedCount}: ${res.skipped.slice(0, 3).map((x) => `#${x.scanId} (${x.reason})`).join('; ')}`
          : '';
      setActionNotice({
        type: res.approvedCount > 0 ? 'success' : 'warning',
        text: `Bulk approved ${res.approvedCount} purchase bill(s).${skippedMsg}`,
      });
      await loadAll('NEXT_PENDING');
    } catch (err) {
      setError(err.message);
    } finally {
      setBulkBusy(false);
    }
  };

  const pendingReviewScans = useMemo(
    () => scans.filter((s) => s.status === 'READY_FOR_REVIEW'),
    [scans]
  );

  const queueCounts = useMemo(() => ({
    PENDING: scans.filter((s) => s.status !== 'APPROVED').length,
    ALL: scans.length,
    NEEDS_REVIEW: scans.filter((s) => s.status === 'READY_FOR_REVIEW').length,
    PROCESSING: scans.filter((s) => ['QUEUED', 'PROCESSING'].includes(s.status)).length,
    APPROVED: scans.filter((s) => s.status === 'APPROVED').length,
    FAILED: scans.filter((s) => ['FAILED', 'REJECTED', 'CANCELLED'].includes(s.status)).length,
  }), [scans]);

  const filteredScans = useMemo(() => {
    if (statusFilter === 'PENDING') return scans.filter((s) => s.status !== 'APPROVED');
    if (statusFilter === 'NEEDS_REVIEW') return scans.filter((s) => s.status === 'READY_FOR_REVIEW');
    if (statusFilter === 'PROCESSING') return scans.filter((s) => ['QUEUED', 'PROCESSING'].includes(s.status));
    if (statusFilter === 'APPROVED') return scans.filter((s) => s.status === 'APPROVED');
    if (statusFilter === 'FAILED') return scans.filter((s) => ['FAILED', 'REJECTED', 'CANCELLED'].includes(s.status));
    return scans;
  }, [scans, statusFilter]);

  const mathVerifiedReadyIds = useMemo(
    () =>
      pendingReviewScans
        .filter((s) => Boolean(safeParse(s.gst_validation_json, {}).math_verified))
        .map((s) => s.id),
    [pendingReviewScans]
  );

  const toggleSelectScan = (scanId) => {
    setSelectedIds((prev) =>
      prev.includes(scanId) ? prev.filter((id) => id !== scanId) : [...prev, scanId]
    );
  };

  const activePendingIdx = useMemo(
    () => (activeScan ? pendingReviewScans.findIndex((s) => s.id === activeScan.id) : -1),
    [pendingReviewScans, activeScan]
  );

  const goToAdjacentPending = (offset) => {
    if (!pendingReviewScans.length) return;
    const base = activePendingIdx >= 0 ? activePendingIdx : 0;
    const nextIdx = (base + offset + pendingReviewScans.length) % pendingReviewScans.length;
    loadScanDetails(pendingReviewScans[nextIdx]);
  };

  const extracted = useMemo(() => safeParse(activeScan?.extracted_json, {}), [activeScan]);
  const conf = useMemo(() => safeParse(activeScan?.confidence_json, {}), [activeScan]);
  const gstVal = useMemo(() => safeParse(activeScan?.gst_validation_json, {}), [activeScan]);
  const telemetry = useMemo(() => safeParse(activeScan?.inference_config_json, {}), [activeScan]);
  const warnings = useMemo(() => safeParse(activeScan?.warnings_json, []), [activeScan]);

  const activePage = activePages[selectedPageIdx] || null;
  const formSummary = useMemo(() => {
    if (!editForm?.items) return { taxable: 0, tax: 0, discount: 0, grand: 0 };
    let taxable = 0;
    let tax = 0;
    editForm.items.forEach((it) => {
      const gross = Math.round(Number(it.qty || 0) * Number(it.rate || 0) * 100) / 100;
      const lineTaxable = Math.round((gross - Math.round(gross * Number(it.discountPct || 0)) / 100) * 100) / 100;
      const lineTax = Math.round(lineTaxable * Number(it.gstRate || 0)) / 100;
      taxable += lineTaxable;
      tax += lineTax;
    });
    const discount = Math.abs(Number(editForm.discountTotal ?? extracted.discountTotal ?? 0));
    return { taxable, tax, discount, grand: Math.round(taxable + tax - discount) };
  }, [editForm, extracted.discountTotal]);

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div>
          <h1 className="font-headline text-headline-lg">AI Purchase Scanner & Document Engine</h1>
          <p className="text-body-md text-light-on-surface-variant">
            Multi-file batch extraction via TechX AI Document Engine with deterministic GST verification and mandatory human approval.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2.5">
          {ocrHealth && (
            <div className="px-3 py-1.5 rounded-lg border border-light-outline-variant bg-light-surface-container-lowest text-body-sm inline-flex items-center gap-2">
              <Cpu className="w-4 h-4 text-light-primary" />
              <span>
                TechX AI Engine:{' '}
                <strong className={ocrHealth.ocrService?.configured ? 'text-success' : 'text-warning'}>
                  {ocrHealth.ocrService?.configured ? 'Active' : 'Setup Pending'}
                </strong>
              </span>
            </div>
          )}
          <Link
            to="/billing"
            className="h-9 px-3.5 rounded-md border border-light-primary/40 bg-light-primary-container/50 text-light-primary hover:bg-light-primary-container font-label text-label-md inline-flex items-center"
          >
            + Top Up Credits
          </Link>
          <Link
            to="/purchases/manual"
            className="h-9 px-4 rounded-md border border-light-outline-variant bg-light-surface-container-lowest font-label text-label-md inline-flex items-center"
          >
            Manual Entry (0 cr)
          </Link>
        </div>
      </div>

      {error && (
        <div className="p-3.5 rounded-lg bg-light-error-container text-light-on-error-container text-body-sm flex items-center gap-2">
          <ShieldAlert className="w-4 h-4 shrink-0" /> {error}
        </div>
      )}

      {duplicateAlert && (
        <div className="p-4 rounded-lg bg-warning-container/60 border border-warning/30 text-body-sm flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-start gap-2.5">
            <AlertTriangle className="w-5 h-5 text-warning shrink-0 mt-0.5" />
            <div>
              <div className="font-title text-title-sm">Duplicate Purchase Document Detected (SHA-256)</div>
              <div className="text-light-on-surface-variant">{duplicateAlert.message}</div>
            </div>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => handleFilesSelected(duplicateAlert.files, { allowDuplicate: true })}
              className="h-8 px-3 rounded-md bg-light-primary text-light-on-primary font-label text-label-sm"
            >
              Upload Anyway
            </button>
            <button
              type="button"
              onClick={() => setDuplicateAlert(null)}
              className="h-8 px-3 rounded-md border border-light-outline-variant font-label text-label-sm"
            >
              Dismiss
            </button>
          </div>
        </div>
      )}

      {batchFeedback && (
        <div className="p-4 rounded-lg bg-light-surface-container border border-light-outline-variant text-body-sm flex flex-col gap-1.5">
          <div className="font-title text-title-sm">
            Batch Upload Summary: {batchFeedback.uploadedCount} queued
            {batchFeedback.duplicates.length > 0 && ` · ${batchFeedback.duplicates.length} duplicate(s) skipped`}
            {batchFeedback.rejected.length > 0 && ` · ${batchFeedback.rejected.length} validation error(s)`}
          </div>
          {batchFeedback.duplicates.map((d, i) => (
            <div key={`dup-${i}`} className="text-warning">• Duplicate skipped: {d.fileName} — {d.reason}</div>
          ))}
          {batchFeedback.rejected.map((r, i) => (
            <div key={`rej-${i}`} className="text-light-error">• Rejected: {r.fileName} — {r.error}</div>
          ))}
        </div>
      )}

      {/* Drag & Drop + Batch Upload Dropzone */}
      <div
        onDragOver={(e) => {
          e.preventDefault();
          setDragActive(true);
        }}
        onDragLeave={() => setDragActive(false)}
        onDrop={(e) => {
          e.preventDefault();
          setDragActive(false);
          if (e.dataTransfer.files?.length) handleFilesSelected(e.dataTransfer.files);
        }}
        className={`border-2 border-dashed rounded-xl p-6 transition-colors flex flex-col gap-4 ${dragActive
          ? 'border-light-primary bg-light-primary-container/25'
          : 'border-light-outline-variant bg-light-surface-container-lowest'
          }`}
      >
        <div className="flex flex-col sm:flex-row items-center justify-between gap-4">
          <div className="flex items-center gap-3.5">
            <span className="w-12 h-12 rounded-xl bg-light-primary-container text-light-primary inline-flex items-center justify-center shrink-0">
              {uploading ? <Loader2 className="w-6 h-6 animate-spin" /> : <FileUp className="w-6 h-6" />}
            </span>
            <div>
              <div className="font-title text-title-md">
                Drag & drop supplier invoices here, or browse multiple files
              </div>
              <div className="text-body-sm text-light-on-surface-variant">
                Supports GST/Non-GST Digital PDF, Scanned Multi-Page PDF, PNG, JPG, JPEG · Max 25 MB / 25 pages · <strong>1 image = 1 credit</strong> · Background queue keeps running even if you close this tab and notifies you when done.
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2.5 shrink-0">
            <label className="h-10 px-4 rounded-md bg-light-primary text-light-on-primary font-label text-label-md inline-flex items-center gap-2 cursor-pointer">
              <FileUp className="w-4 h-4" />
              <span>{uploading ? `Uploading ${uploadProgress}%` : 'Select Files (Batch)'}</span>
              <input
                ref={fileInputRef}
                type="file"
                multiple
                accept=".pdf,.png,.jpg,.jpeg,application/pdf,image/png,image/jpeg"
                className="hidden"
                onChange={(e) => e.target.files?.length && handleFilesSelected(e.target.files)}
              />
            </label>
          </div>
        </div>

        {uploading && (
          <div className="w-full bg-light-surface-container rounded-full h-2 overflow-hidden">
            <div className="bg-light-primary h-full transition-all" style={{ width: `${uploadProgress}%` }} />
          </div>
        )}
      </div>

      {actionNotice && (
        <div
          className={`rounded-xl px-4 py-3 text-body-sm flex flex-wrap items-center justify-between gap-2 border ${
            actionNotice.type === 'success'
              ? 'bg-success/10 border-success/30 text-light-on-surface'
              : actionNotice.type === 'warning'
                ? 'bg-warning/10 border-warning/30 text-light-on-surface'
                : 'bg-light-surface-container border-light-outline-variant text-light-on-surface'
          }`}
        >
          <span>{actionNotice.text}</span>
          <div className="flex items-center gap-3">
            <Link to="/purchases/bills" className="font-label text-label-md text-light-primary hover:underline">
              View Posted Purchase Bills
            </Link>
            <button type="button" onClick={() => setActionNotice(null)} className="text-light-outline hover:text-light-on-surface text-label-sm">
              Dismiss
            </button>
          </div>
        </div>
      )}

      {/* Scan Queue Strip */}
      <div className="bg-light-surface-container-lowest border border-light-outline-variant rounded-xl p-4 flex flex-col gap-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Layers className="w-4 h-4 text-light-primary" />
            <span className="font-title text-title-md">Processing Queue & Uploaded Invoices ({scans.length})</span>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {batches.length > 0 && (
              <span className="text-body-sm text-light-outline">
                Latest batch #{batches[0].id}: {batches[0].completed_files}/{batches[0].total_files} processed ({batches[0].status})
              </span>
            )}
            <div className="inline-flex rounded-md border border-light-outline-variant bg-light-surface p-0.5">
              <button
                type="button"
                title="Card view"
                onClick={() => setViewMode('cards')}
                className={`h-7 px-2 rounded text-label-sm font-label inline-flex items-center gap-1 ${viewMode === 'cards' ? 'bg-light-primary text-light-on-primary' : 'text-light-on-surface-variant'}`}
              >
                <LayoutGrid className="w-3.5 h-3.5" /> Cards
              </button>
              <button
                type="button"
                title="Table view for bulk batches"
                onClick={() => setViewMode('table')}
                className={`h-7 px-2 rounded text-label-sm font-label inline-flex items-center gap-1 ${viewMode === 'table' ? 'bg-light-primary text-light-on-primary' : 'text-light-on-surface-variant'}`}
              >
                <List className="w-3.5 h-3.5" /> Table
              </button>
            </div>
            {scans.some((s) => ['FAILED', 'CANCELLED'].includes(s.status)) && (
              <button
                type="button"
                disabled={retryingAll}
                onClick={handleRetryAllFailed}
                className="h-8 px-3 rounded-md border border-light-primary/40 bg-light-primary-container/30 text-light-primary hover:bg-light-primary-container text-label-sm font-label inline-flex items-center gap-1 disabled:opacity-50"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${retryingAll ? 'animate-spin' : ''}`} />
                {retryingAll ? 'Retrying...' : `Retry All Failed (${scans.filter((s) => ['FAILED', 'CANCELLED'].includes(s.status)).length})`}
              </button>
            )}
            {scans.some((s) => ['APPROVED', 'REJECTED', 'FAILED', 'CANCELLED'].includes(s.status)) && (
              <button
                type="button"
                onClick={() => handleClearQueue('finished')}
                className="h-8 px-3 rounded-md border border-light-outline-variant bg-light-surface hover:bg-light-surface-container text-label-sm font-label inline-flex items-center gap-1"
              >
                <Trash2 className="w-3.5 h-3.5 text-light-error" /> Clear Completed / Rejected
              </button>
            )}
            {scans.length > 0 && scans.some((s) => s.status !== 'PROCESSING') && (
              <button
                type="button"
                onClick={async () => {
                  if (await confirmAction('Clear all uploaded scans from the queue? (Unstarted queued credits are refunded automatically.)')) {
                    handleClearQueue('all');
                  }
                }}
                className="h-8 px-3 rounded-md border border-light-error/40 text-light-error hover:bg-light-error-container text-label-sm font-label inline-flex items-center gap-1"
              >
                <Trash2 className="w-3.5 h-3.5" /> Clear All
              </button>
            )}
          </div>
        </div>

        {/* Queue Status Tabs & Bulk Review Controls */}
        {scans.length > 0 && (
          <div className="flex flex-wrap items-center justify-between gap-2 pb-1 border-b border-light-outline-variant">
            <div className="flex flex-wrap items-center gap-1.5">
              {[
                { id: 'PENDING', label: `Pending Queue (${queueCounts.PENDING})` },
                { id: 'NEEDS_REVIEW', label: `Needs Review (${queueCounts.NEEDS_REVIEW})` },
                { id: 'PROCESSING', label: `Processing (${queueCounts.PROCESSING})` },
                { id: 'APPROVED', label: `Approved (${queueCounts.APPROVED})` },
                { id: 'FAILED', label: `Failed / Rejected (${queueCounts.FAILED})` },
                { id: 'ALL', label: `All (${queueCounts.ALL})` },
              ].map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setStatusFilter(tab.id)}
                  className={`h-7 px-2.5 rounded-full text-label-sm font-label border transition-colors ${
                    statusFilter === tab.id
                      ? 'bg-light-primary text-light-on-primary border-light-primary'
                      : 'bg-light-surface text-light-on-surface-variant border-light-outline-variant hover:bg-light-surface-container'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>

            {pendingReviewScans.length > 0 && (
              <div className="flex flex-wrap items-center gap-2">
                <label className="inline-flex items-center gap-1.5 text-body-sm text-light-on-surface-variant cursor-pointer">
                  <input
                    type="checkbox"
                    checked={autoCreateVendors}
                    onChange={(e) => setAutoCreateVendors(e.target.checked)}
                    className="rounded border-light-outline-variant"
                  />
                  <span>Auto-create vendors</span>
                </label>
                <label className="inline-flex items-center gap-1.5 text-body-sm text-light-on-surface-variant cursor-pointer">
                  <input
                    type="checkbox"
                    checked={autoCreateItems}
                    onChange={(e) => setAutoCreateItems(e.target.checked)}
                    className="rounded border-light-outline-variant"
                  />
                  <span>Auto-create stock items</span>
                </label>
                {mathVerifiedReadyIds.length > 0 && (
                  <button
                    type="button"
                    disabled={bulkBusy}
                    onClick={() => handleBulkApprove({ onlyMathVerified: true, explicitIds: mathVerifiedReadyIds })}
                    className="h-8 px-3 rounded-md border border-success/40 bg-success/10 text-success hover:bg-success/20 text-label-sm font-label inline-flex items-center gap-1 disabled:opacity-50"
                  >
                    <CheckCircle2 className="w-3.5 h-3.5" />
                    Approve All Math Verified ({mathVerifiedReadyIds.length})
                  </button>
                )}
                <button
                  type="button"
                  onClick={() =>
                    setSelectedIds((prev) =>
                      prev.length === pendingReviewScans.length ? [] : pendingReviewScans.map((s) => s.id)
                    )
                  }
                  className="h-8 px-2.5 rounded-md border border-light-outline-variant bg-light-surface hover:bg-light-surface-container text-label-sm font-label"
                >
                  {selectedIds.length === pendingReviewScans.length ? 'Unselect All' : `Select All Ready (${pendingReviewScans.length})`}
                </button>
                {selectedIds.length > 0 && (
                  <button
                    type="button"
                    disabled={bulkBusy}
                    onClick={() => handleBulkApprove({ onlyMathVerified: false })}
                    className="h-8 px-3 rounded-md bg-light-primary text-light-on-primary hover:bg-light-on-primary-container text-label-sm font-label inline-flex items-center gap-1 disabled:opacity-50"
                  >
                    <CheckCircle2 className="w-3.5 h-3.5" />
                    {bulkBusy ? 'Posting...' : `Bulk Approve Selected (${selectedIds.length})`}
                  </button>
                )}
              </div>
            )}
          </div>
        )}

        {scans.length === 0 ? (
          <div className="py-6 text-center text-body-sm text-light-on-surface-variant">
            No purchase invoices scanned yet. Drop PDF, JPG, or PNG bills above to start extraction.
          </div>
        ) : filteredScans.length === 0 ? (
          <div className="py-6 text-center text-body-sm text-light-on-surface-variant flex flex-col items-center gap-2">
            {statusFilter === 'PENDING' && queueCounts.APPROVED > 0 ? (
              <>
                <span>All scanned bills have been reviewed and posted!</span>
                <div className="flex flex-wrap items-center justify-center gap-3">
                  <button
                    type="button"
                    onClick={() => {
                      setStatusFilter('APPROVED');
                      const firstApp = scans.find((s) => s.status === 'APPROVED');
                      if (firstApp) loadScanDetails(firstApp);
                    }}
                    className="font-label text-label-md text-light-primary hover:underline"
                  >
                    View Approved History ({queueCounts.APPROVED})
                  </button>
                  <Link to="/purchases/bills" className="font-label text-label-md text-light-primary hover:underline">
                    Open Purchase Bills →
                  </Link>
                </div>
              </>
            ) : (
              <span>No invoices match this filter tab.</span>
            )}
          </div>
        ) : viewMode === 'table' ? (
          <div className="overflow-x-auto max-h-72 border border-light-outline-variant rounded-lg">
            <table className="w-full text-left border-collapse text-body-sm">
              <thead className="bg-light-surface-container sticky top-0 text-label-sm font-label text-light-on-surface-variant">
                <tr>
                  <th className="p-2.5 w-8"></th>
                  <th className="p-2.5">Scan / File</th>
                  <th className="p-2.5">Vendor</th>
                  <th className="p-2.5">Invoice #</th>
                  <th className="p-2.5">Net Total</th>
                  <th className="p-2.5">Verification</th>
                  <th className="p-2.5">Status</th>
                  <th className="p-2.5 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-light-outline-variant">
                {filteredScans.map((s) => {
                  const ex = safeParse(s.extracted_json, {});
                  const gv = safeParse(s.gst_validation_json, {});
                  const isReady = s.status === 'READY_FOR_REVIEW';
                  return (
                    <tr
                      key={s.id}
                      onClick={() => loadScanDetails(s)}
                      className={`cursor-pointer transition-colors ${
                        s.id === activeScan?.id ? 'bg-light-primary-container/25' : 'hover:bg-light-surface-container-low'
                      }`}
                    >
                      <td className="p-2.5" onClick={(e) => e.stopPropagation()}>
                        {isReady && (
                          <input
                            type="checkbox"
                            checked={selectedIds.includes(s.id)}
                            onChange={() => toggleSelectScan(s.id)}
                          />
                        )}
                      </td>
                      <td className="p-2.5 font-label text-label-md max-w-[180px] truncate">#{s.id} · {s.file_name}</td>
                      <td className="p-2.5 max-w-[180px] truncate">{s.matched_vendor_name || ex.vendorName || '—'}</td>
                      <td className="p-2.5 tabular-nums">{ex.invoiceNumber || '—'}</td>
                      <td className="p-2.5 tabular-nums font-medium">{ex.grandTotal ? formatINR(ex.grandTotal) : '—'}</td>
                      <td className="p-2.5">
                        {isReady || s.status === 'APPROVED' ? (
                          <Badge variant={gv.math_verified ? 'success' : 'warning'}>
                            {gv.math_verified ? 'Math Verified' : 'Check Total'}
                          </Badge>
                        ) : (
                          '—'
                        )}
                      </td>
                      <td className="p-2.5"><Badge dot variant={statusVariant(s.status)}>{s.status}</Badge></td>
                      <td className="p-2.5 text-right whitespace-nowrap" onClick={(e) => e.stopPropagation()}>
                        {s.status === 'FAILED' && (
                          <button type="button" onClick={() => handleRetry(s.id)} className="p-1 rounded hover:bg-light-primary-container text-light-primary mr-1" title="Retry">
                            <RefreshCw className="w-3.5 h-3.5" />
                          </button>
                        )}
                        {s.status !== 'PROCESSING' && (
                          <button type="button" onClick={() => handleDeleteScan(s.id)} className="p-1 rounded hover:bg-light-error-container text-light-outline hover:text-light-error" title="Remove">
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5 max-h-60 overflow-y-auto pr-1">
            {filteredScans.map((s) => {
              const ex = safeParse(s.extracted_json, {});
              const gv = safeParse(s.gst_validation_json, {});
              const isReady = s.status === 'READY_FOR_REVIEW';
              return (
                <div
                  key={s.id}
                  onClick={() => loadScanDetails(s)}
                  className={`p-3 rounded-lg border cursor-pointer flex items-center justify-between gap-2 transition-colors ${s.id === activeScan?.id
                    ? 'border-light-primary bg-light-primary-container/25'
                    : 'border-light-outline-variant hover:bg-light-surface-container-low'
                    }`}
                >
                  <div className="flex items-center gap-2 min-w-0">
                    {isReady && (
                      <input
                        type="checkbox"
                        checked={selectedIds.includes(s.id)}
                        onClick={(e) => e.stopPropagation()}
                        onChange={() => toggleSelectScan(s.id)}
                        className="shrink-0 rounded border-light-outline-variant"
                      />
                    )}
                    <div className="min-w-0">
                      <div className="font-label text-label-md truncate">
                        #{s.id} · {ex.vendorName || s.file_name}
                      </div>
                      <div className="text-body-sm text-light-outline truncate">
                        {ex.invoiceNumber ? `${ex.invoiceNumber} · ` : ''}{ex.grandTotal ? `${formatINR(ex.grandTotal)} · ` : ''}{s.page_count}p · {gv.math_verified ? 'Math Verified' : (s.processing_path || s.status)}
                      </div>
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <Badge dot variant={statusVariant(s.status)}>{s.status}</Badge>
                    {s.status === 'QUEUED' && (
                      <button
                        type="button"
                        title="Cancel queued job before processing"
                        onClick={(e) => {
                          e.stopPropagation();
                          handleCancelQueued(s.id);
                        }}
                        className="p-1 rounded hover:bg-light-error-container text-light-error"
                      >
                        <Ban className="w-3.5 h-3.5" />
                      </button>
                    )}
                    {s.status === 'FAILED' && (
                      <button
                        type="button"
                        title="Retry extraction"
                        onClick={(e) => {
                          e.stopPropagation();
                          handleRetry(s.id);
                        }}
                        className="p-1 rounded hover:bg-light-primary-container text-light-primary"
                      >
                        <RefreshCw className="w-3.5 h-3.5" />
                      </button>
                    )}
                    {s.status !== 'PROCESSING' && (
                      <button
                        type="button"
                        title="Remove from queue"
                        onClick={(e) => {
                          e.stopPropagation();
                          handleDeleteScan(s.id);
                        }}
                        className="p-1 rounded hover:bg-light-error-container text-light-outline hover:text-light-error"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Main Split Inspection & Review Workbench */}
      {activeScan && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          {/* Left: Private Signed Preview / Page Breakdown / GST & Model Telemetry */}
          <div className="lg:col-span-5 flex flex-col gap-4 bg-light-surface-container-lowest border border-light-outline-variant rounded-xl p-4">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-light-outline-variant pb-3">
              <div className="flex items-center gap-1.5">
                {[
                  { id: 'preview', label: 'Document', icon: Eye },
                  { id: 'pages', label: `Pages (${activePages.length || activeScan.page_count})`, icon: FileText },
                  { id: 'telemetry', label: 'GST & Model', icon: Cpu },
                ].map((t) => {
                  const Icon = t.icon;
                  return (
                    <button
                      key={t.id}
                      type="button"
                      onClick={() => setLeftTab(t.id)}
                      className={`h-8 px-3 rounded-md font-label text-label-sm inline-flex items-center gap-1.5 ${leftTab === t.id
                        ? 'bg-light-primary text-light-on-primary'
                        : 'bg-light-surface-container text-light-on-surface-variant'
                        }`}
                    >
                      <Icon className="w-3.5 h-3.5" /> {t.label}
                    </button>
                  );
                })}
              </div>
              <Badge variant={statusVariant(activeScan.status)}>{activeScan.status.replace(/_/g, ' ')}</Badge>
            </div>

            {activeScan.status === 'FAILED' && (
              <div className="p-3.5 rounded-lg bg-light-error-container text-light-on-error-container text-body-sm flex items-start justify-between gap-3">
                <div>
                  <div className="font-title text-title-sm">OCR Processing Failed (Credits Refunded)</div>
                  <div>{activeScan.error_message || 'Extraction service returned an error.'}</div>
                </div>
                <button
                  type="button"
                  onClick={() => handleRetry(activeScan.id)}
                  className="h-8 px-3 rounded-md bg-light-error text-white font-label text-label-sm shrink-0"
                >
                  Retry
                </button>
              </div>
            )}

            {leftTab === 'preview' && (
              <div className="flex flex-col gap-3">
                {activeScan.signed_file_url ? (
                  activeScan.file_mime === 'application/pdf' ? (
                    <iframe
                      title={activeScan.file_name}
                      src={activeScan.signed_file_url}
                      className="w-full h-[460px] rounded-lg border border-light-outline-variant bg-light-surface"
                    />
                  ) : (
                    <img
                      src={activeScan.signed_file_url}
                      alt={activeScan.file_name}
                      className="w-full max-h-[460px] object-contain rounded-lg border border-light-outline-variant bg-light-surface"
                    />
                  )
                ) : (
                  <div className="h-64 flex items-center justify-center rounded-lg border border-light-outline-variant text-body-sm text-light-outline">
                    Signed preview unavailable.
                  </div>
                )}
                <div className="text-body-sm text-light-outline font-mono truncate">
                  SHA-256: {activeScan.sha256_hash || '—'} · Encrypted Vault
                </div>
              </div>
            )}

            {leftTab === 'pages' && (
              <div className="flex flex-col gap-3">
                {activePages.length === 0 ? (
                  <div className="py-8 text-center text-body-sm text-light-on-surface-variant">
                    {['QUEUED', 'PROCESSING'].includes(activeScan.status)
                      ? 'Waiting for OCR worker page extraction...'
                      : 'No per-page extraction logs stored for this scan.'}
                  </div>
                ) : (
                  <>
                    <div className="flex flex-wrap gap-1.5">
                      {activePages.map((p, idx) => (
                        <button
                          key={p.page_number}
                          type="button"
                          onClick={() => setSelectedPageIdx(idx)}
                          className={`px-2.5 py-1 rounded text-label-sm border ${selectedPageIdx === idx
                            ? 'border-light-primary bg-light-primary-container text-light-on-primary-container'
                            : 'border-light-outline-variant bg-light-surface'
                            }`}
                        >
                          Page {p.page_number} ({p.processing_path})
                        </button>
                      ))}
                    </div>
                    {activePage && (
                      <div className="flex flex-col gap-2 text-body-sm">
                        <div className="text-light-outline font-mono">
                          Dimensions: {activePage.width}×{activePage.height} · Duration: {activePage.inference_duration_ms}ms
                          {Array.isArray(safeParse(activePage.bounding_boxes_json, [])) &&
                            ` · Layout Blocks: ${safeParse(activePage.bounding_boxes_json, []).length}`}
                        </div>
                        <pre className="p-3 rounded-lg bg-light-surface border border-light-outline-variant max-h-80 overflow-auto whitespace-pre-wrap font-mono text-mono-sm">
                          {activePage.raw_markdown || activePage.raw_text || activePage.error_message || 'No text extracted on this page.'}
                        </pre>
                      </div>
                    )}
                  </>
                )}
              </div>
            )}

            {leftTab === 'telemetry' && (
              <div className="flex flex-col gap-3 text-body-sm">
                <div className="p-3 rounded-lg bg-light-surface border border-light-outline-variant flex flex-col gap-1">
                  <div className="font-title text-title-sm">Extraction Telemetry</div>
                  <div>Engine: <span className="font-mono">TechX AI Document Engine</span></div>
                  <div>Processing Mode: <span className="font-mono">Automated GST Extraction</span></div>
                  <div>Inference Time: <span className="font-mono">{activeScan.inference_duration_ms ?? telemetry.inference_duration_ms ?? '—'} ms</span></div>
                </div>

                <div className="p-3 rounded-lg bg-light-surface border border-light-outline-variant flex flex-col gap-1.5">
                  <div className="font-title text-title-sm">GST Validation Engine</div>
                  <div>Supply Type: <strong>{gstVal.supply_type || extracted.supplyType || 'UNKNOWN'}</strong></div>
                  <div>Vendor GSTIN Valid: <strong>{gstVal.vendor_gstin_valid === true ? `Yes (${gstVal.vendor_gstin_state_name || 'Valid'})` : gstVal.vendor_gstin_valid === false ? 'Invalid Format' : 'Not Detected'}</strong></div>
                  <div>Math Reconciled: <strong>{gstVal.math_verified ? 'Verified' : 'Requires Human Check'}</strong></div>
                  {Array.isArray(gstVal.issues) && gstVal.issues.map((iss, i) => (
                    <div key={i} className={iss.severity === 'ERROR' ? 'text-light-error' : 'text-warning'}>
                      • [{iss.field}] {iss.message}
                    </div>
                  ))}
                  {warnings.map((w, i) => (
                    <div key={`warn-${i}`} className="text-warning">• {w}</div>
                  ))}
                </div>

                <div className="p-3 rounded-lg bg-light-surface border border-light-outline-variant flex flex-col gap-1">
                  <div className="font-title text-title-sm">Confidence Breakdown</div>
                  <div>Overall: {Math.round((conf.overall ?? 0.85) * 100)}% · Vendor: {Math.round((conf.vendor_name ?? conf.vendorName ?? 0.85) * 100)}% · GSTIN: {Math.round((conf.vendor_gstin ?? conf.vendorGstin ?? 0.85) * 100)}%</div>
                  <div>Invoice #: {Math.round((conf.invoice_number ?? conf.invoiceNumber ?? 0.85) * 100)}% · Line Items: {Math.round((conf.line_items ?? 0.85) * 100)}%</div>
                </div>
              </div>
            )}
          </div>

          {/* Right: Approved Posted Summary OR Editable Human Review Form */}
          {activeScan.status === 'APPROVED' ? (
            <div className="lg:col-span-7 bg-light-surface-container-lowest border border-light-outline-variant rounded-xl p-6 flex flex-col gap-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h2 className="font-title text-title-lg">Approved &amp; Posted Purchase Bill</h2>
                  <p className="text-body-sm text-light-on-surface-variant">
                    This bill has already been approved and posted{activeScan.linked_bill_number ? ` as ${activeScan.linked_bill_number}` : ''}.
                  </p>
                </div>
                <Badge variant="success">Approved &amp; Posted</Badge>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 p-4 rounded-lg bg-light-surface border border-light-outline-variant text-body-sm">
                <div>
                  <div className="text-label-sm text-light-outline">Vendor</div>
                  <div className="font-medium text-light-on-surface">{activeScan.matched_vendor_name || extracted.vendorName || 'Matched Vendor'}</div>
                </div>
                <div>
                  <div className="text-label-sm text-light-outline">Linked Purchase Bill #</div>
                  <div className="font-mono font-medium text-light-on-surface">{activeScan.linked_bill_number || (activeScan.linked_bill_id ? `#${activeScan.linked_bill_id}` : 'Posted')}</div>
                </div>
                <div>
                  <div className="text-label-sm text-light-outline">Vendor Invoice #</div>
                  <div className="font-mono">{extracted.invoiceNumber || editForm?.vendorInvoiceNo || '—'}</div>
                </div>
                <div>
                  <div className="text-label-sm text-light-outline">Grand Total</div>
                  <div className="font-semibold tabular-nums">{formatINR(extracted.grandTotal || formSummary.grand || 0)}</div>
                </div>
              </div>

              <div className="flex flex-wrap justify-end gap-3 pt-2 border-t border-light-outline-variant">
                <button
                  type="button"
                  onClick={() => handleDeleteScan(activeScan.id)}
                  className="inline-flex items-center gap-1.5 h-10 px-4 rounded-md border border-light-error text-light-error hover:bg-light-error-container font-label text-label-md"
                >
                  <Trash2 className="w-4 h-4" /> Remove from Scan History
                </button>
                <Link
                  to="/purchases/bills"
                  className="inline-flex items-center gap-1.5 h-10 px-5 rounded-md bg-light-primary text-light-on-primary hover:bg-light-on-primary-container font-label text-label-lg"
                >
                  View in Purchase Bills →
                </Link>
              </div>
            </div>
          ) : editForm && (
            <div className="lg:col-span-7 bg-light-surface-container-lowest border border-light-outline-variant rounded-xl p-6 flex flex-col gap-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h2 className="font-title text-title-lg">Human Review Before Posting</h2>
                  <p className="text-body-sm text-light-on-surface-variant">
                    Verify extracted supplier, invoice number, GSTIN, place of supply, and line items before posting.
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  {pendingReviewScans.length > 1 && (
                    <div className="inline-flex items-center gap-1 rounded-md border border-light-outline-variant bg-light-surface px-1.5 py-0.5 text-label-sm font-label">
                      <button
                        type="button"
                        onClick={() => goToAdjacentPending(-1)}
                        title="Previous pending invoice"
                        className="p-1 rounded hover:bg-light-surface-container"
                      >
                        <ChevronLeft className="w-3.5 h-3.5" />
                      </button>
                      <span className="px-1 tabular-nums">
                        {activePendingIdx >= 0 ? `${activePendingIdx + 1} / ${pendingReviewScans.length} pending` : `${pendingReviewScans.length} pending`}
                      </span>
                      <button
                        type="button"
                        onClick={() => goToAdjacentPending(1)}
                        title="Next pending invoice"
                        className="p-1 rounded hover:bg-light-surface-container"
                      >
                        <ChevronRight className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  )}
                  {gstVal.math_verified ? (
                    <Badge variant="success">Math Verified</Badge>
                  ) : (
                    <Badge variant="warning">Review Needed</Badge>
                  )}
                </div>
              </div>

              {['QUEUED', 'PROCESSING'].includes(activeScan.status) && (
                <div className="p-3.5 rounded-lg bg-info-container/50 text-on-info-container text-body-sm flex items-center gap-2.5">
                  <Loader2 className="w-4 h-4 animate-spin shrink-0" />
                  Document is currently queued/processing in the OCR pipeline. This view refreshes automatically.
                </div>
              )}

              {/* Vendor + Quick Add Extracted Vendor */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div className="flex flex-col gap-1 sm:col-span-2">
                  <div className="flex items-center justify-between">
                    <span className="font-label text-label-md">Matched Vendor *</span>
                    {extracted.vendorName && (
                      <button
                        type="button"
                        disabled={creatingVendor}
                        onClick={handleQuickCreateVendor}
                        className="inline-flex items-center gap-1 text-label-sm font-label text-light-primary hover:underline"
                      >
                        <UserPlus className="w-3.5 h-3.5" />
                        {creatingVendor ? 'Saving Vendor...' : `Create "${extracted.vendorName}" (${extracted.vendorGstin || 'No GSTIN'})`}
                      </button>
                    )}
                  </div>
                  <select
                    value={editForm.vendorId}
                    onChange={(e) => {
                      const v = vendors.find((x) => String(x.id) === e.target.value);
                      setEditForm({
                        ...editForm,
                        vendorId: e.target.value,
                        stateCode: v?.state_code || editForm.stateCode,
                      });
                    }}
                    className="h-10 px-3 rounded-md border border-light-outline-variant bg-light-surface"
                  >
                    <option value="">-- Select or Create Vendor --</option>
                    {vendors.map((v) => (
                      <option key={v.id} value={v.id}>
                        {v.name} ({v.gstin || 'No GSTIN'})
                      </option>
                    ))}
                  </select>
                </div>

                <label className="flex flex-col gap-1">
                  <span className="font-label text-label-md">Vendor Invoice # *</span>
                  <input
                    type="text"
                    required
                    minLength={2}
                    maxLength={50}
                    pattern="[A-Za-z0-9][A-Za-z0-9/\-. #]*"
                    title="2–50 characters: letters, numbers, spaces, or / - . #"
                    value={editForm.vendorInvoiceNo}
                    onChange={(e) => setEditForm({ ...editForm, vendorInvoiceNo: e.target.value })}
                    className="h-10 px-3 rounded-md border border-light-outline-variant bg-light-surface font-mono text-mono-sm"
                  />
                </label>

                <label className="flex flex-col gap-1">
                  <span className="font-label text-label-md">Place of Supply (State)</span>
                  <select
                    value={editForm.stateCode}
                    onChange={(e) => setEditForm({ ...editForm, stateCode: e.target.value })}
                    className="h-10 px-3 rounded-md border border-light-outline-variant bg-light-surface"
                  >
                    {INDIAN_STATES.map((st) => (
                      <option key={st.code} value={st.code}>
                        {st.code} — {st.name}
                      </option>
                    ))}
                  </select>
                </label>

                <label className="flex flex-col gap-1">
                  <span className="font-label text-label-md">Bill Date</span>
                  <input
                    type="date"
                    value={editForm.billDate}
                    onChange={(e) => setEditForm({ ...editForm, billDate: e.target.value })}
                    className="h-10 px-3 rounded-md border border-light-outline-variant bg-light-surface"
                  />
                </label>

                <label className="flex flex-col gap-1">
                  <span className="font-label text-label-md">Due Date</span>
                  <input
                    type="date"
                    value={editForm.dueDate}
                    onChange={(e) => setEditForm({ ...editForm, dueDate: e.target.value })}
                    className="h-10 px-3 rounded-md border border-light-outline-variant bg-light-surface"
                  />
                </label>
              </div>

              {/* Line Items Editor */}
              <div className="border-t border-light-outline-variant pt-4 flex flex-col gap-3">
                <div className="flex items-center justify-between">
                  <span className="font-label text-label-md">Extracted Line Items (Editable)</span>
                  <button
                    type="button"
                    onClick={() =>
                      setEditForm({
                        ...editForm,
                        items: [
                          ...editForm.items,
                          { itemId: null, itemName: '', hsnSac: '', qty: 1, unit: 'Nos', rate: 0, discountPct: 0, gstRate: 18 },
                        ],
                      })
                    }
                    className="h-8 px-3 rounded-md border border-light-outline-variant text-label-sm font-label inline-flex items-center gap-1"
                  >
                    <Plus className="w-3.5 h-3.5" /> Add Line
                  </button>
                </div>

                {editForm.items.map((it, idx) => (
                  <div
                    key={idx}
                    className="grid grid-cols-2 sm:grid-cols-12 gap-2 p-3 rounded-lg bg-light-surface border border-light-outline-variant items-center"
                  >
                    <div className="col-span-2 sm:col-span-4 flex flex-col gap-0.5">
                      <ItemPicker
                        value={it.itemName}
                        catalog={catalogItems}
                        suggestions={{ buyPrice: true, stock: true }}
                        onType={(val) =>
                          setEditForm({
                            ...editForm,
                            items: editForm.items.map((x, i) =>
                              i === idx ? { ...x, itemId: matchCatalogItemId(val), itemName: val } : x
                            ),
                          })
                        }
                        onSelect={(picked) =>
                          setEditForm({
                            ...editForm,
                            items: editForm.items.map((x, i) =>
                              i === idx
                                ? {
                                    ...x,
                                    itemId: picked.id,
                                    itemName: picked.name,
                                    hsnSac: x.hsnSac || picked.hsn_sac || '',
                                    unit: x.unit || picked.unit || 'Nos',
                                    gstRate: x.gstRate ?? Number(picked.gst_rate ?? 18),
                                  }
                                : x
                            ),
                          })
                        }
                        placeholder="Item Name (match catalog for stock)"
                      />
                      {it.itemId && (
                        <span className="text-[11px] text-success font-label">Linked to inventory item #{it.itemId}</span>
                      )}
                    </div>
                    <input
                      type="text"
                      placeholder="HSN/SAC"
                      value={it.hsnSac}
                      onChange={(e) =>
                        setEditForm({
                          ...editForm,
                          items: editForm.items.map((x, i) => (i === idx ? { ...x, hsnSac: e.target.value } : x)),
                        })
                      }
                      className="sm:col-span-2 h-8 px-2.5 rounded border border-light-outline-variant bg-light-surface-container-lowest font-mono text-mono-sm"
                    />
                    <NumberInput
                      step="0.01"
                      placeholder="Qty"
                      value={it.qty}
                      onChange={(e) =>
                        setEditForm({
                          ...editForm,
                          items: editForm.items.map((x, i) => (i === idx ? { ...x, qty: Number(e.target.value) } : x)),
                        })
                      }
                      className="sm:col-span-1 h-8 px-2.5 rounded border border-light-outline-variant bg-light-surface-container-lowest text-body-sm tabular-nums"
                    />
                    <NumberInput
                      step="0.01"
                      placeholder="Rate"
                      value={it.rate}
                      onChange={(e) =>
                        setEditForm({
                          ...editForm,
                          items: editForm.items.map((x, i) => (i === idx ? { ...x, rate: Number(e.target.value) } : x)),
                        })
                      }
                      className="sm:col-span-2 h-8 px-2.5 rounded border border-light-outline-variant bg-light-surface-container-lowest text-body-sm tabular-nums"
                    />
                    <NumberInput
                      step="0.01"
                      min="0"
                      max="100"
                      placeholder="Disc %"
                      title="Line discount % (scheme / trade / cash discount on this line)"
                      value={it.discountPct ?? 0}
                      onChange={(e) =>
                        setEditForm({
                          ...editForm,
                          items: editForm.items.map((x, i) => (i === idx ? { ...x, discountPct: Math.min(100, Math.max(0, Number(e.target.value))) } : x)),
                        })
                      }
                      className="sm:col-span-1 h-8 px-1.5 rounded border border-light-outline-variant bg-light-surface-container-lowest text-body-sm tabular-nums"
                    />
                    <select
                      value={it.gstRate}
                      onChange={(e) =>
                        setEditForm({
                          ...editForm,
                          items: editForm.items.map((x, i) => (i === idx ? { ...x, gstRate: Number(e.target.value) } : x)),
                        })
                      }
                      className="sm:col-span-1 h-8 px-1.5 rounded border border-light-outline-variant bg-light-surface-container-lowest text-body-sm"
                    >
                      {[...new Set([0, 3, 5, 12, 18, 28, 40, Number(it.gstRate || 0)])].sort((a, b) => a - b).map((r) => (
                        <option key={r} value={r}>
                          {r}%
                        </option>
                      ))}
                    </select>
                    <button
                      type="button"
                      disabled={editForm.items.length <= 1}
                      onClick={() =>
                        setEditForm({
                          ...editForm,
                          items: editForm.items.filter((_, i) => i !== idx),
                        })
                      }
                      className="sm:col-span-1 h-8 inline-flex items-center justify-center rounded text-light-error hover:bg-light-error-container disabled:opacity-40"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                ))}

                <div className="flex flex-wrap justify-between items-center gap-3 pt-2 text-body-sm">
                  <div className="flex flex-wrap items-center gap-3 text-light-on-surface-variant">
                    <span>Extracted Grand Total: <strong>{formatINR(extracted.grandTotal || 0)}</strong></span>
                    <label className="inline-flex items-center gap-1.5">
                      <span>Bill Discount (₹):</span>
                      <NumberInput
                        min="0"
                        step="0.01"
                        value={editForm.discountTotal ?? 0}
                        onChange={(e) => setEditForm({ ...editForm, discountTotal: Math.max(0, Number(e.target.value)) })}
                        className="w-24 h-8 px-2 rounded border border-light-outline-variant bg-light-surface-container-lowest tabular-nums"
                      />
                    </label>
                  </div>
                  <div className="text-right font-title text-title-md tabular-nums">
                    Taxable: {formatINR(formSummary.taxable)} · GST: {formatINR(formSummary.tax)}
                    {formSummary.discount > 0 ? ` · Discount: -${formatINR(formSummary.discount)}` : ''} · Net: {formatINR(formSummary.grand)}
                  </div>
                </div>
                {Number(extracted.grandTotal || 0) > 0 && Math.abs(formSummary.grand - Number(extracted.grandTotal)) > 2 && (
                  <div className="mt-2 rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-body-sm text-amber-900">
                    Net {formatINR(formSummary.grand)} does not match the bill's total {formatINR(extracted.grandTotal)}
                    {' '}(difference {formatINR(Math.abs(formSummary.grand - Number(extracted.grandTotal)))}). Check each line's qty, rate, discount and GST % against the bill before posting.
                  </div>
                )}
                {(() => {
                  const d = Date.parse(`${editForm?.billDate || ''}T00:00:00`);
                  if (!Number.isFinite(d)) return null;
                  const days = (Date.now() - d) / 86400000;
                  if (days >= -1 && days <= 180) return null;
                  return (
                    <div className="mt-2 rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-body-sm text-amber-900">
                      Bill date {editForm.billDate} is {days < 0 ? 'in the future' : 'more than 6 months old'}. Check the date on the bill before posting; a wrong year moves this bill out of this year's books and GST returns.
                    </div>
                  );
                })()}
                {Number(extracted.creditAdjustment || 0) > 0 && (
                  <div className="mt-2 rounded-lg border border-sky-300 bg-sky-50 px-3 py-2 text-body-sm text-sky-900">
                    This bill has a credit note adjustment of {formatINR(extracted.creditAdjustment)}
                    {extracted.creditNoteRef ? ` (${extracted.creditNoteRef})` : ''}
                    {Number(extracted.amountPayable || 0) > 0 ? `, so the amount payable is ${formatINR(extracted.amountPayable)}` : ''}.
                    {' '}The bill is posted at its full value {formatINR(extracted.grandTotal || 0)}; settle the credit note against this vendor in payments.
                  </div>
                )}
                {extracted.reconciliation === 'LINE_DISCOUNT_ADDED' && (
                  <div className="mt-2 rounded-lg border border-sky-300 bg-sky-50 px-3 py-2 text-body-sm text-sky-900">
                    The line amounts read from the bill were {formatINR(extracted.reconciledDiscountAmount || 0)} more than its printed taxable total, so that difference was added as a line discount. Please check the Disc % values.
                  </div>
                )}
              </div>

              {activeScan.status === 'READY_FOR_REVIEW' ? (
                <div className="flex flex-wrap justify-end gap-3 pt-3 border-t border-light-outline-variant">
                  <button
                    type="button"
                    onClick={() => handleDeleteScan(activeScan.id)}
                    className="inline-flex items-center gap-1.5 h-10 px-4 rounded-md border border-light-outline-variant text-light-on-surface-variant hover:bg-light-surface-container font-label text-label-md"
                  >
                    <Trash2 className="w-4 h-4" /> Remove
                  </button>
                  <button
                    type="button"
                    onClick={handleReject}
                    className="inline-flex items-center gap-1.5 h-10 px-4 rounded-md border border-light-error text-light-error hover:bg-light-error-container font-label text-label-md"
                  >
                    <XCircle className="w-4 h-4" /> Reject
                  </button>
                  <button
                    type="button"
                    disabled={submitting}
                    onClick={() => handleApprove({ stayInQueue: true })}
                    className="inline-flex items-center gap-1.5 h-10 px-5 rounded-md bg-light-primary text-light-on-primary hover:bg-light-on-primary-container font-label text-label-lg"
                  >
                    <CheckCircle2 className="w-4 h-4" />
                    {submitting
                      ? 'Posting Bill...'
                      : pendingReviewScans.length > 1
                        ? 'Approve & Next Pending'
                        : 'Approve & Post Purchase'}
                  </button>
                </div>
              ) : (
                <div className="flex flex-wrap justify-end gap-3 pt-3 border-t border-light-outline-variant">
                  {activeScan.status === 'REJECTED' && (
                    <button
                      type="button"
                      disabled={submitting}
                      onClick={() => handleApprove({ stayInQueue: true })}
                      className="inline-flex items-center gap-1.5 h-10 px-4 rounded-md border border-light-primary text-light-primary hover:bg-light-primary-container font-label text-label-md"
                    >
                      <CheckCircle2 className="w-4 h-4" /> Approve Anyway
                    </button>
                  )}
                  {['FAILED', 'CANCELLED'].includes(activeScan.status) && (
                    <button
                      type="button"
                      onClick={() => handleRetry(activeScan.id)}
                      className="inline-flex items-center gap-1.5 h-10 px-4 rounded-md bg-light-primary text-light-on-primary font-label text-label-md"
                    >
                      <RefreshCw className="w-4 h-4" /> Retry Scan
                    </button>
                  )}
                  {activeScan.status !== 'PROCESSING' && (
                    <button
                      type="button"
                      onClick={() => handleDeleteScan(activeScan.id)}
                      className="inline-flex items-center gap-1.5 h-10 px-4 rounded-md border border-light-error text-light-error hover:bg-light-error-container font-label text-label-md"
                    >
                      <Trash2 className="w-4 h-4" /> Clear / Delete
                    </button>
                  )}
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

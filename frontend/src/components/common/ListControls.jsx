import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { confirmAction, toast, loadError } from '../ui/feedback.jsx';
import { ChevronLeft, ChevronRight, Trash2, X } from 'lucide-react';

/**
 * Shared client-side pagination, multi-row selection, and batched bulk-delete hook.
 */
export function useListControls(rows = [], { defaultPageSize = 15, getId = (row) => row?.id } = {}) {
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(defaultPageSize);
  const [selectedIds, setSelectedIds] = useState([]);
  const [bulkDeleting, setBulkDeleting] = useState(false);

  const rowIds = useMemo(() => new Set((rows || []).map((r) => getId(r)).filter((id) => id != null)), [rows, getId]);

  useEffect(() => {
    setSelectedIds((prev) => {
      const next = prev.filter((id) => rowIds.has(id));
      return next.length === prev.length ? prev : next;
    });
  }, [rowIds]);

  const totalItems = rows?.length || 0;
  const totalPages = Math.max(1, Math.ceil(totalItems / pageSize));

  useEffect(() => {
    if (page > totalPages) setPage(totalPages);
  }, [page, totalPages]);

  const safePage = Math.min(page, totalPages);
  const startIdx = totalItems === 0 ? 0 : (safePage - 1) * pageSize;
  const endIdx = Math.min(startIdx + pageSize, totalItems);
  const paginatedRows = useMemo(() => (rows || []).slice(startIdx, endIdx), [rows, startIdx, endIdx]);

  const selectedSet = useMemo(() => new Set(selectedIds), [selectedIds]);
  const pageIds = useMemo(() => paginatedRows.map((r) => getId(r)).filter((id) => id != null), [paginatedRows, getId]);
  const allPageSelected = pageIds.length > 0 && pageIds.every((id) => selectedSet.has(id));

  const isSelected = useCallback((id) => selectedSet.has(id), [selectedSet]);

  const toggleOne = useCallback((id) => {
    setSelectedIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  }, []);

  const togglePageAll = useCallback(() => {
    setSelectedIds((prev) => {
      if (allPageSelected) {
        const pageSet = new Set(pageIds);
        return prev.filter((id) => !pageSet.has(id));
      }
      const next = new Set(prev);
      for (const id of pageIds) next.add(id);
      return Array.from(next);
    });
  }, [allPageSelected, pageIds]);

  const selectAllRows = useCallback(() => {
    setSelectedIds(Array.from(rowIds));
  }, [rowIds]);

  const clearSelection = useCallback(() => setSelectedIds([]), []);

  const runBulkDelete = useCallback(
    async ({ entityLabel = 'records', deleteOne, onComplete } = {}) => {
      if (!selectedIds.length || typeof deleteOne !== 'function') return null;
      const count = selectedIds.length;
      if (!await confirmAction(`Permanently delete ${count} selected ${entityLabel}? This action cannot be undone.`)) {
        return null;
      }
      setBulkDeleting(true);
      const deleted = [];
      const failed = [];
      try {
        // Batch in chunks of 4 so existing transactional DELETE handlers run reliably without flooding
        for (let i = 0; i < selectedIds.length; i += 4) {
          const batch = selectedIds.slice(i, i + 4);
          const settled = await Promise.allSettled(batch.map((id) => deleteOne(id)));
          settled.forEach((res, idx) => {
            const id = batch[idx];
            if (res.status === 'fulfilled') deleted.push(id);
            else failed.push({ id, error: res.reason?.message || 'Delete failed' });
          });
        }
        setSelectedIds(failed.map((f) => f.id));
        if (onComplete) await onComplete({ deleted, failed });
        return { deleted, failed };
      } finally {
        setBulkDeleting(false);
      }
    },
    [selectedIds]
  );

  return {
    page: safePage,
    setPage,
    pageSize,
    setPageSize: (size) => {
      setPageSize(Number(size) || defaultPageSize);
      setPage(1);
    },
    totalItems,
    totalPages,
    startIdx,
    endIdx,
    paginatedRows,
    selectedIds,
    isSelected,
    toggleOne,
    allPageSelected,
    togglePageAll,
    selectAllRows,
    clearSelection,
    bulkDeleting,
    runBulkDelete,
  };
}

export function BulkActionBar({ control, entityLabel = 'records', canDelete = false, deleteOne, onResult, extraHint = '' }) {
  if (!control || control.selectedIds.length === 0) return null;

  const handleDelete = async () => {
    const res = await control.runBulkDelete({ entityLabel, deleteOne });
    if (res && onResult) await onResult(res);
  };

  return (
    <div className="bg-light-primary-container/60 border border-light-primary/35 rounded-lg px-4 py-2.5 flex flex-wrap items-center justify-between gap-3">
      <div className="flex flex-wrap items-center gap-3 text-body-sm">
        <span className="font-label text-label-md text-light-on-primary-container tabular-nums">
          {control.selectedIds.length} selected
        </span>
        {control.totalItems > control.selectedIds.length && (
          <button
            type="button"
            onClick={control.selectAllRows}
            className="text-label-sm font-label text-light-primary hover:underline"
          >
            Select all {control.totalItems}
          </button>
        )}
        <button
          type="button"
          onClick={control.clearSelection}
          className="inline-flex items-center gap-1 text-label-sm text-light-on-surface-variant hover:text-light-on-surface"
        >
          <X className="w-3.5 h-3.5" /> Clear
        </button>
        {extraHint && <span className="text-label-sm text-light-on-surface-variant">{extraHint}</span>}
      </div>

      {canDelete && (
        <button
          type="button"
          disabled={control.bulkDeleting}
          onClick={handleDelete}
          className="inline-flex items-center gap-1.5 h-8 px-3 rounded-md bg-light-error text-white hover:opacity-90 font-label text-label-sm disabled:opacity-50"
        >
          <Trash2 className="w-3.5 h-3.5" />
          {control.bulkDeleting ? 'Deleting...' : `Delete Selected (${control.selectedIds.length})`}
        </button>
      )}
    </div>
  );
}

export function PaginationBar({ control, itemLabel = 'records' }) {
  if (!control || control.totalItems === 0) return null;

  return (
    <div className="px-4 py-3 border-t border-light-outline-variant bg-light-surface-container-lowest flex flex-wrap items-center justify-between gap-3 text-body-sm text-light-on-surface-variant">
      <div className="tabular-nums">
        Showing <strong className="text-light-on-surface">{control.startIdx + 1}</strong>–
        <strong className="text-light-on-surface">{control.endIdx}</strong> of{' '}
        <strong className="text-light-on-surface">{control.totalItems}</strong> {itemLabel}
      </div>

      <div className="flex flex-wrap items-center gap-3">
        <label className="inline-flex items-center gap-1.5 text-label-sm">
          <span>Rows:</span>
          <select
            value={control.pageSize}
            onChange={(e) => control.setPageSize(Number(e.target.value))}
            aria-label="Rows per page"
            className="h-8 px-2 rounded border border-light-outline-variant bg-light-surface text-body-sm tabular-nums"
          >
            {[10, 15, 25, 50, 100].map((n) => (
              <option key={n} value={n}>
                {n}
              </option>
            ))}
          </select>
        </label>

        <div className="inline-flex items-center gap-1">
          <button
            type="button"
            disabled={control.page <= 1}
            onClick={() => control.setPage(control.page - 1)}
            aria-label="Previous page"
            className="h-8 px-2.5 rounded border border-light-outline-variant bg-light-surface hover:bg-light-surface-container disabled:opacity-40 inline-flex items-center gap-1 font-label text-label-sm"
          >
            <ChevronLeft className="w-3.5 h-3.5" /> Prev
          </button>
          <span className="px-2 tabular-nums font-label text-label-sm text-light-on-surface">
            Page {control.page} / {control.totalPages}
          </span>
          <button
            type="button"
            disabled={control.page >= control.totalPages}
            onClick={() => control.setPage(control.page + 1)}
            aria-label="Next page"
            className="h-8 px-2.5 rounded border border-light-outline-variant bg-light-surface hover:bg-light-surface-container disabled:opacity-40 inline-flex items-center gap-1 font-label text-label-sm"
          >
            Next <ChevronRight className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>
    </div>
  );
}

import React, { useEffect, useRef, useState } from 'react';
import { confirmAction, toast, loadError } from '../ui/feedback.jsx';
import { FileText, Paperclip, Trash2, Upload } from 'lucide-react';
import { apiRequest, openBlob } from '../../api/client.js';

const ACCEPT = '.pdf,.png,.jpg,.jpeg,.webp,.csv,.txt,.doc,.docx,.xls,.xlsx';

function sizeLabel(bytes) {
  if (bytes > 1024 * 1024) return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

/**
 * Attachments for a saved document (entityId set) or a queue of files to upload
 * after the document is first saved (entityId empty → `pending` / `onPendingChange`).
 */
export function AttachmentsPanel({ entityType, entityId = null, pending = [], onPendingChange = null, canEdit = true, canDelete = canEdit, compact = false }) {
  const [items, setItems] = useState([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const inputRef = useRef(null);

  const load = () => {
    if (!entityId) return;
    apiRequest(`/attachments?entityType=${entityType}&entityId=${entityId}`)
      .then((d) => setItems(d.attachments || []))
      .catch(() => {});
  };

  useEffect(load, [entityType, entityId]);

  const handleFiles = async (fileList) => {
    const files = Array.from(fileList || []);
    if (!files.length) return;
    setError('');
    if (!entityId) {
      onPendingChange?.([...pending, ...files].slice(0, 5));
      return;
    }
    setBusy(true);
    try {
      const fd = new FormData();
      fd.append('entityType', entityType);
      fd.append('entityId', String(entityId));
      files.slice(0, 5).forEach((f) => fd.append('files', f));
      await apiRequest('/attachments', { method: 'POST', body: fd, isFormData: true });
      load();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
      if (inputRef.current) inputRef.current.value = '';
    }
  };

  const remove = async (id) => {
    if (!await confirmAction('Remove this attachment?')) return;
    await apiRequest(`/attachments/${id}`, { method: 'DELETE' }).catch((e) => setError(e.message));
    load();
  };

  const list = entityId ? items : pending.map((f, i) => ({ id: `p${i}`, file_name: f.name, file_size: f.size, pendingIndex: i }));

  return (
    <div className={`flex flex-col gap-2 ${compact ? '' : 'bg-light-surface-container-lowest border border-light-outline-variant rounded-lg p-5'}`}>
      <div className="flex items-center justify-between gap-2">
        <h3 className="font-title text-title-md inline-flex items-center gap-2">
          <Paperclip className="w-4 h-4" /> Attachments
        </h3>
        {canEdit && (
          <button
            type="button"
            onClick={() => inputRef.current?.click()}
            disabled={busy}
            className="inline-flex items-center gap-1.5 h-8 px-3 rounded-md border border-light-outline-variant text-label-md hover:bg-light-surface-container"
          >
            <Upload className="w-3.5 h-3.5" /> {busy ? 'Uploading…' : 'Upload'}
          </button>
        )}
        <input ref={inputRef} type="file" multiple accept={ACCEPT} className="hidden" onChange={(e) => handleFiles(e.target.files)} />
      </div>
      {list.length === 0 ? (
        <p className="text-body-sm text-light-on-surface-variant">
          {entityId ? 'No files attached.' : 'Files you add here are uploaded when the document is saved.'} PDF, images, Word, Excel — up to 10 MB each.
        </p>
      ) : (
        <ul className="flex flex-col gap-1.5">
          {list.map((a) => (
            <li key={a.id} className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-md bg-light-surface border border-light-outline-variant text-body-sm">
              <button
                type="button"
                disabled={!entityId}
                onClick={() => openBlob(`/attachments/${a.id}/file`)}
                className="inline-flex items-center gap-2 min-w-0 text-left hover:text-light-primary disabled:hover:text-inherit"
              >
                <FileText className="w-4 h-4 shrink-0" />
                <span className="truncate">{a.file_name}</span>
                <span className="text-light-outline shrink-0">{sizeLabel(a.file_size)}</span>
              </button>
              {canDelete && (
                <button
                  type="button"
                  onClick={() => (entityId ? remove(a.id) : onPendingChange?.(pending.filter((_, i) => i !== a.pendingIndex)))}
                  className="p-1 rounded text-light-error hover:bg-light-error-container"
                  aria-label={`Remove ${a.file_name}`}
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
      {error && <p className="text-body-sm text-light-error">{error}</p>}
    </div>
  );
}

/** Uploads queued files after a document has been created. */
export async function uploadPendingAttachments(entityType, entityId, files) {
  if (!files?.length) return;
  const fd = new FormData();
  fd.append('entityType', entityType);
  fd.append('entityId', String(entityId));
  files.slice(0, 5).forEach((f) => fd.append('files', f));
  await apiRequest('/attachments', { method: 'POST', body: fd, isFormData: true });
}

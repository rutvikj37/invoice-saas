import React, { useEffect, useRef, useState } from 'react';
import { ChevronDown, GitBranch } from 'lucide-react';
import { apiRequest } from '../../api/client.js';
import { loadError, toast } from '../ui/feedback.jsx';
import { useBranches } from '../../utils/branches.js';

/**
 * Team table cell: which branches a member can work in, and their default.
 * Owners and admins always have every branch. Hidden while the company has one branch.
 */
export function MemberBranchAccess({ member, isOwner, canEdit, onSaved }) {
  const { branches } = useBranches();
  const [open, setOpen] = useState(false);
  const [all, setAll] = useState(true);
  const [ids, setIds] = useState([]);
  const [def, setDef] = useState('');
  const [saving, setSaving] = useState(false);
  const [pos, setPos] = useState({ top: 0, left: 0 });
  const ref = useRef(null);

  useEffect(() => {
    setAll(Boolean(member.all_branches));
    setIds((member.branch_ids || []).map(Number));
    setDef(member.default_branch_id ? String(member.default_branch_id) : '');
  }, [member, open]);

  useEffect(() => {
    if (!open) return undefined;
    const close = (e) => ref.current && !ref.current.contains(e.target) && setOpen(false);
    const onScroll = () => setOpen(false);
    document.addEventListener('mousedown', close);
    window.addEventListener('scroll', onScroll, true);
    return () => {
      document.removeEventListener('mousedown', close);
      window.removeEventListener('scroll', onScroll, true);
    };
  }, [open]);

  const fixed = isOwner || member.role === 'ADMIN';
  const names = (member.branch_ids || []).map((id) => branches.find((b) => Number(b.id) === Number(id))?.name).filter(Boolean);
  const summary = fixed || member.all_branches ? 'All branches' : names.length === 1 ? names[0] : `${names.length} branches`;

  if (fixed || !canEdit) {
    return <span className="text-[12.5px] text-light-on-surface-variant">{summary}</span>;
  }

  const toggle = (id) => setIds((cur) => (cur.includes(id) ? cur.filter((x) => x !== id) : [...cur, id]));
  const choices = all ? branches : branches.filter((b) => ids.includes(Number(b.id)));

  const save = async () => {
    if (!all && !ids.length) {
      loadError(new Error('Pick at least one branch, or tick All branches.'));
      return;
    }
    setSaving(true);
    try {
      const res = await apiRequest(`/company/team/${member.id}`, {
        method: 'PATCH',
        body: { allBranches: all, branchIds: all ? [] : ids, defaultBranchId: def ? Number(def) : null },
      });
      toast(`Branch access saved for ${member.full_name}`);
      setOpen(false);
      onSaved(res.members);
    } catch (err) {
      loadError(err);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="relative inline-block" ref={ref}>
      <button
        type="button"
        onClick={(e) => {
          // The team table scrolls sideways, so the editor floats above it.
          const r = e.currentTarget.getBoundingClientRect();
          const left = Math.max(8, Math.min(r.left, window.innerWidth - 300));
          // Open upwards when there isn't room below.
          setPos(window.innerHeight - r.bottom < 340 ? { bottom: window.innerHeight - r.top + 4, left } : { top: r.bottom + 4, left });
          setOpen((o) => !o);
        }}
        aria-haspopup="dialog"
        aria-expanded={open}
        className="inline-flex items-center gap-1.5 h-8 px-2.5 rounded-lg border border-light-outline-variant bg-light-surface-container-lowest text-[12.5px] hover:bg-light-surface-container"
      >
        <GitBranch className="w-3.5 h-3.5 text-light-outline" />
        <span className="max-w-[140px] truncate">{summary}</span>
        <ChevronDown className="w-3.5 h-3.5 text-light-outline" />
      </button>
      {open && (
        <div role="dialog" aria-label={`Branch access for ${member.full_name}`} style={pos} className="fixed z-50 w-72 bg-light-surface-container-lowest border border-light-outline-variant rounded-lg shadow-floating p-3 flex flex-col gap-2.5 text-left">
          <label className="flex items-center gap-2 text-[13px] font-medium">
            <input type="checkbox" checked={all} onChange={(e) => setAll(e.target.checked)} />
            All branches (including new ones)
          </label>
          {!all && (
            <div className="flex flex-col gap-1.5 max-h-48 overflow-y-auto border-t border-light-outline-variant pt-2">
              {branches.map((b) => (
                <label key={b.id} className="flex items-center gap-2 text-[12.5px]">
                  <input type="checkbox" checked={ids.includes(Number(b.id))} onChange={() => toggle(Number(b.id))} />
                  <span className="flex-1 truncate">{b.name}</span>
                  <span className="font-mono text-[11px] text-light-outline">{b.code}</span>
                </label>
              ))}
            </div>
          )}
          <label className="flex flex-col gap-1 text-[12px] text-light-on-surface-variant border-t border-light-outline-variant pt-2">
            Opens in
            <select value={def} onChange={(e) => setDef(e.target.value)} className="h-8 px-2 rounded-md border border-light-outline-variant bg-light-surface text-[12.5px] text-light-on-surface">
              <option value="">{all ? 'Head office' : 'First selected branch'}</option>
              {choices.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
            </select>
          </label>
          <div className="flex justify-end gap-2 pt-1">
            <button type="button" onClick={() => setOpen(false)} className="h-8 px-3 rounded-lg border border-light-outline-variant text-[12.5px]">Cancel</button>
            <button type="button" disabled={saving} onClick={save} className="h-8 px-3 rounded-lg bg-brand-crimson text-white text-[12.5px] font-semibold disabled:opacity-60">
              {saving ? 'Saving…' : 'Save'}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

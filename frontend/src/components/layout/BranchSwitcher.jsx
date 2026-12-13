import React, { useEffect, useRef, useState } from 'react';
import { Check, ChevronDown, GitBranch, Layers } from 'lucide-react';
import { setActiveBranchId } from '../../api/client.js';
import { useBranches } from '../../utils/branches.js';

/**
 * Header control next to the company name. Shown only when the company has
 * more than one active branch. Picking a branch filters lists and makes new
 * documents belong to it; "All branches" shows everything.
 */
export function BranchSwitcher({ company }) {
  const { activeBranches, activeBranch, multiBranch, access } = useBranches(Boolean(company));
  const allLabel = access.all ? 'All branches' : 'All my branches';
  const [open, setOpen] = useState(false);
  const ref = useRef(null);

  useEffect(() => {
    if (!open) return undefined;
    const close = (e) => {
      if (ref.current && !ref.current.contains(e.target)) setOpen(false);
    };
    const esc = (e) => e.key === 'Escape' && setOpen(false);
    document.addEventListener('mousedown', close);
    document.addEventListener('keydown', esc);
    return () => {
      document.removeEventListener('mousedown', close);
      document.removeEventListener('keydown', esc);
    };
  }, [open]);

  if (!company || !multiBranch) return null;

  const pick = (id) => {
    setOpen(false);
    if (String(id) === String(activeBranch?.id ?? 'all')) return;
    setActiveBranchId(id);
    // Every page reloads its data for the new branch.
    window.location.reload();
  };

  const label = activeBranch ? activeBranch.name : allLabel;

  return (
    <div className="relative shrink-0" ref={ref}>
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-haspopup="menu"
        aria-expanded={open}
        title="Switch branch"
        className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-md bg-light-surface border border-light-outline-variant hover:bg-light-surface-container"
      >
        {activeBranch ? <GitBranch className="w-3.5 h-3.5 text-light-primary" /> : <Layers className="w-3.5 h-3.5 text-light-outline" />}
        <span className="hidden xl:inline font-label text-label-md text-light-on-surface truncate max-w-[140px]">{label}</span>
        <span className={`font-mono text-mono-sm ${activeBranch ? 'text-light-on-surface xl:text-light-outline' : 'xl:hidden text-light-on-surface'}`}>
          {activeBranch ? activeBranch.code : 'All'}
        </span>
        <ChevronDown className="w-3.5 h-3.5 text-light-outline" />
      </button>
      {open && (
        <div role="menu" className="absolute right-0 sm:left-0 sm:right-auto top-11 w-64 bg-light-surface-container-lowest border border-light-outline-variant rounded-lg shadow-floating p-2 z-50">
          <div className="px-2 py-1 font-label text-label-sm text-light-outline uppercase">Branch</div>
          <button
            type="button"
            role="menuitem"
            onClick={() => pick('all')}
            className={`w-full flex items-center gap-2 text-left px-2.5 py-2 rounded-md text-body-sm hover:bg-light-surface-container ${!activeBranch ? 'bg-light-primary-container/60' : ''}`}
          >
            <Layers className="w-4 h-4 text-light-outline shrink-0" />
            <span className="flex-1 font-medium">{allLabel}</span>
            {!activeBranch && <Check className="w-4 h-4 text-light-primary" />}
          </button>
          {activeBranches.map((b) => {
            const on = String(activeBranch?.id) === String(b.id);
            return (
              <button
                key={b.id}
                type="button"
                role="menuitem"
                onClick={() => pick(b.id)}
                className={`w-full flex items-center gap-2 text-left px-2.5 py-2 rounded-md text-body-sm hover:bg-light-surface-container ${on ? 'bg-light-primary-container/60' : ''}`}
              >
                <GitBranch className="w-4 h-4 text-light-outline shrink-0" />
                <span className="flex-1 min-w-0">
                  <span className="block font-medium truncate">{b.name}</span>
                  <span className="block text-label-sm text-light-on-surface-variant truncate">
                    {b.code}{Number(b.is_default) ? ' · Head office' : ''}{b.state_name ? ` · ${b.state_name}` : ''}
                  </span>
                </span>
                {on && <Check className="w-4 h-4 text-light-primary" />}
              </button>
            );
          })}
          <p className="px-2.5 pt-2 mt-1 border-t border-light-outline-variant text-label-sm text-light-outline">
            New documents go to the branch you pick. With “{allLabel}” they go to {access.all ? 'the head office' : 'your default branch'}.
          </p>
        </div>
      )}
    </div>
  );
}

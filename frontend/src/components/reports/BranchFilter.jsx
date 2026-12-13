import React, { useState } from 'react';
import { GitBranch } from 'lucide-react';
import { getActiveBranchId } from '../../api/client.js';
import { useBranches } from '../../utils/branches.js';

/**
 * Branch picked on a report: starts at the branch chosen in the header
 * ("all" = every branch the user can see) and can be changed per report.
 * Switched-off branches stay pickable: their past documents still count.
 */
export function useReportBranch() {
  const info = useBranches();
  const [branchId, setBranchId] = useState(() => getActiveBranchId() || 'all');
  return { branchId, setBranchId, ...info, show: info.branches.length > 1 };
}

/** Query-string part for report requests: always explicit, so it wins over the header. */
export function branchParam(branchId) {
  return `branchId=${encodeURIComponent(branchId || 'all')}`;
}

export function branchName(branches, branchId, access) {
  if (!branchId || branchId === 'all') return access?.all === false ? 'All my branches' : 'All branches';
  return branches.find((b) => String(b.id) === String(branchId))?.name || 'Branch';
}

export function BranchFilter({ value, onChange, branches, access, label = 'Branch', className = '' }) {
  if (!branches || branches.length < 2) return null;
  return (
    <label className={`flex flex-col gap-1 ${className}`}>
      <span className="font-label text-label-sm inline-flex items-center gap-1"><GitBranch className="w-3.5 h-3.5" /> {label}</span>
      <select
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className="h-9 px-3 rounded-md border border-light-outline-variant bg-light-surface text-body-sm"
      >
        <option value="all">{access?.all === false ? 'All my branches' : 'All branches (consolidated)'}</option>
        {branches.map((b) => (
          <option key={b.id} value={String(b.id)}>
            {b.name} ({b.code}){Number(b.is_active) ? '' : ' (switched off)'}
          </option>
        ))}
      </select>
    </label>
  );
}

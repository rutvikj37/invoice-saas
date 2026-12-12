import { useCallback, useEffect, useState } from 'react';
import { apiRequest, getActiveBranchId, getActiveCompanyId, setActiveBranchId } from '../api/client.js';

// One fetch per company per page load, shared by the header, forms and settings.
const cache = new Map();
const listeners = new Set();

function load(force = false) {
  const key = getActiveCompanyId() || 'default';
  if (!force && cache.has(key)) return cache.get(key);
  const p = apiRequest('/company/branches')
    .then((r) => {
      const list = r.branches || [];
      list.access = r.access || { all: true, defaultBranchId: null };
      // The picked branch was removed or the member lost access to it: go back to all of theirs.
      const picked = getActiveBranchId();
      if (picked !== 'all' && r.branches && !list.some((b) => String(b.id) === String(picked) && Number(b.is_active))) {
        setActiveBranchId('all');
      }
      return list;
    })
    .catch(() => []);
  cache.set(key, p);
  return p;
}

/** Call after creating or editing a branch so every user of the hook refreshes. */
export function refreshBranches() {
  const p = load(true);
  p.then((list) => listeners.forEach((fn) => fn(list)));
  return p;
}

/**
 * Branches of the active company. `activeBranch` is the one picked in the header
 * (null = all branches); `defaultBranch` is the head office.
 */
export function useBranches(enabled = true) {
  const [branches, setBranches] = useState([]);
  const [loaded, setLoaded] = useState(false);

  useEffect(() => {
    if (!enabled) return undefined;
    let alive = true;
    const set = (list) => {
      if (!alive) return;
      setBranches(list);
      setLoaded(true);
    };
    load().then(set);
    listeners.add(set);
    return () => {
      alive = false;
      listeners.delete(set);
    };
  }, [enabled]);

  const activeId = getActiveBranchId();
  const activeBranches = branches.filter((b) => Number(b.is_active));
  const defaultBranch = branches.find((b) => Number(b.is_default)) || null;
  const activeBranch = activeId !== 'all' ? branches.find((b) => String(b.id) === String(activeId) && Number(b.is_active)) || null : null;
  const reload = useCallback(() => refreshBranches(), []);

  return {
    access: branches.access || { all: true, defaultBranchId: null },
    branches,
    activeBranches,
    defaultBranch,
    activeBranch,
    multiBranch: activeBranches.length > 1,
    loaded,
    reload,
  };
}

/** The company as a branch prints it (for live previews). */
export function companyAsBranch(company, branch) {
  if (!company || !branch || Number(branch.is_default)) return company;
  const out = { ...company };
  for (const k of ['address', 'address_line2', 'city', 'pincode', 'phone', 'email', 'gstin', 'state_code', 'state_name',
    'bank_name', 'bank_branch', 'bank_account_no', 'bank_ifsc', 'upi_id', 'logo_url']) {
    if (branch[k] !== null && branch[k] !== undefined && String(branch[k]).trim() !== '') out[k] = branch[k];
  }
  return out;
}

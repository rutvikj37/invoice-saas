/**
 * Branch awareness for the AI assistant.
 *
 * The chat route builds a branch context once per message (which branches the
 * user may see, which one the header switcher has picked); the agent's tools
 * then resolve a branch the user named ("Pune sales this month") inside that
 * context and never look past it.
 */
import { branchAccess, isHeadOffice, listBranches } from './branchService.js';

/**
 * { all, branches: [{id,name,code,isHeadOffice}], active, hoId, multi }
 * all     – the user may see every branch (owner, admin, "All branches" members)
 * active  – the branch picked in the header switcher, or null for "all"
 * multi   – the company has more than one branch (otherwise branches are not mentioned)
 */
export async function aiBranchContext(req) {
  const access = await branchAccess(req);
  const every = await listBranches(req.company.id);
  const ho = every.find((b) => isHeadOffice(b)) || null;
  const visible = access.all ? every : every.filter((b) => access.ids.includes(Number(b.id)));
  const hdr = req.get?.('X-Branch-Id');
  const active = hdr && hdr !== 'all' ? visible.find((b) => String(b.id) === String(hdr)) || null : null;
  return {
    all: access.all,
    branches: visible.map((b) => ({ id: Number(b.id), name: b.name, code: b.code || '', isHeadOffice: isHeadOffice(b), active: Number(b.is_active) === 1 })),
    active: active ? Number(active.id) : null,
    defaultId: access.defaultId || null,
    hoId: ho ? Number(ho.id) : null,
    multi: every.length > 1,
  };
}

const norm = (s) => String(s || '').trim().toLowerCase().replace(/\s+/g, ' ');

/**
 * Which branches a tool call covers.
 * branchArg: what the model passed ("Pune", "PUN", "all", or nothing).
 * Returns { ids, label, whole } or { error } when the name matches nothing the user can see.
 *   ids   – branch ids to filter on, or null when the whole company is covered
 *   whole – true only when the user may see every branch and no branch was picked
 */
export function resolveAiScope(bctx, branchArg) {
  if (!bctx) return { ids: null, label: '', whole: true };
  const arg = norm(branchArg);
  const allIds = bctx.branches.map((b) => b.id);
  const everything = () =>
    bctx.all
      ? { ids: null, label: bctx.multi ? 'All branches' : '', whole: true }
      : { ids: allIds, label: allIds.length === 1 ? bctx.branches[0].name : `Your ${allIds.length} branches`, whole: false };

  if (arg && ['all', 'all branches', 'every branch', 'company', 'whole company', 'sab', 'sabhi'].includes(arg)) return everything();
  if (arg) {
    const exact = bctx.branches.filter((b) => norm(b.name) === arg || norm(b.code) === arg);
    const loose = exact.length ? exact : bctx.branches.filter((b) => norm(b.name).includes(arg) || (arg.length >= 3 && arg.includes(norm(b.name))));
    if (loose.length === 1) return { ids: [loose[0].id], label: loose[0].name, whole: false, branch: loose[0] };
    if (loose.length > 1) return { error: `Several branches match "${branchArg}": ${loose.map((b) => b.name).join(', ')}. Ask the user which one.` };
    const names = bctx.branches.map((b) => b.name).join(', ');
    return {
      error: bctx.all
        ? `There is no branch called "${branchArg}". The branches are: ${names}.`
        : `"${branchArg}" is not one of the branches this user can see. Their branches: ${names}. Do not reveal figures for other branches.`,
    };
  }
  if (bctx.active) {
    const b = bctx.branches.find((x) => x.id === bctx.active);
    return { ids: [b.id], label: b.name, whole: false, branch: b };
  }
  return everything();
}

/**
 * SQL fragment (leading AND) limiting `col` to the scope. Ids are integers
 * checked here, so the fragment is inlined. A NULL branch means the head office.
 */
export function aiScopeSql(scope, col, hoId) {
  if (!scope || !scope.ids) return '';
  const ids = scope.ids.map(Number).filter((x) => Number.isInteger(x) && x > 0);
  if (!ids.length) return ' AND 1 = 0';
  const nullOk = hoId && ids.includes(Number(hoId));
  return ` AND (${col} IN (${ids.join(',')})${nullOk ? ` OR ${col} IS NULL` : ''})`;
}

/** Branch a new document from chat should go to: the named one, else the header's, else the user's default. */
export function aiTargetBranch(bctx, branchArg) {
  if (!bctx || !bctx.multi) return { id: null };
  if (branchArg) {
    const s = resolveAiScope(bctx, branchArg);
    if (s.error) return { error: s.error };
    if (s.branch) return { id: s.branch.id, name: s.branch.name };
  }
  const id = bctx.active || bctx.defaultId || (bctx.all ? bctx.hoId : bctx.branches[0]?.id) || null;
  const b = bctx.branches.find((x) => x.id === id);
  return { id, name: b?.name || null };
}

/** Lines for the system prompt describing the branches (empty for single-branch companies). */
export function branchPromptLines(bctx) {
  if (!bctx || !bctx.multi) return [];
  const list = bctx.branches.map((b) => `${b.name}${b.code ? ` (${b.code})` : ''}${b.isHeadOffice ? ' [head office]' : ''}`).join(', ');
  const active = bctx.active ? bctx.branches.find((b) => b.id === bctx.active)?.name : null;
  return [
    `This business has several branches. ${bctx.all ? 'The user can see all of them' : 'The user can ONLY see these branches'}: ${list}.`,
    active
      ? `The user is currently working in the "${active}" branch: figures and new documents are for ${active} unless they name another branch or ask for all branches.`
      : bctx.all
        ? 'The user is viewing all branches: figures cover the whole company unless they name a branch.'
        : 'Figures cover only the user’s own branches.',
    'When the user names a branch (e.g. "Pune sales this month"), pass it as the `branch` argument of the tool. Use branch "all" for a company-wide answer. Say which branch a figure is for.',
    bctx.all ? 'To compare branches, call branch_comparison.' : 'Never guess or mention figures for branches the user cannot see.',
  ];
}

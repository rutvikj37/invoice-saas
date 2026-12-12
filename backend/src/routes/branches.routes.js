import { Router } from 'express';
import { query, withTransaction } from '../db/pool.js';
import { requireActiveSubscription, requireAuth, requireCompany, requirePermission } from '../middleware/auth.js';
import { getStateName, validateGstin } from '../services/gstEngine.js';
import { logAudit } from '../services/auditService.js';
import { BRANCH_COLUMNS, branchAccess, branchPrefix, companyForBranch, createHeadOffice, getBranch, listBranches } from '../services/branchService.js';
import { BRANCH_DOC_TABLES } from '../db/migrateBranches.js';
import { NUMBER_SERIES } from '../services/financialYearService.js';
import { formatDocNumber } from '../services/docTypes.js';

/** Settings → Branches. Mounted at /api/company/branches. */
const router = Router();
router.use(requireAuth, requireCompany);
router.use((req, res, next) => (['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method) ? requireActiveSubscription(req, res, next) : next()));

function fail(status, message) {
  return Object.assign(new Error(message), { status });
}

/** Validates and normalises a branch form. */
async function cleanBranch(company, body, existing = null) {
  const out = {};
  for (const col of BRANCH_COLUMNS) {
    const key = col.replace(/_([a-z])/g, (_, ch) => ch.toUpperCase());
    const v = body[col] !== undefined ? body[col] : body[key];
    if (v !== undefined) out[col] = v === null ? null : String(v).trim() || null;
  }
  const name = out.name !== undefined ? out.name : existing?.name;
  if (!name) throw fail(400, 'Branch name is required.');
  if (name.length > 120) throw fail(400, 'Branch name is too long (120 characters at most).');

  if (out.code !== undefined || !existing) {
    const code = String(out.code || '').toUpperCase().replace(/\s+/g, '');
    if (!/^[A-Z0-9-]{1,10}$/.test(code)) throw fail(400, 'Short code must be 1–10 letters or numbers, e.g. MUM or PUNE-2. It goes in front of document numbers.');
    const dup = await query(`SELECT id FROM branches WHERE company_id = ? AND code = ? AND id <> ? LIMIT 1`, [company.id, code, existing?.id || 0]);
    if (dup.length) throw fail(409, `Another branch already uses the code ${code}.`);
    out.code = code;
  }

  if (out.gstin) {
    const g = validateGstin(out.gstin);
    if (!g.valid) throw fail(400, g.error);
    out.gstin = g.gstin;
    const state = out.state_code || existing?.state_code;
    if (state && String(state).padStart(2, '0') !== g.stateCode) {
      throw fail(400, `GSTIN ${g.gstin} is registered in ${g.stateName || `state ${g.stateCode}`}, but the branch state is ${getStateName(state)}. Each state needs its own GSTIN.`);
    }
    if (!state) out.state_code = g.stateCode;
  }
  if (out.state_code) {
    out.state_code = String(out.state_code).padStart(2, '0');
    out.state_name = getStateName(out.state_code);
    // A branch in another state cannot borrow the company's GSTIN.
    const gstin = out.gstin !== undefined ? out.gstin : existing?.gstin;
    if (!gstin && company.gstin && Number(company.gst_registered) !== 0 && out.state_code !== String(company.state_code).padStart(2, '0')) {
      throw fail(400, `This branch is in ${out.state_name}, outside your registered state (${company.state_name}). Enter the GSTIN registered for ${out.state_name}.`);
    }
  }
  if (out.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(out.email)) throw fail(400, 'Enter a valid email address.');
  if (out.pincode && !/^\d{6}$/.test(out.pincode)) throw fail(400, 'Pincode must be 6 digits.');
  return out;
}

/** The next numbers each branch will issue, so the owner sees what its documents will look like. */
async function sampleNumbers(company, branch) {
  const view = await companyForBranch(company, branch);
  return NUMBER_SERIES.filter(([p]) => ['invoice_prefix', 'po_prefix', 'credit_note_prefix', 'receipt_prefix'].includes(p) && p in company).map(
    ([prefixCol, seqCol, def, label]) => ({ series: label, example: formatDocNumber(view[prefixCol] || branchPrefix(def, branch), view[seqCol] || 1, company.financial_year, company.number_digits ?? 3) })
  );
}

async function withCounts(company, branches) {
  const counts = await query(
    `SELECT branch_id, COUNT(*) AS n FROM sales_invoices WHERE company_id = ? GROUP BY branch_id`,
    [company.id]
  );
  const byId = new Map(counts.map((r) => [r.branch_id, Number(r.n)]));
  return Promise.all(branches.map(async (b) => ({ ...b, document_count: (byId.get(b.id) || 0) + (Number(b.is_default) ? byId.get(null) || 0 : 0), sample_numbers: await sampleNumbers(company, b) })));
}

router.get('/', async (req, res, next) => {
  try {
    await createHeadOffice(req.company.id);
    const access = await branchAccess(req);
    let branches = await listBranches(req.company.id);
    if (!access.all) branches = branches.filter((b) => access.ids.includes(Number(b.id)));
    res.json({
      branches: await withCounts(req.company, branches),
      access: { all: access.all, defaultBranchId: access.defaultId },
    });
  } catch (err) {
    next(err);
  }
});

router.post('/', requirePermission('settings.manage'), async (req, res, next) => {
  try {
    await createHeadOffice(req.company.id);
    const data = await cleanBranch(req.company, req.body);
    if (!data.state_code) {
      data.state_code = req.company.state_code;
      data.state_name = req.company.state_name;
    }
    const cols = Object.keys(data);
    const r = await query(
      `INSERT INTO branches (company_id, ${cols.join(', ')}) VALUES (?, ${cols.map(() => '?').join(', ')})`,
      [req.company.id, ...cols.map((c) => data[c])]
    );
    await logAudit({ companyId: req.company.id, userId: req.user.id, actorName: req.user.full_name, entityType: 'BRANCH', entityId: r.insertId, action: 'BRANCH_CREATED', details: { name: data.name, code: data.code } });
    const [branch] = await withCounts(req.company, [await getBranch(req.company.id, r.insertId)]);
    res.status(201).json({ branch });
  } catch (err) {
    if (err.status) return res.status(err.status).json({ error: err.message });
    next(err);
  }
});

router.put('/:id', requirePermission('settings.manage'), async (req, res, next) => {
  try {
    const existing = await getBranch(req.company.id, req.params.id);
    if (!existing) return res.status(404).json({ error: 'Branch not found.' });
    const data = await cleanBranch(req.company, req.body, existing);
    if (data.code && data.code !== existing.code) {
      const used = await query(`SELECT COUNT(*) AS n FROM sales_invoices WHERE company_id = ? AND branch_id = ?`, [req.company.id, existing.id]);
      if (Number(used[0].n) && !Number(existing.is_default)) {
        return res.status(409).json({ error: `The code ${existing.code} is already printed on ${used[0].n} document(s), so it can't be changed. Create a new branch instead.` });
      }
    }
    const cols = Object.keys(data);
    if (cols.length) {
      await query(`UPDATE branches SET ${cols.map((c) => `${c} = ?`).join(', ')} WHERE id = ? AND company_id = ?`, [...cols.map((c) => data[c]), existing.id, req.company.id]);
    }
    await logAudit({ companyId: req.company.id, userId: req.user.id, actorName: req.user.full_name, entityType: 'BRANCH', entityId: existing.id, action: 'BRANCH_UPDATED', details: { name: data.name || existing.name, fields: cols } });
    const [branch] = await withCounts(req.company, [await getBranch(req.company.id, existing.id)]);
    res.json({ branch });
  } catch (err) {
    if (err.status) return res.status(err.status).json({ error: err.message });
    next(err);
  }
});

/** Switch a branch on or off. The head office is always on. */
router.patch('/:id/active', requirePermission('settings.manage'), async (req, res, next) => {
  try {
    const existing = await getBranch(req.company.id, req.params.id);
    if (!existing) return res.status(404).json({ error: 'Branch not found.' });
    const active = req.body?.active ? 1 : 0;
    if (!active && Number(existing.is_default)) return res.status(400).json({ error: 'The head office can\'t be switched off. Make another branch the head office first.' });
    await query(`UPDATE branches SET is_active = ? WHERE id = ?`, [active, existing.id]);
    await logAudit({ companyId: req.company.id, userId: req.user.id, actorName: req.user.full_name, entityType: 'BRANCH', entityId: existing.id, action: active ? 'BRANCH_ACTIVATED' : 'BRANCH_DEACTIVATED', details: { name: existing.name } });
    res.json({ branch: await getBranch(req.company.id, existing.id) });
  } catch (err) {
    next(err);
  }
});

/** Makes a branch the head office (the default for new documents). */
router.post('/:id/make-default', requirePermission('settings.manage'), async (req, res, next) => {
  try {
    const existing = await getBranch(req.company.id, req.params.id);
    if (!existing) return res.status(404).json({ error: 'Branch not found.' });
    if (!Number(existing.is_active)) return res.status(400).json({ error: 'Switch the branch on before making it the head office.' });
    await withTransaction(async (conn) => {
      // Documents without a branch belong to the current head office: pin them there first.
      const [cur] = await conn.execute(`SELECT id FROM branches WHERE company_id = ? AND is_default = 1 LIMIT 1`, [req.company.id]);
      if (cur[0]) {
        for (const t of BRANCH_DOC_TABLES) {
          await conn.execute(`UPDATE ${t} SET branch_id = ? WHERE company_id = ? AND branch_id IS NULL`, [cur[0].id, req.company.id]);
        }
      }
      await conn.execute(`UPDATE branches SET is_default = 0 WHERE company_id = ?`, [req.company.id]);
      await conn.execute(`UPDATE branches SET is_default = 1 WHERE id = ?`, [existing.id]);
    });
    await logAudit({ companyId: req.company.id, userId: req.user.id, actorName: req.user.full_name, entityType: 'BRANCH', entityId: existing.id, action: 'BRANCH_MADE_DEFAULT', details: { name: existing.name } });
    res.json({ branches: await withCounts(req.company, await listBranches(req.company.id)) });
  } catch (err) {
    next(err);
  }
});

/** Deletes a branch that has no documents yet. */
router.delete('/:id', requirePermission('settings.manage'), async (req, res, next) => {
  try {
    const existing = await getBranch(req.company.id, req.params.id);
    if (!existing) return res.status(404).json({ error: 'Branch not found.' });
    if (Number(existing.is_default)) return res.status(400).json({ error: 'The head office can\'t be deleted.' });
    for (const t of BRANCH_DOC_TABLES) {
      const rows = await query(`SELECT COUNT(*) AS n FROM ${t} WHERE company_id = ? AND branch_id = ?`, [req.company.id, existing.id]).catch(() => [{ n: 0 }]);
      if (Number(rows[0].n)) return res.status(409).json({ error: `${existing.name} already has documents, so it can't be deleted. Switch it off instead.` });
    }
    await query(`DELETE FROM branches WHERE id = ? AND company_id = ?`, [existing.id, req.company.id]);
    await logAudit({ companyId: req.company.id, userId: req.user.id, actorName: req.user.full_name, entityType: 'BRANCH', entityId: existing.id, action: 'BRANCH_DELETED', details: { name: existing.name, code: existing.code } });
    res.json({ success: true });
  } catch (err) {
    next(err);
  }
});

export default router;

import { query } from '../db/pool.js';
import { round2 } from './gstEngine.js';
import { SALES_DOC_TYPES } from './docTypes.js';
import { hasPermission } from './permissions.js';
import { createNotification } from './auditService.js';

/**
 * Approval workflow for sales documents.
 *
 * Each branch (the head office included) can set an amount limit and a discount
 * limit in Settings → Branches. When someone without the "sales.approve"
 * permission (accountants and staff) finalizes an invoice above either limit, the
 * invoice is kept as a draft marked "pending approval". An owner, admin or branch
 * manager then approves it (which finalizes it) or rejects it with a note.
 * A limit of 0 means no limit. Sales receipts (paid on the spot) are never held.
 */

const n = (v) => Number(v || 0);
const inr = (v) => `₹${round2(v).toLocaleString('en-IN')}`;

export function canApprove(req) {
  return req.user?.role === 'SUPER_ADMIN' || hasPermission(req.companyRole, 'sales.approve');
}

/** Total discount as a percentage of the value before discount. */
export function discountPct(calc) {
  const disc = n(calc.discountTotal) + n(calc.invoiceDiscountAmount);
  const before = n(calc.taxableTotal) + disc;
  return before > 0 ? round2((disc * 100) / before) : 0;
}

/**
 * Why this finalize needs approval, or null. `company` is the branch view of the
 * company (companyForBranch), so its __branch carries the limits.
 */
export function approvalReason(req, company, prep) {
  if (prep.status !== 'FINALIZED' || canApprove(req)) return null;
  if (!SALES_DOC_TYPES.includes(prep.docType) || prep.docType === 'SALES_RECEIPT') return null;
  const branch = company.__branch;
  if (!branch) return null;
  const reasons = [];
  const limit = n(branch.approval_limit);
  if (limit > 0 && n(prep.calc.grandTotal) > limit) reasons.push(`total ${inr(prep.calc.grandTotal)} is above the ${inr(limit)} limit`);
  const dLimit = n(branch.discount_limit_pct);
  const pct = discountPct(prep.calc);
  if (dLimit > 0 && pct > dLimit) reasons.push(`discount ${pct}% is above the ${dLimit}% limit`);
  return reasons.length ? `Needs approval: ${reasons.join(' and ')}.` : null;
}

/** Marks a saved draft as waiting for approval and tells the approvers. */
export async function requestApproval(req, invoiceId, invoiceNumber, reason, branch) {
  await query(
    `UPDATE sales_invoices SET approval_status = 'PENDING', approval_requested_by = ?, approval_requested_at = NOW(), approval_reason = ?,
       approved_by = NULL, approved_at = NULL, approval_note = NULL WHERE id = ? AND company_id = ?`,
    [req.user.id, String(reason).slice(0, 255), invoiceId, req.company.id]
  );
  await createNotification({
    companyId: req.company.id,
    userId: null,
    category: 'SYSTEM',
    title: `Approval needed: ${invoiceNumber}`,
    message: `${req.user.full_name || 'A team member'}${branch && !Number(branch.is_default) ? ` (${branch.name})` : ''} wants to finalize ${invoiceNumber}. ${reason}`,
    linkPath: `/sales/${invoiceId}`,
  });
}

/** A draft saved again without asking to finalize is no longer waiting for approval. */
export async function clearApproval(companyId, invoiceId) {
  await query(`UPDATE sales_invoices SET approval_status = NULL WHERE id = ? AND company_id = ? AND approval_status = 'PENDING'`, [invoiceId, companyId]);
}

export async function markApproved(req, invoiceId, note = null) {
  await query(
    `UPDATE sales_invoices SET approval_status = 'APPROVED', approved_by = ?, approved_at = NOW(), approval_note = ? WHERE id = ? AND company_id = ?`,
    [req.user.id, note ? String(note).slice(0, 255) : null, invoiceId, req.company.id]
  );
}

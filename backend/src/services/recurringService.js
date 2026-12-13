import { query, withTransaction } from '../db/pool.js';
import { env } from '../config/env.js';
import { round2 } from './gstEngine.js';
import { DOC_TITLES } from './docTypes.js';
import { insertSalesDocument, loadRenderableInvoice, payloadFromStored, prepareSalesDocument } from './salesDocumentService.js';
import { createNotification, logAudit } from './auditService.js';
import { getMailStatus, sendInvoiceEmail } from './mailService.js';
import { renderInvoicePdf } from './pdfService.js';
import { companyForBranch, getBranch, getHeadOffice } from './branchService.js';

/**
 * The company as the schedule's branch issues it (address, GSTIN, numbering).
 * Older schedules without a branch follow their source invoice, else the head office.
 */
async function scheduleCompany(company, schedule, payload) {
  if (company.__branch) return company;
  let id = schedule.branch_id;
  if (!id && payload.sourceInvoiceId) {
    const [src] = await query(`SELECT branch_id FROM sales_invoices WHERE id = ? AND company_id = ?`, [payload.sourceInvoiceId, company.id]);
    id = src?.branch_id || null;
  }
  const branch = (id && (await getBranch(company.id, id))) || (await getHeadOffice(company.id));
  if (!branch) return company;
  if (!Number(branch.is_active)) throw new Error(`Branch "${branch.name}" is switched off, so this schedule can't issue invoices. Switch it on in Settings → Branches.`);
  return companyForBranch(company, branch);
}

export const FREQUENCIES = ['WEEKLY', 'MONTHLY', 'QUARTERLY', 'HALF_YEARLY', 'YEARLY'];

function toYmd(d) {
  return d.toISOString().slice(0, 10);
}

/**
 * Adds one period to a YYYY-MM-DD date. Monthly periods keep the schedule's anchor
 * day and clamp to month end, so 31 Oct → 30 Nov → 31 Dec (no drift to the 30th).
 */
export function addPeriod(ymd, frequency, anchorDay = null) {
  const [y, m, dd] = String(ymd).slice(0, 10).split('-').map(Number);
  const d = frequency === 'WEEKLY' ? dd : Math.max(dd, Number(anchorDay) || dd);
  if (frequency === 'WEEKLY') {
    return toYmd(new Date(Date.UTC(y, m - 1, d + 7)));
  }
  const months = { MONTHLY: 1, QUARTERLY: 3, HALF_YEARLY: 6, YEARLY: 12 }[frequency] || 1;
  const targetMonthIndex = m - 1 + months;
  const lastDay = new Date(Date.UTC(y, targetMonthIndex + 1, 0)).getUTCDate();
  return toYmd(new Date(Date.UTC(y, targetMonthIndex, Math.min(d, lastDay))));
}

export function todayYmd() {
  return toYmd(new Date());
}

function asYmd(v) {
  if (!v) return null;
  return v instanceof Date ? toYmd(v) : String(v).slice(0, 10);
}

async function subscriptionActive(company) {
  const subs = await query(`SELECT status, expires_at FROM subscriptions WHERE user_id = ? ORDER BY id DESC LIMIT 1`, [company.owner_user_id]);
  const sub = subs[0];
  return Boolean(sub && sub.status === 'ACTIVE' && (!sub.expires_at || new Date(sub.expires_at) >= new Date()));
}

async function emailGeneratedInvoice(company, invoiceId) {
  if (!getMailStatus().configured) return { sent: false, reason: 'SMTP not configured' };
  const doc = await loadRenderableInvoice({ id: invoiceId, companyId: company.id });
  if (!doc?.invoice.party_email) return { sent: false, reason: 'Customer has no email' };
  const pdfBuffer = company.email_attach_pdf !== 0 ? await renderInvoicePdf(doc) : null;
  const shareUrl = `${env.clientUrl}/preview/${doc.invoice.public_token}`;
  await sendInvoiceEmail({
    to: doc.invoice.party_email,
    company,
    invoice: doc.invoice,
    shareUrl,
    docLabel: DOC_TITLES[doc.invoice.doc_type],
    pdfBuffer,
  });
  return { sent: true, to: doc.invoice.party_email };
}

/**
 * Generates one invoice from a recurring schedule and advances the schedule.
 * Used both by the "Run now" button and by the background scheduler.
 */
export async function generateFromSchedule({ company: baseCompany, schedule, userId = null, invoiceDate = null }) {
  const payload = typeof schedule.template_payload_json === 'string'
    ? JSON.parse(schedule.template_payload_json || '{}')
    : schedule.template_payload_json || {};
  const company = await scheduleCompany(baseCompany, schedule, payload);

  let body;
  if (payload.sourceInvoiceId) {
    const src = await loadRenderableInvoice({ id: payload.sourceInvoiceId, companyId: company.id });
    if (!src) throw new Error('The source invoice for this schedule no longer exists.');
    body = payloadFromStored(src.invoice, src.items, { docType: 'TAX_INVOICE' });
  } else {
    const items = payload.items?.length
      ? payload.items
      : [{ itemName: schedule.title, hsnSac: '9987', qty: 1, unit: 'Nos', rate: Number(schedule.amount_estimate || 0), gstRate: Number(company.default_gst_rate ?? 18), lineType: 'SERVICE' }];
    body = { ...payload, items };
  }

  const date = invoiceDate || todayYmd();
  const dueDays = Number(company.invoice_due_days ?? 15);
  const due = toYmd(new Date(Date.parse(`${date}T00:00:00Z`) + dueDays * 86400000));
  const prep = await prepareSalesDocument(
    company,
    {
      ...body,
      partyId: schedule.party_id,
      docType: payload.docType === 'BILL_OF_SUPPLY' ? 'BILL_OF_SUPPLY' : 'TAX_INVOICE',
      invoiceNumber: null,
      invoiceDate: date,
      dueDate: due,
      status: 'FINALIZED',
      notes: body.notes || `Recurring invoice — ${schedule.title}`,
      recurringScheduleId: schedule.id,
    },
    { requireNumber: false }
  );
  if (!prep.ok) throw new Error(prep.error);

  const created = await withTransaction(async (conn) => {
    const res = await insertSalesDocument(conn, company, prep, userId || schedule.created_by || company.owner_user_id);
    const next = addPeriod(asYmd(schedule.next_run_date) || date, schedule.frequency, schedule.anchor_day);
    const ended = schedule.end_date && next > asYmd(schedule.end_date);
    await conn.execute(
      `UPDATE recurring_schedules
       SET last_run_at = NOW(), next_run_date = ?, runs_count = runs_count + 1, last_invoice_id = ?, last_error = NULL,
           amount_estimate = ?, is_active = ?
       WHERE id = ?`,
      [next, res.invoiceId, prep.calc.grandTotal, ended ? 0 : 1, schedule.id]
    );
    return res;
  });

  await logAudit({
    companyId: company.id,
    userId,
    actorName: userId ? null : 'Recurring scheduler',
    entityType: 'SALES_INVOICE',
    entityId: created.invoiceId,
    action: 'RECURRING_INVOICE_GENERATED',
    details: { scheduleId: schedule.id, invoiceNumber: created.invoiceNumber },
  });

  let email = { sent: false };
  if (schedule.auto_send) {
    try {
      email = await emailGeneratedInvoice(company, created.invoiceId);
      if (email.sent) {
        await logAudit({
          companyId: company.id,
          userId,
          actorName: userId ? null : 'Recurring scheduler',
          entityType: 'SALES_INVOICE',
          entityId: String(created.invoiceId),
          action: 'INVOICE_EMAILED',
          details: { to: email.to, automatic: true },
        });
      }
    } catch (err) {
      email = { sent: false, reason: err.message };
    }
  }

  await createNotification({
    companyId: company.id,
    userId: null,
    category: 'SYSTEM',
    title: `Recurring invoice ${created.invoiceNumber} created`,
    message: `${schedule.title}: ₹${prep.calc.grandTotal.toLocaleString('en-IN')}${email.sent ? ` — emailed to ${email.to}` : schedule.auto_send ? ` — not emailed (${email.reason || 'unknown'})` : ''}.`,
    linkPath: `/sales/${created.invoiceId}`,
  });

  return { ...created, grandTotal: prep.calc.grandTotal, email };
}

/** Generates every due invoice (catching up at most `maxCatchUp` missed periods per schedule). */
export async function runDueSchedules({ maxCatchUp = 3 } = {}) {
  const today = todayYmd();
  const due = await query(
    `SELECT * FROM recurring_schedules WHERE is_active = 1 AND next_run_date <= ? ORDER BY next_run_date ASC LIMIT 500`,
    [today]
  );
  const results = [];
  const companyCache = new Map();
  for (const sched of due) {
    let company = companyCache.get(sched.company_id);
    if (!company) {
      company = (await query(`SELECT * FROM companies WHERE id = ?`, [sched.company_id]))[0];
      if (company) company.subscriptionActive = await subscriptionActive(company);
      companyCache.set(sched.company_id, company);
    }
    if (!company || !company.subscriptionActive) continue;

    let current = sched;
    for (let i = 0; i < maxCatchUp; i++) {
      if (!current.is_active || asYmd(current.next_run_date) > today) break;
      if (current.end_date && asYmd(current.next_run_date) > asYmd(current.end_date)) {
        await query(`UPDATE recurring_schedules SET is_active = 0 WHERE id = ?`, [current.id]);
        break;
      }
      try {
        // Re-read the company so the numbering series is current.
        const fresh = (await query(`SELECT * FROM companies WHERE id = ?`, [company.id]))[0];
        const r = await generateFromSchedule({ company: fresh, schedule: current, invoiceDate: asYmd(current.next_run_date) });
        results.push({ scheduleId: current.id, ...r });
      } catch (err) {
        await query(`UPDATE recurring_schedules SET last_error = ? WHERE id = ?`, [String(err.message).slice(0, 1000), current.id]);
        results.push({ scheduleId: current.id, error: err.message });
        break;
      }
      current = (await query(`SELECT * FROM recurring_schedules WHERE id = ?`, [current.id]))[0];
      if (!current) break;
    }
  }
  return results;
}

/** Copies every due recurring expense and advances its next date. */
export async function runDueRecurringExpenses({ maxCatchUp = 3 } = {}) {
  const today = todayYmd();
  const due = await query(
    `SELECT * FROM expenses WHERE recurring_active = 1 AND recurring_frequency <> 'NONE' AND next_recurring_date IS NOT NULL AND next_recurring_date <= ? LIMIT 500`,
    [today]
  );
  let created = 0;
  for (const exp of due) {
    let next = asYmd(exp.next_recurring_date);
    for (let i = 0; i < maxCatchUp && next <= today; i++) {
      if (exp.recurring_end_date && next > asYmd(exp.recurring_end_date)) break;
      await query(
        `INSERT INTO expenses (company_id, category, vendor_name, vendor_gstin, expense_date, taxable_amount, gst_rate, cgst_amount, sgst_amount, igst_amount, total_amount, payment_mode, itc_eligible, notes, created_by, source_expense_id, supply_type, reverse_charge)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          exp.company_id, exp.category, exp.vendor_name, exp.vendor_gstin, next, round2(exp.taxable_amount), exp.gst_rate,
          exp.cgst_amount, exp.sgst_amount, exp.igst_amount, exp.total_amount, exp.payment_mode, exp.itc_eligible,
          exp.notes ? `${exp.notes} (recurring)` : 'Recurring expense', exp.created_by, exp.id, exp.supply_type || 'INTRA_STATE', exp.reverse_charge ? 1 : 0,
        ]
      );
      created += 1;
      next = addPeriod(next, exp.recurring_frequency, exp.recurring_anchor_day || Number(asYmd(exp.expense_date).slice(8, 10)));
    }
    const ended = exp.recurring_end_date && next > asYmd(exp.recurring_end_date);
    await query(`UPDATE expenses SET next_recurring_date = ?, recurring_active = ? WHERE id = ?`, [next, ended ? 0 : 1, exp.id]);
  }
  return created;
}

let timer = null;
let running = false;

export async function runSchedulerTick() {
  if (running) return null;
  running = true;
  try {
    const invoices = await runDueSchedules();
    const expenses = await runDueRecurringExpenses();
    if (invoices.length || expenses) {
      console.log(`[Scheduler] Generated ${invoices.filter((r) => !r.error).length} recurring invoice(s), ${expenses} recurring expense(s).`);
    }
    return { invoices, expenses };
  } catch (err) {
    console.error('[Scheduler] Tick failed:', err.message);
    return null;
  } finally {
    running = false;
  }
}

export function startRecurringScheduler() {
  if (timer || process.env.DISABLE_SCHEDULER === '1') return;
  const minutes = Math.max(1, Number(process.env.RECURRING_INTERVAL_MINUTES || 60));
  setTimeout(runSchedulerTick, 10000);
  timer = setInterval(runSchedulerTick, minutes * 60000);
  console.log(`[Scheduler] Recurring invoices & expenses check every ${minutes} min`);
}

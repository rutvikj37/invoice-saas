import { Router } from 'express';
import multer from 'multer';
import { SALES_DOC_SQL, NON_GST_RETURN_SQL } from '../services/docTypes.js';
import { RECEIVABLE_DOC_SQL } from '../services/settlementService.js';
import { query } from '../db/pool.js';
import { requireAuth, requireCompany, requirePermission } from '../middleware/auth.js';

import { REPORT_CATALOG, reportsToCsv, runBusinessReport } from '../services/businessReports.js';
import { parseGstr2bInput, reconcileGstr2bWithPurchases } from '../services/gstr2bService.js';
import { sendReportEmail } from '../services/mailService.js';
import { buildTallyPrimeXml } from '../services/tallyXmlService.js';
import { buildGstr1Json, checkGstr1 } from '../services/gstr1Service.js';
import { logAudit } from '../services/auditService.js';
import { getStateName, validateGstin } from '../services/gstEngine.js';
import { verifyGstinChecksum } from '../services/gstValidationService.js';
import { buildBulkEinvoiceIrnJson } from '../services/einvoiceService.js';
import { renderInvoicePdf } from '../services/pdfService.js';
import { loadRenderableInvoice } from '../services/salesDocumentService.js';
import { buildZipBuffer } from '../services/zipArchive.js';
import {
  RETURN_BRANCH, branchComparison, branchGstin, companyForBranch, reportScope, scopeFileTag, scopeInfo, scopeSql,
} from '../services/branchService.js';

const uploadGstr2b = multer({ storage: multer.memoryStorage(), limits: { fileSize: 10 * 1024 * 1024 } });

const router = Router();

/** B2C inter-state invoices above this value are reported invoice-wise (GSTR-1 Table 5, B2CL). */
const B2CL_LIMIT = 100000;

/**
 * GST return period. ?month=YYYY-MM (default: current month) or explicit ?from=&to= (YYYY-MM-DD).
 * Returns { from, to, fp } where fp is the GSTN return period MMYYYY.
 */
function gstPeriod(req) {
  const ymd = (v) => (/^\d{4}-\d{2}-\d{2}$/.test(String(v || '')) ? String(v) : null);
  let from = ymd(req.query.from);
  let to = ymd(req.query.to);
  if (!from || !to) {
    const m = /^(\d{4})-(\d{2})$/.exec(String(req.query.month || ''));
    const now = new Date();
    const y = m ? Number(m[1]) : now.getFullYear();
    const mo = m ? Number(m[2]) : now.getMonth() + 1;
    const last = new Date(Date.UTC(y, mo, 0)).getUTCDate();
    from = `${y}-${String(mo).padStart(2, '0')}-01`;
    to = `${y}-${String(mo).padStart(2, '0')}-${String(last).padStart(2, '0')}`;
  }
  const fp = `${to.slice(5, 7)}${to.slice(0, 4)}`;
  return { from, to, fp };
}

const isB2cl = (r) => !r.party_gstin && r.supply_type === 'INTER_STATE' && Number(r.grand_total || 0) > B2CL_LIMIT
  && ['TAX_INVOICE', 'SALES_RECEIPT', 'B2C_RETAIL'].includes(r.doc_type);
router.use(requireAuth, requireCompany);
router.use((req, res, next) => (req.path === '/dashboard' ? next() : requirePermission('reports.view')(req, res, next)));

function fmtGstDate(dateStr) {
  const s = String(dateStr || '').slice(0, 10);
  const parts = s.split('-');
  return parts.length === 3 ? `${parts[2]}-${parts[1]}-${parts[0]}` : s;
}

router.get('/dashboard', async (req, res, next) => {
  try {
    const cid = req.company.id;
    const sc = await reportScope(req);
    const S = (col) => scopeSql(sc, col);

    const [salesKpi] = await query(
      `SELECT
         COALESCE(SUM(CASE WHEN doc_type IN (${SALES_DOC_SQL}) AND status = 'FINALIZED' THEN grand_total ELSE 0 END), 0) AS total_sales,
         COALESCE(SUM(CASE WHEN doc_type IN (${RECEIVABLE_DOC_SQL}) AND status = 'FINALIZED' THEN balance_due ELSE 0 END), 0) AS total_receivables,
         COALESCE(SUM(CASE WHEN doc_type IN (${RECEIVABLE_DOC_SQL}) AND status = 'FINALIZED' AND balance_due > 0 AND COALESCE(due_date, invoice_date) < CURDATE() THEN balance_due ELSE 0 END), 0) AS overdue_receivables,
         COALESCE(SUM(CASE WHEN status = 'FINALIZED' AND doc_type = 'CREDIT_NOTE' THEN grand_total ELSE 0 END), 0) AS credit_notes,
         COALESCE(SUM(CASE WHEN status = 'FINALIZED' AND doc_type = 'DEBIT_NOTE' THEN grand_total ELSE 0 END), 0) AS debit_notes,
         COALESCE(SUM(CASE WHEN status = 'FINALIZED' AND (doc_type IN (${SALES_DOC_SQL}) OR doc_type = 'DEBIT_NOTE') THEN cgst_total + sgst_total + igst_total
                           WHEN status = 'FINALIZED' AND doc_type = 'CREDIT_NOTE' THEN -(cgst_total + sgst_total + igst_total) ELSE 0 END), 0) AS output_gst,
         COUNT(CASE WHEN doc_type IN (${SALES_DOC_SQL}) AND status = 'FINALIZED' THEN 1 END) AS finalized_invoice_count,
         COUNT(CASE WHEN status = 'DRAFT' THEN 1 END) AS draft_count
       FROM sales_invoices WHERE company_id = ?${S('branch_id')}`,
      [cid]
    );

    const [purchaseKpi] = await query(
      `SELECT
         COALESCE(SUM(CASE WHEN status = 'APPROVED' THEN grand_total ELSE 0 END), 0) AS total_purchases,
         COALESCE(SUM(CASE WHEN status = 'APPROVED' THEN balance_due ELSE 0 END), 0) AS total_payables,
         COALESCE(SUM(CASE WHEN status = 'APPROVED' THEN cgst_total + sgst_total + igst_total ELSE 0 END), 0) AS input_gst,
         COUNT(CASE WHEN status = 'APPROVED' THEN 1 END) AS approved_bills_count
       FROM purchase_bills WHERE company_id = ?${S('branch_id')}`,
      [cid]
    );

    const [expenseKpi] = await query(
      `SELECT
         COALESCE(SUM(total_amount), 0) AS total_expenses,
         COALESCE(SUM(CASE WHEN itc_eligible = 1 THEN cgst_amount + sgst_amount + igst_amount ELSE 0 END), 0) AS expense_itc
       FROM expenses WHERE company_id = ?${S('branch_id')}`,
      [cid]
    );

    const recentInvoices = await query(
      `SELECT si.id, si.invoice_number, si.doc_type, si.invoice_date, si.due_date, si.grand_total, si.balance_due, si.status, si.payment_status, p.name AS party_name, p.gstin AS party_gstin
       FROM sales_invoices si JOIN parties p ON p.id = si.party_id
       WHERE si.company_id = ?${S('si.branch_id')}
       ORDER BY si.id DESC LIMIT 6`,
      [cid]
    );

    const pendingScans = await query(
      `SELECT id, file_name, status, credits_used, created_at FROM ai_bill_scans WHERE company_id = ? AND status = 'READY_FOR_REVIEW' ORDER BY id DESC LIMIT 5`,
      [cid]
    );

    const lowStockItems = await query(
      `SELECT id, name, sku, stock_qty, low_stock_alert, unit FROM items WHERE company_id = ? AND item_type = 'GOODS' AND stock_qty <= low_stock_alert LIMIT 5`,
      [cid]
    );

    const [returnKpi] = await query(
      `SELECT COALESCE(SUM(grand_total), 0) AS total, COALESCE(SUM(cgst_total + sgst_total + igst_total), 0) AS tax
       FROM purchase_returns WHERE company_id = ? AND status = 'APPROVED'${S(RETURN_BRANCH('purchase_returns'))}`,
      [cid]
    );
    // Last 6 months of finalized sales vs approved purchases, for the dashboard trend chart.
    const salesByMonth = await query(
      `SELECT DATE_FORMAT(invoice_date, '%Y-%m') AS ym, COALESCE(SUM(grand_total), 0) AS total
       FROM sales_invoices
       WHERE company_id = ? AND status = 'FINALIZED' AND doc_type IN (${SALES_DOC_SQL})
         AND invoice_date >= DATE_SUB(DATE_FORMAT(CURDATE(), '%Y-%m-01'), INTERVAL 5 MONTH)${S('branch_id')}
       GROUP BY ym`,
      [cid]
    );
    const purchasesByMonth = await query(
      `SELECT DATE_FORMAT(bill_date, '%Y-%m') AS ym, COALESCE(SUM(grand_total), 0) AS total
       FROM purchase_bills
       WHERE company_id = ? AND status = 'APPROVED'
         AND bill_date >= DATE_SUB(DATE_FORMAT(CURDATE(), '%Y-%m-01'), INTERVAL 5 MONTH)${S('branch_id')}
       GROUP BY ym`,
      [cid]
    );
    const monthlyTrend = [];
    {
      const now = new Date();
      const sMap = Object.fromEntries(salesByMonth.map((r) => [r.ym, Number(r.total || 0)]));
      const pMap = Object.fromEntries(purchasesByMonth.map((r) => [r.ym, Number(r.total || 0)]));
      for (let i = 5; i >= 0; i -= 1) {
        const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
        const ym = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
        monthlyTrend.push({ month: ym, sales: sMap[ym] || 0, purchases: pMap[ym] || 0 });
      }
    }

    // Consolidated view: every branch side by side, this financial year so far.
    let branchBreakdown = null;
    if (sc.branches.length > 1) {
      const now = new Date();
      const fyStart = now.getMonth() >= 3 ? now.getFullYear() : now.getFullYear() - 1;
      branchBreakdown = await branchComparison(req.company, sc, `${fyStart}-04-01`, now.toISOString().slice(0, 10));
    }

    const outputGst = Number(salesKpi.output_gst || 0);
    const totalItc = Number(purchaseKpi.input_gst || 0) + Number(expenseKpi.expense_itc || 0) - Number(returnKpi.tax || 0);

    res.json({
      kpis: {
        totalSales: Number(salesKpi.total_sales || 0) - Number(salesKpi.credit_notes || 0) + Number(salesKpi.debit_notes || 0),
        totalReceivables: Number(salesKpi.total_receivables || 0),
        overdueReceivables: Number(salesKpi.overdue_receivables || 0),
        totalPurchases: Number(purchaseKpi.total_purchases || 0) - Number(returnKpi.total || 0),
        totalPayables: Number(purchaseKpi.total_payables || 0),
        totalExpenses: Number(expenseKpi.total_expenses || 0),
        outputGst,
        inputTaxCredit: totalItc,
        netGstPayable: Math.max(0, outputGst - totalItc),
        finalizedInvoiceCount: salesKpi.finalized_invoice_count,
        draftCount: salesKpi.draft_count,
        approvedBillsCount: purchaseKpi.approved_bills_count,
      },
      recentInvoices,
      monthlyTrend,
      pendingScans,
      lowStockItems,
      scope: scopeInfo(sc),
      branchBreakdown,
    });
  } catch (err) {
    next(err);
  }
});

router.get('/gstr1', async (req, res, next) => {
  try {
    const cid = req.company.id;
    const period = gstPeriod(req);
    const sc = await reportScope(req);
    const S = (col) => scopeSql(sc, col);
    const rows = await query(
      `SELECT si.*, p.name AS party_name, p.gstin AS party_gstin
       FROM sales_invoices si JOIN parties p ON p.id = si.party_id
       WHERE si.company_id = ? AND si.status = 'FINALIZED' AND si.doc_type NOT IN (${NON_GST_RETURN_SQL})
         AND si.invoice_date BETWEEN ? AND ?${S('si.branch_id')}
       ORDER BY si.invoice_date DESC`,
      [cid, period.from, period.to]
    );

    const isRegular = (r) => r.doc_type === 'TAX_INVOICE' || r.doc_type === 'SALES_RECEIPT';
    const b2b = rows.filter((r) => isRegular(r) && r.party_gstin);
    const b2cl = rows.filter(isB2cl);
    const b2c = rows.filter((r) => (r.doc_type === 'B2C_RETAIL' || (isRegular(r) && !r.party_gstin)) && !isB2cl(r));
    const exemptList = rows.filter((r) => r.doc_type === 'BILL_OF_SUPPLY');
    const cdnr = rows.filter((r) => r.doc_type === 'CREDIT_NOTE' || r.doc_type === 'DEBIT_NOTE');
    const exportsList = rows.filter((r) => r.doc_type === 'EXPORT');

    const sumCols = (list, sign = 1) => ({
      records: list.length,
      taxable: sign * list.reduce((a, b) => a + Number(b.taxable_total || 0), 0),
      cgst: sign * list.reduce((a, b) => a + Number(b.cgst_total || 0), 0),
      sgst: sign * list.reduce((a, b) => a + Number(b.sgst_total || 0), 0),
      igst: sign * list.reduce((a, b) => a + Number(b.igst_total || 0), 0),
      total: sign * list.reduce((a, b) => a + Number(b.grand_total || 0), 0),
    });

    const b2bSum = sumCols(b2b, 1);
    const b2cSum = sumCols(b2c, 1);
    const expSum = sumCols(exportsList, 1);
    const cnSum = sumCols(cdnr.filter((r) => r.doc_type === 'CREDIT_NOTE'), -1);
    const dnSum = sumCols(cdnr.filter((r) => r.doc_type === 'DEBIT_NOTE'), 1);

    const netCdnr = {
      records: cdnr.length,
      taxable: cnSum.taxable + dnSum.taxable,
      cgst: cnSum.cgst + dnSum.cgst,
      sgst: cnSum.sgst + dnSum.sgst,
      igst: cnSum.igst + dnSum.igst,
      total: cnSum.total + dnSum.total,
    };

    const categories = [
      { table: '4A — B2B Regular Invoices', ...b2bSum },
      { table: '5 — B2C Large (inter-state > ₹1 lakh)', ...sumCols(b2cl, 1) },
      { table: '6A — Export Invoices', ...expSum },
      { table: '7 — B2C Others (Consolidated)', ...b2cSum },
      { table: '9B — Credit / Debit Notes', ...netCdnr },
      { table: '8 — Nil Rated / Exempt (Bills of Supply)', ...sumCols(exemptList, 1) },
    ];

    const summary = {
      taxableOutward: categories.reduce((a, c) => a + c.taxable, 0),
      cgst: categories.reduce((a, c) => a + c.cgst, 0),
      sgst: categories.reduce((a, c) => a + c.sgst, 0),
      igst: categories.reduce((a, c) => a + c.igst, 0),
    };

    // HSN-wise Summary (Table 12)
    const hsnRows = await query(
      `SELECT COALESCE(NULLIF(TRIM(sii.hsn_sac), ''), 'UNSPECIFIED') AS hsn_sac,
              sii.unit,
              sii.gst_rate,
              SUM(CASE WHEN si.doc_type = 'CREDIT_NOTE' THEN -sii.qty ELSE sii.qty END) AS qty,
              SUM(CASE WHEN si.doc_type = 'CREDIT_NOTE' THEN -sii.taxable_amount ELSE sii.taxable_amount END) AS taxable_value,
              SUM(CASE WHEN si.doc_type = 'CREDIT_NOTE' THEN -sii.cgst_amount ELSE sii.cgst_amount END) AS cgst,
              SUM(CASE WHEN si.doc_type = 'CREDIT_NOTE' THEN -sii.sgst_amount ELSE sii.sgst_amount END) AS sgst,
              SUM(CASE WHEN si.doc_type = 'CREDIT_NOTE' THEN -sii.igst_amount ELSE sii.igst_amount END) AS igst,
              SUM(CASE WHEN si.doc_type = 'CREDIT_NOTE' THEN -sii.line_total ELSE sii.line_total END) AS total_value
       FROM sales_invoice_items sii
       JOIN sales_invoices si ON si.id = sii.invoice_id
       WHERE si.company_id = ? AND si.status = 'FINALIZED' AND si.doc_type NOT IN (${NON_GST_RETURN_SQL})
         AND si.invoice_date BETWEEN ? AND ?${S('si.branch_id')}
       GROUP BY COALESCE(NULLIF(TRIM(sii.hsn_sac), ''), 'UNSPECIFIED'), sii.unit, sii.gst_rate
       ORDER BY taxable_value DESC`,
      [cid, period.from, period.to]
    );

    const purchaseRegister = await query(
      `SELECT pb.*, p.name AS vendor_name, p.gstin AS vendor_gstin
       FROM purchase_bills pb JOIN parties p ON p.id = pb.vendor_id
       WHERE pb.company_id = ? AND pb.status = 'APPROVED' AND pb.bill_date BETWEEN ? AND ?${S('pb.branch_id')}
       ORDER BY pb.bill_date DESC`,
      [cid, period.from, period.to]
    );

    const [expenseItc] = await query(
      `SELECT COALESCE(SUM(cgst_amount), 0) AS cgst, COALESCE(SUM(sgst_amount), 0) AS sgst, COALESCE(SUM(igst_amount), 0) AS igst
       FROM expenses WHERE company_id = ? AND itc_eligible = 1 AND expense_date BETWEEN ? AND ?${S('branch_id')}`,
      [cid, period.from, period.to]
    );
    // Goods returned to suppliers reverse the ITC taken on them.
    const [returnItc] = await query(
      `SELECT COALESCE(SUM(cgst_total), 0) AS cgst, COALESCE(SUM(sgst_total), 0) AS sgst, COALESCE(SUM(igst_total), 0) AS igst, COUNT(*) AS cnt
       FROM purchase_returns WHERE company_id = ? AND status = 'APPROVED' AND return_date BETWEEN ? AND ?${S(RETURN_BRANCH('purchase_returns'))}`,
      [cid, period.from, period.to]
    );

    // Table 3.1(d): inward supplies on reverse charge — tax we pay in cash (ITC cannot be used for it).
    const [rcm] = await query(
      `SELECT COUNT(*) AS cnt, COALESCE(SUM(taxable_amount), 0) AS taxable, COALESCE(SUM(cgst_amount), 0) AS cgst, COALESCE(SUM(sgst_amount), 0) AS sgst, COALESCE(SUM(igst_amount), 0) AS igst
       FROM expenses WHERE company_id = ? AND reverse_charge = 1 AND expense_date BETWEEN ? AND ?${S('branch_id')}`,
      [cid, period.from, period.to]
    );
    const r2 = (n) => Math.round(n * 100) / 100;
    const itcCgst = r2(purchaseRegister.reduce((a, p) => a + Number(p.cgst_total || 0), 0) + Number(expenseItc.cgst || 0) - Number(returnItc.cgst || 0));
    const itcSgst = r2(purchaseRegister.reduce((a, p) => a + Number(p.sgst_total || 0), 0) + Number(expenseItc.sgst || 0) - Number(returnItc.sgst || 0));
    const itcIgst = r2(purchaseRegister.reduce((a, p) => a + Number(p.igst_total || 0), 0) + Number(expenseItc.igst || 0) - Number(returnItc.igst || 0));

    // GSTR-3B Table 3.1: (a) taxable outward, (b) zero-rated (exports), (c) nil / exempt.
    const zeroRated = sumCols(exportsList, 1);
    const exempt = sumCols(exemptList, 1);
    const set31a = {
      taxable: r2(summary.taxableOutward - zeroRated.taxable - exempt.taxable),
      cgst: r2(summary.cgst), sgst: r2(summary.sgst), igst: r2(summary.igst - zeroRated.igst),
    };

    // Table 11A / 11B: GST on advances received for services (tax-inclusive), and its
    // reversal when the advance is adjusted against an invoice in the period.
    const advTax = (amount, rate) => (Number(amount) * Number(rate)) / (100 + Number(rate));
    const advRows = await query(
      `SELECT p.amount, p.advance_gst_rate AS rate, pt.state_code FROM payments p JOIN parties pt ON pt.id = p.party_id
       WHERE p.company_id = ? AND p.advance_gst_rate > 0 AND p.payment_date BETWEEN ? AND ?${S('p.branch_id')}`,
      [cid, period.from, period.to]
    );
    const adjRows = await query(
      `SELECT a.amount, p.advance_gst_rate AS rate, pt.state_code FROM payment_allocations a
       JOIN payments p ON p.id = a.payment_id JOIN parties pt ON pt.id = p.party_id
       WHERE a.company_id = ? AND p.advance_gst_rate > 0 AND a.allocated_on BETWEEN ? AND ?${S('p.branch_id')}`,
      [cid, period.from, period.to]
    );
    // Intra- vs inter-state is judged from the registration being reported (a branch in another state has its own).
    const [coRow] = await query(`SELECT state_code FROM companies WHERE id = ?`, [cid]);
    const co = sc.registration?.state_code ? { state_code: sc.registration.state_code } : coRow;
    const split = (list) => {
      const t = { amount: 0, cgst: 0, sgst: 0, igst: 0 };
      for (const r of list) {
        const tax = advTax(r.amount, r.rate);
        t.amount += Number(r.amount);
        if (!r.state_code || String(r.state_code) === String(co?.state_code)) { t.cgst += tax / 2; t.sgst += tax / 2; } else t.igst += tax;
      }
      return { amount: r2(t.amount), cgst: r2(t.cgst), sgst: r2(t.sgst), igst: r2(t.igst) };
    };
    const adv11a = split(advRows);
    const adv11b = split(adjRows);
    const advNet = { cgst: r2(adv11a.cgst - adv11b.cgst), sgst: r2(adv11a.sgst - adv11b.sgst), igst: r2(adv11a.igst - adv11b.igst) };
    // Net advance tax is an ordinary outward liability (ITC can be used), so it joins 3.1(a) before set-off.
    set31a.cgst = r2(set31a.cgst + advNet.cgst);
    set31a.sgst = r2(set31a.sgst + advNet.sgst);
    set31a.igst = r2(set31a.igst + advNet.igst);

    // Set-off as per Sec 49: IGST credit first against IGST, then CGST, then SGST;
    // CGST credit against CGST then IGST; SGST credit against SGST then IGST.
    const due = { igst: Math.max(0, set31a.igst), cgst: Math.max(0, set31a.cgst), sgst: Math.max(0, set31a.sgst) };
    let ci = Math.max(0, itcIgst); let cc = Math.max(0, itcCgst); let cs = Math.max(0, itcSgst);
    const use = (credit, head) => { const u = Math.min(credit, due[head]); due[head] = r2(due[head] - u); return r2(credit - u); };
    ci = use(ci, 'igst'); ci = use(ci, 'cgst'); ci = use(ci, 'sgst');
    cc = use(cc, 'cgst'); cc = use(cc, 'igst');
    cs = use(cs, 'sgst'); cs = use(cs, 'igst');

    const rcmTax = { cgst: r2(Number(rcm.cgst)), sgst: r2(Number(rcm.sgst)), igst: r2(Number(rcm.igst)) };
    const rcmTotal = r2(rcmTax.cgst + rcmTax.sgst + rcmTax.igst);
    due.cgst = r2(due.cgst + rcmTax.cgst);
    due.sgst = r2(due.sgst + rcmTax.sgst);
    due.igst = r2(due.igst + rcmTax.igst);

    const gstr3b = {
      period,
      table31: {
        advances11A: adv11a,
        advancesAdjusted11B: adv11b,
        d_reverseCharge: { records: Number(rcm.cnt), taxable: r2(Number(rcm.taxable)), ...rcmTax, total: rcmTotal },
        a_taxable: set31a,
        b_zeroRated: { taxable: zeroRated.taxable, igst: zeroRated.igst },
        c_nilExempt: { taxable: exempt.taxable },
      },
      itcReversedOnPurchaseReturns: r2(Number(returnItc.cgst || 0) + Number(returnItc.sgst || 0) + Number(returnItc.igst || 0)),
      cashPayable: { ...due, total: r2(due.igst + due.cgst + due.sgst) },
      creditCarriedForward: { igst: ci, cgst: cc, sgst: cs, total: r2(ci + cc + cs) },
      outward: {
        taxable: summary.taxableOutward,
        cgst: summary.cgst,
        sgst: summary.sgst,
        igst: summary.igst,
        totalTax: summary.cgst + summary.sgst + summary.igst,
      },
      itc: {
        cgst: itcCgst,
        sgst: itcSgst,
        igst: itcIgst,
        totalItc: itcCgst + itcSgst + itcIgst,
      },
      netPayable: {
        cgst: due.cgst,
        sgst: due.sgst,
        igst: due.igst,
        totalPayable: r2(due.igst + due.cgst + due.sgst),
      },
    };

    res.json({
      period,
      scope: scopeInfo(sc),
      registrations: gstRegistrations(req.company, sc.allowed),
      summary,
      categories,
      hsnSummary: hsnRows,
      gstr3b,
      salesRegister: rows,
      purchaseRegister,
    });
  } catch (err) {
    next(err);
  }
});

/** Finalized GST documents of the period with their lines, plus every issued / cancelled number (Table 13). */
async function loadGstr1Data(cid, period, sc = null) {
  const S = (col) => scopeSql(sc, col);
  const invoices = await query(
    `SELECT si.*, p.gstin AS party_gstin, p.name AS party_name
     FROM sales_invoices si JOIN parties p ON p.id = si.party_id
     WHERE si.company_id = ? AND si.status = 'FINALIZED' AND si.doc_type NOT IN (${NON_GST_RETURN_SQL})
       AND si.invoice_date BETWEEN ? AND ?${S('si.branch_id')}
     ORDER BY si.invoice_date ASC, si.id ASC`,
    [cid, period.from, period.to]
  );
  const items = await query(
    `SELECT sii.* FROM sales_invoice_items sii JOIN sales_invoices si ON si.id = sii.invoice_id
     WHERE si.company_id = ? AND si.status = 'FINALIZED' AND si.doc_type NOT IN (${NON_GST_RETURN_SQL})
       AND si.invoice_date BETWEEN ? AND ?${S('si.branch_id')}`,
    [cid, period.from, period.to]
  );
  const allDocs = await query(
    `SELECT doc_type, invoice_number, status FROM sales_invoices
     WHERE company_id = ? AND status IN ('FINALIZED', 'CANCELLED') AND doc_type NOT IN (${NON_GST_RETURN_SQL})
       AND invoice_date BETWEEN ? AND ?${S('branch_id')}`,
    [cid, period.from, period.to]
  );
  return { invoices, items, allDocs };
}

router.get('/gstr1/json', async (req, res, next) => {
  try {
    const period = gstPeriod(req);
    const sc = await reportScope(req);
    const reg = singleRegistration(sc);
    if (reg.error) return res.status(400).json({ error: reg.error });
    const data = await loadGstr1Data(req.company.id, period, sc);
    const payload = buildGstr1Json({ gstin: reg.gstin, fp: period.fp, ...data });
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="gstr1-${reg.gstin || 'company'}-${period.fp}.json"`);
    res.send(JSON.stringify(payload, null, 2));
  } catch (err) {
    next(err);
  }
});

/** Pre-filing check: what the GST portal would reject, with where to fix it. */
router.get('/gstr1/check', async (req, res, next) => {
  try {
    const period = gstPeriod(req);
    const sc = await reportScope(req);
    const reg = singleRegistration(sc);
    if (reg.error) return res.status(400).json({ error: reg.error });
    const data = await loadGstr1Data(req.company.id, period, sc);
    res.json({
      period: { from: period.from, to: period.to, fp: period.fp },
      scope: scopeInfo(sc),
      documents: data.invoices.length,
      ...checkGstr1({ companyGstin: reg.gstin, companyStateCode: reg.state_code, ...data }),
    });
  } catch (err) {
    next(err);
  }
});

/** GST registrations among the given branches: one entry per GSTIN, with the branches filing under it. */
function gstRegistrations(company, branches) {
  const map = new Map();
  for (const b of branches) {
    const gstin = branchGstin(b, company);
    const key = gstin || 'UNREGISTERED';
    const entry = map.get(key) || {
      gstin: gstin || null,
      stateCode: (b.gstin ? b.state_code : null) || company.state_code || null,
      stateName: (b.gstin ? b.state_name : null) || company.state_name || null,
      branches: [],
    };
    entry.branches.push({ id: Number(b.id), name: b.name, code: b.code, isHeadOffice: Number(b.is_default) === 1 });
    map.set(key, entry);
  }
  return [...map.values()];
}

/** A GST return is filed per GSTIN: the one the scope covers, or an error asking to pick one. */
function singleRegistration(sc) {
  if (sc.gstins.length > 1) {
    return { error: `The selected branches file under ${sc.gstins.length} different GSTINs (${sc.gstins.join(', ')}). Pick one GST registration to download its return.` };
  }
  return { gstin: sc.registration?.gstin || null, state_code: sc.registration?.state_code || null };
}

/** GST registrations the caller can report on (for the GSTIN picker on GST reports). */
router.get('/gst-registrations', async (req, res, next) => {
  try {
    const sc = await reportScope(Object.assign(Object.create(req), { query: { branchId: 'all' } }));
    res.json({ registrations: gstRegistrations(req.company, sc.allowed) });
  } catch (err) {
    next(err);
  }
});

/** Branches side by side for a period: sales, collections, outstanding, purchases, expenses, profit. */
router.get('/branches/compare', async (req, res, next) => {
  try {
    const sc = await reportScope(req);
    const { from, to } = rangeOf(req);
    const result = await branchComparison(req.company, sc, from, to);
    if (req.query.format === 'csv') {
      const cols = [
        ['branch', 'Branch'], ['code', 'Code'], ['gstin', 'GSTIN'], ['invoices', 'Invoices'], ['sales', 'Net Sales (excl. GST)'],
        ['salesShare', 'Share of Sales %'], ['collections', 'Collections'], ['receivables', 'Receivables (outstanding)'], ['overdue', 'Overdue'],
        ['purchases', 'Net Purchases (excl. GST)'], ['payables', 'Payables (outstanding)'], ['paymentsMade', 'Payments Made'],
        ['expenses', 'Expenses (excl. GST)'], ['profit', 'Profit'], ['margin', 'Margin %'], ['outputGst', 'Output GST'], ['inputGst', 'Input GST'],
      ];
      const esc = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
      const lines = [cols.map(([, l]) => esc(l)).join(',')];
      for (const r of result.rows) lines.push(cols.map(([k]) => esc(r[k])).join(','));
      lines.push(cols.map(([k]) => esc(k === 'branch' ? 'Total' : result.totals[k] ?? '')).join(','));
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader('Content-Disposition', `attachment; filename="branch-comparison-${from}-to-${to}.csv"`);
      return res.send(lines.join('\n'));
    }
    res.json({ ...result, scope: scopeInfo(sc) });
  } catch (err) {
    next(err);
  }
});

/** ?from=&to= (YYYY-MM-DD), defaulting to the current financial year. */
function rangeOf(req) {
  const ok = (v) => /^\d{4}-\d{2}-\d{2}$/.test(String(v || ''));
  const now = new Date();
  const fyStart = now.getMonth() >= 3 ? now.getFullYear() : now.getFullYear() - 1;
  return {
    from: ok(req.query.from) ? req.query.from : `${fyStart}-04-01`,
    to: ok(req.query.to) ? req.query.to : `${fyStart + 1}-03-31`,
  };
}

// ---------------- Business reports (Moon-style catalog) ----------------
router.get('/business/catalog', (_req, res) => {
  res.json({ catalog: REPORT_CATALOG });
});

router.get('/business/:key', async (req, res, next) => {
  try {
    const sc = await reportScope(req);
    const report = await runBusinessReport(req.params.key, req.company.id, req.query.from, req.query.to, sc);
    if (!report) return res.status(404).json({ error: 'Unknown report.' });
    if (req.query.format === 'csv') {
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader('Content-Disposition', `attachment; filename="${req.params.key}${report.companyWide ? '' : scopeFileTag(sc)}-${report.from}-to-${report.to}.csv"`);
      return res.send(reportsToCsv(report));
    }
    res.json({ report });
  } catch (err) {
    next(err);
  }
});

router.post('/business/:key/email', async (req, res, next) => {
  try {
    const to = String(req.body.to || req.company.email || req.user.email || '').trim();
    if (!to.includes('@')) return res.status(400).json({ error: 'Enter a valid email address.' });
    const sc = await reportScope(Object.assign(Object.create(req), { query: req.body.branchId !== undefined || req.body.gstin ? { branchId: req.body.branchId, gstin: req.body.gstin } : {} }));
    const report = await runBusinessReport(req.params.key, req.company.id, req.body.from, req.body.to_date || req.body.toDate, sc);
    if (!report) return res.status(404).json({ error: 'Unknown report.' });
    const sent = await sendReportEmail({
      to,
      company: req.company,
      title: report.title,
      periodLabel: `${report.from} to ${report.to}${report.companyWide || !sc.ids ? '' : ` · ${sc.label}`}`,
      columns: report.columns,
      rows: report.rows,
      totals: report.totals,
    });
    res.json({ success: true, sentTo: to, messageId: sent.messageId });
  } catch (err) {
    next(err);
  }
});

/** A YYYY-MM-DD date as a SQL literal (already validated by the regex). */
const escapeDate = (d) => (/^\d{4}-\d{2}-\d{2}$/.test(d) ? `'${d}'` : 'NULL');

router.get('/export/tally-xml', async (req, res, next) => {
  try {
    const cid = req.company.id;
    const type = String(req.query.type || 'all').toLowerCase();
    const from = String(req.query.from || '').slice(0, 10);
    const to = String(req.query.to || '').slice(0, 10);
    const sc = await reportScope(req);
    const S = (col) => scopeSql(sc, col);

    const salesParams = [cid];
    let salesSql = `SELECT si.*, p.name AS party_name, p.gstin AS party_gstin, p.state_name AS place_of_supply_name
       FROM sales_invoices si JOIN parties p ON p.id = si.party_id
       WHERE si.company_id = ? AND si.status = 'FINALIZED' AND si.doc_type NOT IN (${NON_GST_RETURN_SQL})${S('si.branch_id')}`;
    if (from) { salesSql += ` AND si.invoice_date >= ?`; salesParams.push(from); }
    if (to) { salesSql += ` AND si.invoice_date <= ?`; salesParams.push(to); }
    salesSql += ` ORDER BY si.invoice_date ASC, si.id ASC`;

    const purParams = [cid];
    let purSql = `SELECT pb.*, p.name AS vendor_name, p.gstin AS vendor_gstin
       FROM purchase_bills pb JOIN parties p ON p.id = pb.vendor_id
       WHERE pb.company_id = ? AND pb.status = 'APPROVED'${S('pb.branch_id')}`;
    if (from) { purSql += ` AND pb.bill_date >= ?`; purParams.push(from); }
    if (to) { purSql += ` AND pb.bill_date <= ?`; purParams.push(to); }
    purSql += ` ORDER BY pb.bill_date ASC, pb.id ASC`;

    const retParams = [cid];
    let retSql = `SELECT pr.*, p.name AS vendor_name, p.gstin AS vendor_gstin, pb.bill_number, pb.vendor_invoice_no
       FROM purchase_returns pr JOIN parties p ON p.id = pr.vendor_id LEFT JOIN purchase_bills pb ON pb.id = pr.bill_id
       WHERE pr.company_id = ? AND pr.status = 'APPROVED'${S(RETURN_BRANCH('pr'))}`;
    if (from) { retSql += ` AND pr.return_date >= ?`; retParams.push(from); }
    if (to) { retSql += ` AND pr.return_date <= ?`; retParams.push(to); }
    retSql += ` ORDER BY pr.return_date ASC, pr.id ASC`;

    const dateFilter = (col) => `${from ? ` AND ${col} >= ${escapeDate(from)}` : ''}${to ? ` AND ${col} <= ${escapeDate(to)}` : ''}`;
    const paySql = `SELECT pay.*, p.name AS party_name, la.name AS account_name, si.invoice_number, pb.bill_number, pb.vendor_invoice_no
       FROM payments pay JOIN parties p ON p.id = pay.party_id
       LEFT JOIN ledger_accounts la ON la.id = pay.account_id AND la.company_id = pay.company_id
       LEFT JOIN sales_invoices si ON si.id = pay.sales_invoice_id
       LEFT JOIN purchase_bills pb ON pb.id = pay.purchase_bill_id
       WHERE pay.company_id = ?${dateFilter('pay.payment_date')}${S('pay.branch_id')} ORDER BY pay.payment_date, pay.id`;
    const expSql = `SELECT e.*, la.name AS account_name FROM expenses e
       LEFT JOIN ledger_accounts la ON la.id = e.account_id AND la.company_id = e.company_id
       WHERE e.company_id = ?${dateFilter('e.expense_date')}${S('e.branch_id')} ORDER BY e.expense_date, e.id`;
    const wantSales = ['all', 'sales'].includes(type);
    const wantPurchases = ['all', 'purchases'].includes(type);
    const wantMoney = ['all', 'payments'].includes(type);

    const [sales, purchases, purchaseReturns, payments, expenses, parties, accounts] = await Promise.all([
      wantSales ? query(salesSql, salesParams) : [],
      wantPurchases ? query(purSql, purParams) : [],
      wantPurchases ? query(retSql, retParams) : [],
      wantMoney ? query(paySql, [cid]) : [],
      wantMoney ? query(expSql, [cid]) : [],
      query(`SELECT name, gstin, state_name, billing_address FROM parties WHERE company_id = ?`, [cid]),
      query(`SELECT name, kind, account_no FROM ledger_accounts WHERE company_id = ? AND active = 1`, [cid]).catch(() => []),
    ]);

    const part = ['masters', 'vouchers'].includes(req.query.part) ? req.query.part : 'all';
    const xml = buildTallyPrimeXml({ company: sc.single ? await companyForBranch(req.company, sc.single) : req.company, sales, purchases, purchaseReturns, payments, expenses, parties, accounts, part });
    res.setHeader('Content-Type', 'application/xml; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="techx-tally-${part === 'all' ? type : part}${scopeFileTag(sc)}${from ? `-${from}` : ''}${to ? `-to-${to}` : ''}.xml"`);
    res.send(xml);
  } catch (err) {
    next(err);
  }
});

router.get('/export/einvoice', async (req, res, next) => {
  try {
    const cid = req.company.id;
    const from = String(req.query.from || '').slice(0, 10);
    const to = String(req.query.to || '').slice(0, 10);
    const sc = await reportScope(req);
    const reg = singleRegistration(sc);
    if (reg.error) return res.status(400).json({ error: reg.error.replace('download its return', 'export its e-invoices') });
    const params = [cid];
    let sql = `SELECT si.*, p.name AS party_name, p.gstin AS party_gstin, p.billing_address AS party_address, p.state_name AS place_of_supply_name
       FROM sales_invoices si
       JOIN parties p ON p.id = si.party_id
       WHERE si.company_id = ? AND si.status = 'FINALIZED'
         AND si.doc_type IN ('TAX_INVOICE', 'EXPORT', 'CREDIT_NOTE', 'DEBIT_NOTE')${scopeSql(sc, 'si.branch_id')}`;
    if (from) { sql += ` AND si.invoice_date >= ?`; params.push(from); }
    if (to) { sql += ` AND si.invoice_date <= ?`; params.push(to); }
    sql += ` ORDER BY si.invoice_date ASC, si.id ASC`;

    const invoices = await query(sql, params);
    const entries = await Promise.all(
      invoices.map(async (inv) => ({
        invoice: inv,
        items: await query(`SELECT * FROM sales_invoice_items WHERE invoice_id = ? ORDER BY sort_order ASC, id ASC`, [inv.id]),
      }))
    );

    // The seller is the registration being exported: a branch with its own GSTIN shows its own details.
    let seller = req.company;
    if (sc.single) seller = await companyForBranch(req.company, sc.single);
    else if (reg.gstin && reg.gstin !== String(req.company.gstin || '').toUpperCase()) seller = { ...req.company, gstin: reg.gstin, state_code: reg.state_code || req.company.state_code };
    const payload = buildBulkEinvoiceIrnJson({ company: seller, entries });
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="techx-einvoice-irn${scopeFileTag(sc)}.json"`);
    res.send(JSON.stringify(payload, null, 2));
  } catch (err) {
    next(err);
  }
});

const ZIP_ALLOWED_DOC_TYPES = new Set([
  'TAX_INVOICE', 'RETAIL_INVOICE', 'BILL_OF_SUPPLY', 'EXPORT',
  'SALES_RECEIPT', 'CREDIT_NOTE', 'DEBIT_NOTE',
  'QUOTATION', 'PROFORMA', 'SALES_ORDER', 'DELIVERY_CHALLAN',
]);

router.get('/export/invoices-zip', async (req, res, next) => {
  try {
    const cid = req.company.id;
    const from = String(req.query.from || '').slice(0, 10);
    const to = String(req.query.to || '').slice(0, 10);
    const rawDocType = String(req.query.docType || '').toUpperCase().trim();
    const limit = Math.min(200, Math.max(1, Number(req.query.limit || 100)));
    const sc = await reportScope(req);

    const params = [cid];
    let docFilter = `si.doc_type IN (${SALES_DOC_SQL})`;
    if (rawDocType && rawDocType !== 'ALL' && rawDocType !== 'SALES') {
      if (!ZIP_ALLOWED_DOC_TYPES.has(rawDocType)) {
        return res.status(400).json({ error: `Unsupported document type: ${rawDocType}` });
      }
      docFilter = `si.doc_type = ?`;
      params.push(rawDocType);
    }

    let sql = `SELECT si.id, si.invoice_number, si.invoice_date, p.name AS party_name
       FROM sales_invoices si
       JOIN parties p ON p.id = si.party_id
       WHERE si.company_id = ? AND si.status = 'FINALIZED' AND ${docFilter}${scopeSql(sc, 'si.branch_id')}`;
    if (from) { sql += ` AND si.invoice_date >= ?`; params.push(from); }
    if (to) { sql += ` AND si.invoice_date <= ?`; params.push(to); }
    sql += ` ORDER BY si.invoice_date ASC, si.id ASC LIMIT ${limit}`;

    const rows = await query(sql, params);
    if (!rows.length) {
      return res.status(404).json({ error: 'No finalized invoices found for the selected filter.' });
    }

    const entries = [];
    for (const r of rows) {
      const rendered = await loadRenderableInvoice({ id: r.id, companyId: cid });
      if (!rendered) continue;
      const pdf = await renderInvoicePdf(rendered);
      const safeNum = String(r.invoice_number || `INV-${r.id}`).replace(/[^A-Za-z0-9._-]+/g, '-');
      const safeParty = String(r.party_name || '').replace(/[^A-Za-z0-9._-]+/g, '-').replace(/^-|-$/g, '').slice(0, 28);
      const fileName = safeParty ? `${safeNum}_${safeParty}.pdf` : `${safeNum}.pdf`;
      entries.push({
        name: fileName,
        data: pdf,
        mtime: r.invoice_date ? new Date(r.invoice_date) : new Date(),
      });
    }

    if (!entries.length) {
      return res.status(404).json({ error: 'No renderable invoices found.' });
    }

    const zipBuf = buildZipBuffer(entries);
    const suffix = [from || 'all', to || ''].filter(Boolean).join('_to_');
    res.setHeader('Content-Type', 'application/zip');
    res.setHeader('Content-Disposition', `attachment; filename="techx-invoices${scopeFileTag(sc)}-${suffix}.zip"`);
    res.send(zipBuf);
  } catch (err) {
    next(err);
  }
});

router.get('/export/csv', async (req, res, next) => {
  try {
    const type = req.query.type || 'sales';
    const cid = req.company.id;
    const sc = await reportScope(req);
    let csv = '';

    if (type === 'purchases') {
      const rows = await query(
        `SELECT pb.bill_number, pb.vendor_invoice_no, pb.bill_date, p.name AS vendor_name, p.gstin, pb.taxable_total, pb.cgst_total, pb.sgst_total, pb.igst_total, pb.grand_total, pb.payment_status
         FROM purchase_bills pb JOIN parties p ON p.id = pb.vendor_id WHERE pb.company_id = ?${scopeSql(sc, 'pb.branch_id')} ORDER BY pb.bill_date DESC`,
        [cid]
      );
      csv = 'Bill Number,Vendor Invoice No,Date,Vendor Name,GSTIN,Taxable Value,CGST,SGST,IGST,Grand Total,TDS Section,TDS,TCS,Net Payable,Payment Status\n';
      for (const r of rows) {
        const q = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
        const net = Number(r.grand_total || 0) + Number(r.tcs_amount || 0) - Number(r.tds_amount || 0);
        csv += `${q(r.bill_number)},${q(r.vendor_invoice_no)},${q(String(r.bill_date).slice(0, 10))},${q(r.vendor_name)},${q(r.gstin || '')},${r.taxable_total},${r.cgst_total},${r.sgst_total},${r.igst_total},${r.grand_total},${q(r.tds_section || '')},${r.tds_amount || 0},${r.tcs_amount || 0},${net.toFixed(2)},${q(r.payment_status)}\n`;
      }
    } else {
      const rows = await query(
        `SELECT si.invoice_number, si.doc_type, si.invoice_date, p.name AS customer_name, p.gstin, si.place_of_supply_name, si.taxable_total, si.cgst_total, si.sgst_total, si.igst_total, si.grand_total, si.tds_section, si.tds_amount, si.tcs_amount, si.status, si.payment_status
         FROM sales_invoices si JOIN parties p ON p.id = si.party_id WHERE si.company_id = ?${scopeSql(sc, 'si.branch_id')} ORDER BY si.invoice_date DESC`,
        [cid]
      );
      csv = 'Invoice Number,Type,Date,Customer Name,GSTIN,Place of Supply,Taxable Value,CGST,SGST,IGST,Grand Total,TDS Section,TDS,TCS,Net Receivable,Status,Payment Status\n';
      for (const r of rows) {
        const q = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
        const net = Number(r.grand_total || 0) + Number(r.tcs_amount || 0) - Number(r.tds_amount || 0);
        csv += `${q(r.invoice_number)},${q(r.doc_type)},${q(String(r.invoice_date).slice(0, 10))},${q(r.customer_name)},${q(r.gstin || '')},${q(r.place_of_supply_name)},${r.taxable_total},${r.cgst_total},${r.sgst_total},${r.igst_total},${r.grand_total},${q(r.tds_section || '')},${r.tds_amount || 0},${r.tcs_amount || 0},${net.toFixed(2)},${q(r.status)},${q(r.payment_status)}\n`;
      }
    }

    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="techx-${type}-register${scopeFileTag(sc)}.csv"`);
    res.send(csv);
  } catch (err) {
    next(err);
  }
});

router.post('/gstr2b/reconcile', uploadGstr2b.single('file'), async (req, res, next) => {
  try {
    const fromDate = req.body?.fromDate || null;
    const toDate = req.body?.toDate || null;

    let gstr2bRows = [];
    if (req.file) {
      gstr2bRows = await parseGstr2bInput({
        buffer: req.file.buffer,
        fileName: req.file.originalname,
      });
    } else if (req.body?.csvText) {
      gstr2bRows = await parseGstr2bInput({ csvText: String(req.body.csvText) });
    } else if (req.body?.jsonPayload || req.body?.rows) {
      const payload = req.body.jsonPayload || req.body.rows;
      const parsed = typeof payload === 'string' ? JSON.parse(payload) : payload;
      gstr2bRows = await parseGstr2bInput({ jsonPayload: parsed });
    } else {
      return res.status(400).json({ error: 'Upload a GSTR-2B file (.json, .csv, or .xlsx) or provide JSON data.' });
    }

    // GSTR-2B is issued per GSTIN: match it against the bills of the branches filing under it.
    const sc = await reportScope(Object.assign(Object.create(req), { query: { ...req.query, ...(req.body?.gstin ? { gstin: req.body.gstin } : {}), ...(req.body?.branchId ? { branchId: req.body.branchId } : {}) } }));
    let sql = `
      SELECT pb.*, p.name AS vendor_name, p.gstin AS vendor_gstin
      FROM purchase_bills pb
      JOIN parties p ON p.id = pb.vendor_id
      WHERE pb.company_id = ? AND pb.status = 'APPROVED'${scopeSql(sc, 'pb.branch_id')}
    `;
    const params = [req.company.id];
    if (fromDate) {
      sql += ` AND pb.bill_date >= ?`;
      params.push(fromDate);
    }
    if (toDate) {
      sql += ` AND pb.bill_date <= ?`;
      params.push(toDate);
    }
    sql += ` ORDER BY pb.bill_date DESC, pb.id DESC`;

    const purchaseBills = await query(sql, params);
    let rsql = `SELECT pr.*, p.name AS vendor_name, p.gstin AS vendor_gstin FROM purchase_returns pr JOIN parties p ON p.id = pr.vendor_id
                WHERE pr.company_id = ? AND pr.status = 'APPROVED'${scopeSql(sc, RETURN_BRANCH('pr'))}`;
    const rparams = [req.company.id];
    if (fromDate) { rsql += ' AND pr.return_date >= ?'; rparams.push(fromDate); }
    if (toDate) { rsql += ' AND pr.return_date <= ?'; rparams.push(toDate); }
    const purchaseReturns = await query(rsql, rparams);
    const result = reconcileGstr2bWithPurchases(gstr2bRows, purchaseBills, { periodTo: toDate, purchaseReturns });
    res.json(result);
  } catch (err) {
    next(err);
  }
});

/** One-click fixes suggested by the 2B reconciliation: correct a bill's supplier invoice number or a supplier's GSTIN. */
router.post('/gstr2b/apply-fix', requirePermission('purchases.write'), async (req, res, next) => {
  try {
    const { type, billId, partyId } = req.body || {};
    const value = String(req.body?.value || '').trim();
    const cid = req.company.id;
    if (type === 'SET_INVOICE_NO') {
      if (!value || value.length > 50) return res.status(400).json({ error: 'Invoice number must be 1–50 characters.' });
      const [bill] = await query(`SELECT id, vendor_id, vendor_invoice_no, bill_number FROM purchase_bills WHERE id = ? AND company_id = ?`, [billId, cid]);
      if (!bill) return res.status(404).json({ error: 'Purchase bill not found.' });
      const dup = await query(
        `SELECT bill_number FROM purchase_bills WHERE company_id = ? AND vendor_id = ? AND id <> ? AND UPPER(vendor_invoice_no) = UPPER(?) LIMIT 1`,
        [cid, bill.vendor_id, bill.id, value]
      );
      if (dup.length) return res.status(409).json({ error: `Bill ${dup[0].bill_number} already uses supplier invoice ${value}.` });
      await query(`UPDATE purchase_bills SET vendor_invoice_no = ? WHERE id = ? AND company_id = ?`, [value, bill.id, cid]);
      await logAudit({ companyId: cid, userId: req.user.id, actorName: req.user.full_name, entityType: 'PURCHASE_BILL', entityId: bill.id, action: 'GSTR2B_FIX_INVOICE_NO', details: { from: bill.vendor_invoice_no, to: value } });
      return res.json({ ok: true, message: `${bill.bill_number}: supplier invoice no. changed to ${value}.` });
    }
    if (type === 'SET_VENDOR_GSTIN') {
      const g = value.toUpperCase();
      const v = validateGstin(g);
      if (!v.valid || !verifyGstinChecksum(g)) return res.status(400).json({ error: `${g} is not a valid GSTIN.` });
      const [party] = await query(`SELECT id, name, gstin FROM parties WHERE id = ? AND company_id = ?`, [partyId, cid]);
      if (!party) return res.status(404).json({ error: 'Supplier not found.' });
      await query(`UPDATE parties SET gstin = ?, state_code = ?, state_name = ? WHERE id = ? AND company_id = ?`, [g, v.stateCode, getStateName(v.stateCode), party.id, cid]);
      await logAudit({ companyId: cid, userId: req.user.id, actorName: req.user.full_name, entityType: 'PARTY', entityId: party.id, action: 'GSTR2B_FIX_GSTIN', details: { from: party.gstin, to: g } });
      return res.json({ ok: true, message: `${party.name}: GSTIN updated to ${g}.` });
    }
    return res.status(400).json({ error: 'Unknown fix.' });
  } catch (err) {
    next(err);
  }
});

export default router;

import { Router } from 'express';
import multer from 'multer';
import { SALES_DOC_SQL, NON_GST_RETURN_SQL } from '../services/docTypes.js';
import { query } from '../db/pool.js';
import { requireAuth, requireCompany, requirePermission } from '../middleware/auth.js';

import { REPORT_CATALOG, reportsToCsv, runBusinessReport } from '../services/businessReports.js';
import { parseGstr2bInput, reconcileGstr2bWithPurchases } from '../services/gstr2bService.js';
import { sendReportEmail } from '../services/mailService.js';
import { buildTallyPrimeXml } from '../services/tallyXmlService.js';
import { buildBulkEinvoiceIrnJson } from '../services/einvoiceService.js';
import { renderInvoicePdf } from '../services/pdfService.js';
import { loadRenderableInvoice } from '../services/salesDocumentService.js';
import { buildZipBuffer } from '../services/zipArchive.js';

const uploadGstr2b = multer({ storage: multer.memoryStorage(), limits: { fileSize: 10 * 1024 * 1024 } });

const router = Router();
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

    const [salesKpi] = await query(
      `SELECT
         COALESCE(SUM(CASE WHEN doc_type IN (${SALES_DOC_SQL}) AND status = 'FINALIZED' THEN grand_total ELSE 0 END), 0) AS total_sales,
         COALESCE(SUM(CASE WHEN doc_type IN (${SALES_DOC_SQL}) AND status = 'FINALIZED' THEN balance_due ELSE 0 END), 0) AS total_receivables,
         COALESCE(SUM(CASE WHEN doc_type IN (${SALES_DOC_SQL}) AND status = 'FINALIZED' AND payment_status = 'OVERDUE' THEN balance_due ELSE 0 END), 0) AS overdue_receivables,
         COALESCE(SUM(CASE WHEN doc_type IN (${SALES_DOC_SQL}) AND status = 'FINALIZED' THEN cgst_total + sgst_total + igst_total ELSE 0 END), 0) AS output_gst,
         COUNT(CASE WHEN doc_type IN (${SALES_DOC_SQL}) AND status = 'FINALIZED' THEN 1 END) AS finalized_invoice_count,
         COUNT(CASE WHEN status = 'DRAFT' THEN 1 END) AS draft_count
       FROM sales_invoices WHERE company_id = ?`,
      [cid]
    );

    const [purchaseKpi] = await query(
      `SELECT
         COALESCE(SUM(CASE WHEN status = 'APPROVED' THEN grand_total ELSE 0 END), 0) AS total_purchases,
         COALESCE(SUM(CASE WHEN status = 'APPROVED' THEN balance_due ELSE 0 END), 0) AS total_payables,
         COALESCE(SUM(CASE WHEN status = 'APPROVED' THEN cgst_total + sgst_total + igst_total ELSE 0 END), 0) AS input_gst,
         COUNT(CASE WHEN status = 'APPROVED' THEN 1 END) AS approved_bills_count
       FROM purchase_bills WHERE company_id = ?`,
      [cid]
    );

    const [expenseKpi] = await query(
      `SELECT
         COALESCE(SUM(total_amount), 0) AS total_expenses,
         COALESCE(SUM(CASE WHEN itc_eligible = 1 THEN cgst_amount + sgst_amount + igst_amount ELSE 0 END), 0) AS expense_itc
       FROM expenses WHERE company_id = ?`,
      [cid]
    );

    const recentInvoices = await query(
      `SELECT si.id, si.invoice_number, si.doc_type, si.invoice_date, si.due_date, si.grand_total, si.balance_due, si.status, si.payment_status, p.name AS party_name, p.gstin AS party_gstin
       FROM sales_invoices si JOIN parties p ON p.id = si.party_id
       WHERE si.company_id = ?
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

    const outputGst = Number(salesKpi.output_gst || 0);
    const totalItc = Number(purchaseKpi.input_gst || 0) + Number(expenseKpi.expense_itc || 0);

    res.json({
      kpis: {
        totalSales: Number(salesKpi.total_sales || 0),
        totalReceivables: Number(salesKpi.total_receivables || 0),
        overdueReceivables: Number(salesKpi.overdue_receivables || 0),
        totalPurchases: Number(purchaseKpi.total_purchases || 0),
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
      pendingScans,
      lowStockItems,
    });
  } catch (err) {
    next(err);
  }
});

router.get('/gstr1', async (req, res, next) => {
  try {
    const cid = req.company.id;
    const rows = await query(
      `SELECT si.*, p.name AS party_name, p.gstin AS party_gstin
       FROM sales_invoices si JOIN parties p ON p.id = si.party_id
       WHERE si.company_id = ? AND si.status = 'FINALIZED' AND si.doc_type NOT IN (${NON_GST_RETURN_SQL})
       ORDER BY si.invoice_date DESC`,
      [cid]
    );

    const isRegular = (r) => r.doc_type === 'TAX_INVOICE' || r.doc_type === 'SALES_RECEIPT';
    const b2b = rows.filter((r) => isRegular(r) && r.party_gstin);
    const b2c = rows.filter((r) => r.doc_type === 'B2C_RETAIL' || (isRegular(r) && !r.party_gstin));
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
       GROUP BY COALESCE(NULLIF(TRIM(sii.hsn_sac), ''), 'UNSPECIFIED'), sii.unit, sii.gst_rate
       ORDER BY taxable_value DESC`,
      [cid]
    );

    const purchaseRegister = await query(
      `SELECT pb.*, p.name AS vendor_name, p.gstin AS vendor_gstin
       FROM purchase_bills pb JOIN parties p ON p.id = pb.vendor_id
       WHERE pb.company_id = ? AND pb.status = 'APPROVED'
       ORDER BY pb.bill_date DESC`,
      [cid]
    );

    const [expenseItc] = await query(
      `SELECT COALESCE(SUM(cgst_amount), 0) AS cgst, COALESCE(SUM(sgst_amount), 0) AS sgst, COALESCE(SUM(igst_amount), 0) AS igst
       FROM expenses WHERE company_id = ? AND itc_eligible = 1`,
      [cid]
    );

    const itcCgst = purchaseRegister.reduce((a, p) => a + Number(p.cgst_total || 0), 0) + Number(expenseItc.cgst || 0);
    const itcSgst = purchaseRegister.reduce((a, p) => a + Number(p.sgst_total || 0), 0) + Number(expenseItc.sgst || 0);
    const itcIgst = purchaseRegister.reduce((a, p) => a + Number(p.igst_total || 0), 0) + Number(expenseItc.igst || 0);

    const gstr3b = {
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
        cgst: Math.max(0, summary.cgst - itcCgst),
        sgst: Math.max(0, summary.sgst - itcSgst),
        igst: Math.max(0, summary.igst - itcIgst),
        totalPayable: Math.max(0, summary.cgst + summary.sgst + summary.igst - (itcCgst + itcSgst + itcIgst)),
      },
    };

    res.json({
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

router.get('/gstr1/json', async (req, res, next) => {
  try {
    const cid = req.company.id;
    const invoices = await query(
      `SELECT si.*, p.gstin AS party_gstin, p.name AS party_name
       FROM sales_invoices si JOIN parties p ON p.id = si.party_id
       WHERE si.company_id = ? AND si.status = 'FINALIZED' AND si.doc_type NOT IN (${NON_GST_RETURN_SQL})
       ORDER BY si.invoice_date ASC`,
      [cid]
    );
    const allItems = await query(
      `SELECT sii.*, si.invoice_number
       FROM sales_invoice_items sii
       JOIN sales_invoices si ON si.id = sii.invoice_id
       WHERE si.company_id = ? AND si.status = 'FINALIZED' AND si.doc_type NOT IN (${NON_GST_RETURN_SQL})`,
      [cid]
    );
    const itemsByInv = new Map();
    for (const it of allItems) {
      if (!itemsByInv.has(it.invoice_id)) itemsByInv.set(it.invoice_id, []);
      itemsByInv.get(it.invoice_id).push(it);
    }

    const b2bMap = new Map();
    const b2csMap = new Map();
    const expList = [];
    const nilMap = new Map();
    const cdnrMap = new Map();
    const hsnMap = new Map();

    for (const inv of invoices) {
      const invItems = itemsByInv.get(inv.id) || [];
      const itemPayload = invItems.map((it, i) => ({
        num: i + 1,
        itm_det: {
          txval: Number(it.taxable_amount || 0),
          rt: Number(it.gst_rate || 0),
          camt: Number(it.cgst_amount || 0),
          samt: Number(it.sgst_amount || 0),
          iamt: Number(it.igst_amount || 0),
          csamt: 0,
        },
      }));

      for (const it of invItems) {
        const key = `${it.hsn_sac || '9983'}::${it.unit || 'NOS'}::${Number(it.gst_rate || 0)}`;
        const prev = hsnMap.get(key) || {
          hsn_sc: it.hsn_sac || '9983',
          uqc: String(it.unit || 'NOS').toUpperCase().slice(0, 3),
          rt: Number(it.gst_rate || 0),
          qty: 0,
          txval: 0,
          iamt: 0,
          camt: 0,
          samt: 0,
          val: 0,
        };
        const sign = inv.doc_type === 'CREDIT_NOTE' ? -1 : 1;
        prev.qty += sign * Number(it.qty || 0);
        prev.txval += sign * Number(it.taxable_amount || 0);
        prev.iamt += sign * Number(it.igst_amount || 0);
        prev.camt += sign * Number(it.cgst_amount || 0);
        prev.samt += sign * Number(it.sgst_amount || 0);
        prev.val += sign * Number(it.line_total || 0);
        hsnMap.set(key, prev);
      }

      if (inv.doc_type === 'BILL_OF_SUPPLY') {
        const intra = inv.supply_type !== 'INTER_STATE';
        const sply = `${intra ? 'INTRA' : 'INTR'}${inv.party_gstin ? 'B2B' : 'B2C'}`;
        const prev = nilMap.get(sply) || { sply_ty: sply, expt_amt: 0, nil_amt: 0, ngsup_amt: 0 };
        prev.expt_amt += Number(inv.grand_total || 0);
        nilMap.set(sply, prev);
      } else if (inv.doc_type === 'EXPORT') {
        expList.push({
          exp_typ: 'WOPAY',
          inv: [{ inum: inv.invoice_number, idt: fmtGstDate(inv.invoice_date), val: Number(inv.grand_total || 0), itms: itemPayload }],
        });
      } else if ((inv.doc_type === 'CREDIT_NOTE' || inv.doc_type === 'DEBIT_NOTE') && inv.party_gstin) {
        const ctin = inv.party_gstin;
        if (!cdnrMap.has(ctin)) cdnrMap.set(ctin, []);
        cdnrMap.get(ctin).push({
          ntty: inv.doc_type === 'CREDIT_NOTE' ? 'C' : 'D',
          nt_num: inv.invoice_number,
          nt_dt: fmtGstDate(inv.invoice_date),
          val: Number(inv.grand_total || 0),
          pos: String(inv.place_of_supply_code || '27').padStart(2, '0'),
          itms: itemPayload,
        });
      } else if (inv.party_gstin) {
        const ctin = inv.party_gstin;
        if (!b2bMap.has(ctin)) b2bMap.set(ctin, []);
        b2bMap.get(ctin).push({
          inum: inv.invoice_number,
          idt: fmtGstDate(inv.invoice_date),
          val: Number(inv.grand_total || 0),
          pos: String(inv.place_of_supply_code || '27').padStart(2, '0'),
          rchrg: 'N',
          inv_typ: 'R',
          itms: itemPayload,
        });
      } else {
        for (const it of invItems) {
          const pos = String(inv.place_of_supply_code || '27').padStart(2, '0');
          const rt = Number(it.gst_rate || 0);
          const k = `${pos}::${rt}::${inv.supply_type}`;
          const prev = b2csMap.get(k) || {
            sply_ty: inv.supply_type === 'INTER_STATE' ? 'INTER' : 'INTRA',
            pos,
            typ: 'OE',
            rt,
            txval: 0,
            iamt: 0,
            camt: 0,
            samt: 0,
            csamt: 0,
          };
          prev.txval += Number(it.taxable_amount || 0);
          prev.iamt += Number(it.igst_amount || 0);
          prev.camt += Number(it.cgst_amount || 0);
          prev.samt += Number(it.sgst_amount || 0);
          b2csMap.set(k, prev);
        }
      }
    }

    const now = new Date();
    const fp = `${String(now.getMonth() + 1).padStart(2, '0')}${now.getFullYear()}`;
    const payload = {
      gstin: req.company.gstin || '',
      fp,
      version: 'GST3.0.4',
      b2b: Array.from(b2bMap.entries()).map(([ctin, inv]) => ({ ctin, inv })),
      b2cs: Array.from(b2csMap.values()),
      exp: expList,
      cdnr: Array.from(cdnrMap.entries()).map(([ctin, nt]) => ({ ctin, nt })),
      ...(nilMap.size ? { nil: { inv: Array.from(nilMap.values()).map((n) => ({ ...n, expt_amt: Math.round(n.expt_amt * 100) / 100 })) } } : {}),
      hsn: {
        data: Array.from(hsnMap.values()).map((h, i) => ({ num: i + 1, ...h })),
      },
    };

    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="techx-gstr1-export.json"');
    res.send(JSON.stringify(payload, null, 2));
  } catch (err) {
    next(err);
  }
});

// ---------------- Business reports (Moon-style catalog) ----------------
router.get('/business/catalog', (_req, res) => {
  res.json({ catalog: REPORT_CATALOG });
});

router.get('/business/:key', async (req, res, next) => {
  try {
    const report = await runBusinessReport(req.params.key, req.company.id, req.query.from, req.query.to);
    if (!report) return res.status(404).json({ error: 'Unknown report.' });
    if (req.query.format === 'csv') {
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader('Content-Disposition', `attachment; filename="${req.params.key}-${report.from}-to-${report.to}.csv"`);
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
    const report = await runBusinessReport(req.params.key, req.company.id, req.body.from, req.body.to_date || req.body.toDate);
    if (!report) return res.status(404).json({ error: 'Unknown report.' });
    const sent = await sendReportEmail({
      to,
      company: req.company,
      title: report.title,
      periodLabel: `${report.from} to ${report.to}`,
      columns: report.columns,
      rows: report.rows,
      totals: report.totals,
    });
    res.json({ success: true, sentTo: to, messageId: sent.messageId });
  } catch (err) {
    next(err);
  }
});

router.get('/export/tally-xml', async (req, res, next) => {
  try {
    const cid = req.company.id;
    const type = String(req.query.type || 'all').toLowerCase();
    const from = String(req.query.from || '').slice(0, 10);
    const to = String(req.query.to || '').slice(0, 10);

    const salesParams = [cid];
    let salesSql = `SELECT si.*, p.name AS party_name, p.gstin AS party_gstin, p.state_name AS place_of_supply_name
       FROM sales_invoices si JOIN parties p ON p.id = si.party_id
       WHERE si.company_id = ? AND si.status = 'FINALIZED' AND si.doc_type NOT IN (${NON_GST_RETURN_SQL})`;
    if (from) { salesSql += ` AND si.invoice_date >= ?`; salesParams.push(from); }
    if (to) { salesSql += ` AND si.invoice_date <= ?`; salesParams.push(to); }
    salesSql += ` ORDER BY si.invoice_date ASC, si.id ASC`;

    const purParams = [cid];
    let purSql = `SELECT pb.*, p.name AS vendor_name, p.gstin AS vendor_gstin
       FROM purchase_bills pb JOIN parties p ON p.id = pb.vendor_id
       WHERE pb.company_id = ? AND pb.status = 'APPROVED'`;
    if (from) { purSql += ` AND pb.bill_date >= ?`; purParams.push(from); }
    if (to) { purSql += ` AND pb.bill_date <= ?`; purParams.push(to); }
    purSql += ` ORDER BY pb.bill_date ASC, pb.id ASC`;

    const [sales, purchases] = await Promise.all([
      type === 'purchases' ? Promise.resolve([]) : query(salesSql, salesParams),
      type === 'sales' ? Promise.resolve([]) : query(purSql, purParams),
    ]);

    const xml = buildTallyPrimeXml({ company: req.company, sales, purchases });
    res.setHeader('Content-Type', 'application/xml; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="techx-tally-prime-${type}.xml"`);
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
    const params = [cid];
    let sql = `SELECT si.*, p.name AS party_name, p.gstin AS party_gstin, p.billing_address AS party_address, p.state_name AS place_of_supply_name
       FROM sales_invoices si
       JOIN parties p ON p.id = si.party_id
       WHERE si.company_id = ? AND si.status = 'FINALIZED'
         AND si.doc_type IN ('TAX_INVOICE', 'EXPORT', 'CREDIT_NOTE', 'DEBIT_NOTE')`;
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

    const payload = buildBulkEinvoiceIrnJson({ company: req.company, entries });
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="techx-einvoice-irn.json"');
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
       WHERE si.company_id = ? AND si.status = 'FINALIZED' AND ${docFilter}`;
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
    res.setHeader('Content-Disposition', `attachment; filename="techx-invoices-${suffix}.zip"`);
    res.send(zipBuf);
  } catch (err) {
    next(err);
  }
});

router.get('/export/csv', async (req, res, next) => {
  try {
    const type = req.query.type || 'sales';
    const cid = req.company.id;
    let csv = '';

    if (type === 'purchases') {
      const rows = await query(
        `SELECT pb.bill_number, pb.vendor_invoice_no, pb.bill_date, p.name AS vendor_name, p.gstin, pb.taxable_total, pb.cgst_total, pb.sgst_total, pb.igst_total, pb.grand_total, pb.payment_status
         FROM purchase_bills pb JOIN parties p ON p.id = pb.vendor_id WHERE pb.company_id = ? ORDER BY pb.bill_date DESC`,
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
         FROM sales_invoices si JOIN parties p ON p.id = si.party_id WHERE si.company_id = ? ORDER BY si.invoice_date DESC`,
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
    res.setHeader('Content-Disposition', `attachment; filename="techx-${type}-register.csv"`);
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

    let sql = `
      SELECT pb.*, p.name AS vendor_name, p.gstin AS vendor_gstin
      FROM purchase_bills pb
      JOIN parties p ON p.id = pb.vendor_id
      WHERE pb.company_id = ? AND pb.status = 'APPROVED'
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
    const result = reconcileGstr2bWithPurchases(gstr2bRows, purchaseBills);
    res.json(result);
  } catch (err) {
    next(err);
  }
});

export default router;

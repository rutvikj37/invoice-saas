import { query } from '../db/pool.js';
import { round2 } from './gstEngine.js';
import { DOC_TITLES, SALES_DOC_SQL } from './docTypes.js';
import { RECEIVABLE_DOC_SQL } from './settlementService.js';
import { RETURN_BRANCH, scopeSql } from './branchService.js';
import { accountBalances, accountStatement, balanceSheet, tradingProfit } from './accountsService.js';

/**
 * Business report catalog (Moon-Invoice-style). Every report returns
 * { title, columns: [{ key, label, type }], rows, totals? } for a date range.
 * Column types: text | date | money | number | percent.
 */
export const REPORT_CATALOG = [
  { group: 'Business Overview', reports: [
    { key: 'summary', title: 'Summary Report' },
    { key: 'quarters', title: 'Quarters Report' },
    { key: 'profit-by-product', title: 'Profit by Product Report' },
    { key: 'profit-loss', title: 'Trading and Profit & Loss' },
  ] },
  { group: 'Accounts', reports: [
    { key: 'balance-sheet', title: 'Balance Sheet' },
    { key: 'cash-bank', title: 'Cash & Bank Book' },
  ] },
  { group: 'Sales', reports: [
    { key: 'invoice-aging', title: 'Invoice Aging Report' },
    { key: 'sales', title: 'Sales Report' },
    { key: 'estimate', title: 'Estimate Report' },
    { key: 'payment', title: 'Payment Report' },
    { key: 'sales-by-customer', title: 'Sales by Customer Report' },
    { key: 'sales-by-user', title: 'Sales by User Report' },
    { key: 'sales-by-product', title: 'Sales Report by Product' },
    { key: 'sales-by-service', title: 'Sales Report by Service' },
    { key: 'sales-by-category', title: 'Sales by Category Report' },
  ] },
  { group: 'Purchases & Expenses', reports: [
    { key: 'bill', title: 'Bill Report' },
    { key: 'purchase-order', title: 'Purchase Order Report' },
    { key: 'po-by-vendor', title: 'Purchase Order by Vendor' },
    { key: 'purchase-by-product', title: 'Purchase by Product Report' },
    { key: 'purchase-by-service', title: 'Purchase by Service Report' },
    { key: 'payment-made', title: 'Payment Made Report' },
    { key: 'expense', title: 'Expense Report' },
  ] },
  { group: 'Items', reports: [{ key: 'stock', title: 'Stock Report' }] },
  { group: 'Taxes', reports: [{ key: 'tax', title: 'Tax Report' }] },
];

const TITLES = Object.fromEntries(REPORT_CATALOG.flatMap((g) => g.reports.map((r) => [r.key, r.title])));

const col = (key, label, type = 'text') => ({ key, label, type });

function sumBy(rows, keys) {
  const totals = {};
  for (const k of keys) totals[k] = round2(rows.reduce((s, r) => s + Number(r[k] || 0), 0));
  return totals;
}

function ymd(v) {
  if (!v) return '';
  return v instanceof Date ? v.toISOString().slice(0, 10) : String(v).slice(0, 10);
}

/** Indian financial-year quarter label for a YYYY-MM-DD date. */
function fyQuarter(dateStr) {
  const [y, m] = dateStr.split('-').map(Number);
  const fyStart = m >= 4 ? y : y - 1;
  const q = m >= 4 ? Math.floor((m - 4) / 3) + 1 : 4;
  return { key: `${fyStart}-Q${q}`, label: `Q${q} FY ${fyStart}-${String((fyStart + 1) % 100).padStart(2, '0')}` };
}

async function salesTotals(cid, from, to, sc) {
  const [s] = await query(
    `SELECT COALESCE(SUM(taxable_total),0) AS taxable, COALESCE(SUM(cgst_total+sgst_total+igst_total),0) AS tax,
            COALESCE(SUM(grand_total),0) AS total, COALESCE(SUM(balance_due),0) AS balance, COUNT(*) AS cnt
     FROM sales_invoices WHERE company_id = ? AND status = 'FINALIZED' AND doc_type IN (${SALES_DOC_SQL}) AND invoice_date BETWEEN ? AND ?${scopeSql(sc, 'branch_id')}`,
    [cid, from, to]
  );
  const [cn] = await query(
    `SELECT COALESCE(SUM(taxable_total),0) AS taxable, COALESCE(SUM(cgst_total+sgst_total+igst_total),0) AS tax
     FROM sales_invoices WHERE company_id = ? AND status = 'FINALIZED' AND doc_type = 'CREDIT_NOTE' AND invoice_date BETWEEN ? AND ?${scopeSql(sc, 'branch_id')}`,
    [cid, from, to]
  );
  const [dn] = await query(
    `SELECT COALESCE(SUM(taxable_total),0) AS taxable, COALESCE(SUM(cgst_total+sgst_total+igst_total),0) AS tax
     FROM sales_invoices WHERE company_id = ? AND status = 'FINALIZED' AND doc_type = 'DEBIT_NOTE' AND invoice_date BETWEEN ? AND ?${scopeSql(sc, 'branch_id')}`,
    [cid, from, to]
  );
  return { s, cn, dn };
}

async function purchaseTotals(cid, from, to, sc) {
  const [b] = await query(
    `SELECT COALESCE(SUM(taxable_total),0) AS taxable, COALESCE(SUM(cgst_total+sgst_total+igst_total),0) AS tax,
            COALESCE(SUM(grand_total),0) AS total, COALESCE(SUM(balance_due),0) AS balance
     FROM purchase_bills WHERE company_id = ? AND status = 'APPROVED' AND bill_date BETWEEN ? AND ?${scopeSql(sc, 'branch_id')}`,
    [cid, from, to]
  );
  // Purchase returns reduce purchases and the input tax claimed on them.
  const [pr] = await query(
    `SELECT COALESCE(SUM(taxable_total),0) AS taxable, COALESCE(SUM(cgst_total+sgst_total+igst_total),0) AS tax, COALESCE(SUM(grand_total),0) AS total
     FROM purchase_returns WHERE company_id = ? AND status = 'APPROVED' AND return_date BETWEEN ? AND ?${scopeSql(sc, RETURN_BRANCH('purchase_returns'))}`,
    [cid, from, to]
  );
  b.gross_taxable = Number(b.taxable);
  b.returns_taxable = Number(pr.taxable);
  b.taxable = round2(Number(b.taxable) - Number(pr.taxable));
  b.tax = round2(Number(b.tax) - Number(pr.tax));
  b.total = round2(Number(b.total) - Number(pr.total));
  const [e] = await query(
    `SELECT COALESCE(SUM(taxable_amount),0) AS taxable, COALESCE(SUM(total_amount),0) AS total,
            COALESCE(SUM(CASE WHEN itc_eligible = 1 THEN cgst_amount+sgst_amount+igst_amount ELSE 0 END),0) AS itc
     FROM expenses WHERE company_id = ? AND expense_date BETWEEN ? AND ?${scopeSql(sc, 'branch_id')}`,
    [cid, from, to]
  );
  return { b, e };
}

const REPORTS = {
  async summary(cid, from, to, sc) {
    const { s, cn, dn } = await salesTotals(cid, from, to, sc);
    const { b, e } = await purchaseTotals(cid, from, to, sc);
    const [recv] = await query(`SELECT COALESCE(SUM(amount),0) AS amt FROM payments WHERE company_id = ? AND direction = 'INCOMING' AND payment_date BETWEEN ? AND ?${scopeSql(sc, 'branch_id')}`, [cid, from, to]);
    const [paid] = await query(`SELECT COALESCE(SUM(amount),0) AS amt FROM payments WHERE company_id = ? AND direction = 'OUTGOING' AND payment_date BETWEEN ? AND ?${scopeSql(sc, 'branch_id')}`, [cid, from, to]);
    const [ar] = await query(`SELECT COALESCE(SUM(balance_due),0) AS amt FROM sales_invoices WHERE company_id = ? AND status = 'FINALIZED' AND doc_type IN (${RECEIVABLE_DOC_SQL})${scopeSql(sc, 'branch_id')}`, [cid]);
    const [ap] = await query(`SELECT COALESCE(SUM(balance_due),0) AS amt FROM purchase_bills WHERE company_id = ? AND status = 'APPROVED'${scopeSql(sc, 'branch_id')}`, [cid]);
    const netSales = round2(Number(s.taxable) - Number(cn.taxable) + Number(dn.taxable));
    const gross = round2(netSales - Number(b.taxable));
    const net = round2(gross - Number(e.taxable));
    const rows = [
      { metric: 'Invoices issued', value: Number(s.cnt), type: 'number' },
      { metric: 'Sales (taxable value)', value: Number(s.taxable) },
      { metric: 'Less: credit notes', value: -Number(cn.taxable) },
      { metric: 'Add: debit notes', value: Number(dn.taxable) },
      { metric: 'Net sales', value: netSales },
      { metric: 'Purchases (taxable value)', value: b.gross_taxable },
      { metric: 'Less: purchase returns', value: -b.returns_taxable },
      { metric: 'Net purchases', value: Number(b.taxable) },
      { metric: 'Gross profit', value: gross },
      { metric: 'Operating expenses', value: Number(e.taxable) },
      { metric: 'Net profit', value: net },
      { metric: 'Payments received', value: Number(recv.amt) },
      { metric: 'Payments made', value: Number(paid.amt) },
      { metric: 'Output GST', value: round2(Number(s.tax) - Number(cn.tax) + Number(dn.tax)) },
      { metric: 'Input GST (bills + eligible expenses)', value: round2(Number(b.tax) + Number(e.itc)) },
      { metric: 'Outstanding receivables (all time)', value: Number(ar.amt) },
      { metric: 'Outstanding payables (all time)', value: Number(ap.amt) },
    ];
    return { columns: [col('metric', 'Metric'), col('value', 'Amount', 'money')], rows };
  },

  async quarters(cid, from, to, sc) {
    const sales = await query(`SELECT DATE_FORMAT(invoice_date, '%Y-%m-01') AS m, SUM(CASE WHEN doc_type = 'CREDIT_NOTE' THEN -taxable_total ELSE taxable_total END) AS amt FROM sales_invoices WHERE company_id = ? AND status = 'FINALIZED' AND doc_type IN (${SALES_DOC_SQL}, 'CREDIT_NOTE', 'DEBIT_NOTE') AND invoice_date BETWEEN ? AND ?${scopeSql(sc, 'branch_id')} GROUP BY m`, [cid, from, to]);
    const bills = await query(`SELECT DATE_FORMAT(bill_date, '%Y-%m-01') AS m, SUM(taxable_total) AS amt FROM purchase_bills WHERE company_id = ? AND status = 'APPROVED' AND bill_date BETWEEN ? AND ?${scopeSql(sc, 'branch_id')} GROUP BY m`, [cid, from, to]);
    const exps = await query(`SELECT DATE_FORMAT(expense_date, '%Y-%m-01') AS m, SUM(taxable_amount) AS amt FROM expenses WHERE company_id = ? AND expense_date BETWEEN ? AND ?${scopeSql(sc, 'branch_id')} GROUP BY m`, [cid, from, to]);
    const map = new Map();
    const add = (list, field) => list.forEach((r) => {
      const q = fyQuarter(r.m);
      const row = map.get(q.key) || { key: q.key, quarter: q.label, sales: 0, purchases: 0, expenses: 0 };
      row[field] = round2(row[field] + Number(r.amt || 0));
      map.set(q.key, row);
    });
    add(sales, 'sales');
    add(bills, 'purchases');
    add(exps, 'expenses');
    const rows = Array.from(map.values()).sort((a, b) => a.key.localeCompare(b.key)).map((r) => ({ ...r, profit: round2(r.sales - r.purchases - r.expenses) }));
    return {
      columns: [col('quarter', 'Quarter'), col('sales', 'Sales', 'money'), col('purchases', 'Purchases', 'money'), col('expenses', 'Expenses', 'money'), col('profit', 'Profit', 'money')],
      rows,
      totals: { quarter: 'Total', ...sumBy(rows, ['sales', 'purchases', 'expenses', 'profit']) },
    };
  },

  async 'profit-by-product'(cid, from, to, sc) {
    const rows = await query(
      `SELECT sii.item_name AS item, COALESCE(it.sku, '') AS sku, SUM(sii.qty) AS qty, SUM(sii.taxable_amount) AS sales,
              SUM(sii.qty * COALESCE(it.purchase_price, 0)) AS cost
       FROM sales_invoice_items sii
       JOIN sales_invoices si ON si.id = sii.invoice_id
       LEFT JOIN items it ON it.id = sii.item_id
       WHERE si.company_id = ? AND si.status = 'FINALIZED' AND si.doc_type IN (${SALES_DOC_SQL}) AND si.invoice_date BETWEEN ? AND ?${scopeSql(sc, 'si.branch_id')}
       GROUP BY sii.item_name, it.sku ORDER BY sales DESC`,
      [cid, from, to]
    );
    const out = rows.map((r) => {
      const profit = round2(Number(r.sales) - Number(r.cost));
      return { item: r.item, sku: r.sku, qty: Number(r.qty), sales: round2(r.sales), cost: round2(r.cost), profit, margin: Number(r.sales) ? round2((profit / Number(r.sales)) * 100) : 0 };
    });
    const totals = { item: 'Total', ...sumBy(out, ['qty', 'sales', 'cost', 'profit']) };
    totals.margin = totals.sales ? round2((totals.profit / totals.sales) * 100) : 0;
    return {
      columns: [col('item', 'Item'), col('sku', 'Code'), col('qty', 'Qty Sold', 'number'), col('sales', 'Sales', 'money'), col('cost', 'Cost (at purchase price)', 'money'), col('profit', 'Profit', 'money'), col('margin', 'Margin %', 'percent')],
      rows: out,
      totals,
    };
  },

  async 'profit-loss'(cid, from, to, sc) {
    const t = await tradingProfit(cid, from, to);
    const rows = [
      { particulars: 'TRADING ACCOUNT', amount: null, section: true },
      { particulars: 'Sales', amount: t.sales },
      { particulars: 'Add: debit notes', amount: t.debitNotes },
      { particulars: 'Less: sales returns / credit notes', amount: -t.creditNotes },
      { particulars: 'Net sales', amount: t.netSales, bold: true },
      { particulars: 'Opening stock', amount: t.openingStock },
      { particulars: 'Add: purchases', amount: t.purchases },
      { particulars: 'Less: purchase returns', amount: -t.purchaseReturns },
      { particulars: 'Less: closing stock', amount: -t.closingStock },
      { particulars: 'Cost of goods sold', amount: t.cogs, bold: true },
      { particulars: 'Gross profit', amount: t.grossProfit, bold: true },
      { particulars: 'PROFIT & LOSS ACCOUNT', amount: null, section: true },
      ...t.expenseLines.map((c) => ({ particulars: c.category, amount: c.amount })),
      { particulars: 'Total expenses', amount: t.expenses, bold: true },
      { particulars: t.netProfit >= 0 ? 'NET PROFIT' : 'NET LOSS', amount: t.netProfit, bold: true },
    ];
    return {
      columns: [col('particulars', 'Particulars'), col('amount', 'Amount', 'money')],
      rows,
      note: 'Figures exclude GST (shipping and round-off are included in sales / purchases). Stock is valued at each item’s purchase price; stock written off through adjustments shows up as a lower closing stock.',
    };
  },

  async 'balance-sheet'(cid, from, to, sc) {
    const bs = await balanceSheet(cid, to);
    const side = (title, groups, total) => [
      { particulars: title, amount: null, section: true },
      ...groups.filter((g) => g.lines.length).flatMap((g) => [
        { particulars: g.group, amount: round2(g.lines.reduce((t, l) => t + Number(l.amount || 0), 0)), bold: true },
        ...g.lines.map((l) => ({ particulars: `   ${l.name}`, amount: l.amount })),
      ]),
      { particulars: `Total ${title.toLowerCase()}`, amount: total, bold: true },
    ];
    return {
      columns: [col('particulars', `Balance Sheet as on ${to}`), col('amount', 'Amount', 'money')],
      rows: [...side('LIABILITIES & CAPITAL', bs.liabilities, bs.totalLiabilities), ...side('ASSETS', bs.assets, bs.totalAssets)],
      note: Math.abs(bs.difference) >= 0.01
        ? `Shown as on the "to" date. A difference of ₹${Math.abs(bs.difference).toLocaleString('en-IN')} comes from incomplete opening balances — fill them in under Accounts → Opening balances.`
        : 'Shown as on the "to" date. Assets and liabilities agree.',
    };
  },

  async 'cash-bank'(cid, from, to, sc) {
    const accounts = (await accountBalances(cid, to)).filter((a) => a.kind === 'CASH' || a.kind === 'BANK');
    const rows = [];
    for (const a of accounts) {
      const st = await accountStatement(cid, a.id, from, to);
      rows.push({ account: a.name, opening: st.opening, inflow: st.totalIn, outflow: st.totalOut, closing: st.closing });
    }
    return {
      columns: [col('account', 'Account'), col('opening', 'Opening', 'money'), col('inflow', 'Money in', 'money'), col('outflow', 'Money out', 'money'), col('closing', 'Closing', 'money')],
      rows,
      totals: { account: 'Total', ...sumBy(rows, ['opening', 'inflow', 'outflow', 'closing']) },
      note: 'Open Accounts in the sidebar for the full day-by-day book of each account.',
    };
  },

  async 'invoice-aging'(cid, from, to, sc) {
    // Age as of the period end, but never a future date: for the current year that is today,
    // otherwise invoices due next week would all show as 90+ days overdue.
    const today = new Date().toISOString().slice(0, 10);
    const asOf = to && String(to).slice(0, 10) < today ? String(to).slice(0, 10) : today;
    const rows = await query(
      `SELECT si.invoice_number, si.invoice_date, si.due_date, si.balance_due, p.name AS customer, DATEDIFF(?, COALESCE(si.due_date, si.invoice_date)) AS days
       FROM sales_invoices si JOIN parties p ON p.id = si.party_id
       WHERE si.company_id = ? AND si.status = 'FINALIZED' AND si.doc_type IN (${RECEIVABLE_DOC_SQL}) AND si.balance_due > 0 AND si.invoice_date <= ?${scopeSql(sc, 'si.branch_id')}`,
      [asOf, cid, to]
    );
    const by = new Map();
    for (const r of rows) {
      const c = by.get(r.customer) || { customer: r.customer, invoices: 0, current: 0, d1_30: 0, d31_60: 0, d61_90: 0, d90: 0, total: 0 };
      const amt = Number(r.balance_due);
      const d = Number(r.days);
      const bucket = d <= 0 ? 'current' : d <= 30 ? 'd1_30' : d <= 60 ? 'd31_60' : d <= 90 ? 'd61_90' : 'd90';
      c[bucket] = round2(c[bucket] + amt);
      c.total = round2(c.total + amt);
      c.invoices += 1;
      by.set(r.customer, c);
    }
    const out = Array.from(by.values()).sort((a, b) => b.total - a.total);
    return {
      columns: [col('customer', 'Customer'), col('invoices', 'Open Invoices', 'number'), col('current', 'Not Due', 'money'), col('d1_30', '1–30 Days', 'money'), col('d31_60', '31–60 Days', 'money'), col('d61_90', '61–90 Days', 'money'), col('d90', '90+ Days', 'money'), col('total', 'Total Due', 'money')],
      rows: out,
      totals: { customer: 'Total', ...sumBy(out, ['invoices', 'current', 'd1_30', 'd31_60', 'd61_90', 'd90', 'total']) },
      note: `Ageing as of ${asOf}, measured from the due date.`,
    };
  },

  async sales(cid, from, to, sc) {
    const rows = await query(
      `SELECT si.invoice_date, si.invoice_number, si.doc_type, p.name AS customer, p.gstin, si.taxable_total, (si.cgst_total + si.sgst_total + si.igst_total) AS tax,
              si.grand_total, si.paid_amount, si.balance_due, si.payment_status
       FROM sales_invoices si JOIN parties p ON p.id = si.party_id
       WHERE si.company_id = ? AND si.status = 'FINALIZED' AND si.doc_type IN (${SALES_DOC_SQL}) AND si.invoice_date BETWEEN ? AND ?${scopeSql(sc, 'si.branch_id')}
       ORDER BY si.invoice_date, si.id`,
      [cid, from, to]
    );
    const out = rows.map((r) => ({ ...r, invoice_date: ymd(r.invoice_date), doc_type: DOC_TITLES[r.doc_type] || r.doc_type }));
    return {
      columns: [col('invoice_date', 'Date', 'date'), col('invoice_number', 'Number'), col('doc_type', 'Type'), col('customer', 'Customer'), col('gstin', 'GSTIN'), col('taxable_total', 'Taxable', 'money'), col('tax', 'GST', 'money'), col('grand_total', 'Total', 'money'), col('paid_amount', 'Paid', 'money'), col('balance_due', 'Balance', 'money'), col('payment_status', 'Status')],
      rows: out,
      totals: { invoice_date: 'Total', ...sumBy(out, ['taxable_total', 'tax', 'grand_total', 'paid_amount', 'balance_due']) },
    };
  },

  async estimate(cid, from, to, sc) {
    const rows = await query(
      `SELECT si.invoice_date, si.invoice_number, si.doc_type, p.name AS customer, si.grand_total, si.status, si.customer_signed_name,
              (SELECT x.invoice_number FROM sales_invoices x WHERE x.source_doc_id = si.id LIMIT 1) AS converted_to
       FROM sales_invoices si JOIN parties p ON p.id = si.party_id
       WHERE si.company_id = ? AND si.doc_type IN ('QUOTATION', 'PROFORMA') AND si.invoice_date BETWEEN ? AND ?${scopeSql(sc, 'si.branch_id')}
       ORDER BY si.invoice_date, si.id`,
      [cid, from, to]
    );
    const out = rows.map((r) => ({ ...r, invoice_date: ymd(r.invoice_date), doc_type: DOC_TITLES[r.doc_type], customer_signed_name: r.customer_signed_name || '' , converted_to: r.converted_to || '' }));
    return {
      columns: [col('invoice_date', 'Date', 'date'), col('invoice_number', 'Number'), col('doc_type', 'Type'), col('customer', 'Customer'), col('grand_total', 'Amount', 'money'), col('status', 'Status'), col('customer_signed_name', 'Signed By'), col('converted_to', 'Converted To')],
      rows: out,
      totals: { invoice_date: 'Total', ...sumBy(out, ['grand_total']) },
    };
  },

  async payment(cid, from, to, sc) {
    const rows = await query(
      `SELECT pay.payment_date, p.name AS party, si.invoice_number, pay.payment_mode, pay.reference_no, pay.amount
       FROM payments pay JOIN parties p ON p.id = pay.party_id LEFT JOIN sales_invoices si ON si.id = pay.sales_invoice_id
       WHERE pay.company_id = ? AND pay.direction = 'INCOMING' AND pay.payment_date BETWEEN ? AND ?${scopeSql(sc, 'pay.branch_id')} ORDER BY pay.payment_date, pay.id`,
      [cid, from, to]
    );
    const out = rows.map((r) => ({ ...r, payment_date: ymd(r.payment_date), invoice_number: r.invoice_number || 'On account' }));
    return {
      columns: [col('payment_date', 'Date', 'date'), col('party', 'Customer'), col('invoice_number', 'Invoice'), col('payment_mode', 'Mode'), col('reference_no', 'Reference'), col('amount', 'Amount', 'money')],
      rows: out,
      totals: { payment_date: 'Total', ...sumBy(out, ['amount']) },
    };
  },

  async 'sales-by-customer'(cid, from, to, sc) {
    const rows = await query(
      `SELECT p.name AS customer, p.gstin, COUNT(*) AS invoices, SUM(si.taxable_total) AS taxable, SUM(si.cgst_total + si.sgst_total + si.igst_total) AS tax,
              SUM(si.grand_total) AS total, SUM(si.paid_amount) AS paid, SUM(si.balance_due) AS balance
       FROM sales_invoices si JOIN parties p ON p.id = si.party_id
       WHERE si.company_id = ? AND si.status = 'FINALIZED' AND si.doc_type IN (${SALES_DOC_SQL}) AND si.invoice_date BETWEEN ? AND ?${scopeSql(sc, 'si.branch_id')}
       GROUP BY p.id, p.name, p.gstin ORDER BY total DESC`,
      [cid, from, to]
    );
    return {
      columns: [col('customer', 'Customer'), col('gstin', 'GSTIN'), col('invoices', 'Invoices', 'number'), col('taxable', 'Taxable', 'money'), col('tax', 'GST', 'money'), col('total', 'Total', 'money'), col('paid', 'Paid', 'money'), col('balance', 'Balance', 'money')],
      rows,
      totals: { customer: 'Total', ...sumBy(rows, ['invoices', 'taxable', 'tax', 'total', 'paid', 'balance']) },
    };
  },

  async 'sales-by-user'(cid, from, to, sc) {
    const rows = await query(
      `SELECT COALESCE(u.full_name, 'System / Recurring') AS created_by_name, COALESCE(NULLIF(si.salesperson, ''), '—') AS salesperson, COUNT(*) AS invoices,
              SUM(si.taxable_total) AS taxable, SUM(si.grand_total) AS total
       FROM sales_invoices si LEFT JOIN users u ON u.id = si.created_by
       WHERE si.company_id = ? AND si.status = 'FINALIZED' AND si.doc_type IN (${SALES_DOC_SQL}) AND si.invoice_date BETWEEN ? AND ?${scopeSql(sc, 'si.branch_id')}
       GROUP BY created_by_name, salesperson ORDER BY total DESC`,
      [cid, from, to]
    );
    return {
      columns: [col('created_by_name', 'Created By'), col('salesperson', 'Salesperson'), col('invoices', 'Invoices', 'number'), col('taxable', 'Taxable', 'money'), col('total', 'Total', 'money')],
      rows,
      totals: { created_by_name: 'Total', ...sumBy(rows, ['invoices', 'taxable', 'total']) },
    };
  },

  async 'sales-by-product'(cid, from, to, sc) {
    return salesByLineType(cid, from, to, 'PRODUCT', sc);
  },

  async 'sales-by-service'(cid, from, to, sc) {
    return salesByLineType(cid, from, to, 'SERVICE', sc);
  },

  async 'sales-by-category'(cid, from, to, sc) {
    const rows = await query(
      `SELECT COALESCE(NULLIF(it.category, ''), 'Uncategorised') AS category, COUNT(DISTINCT si.id) AS invoices, SUM(sii.qty) AS qty,
              SUM(sii.taxable_amount) AS taxable, SUM(sii.line_total) AS total
       FROM sales_invoice_items sii JOIN sales_invoices si ON si.id = sii.invoice_id LEFT JOIN items it ON it.id = sii.item_id
       WHERE si.company_id = ? AND si.status = 'FINALIZED' AND si.doc_type IN (${SALES_DOC_SQL}) AND si.invoice_date BETWEEN ? AND ?${scopeSql(sc, 'si.branch_id')}
       GROUP BY category ORDER BY total DESC`,
      [cid, from, to]
    );
    return {
      columns: [col('category', 'Category'), col('invoices', 'Invoices', 'number'), col('qty', 'Qty', 'number'), col('taxable', 'Taxable', 'money'), col('total', 'Total incl. GST', 'money')],
      rows,
      totals: { category: 'Total', ...sumBy(rows, ['qty', 'taxable', 'total']) },
    };
  },

  async bill(cid, from, to, sc) {
    const rows = await query(
      `SELECT pb.bill_date, pb.bill_number, pb.vendor_invoice_no, p.name AS vendor, pb.taxable_total, (pb.cgst_total + pb.sgst_total + pb.igst_total) AS tax,
              pb.grand_total, pb.paid_amount, pb.balance_due, pb.payment_status, pb.entry_source
       FROM purchase_bills pb JOIN parties p ON p.id = pb.vendor_id
       WHERE pb.company_id = ? AND pb.status = 'APPROVED' AND pb.bill_date BETWEEN ? AND ?${scopeSql(sc, 'pb.branch_id')} ORDER BY pb.bill_date, pb.id`,
      [cid, from, to]
    );
    const out = rows.map((r) => ({ ...r, bill_date: ymd(r.bill_date) }));
    return {
      columns: [col('bill_date', 'Date', 'date'), col('bill_number', 'Bill #'), col('vendor_invoice_no', 'Vendor Inv #'), col('vendor', 'Vendor'), col('taxable_total', 'Taxable', 'money'), col('tax', 'GST', 'money'), col('grand_total', 'Total', 'money'), col('paid_amount', 'Paid', 'money'), col('balance_due', 'Balance', 'money'), col('payment_status', 'Status'), col('entry_source', 'Source')],
      rows: out,
      totals: { bill_date: 'Total', ...sumBy(out, ['taxable_total', 'tax', 'grand_total', 'paid_amount', 'balance_due']) },
    };
  },

  async 'purchase-order'(cid, from, to, sc) {
    const rows = await query(
      `SELECT po.po_date, po.po_number, p.name AS vendor, po.expected_date, po.status, po.grand_total, COALESCE(pb.bill_number, '') AS bill_number
       FROM purchase_orders po JOIN parties p ON p.id = po.vendor_id LEFT JOIN purchase_bills pb ON pb.id = po.linked_bill_id
       WHERE po.company_id = ? AND po.po_date BETWEEN ? AND ?${scopeSql(sc, 'po.branch_id')} ORDER BY po.po_date, po.id`,
      [cid, from, to]
    );
    const out = rows.map((r) => ({ ...r, po_date: ymd(r.po_date), expected_date: ymd(r.expected_date) }));
    return {
      columns: [col('po_date', 'Date', 'date'), col('po_number', 'PO #'), col('vendor', 'Vendor'), col('expected_date', 'Expected', 'date'), col('status', 'Status'), col('grand_total', 'Amount', 'money'), col('bill_number', 'Bill')],
      rows: out,
      totals: { po_date: 'Total', ...sumBy(out, ['grand_total']) },
    };
  },

  async 'po-by-vendor'(cid, from, to, sc) {
    const rows = await query(
      `SELECT p.name AS vendor, COUNT(*) AS orders,
              SUM(CASE WHEN po.status IN ('OPEN','SENT','DRAFT') THEN 1 ELSE 0 END) AS open_orders,
              SUM(CASE WHEN po.status = 'CONVERTED' THEN 1 ELSE 0 END) AS converted,
              SUM(CASE WHEN po.status <> 'CANCELLED' THEN po.grand_total ELSE 0 END) AS total
       FROM purchase_orders po JOIN parties p ON p.id = po.vendor_id
       WHERE po.company_id = ? AND po.po_date BETWEEN ? AND ?${scopeSql(sc, 'po.branch_id')} GROUP BY p.id, p.name ORDER BY total DESC`,
      [cid, from, to]
    );
    return {
      columns: [col('vendor', 'Vendor'), col('orders', 'Orders', 'number'), col('open_orders', 'Open', 'number'), col('converted', 'Billed', 'number'), col('total', 'Order Value', 'money')],
      rows,
      totals: { vendor: 'Total', ...sumBy(rows, ['orders', 'open_orders', 'converted', 'total']) },
    };
  },

  async 'purchase-by-product'(cid, from, to, sc) {
    return purchaseByType(cid, from, to, 'GOODS', sc);
  },

  async 'purchase-by-service'(cid, from, to, sc) {
    return purchaseByType(cid, from, to, 'SERVICE', sc);
  },

  async 'payment-made'(cid, from, to, sc) {
    const rows = await query(
      `SELECT pay.payment_date, p.name AS party, pb.bill_number, pay.payment_mode, pay.reference_no, pay.amount
       FROM payments pay JOIN parties p ON p.id = pay.party_id LEFT JOIN purchase_bills pb ON pb.id = pay.purchase_bill_id
       WHERE pay.company_id = ? AND pay.direction = 'OUTGOING' AND pay.payment_date BETWEEN ? AND ?${scopeSql(sc, 'pay.branch_id')} ORDER BY pay.payment_date, pay.id`,
      [cid, from, to]
    );
    const out = rows.map((r) => ({ ...r, payment_date: ymd(r.payment_date), bill_number: r.bill_number || 'On account' }));
    return {
      columns: [col('payment_date', 'Date', 'date'), col('party', 'Vendor'), col('bill_number', 'Bill'), col('payment_mode', 'Mode'), col('reference_no', 'Reference'), col('amount', 'Amount', 'money')],
      rows: out,
      totals: { payment_date: 'Total', ...sumBy(out, ['amount']) },
    };
  },

  async expense(cid, from, to, sc) {
    const rows = await query(
      `SELECT expense_date, category, vendor_name, taxable_amount, (cgst_amount + sgst_amount + igst_amount) AS gst, total_amount, payment_mode,
              CASE WHEN itc_eligible = 1 THEN 'Yes' ELSE 'No' END AS itc, CASE WHEN recurring_frequency <> 'NONE' THEN recurring_frequency WHEN source_expense_id IS NOT NULL THEN 'Auto' ELSE '' END AS recurring
       FROM expenses WHERE company_id = ? AND expense_date BETWEEN ? AND ?${scopeSql(sc, 'branch_id')} ORDER BY expense_date, id`,
      [cid, from, to]
    );
    const out = rows.map((r) => ({ ...r, expense_date: ymd(r.expense_date) }));
    return {
      columns: [col('expense_date', 'Date', 'date'), col('category', 'Category'), col('vendor_name', 'Vendor'), col('taxable_amount', 'Taxable', 'money'), col('gst', 'GST', 'money'), col('total_amount', 'Total', 'money'), col('payment_mode', 'Mode'), col('itc', 'ITC'), col('recurring', 'Recurring')],
      rows: out,
      totals: { expense_date: 'Total', ...sumBy(out, ['taxable_amount', 'gst', 'total_amount']) },
    };
  },

  async stock(cid, from, to, sc) {
    const rows = await query(
      `SELECT it.sku, it.name, COALESCE(it.category, '') AS category, it.unit, it.stock_qty, it.low_stock_alert, it.purchase_price, it.sale_price,
              COALESCE((SELECT SUM(sii.qty) FROM sales_invoice_items sii JOIN sales_invoices si ON si.id = sii.invoice_id
                        WHERE sii.item_id = it.id AND si.status = 'FINALIZED' AND si.doc_type IN (${SALES_DOC_SQL}) AND si.invoice_date BETWEEN ? AND ?${scopeSql(sc, 'si.branch_id')}), 0) AS sold,
              COALESCE((SELECT SUM(pbi.qty) FROM purchase_bill_items pbi JOIN purchase_bills pb ON pb.id = pbi.bill_id
                        WHERE pbi.item_id = it.id AND pb.status = 'APPROVED' AND pb.bill_date BETWEEN ? AND ?${scopeSql(sc, 'pb.branch_id')}), 0) AS purchased
       FROM items it WHERE it.company_id = ? AND it.item_type = 'GOODS' ORDER BY it.name`,
      [from, to, from, to, cid]
    );
    const out = rows.map((r) => ({
      sku: r.sku || '',
      name: r.name,
      category: r.category,
      purchased: Number(r.purchased),
      sold: Number(r.sold),
      stock_qty: Number(r.stock_qty),
      unit: r.unit,
      purchase_price: Number(r.purchase_price),
      stock_value: round2(Number(r.stock_qty) * Number(r.purchase_price)),
      sale_value: round2(Number(r.stock_qty) * Number(r.sale_price)),
      alert: Number(r.stock_qty) <= Number(r.low_stock_alert) ? 'Low stock' : '',
    }));
    return {
      columns: [col('sku', 'Code'), col('name', 'Item'), col('category', 'Category'), col('purchased', 'Purchased (period)', 'number'), col('sold', 'Sold (period)', 'number'), col('stock_qty', 'In Stock', 'number'), col('unit', 'Unit'), col('purchase_price', 'Cost', 'money'), col('stock_value', 'Stock Value', 'money'), col('sale_value', 'Sale Value', 'money'), col('alert', 'Alert')],
      rows: out,
      totals: { sku: 'Total', ...sumBy(out, ['purchased', 'sold', 'stock_qty', 'stock_value', 'sale_value']) },
    };
  },

  async tax(cid, from, to, sc) {
    const out = await query(
      `SELECT sii.gst_rate AS rate,
              SUM(CASE WHEN si.doc_type = 'CREDIT_NOTE' THEN -sii.taxable_amount ELSE sii.taxable_amount END) AS taxable,
              SUM(CASE WHEN si.doc_type = 'CREDIT_NOTE' THEN -(sii.cgst_amount + sii.sgst_amount + sii.igst_amount) ELSE sii.cgst_amount + sii.sgst_amount + sii.igst_amount END) AS tax
       FROM sales_invoice_items sii JOIN sales_invoices si ON si.id = sii.invoice_id
       WHERE si.company_id = ? AND si.status = 'FINALIZED' AND si.doc_type IN (${SALES_DOC_SQL}, 'CREDIT_NOTE', 'DEBIT_NOTE') AND si.invoice_date BETWEEN ? AND ?${scopeSql(sc, 'si.branch_id')}
       GROUP BY sii.gst_rate`,
      [cid, from, to]
    );
    const shipping = await query(
      `SELECT shipping_tax_rate AS rate, SUM(shipping_cost) AS taxable, SUM(shipping_tax_amount) AS tax FROM sales_invoices
       WHERE company_id = ? AND status = 'FINALIZED' AND doc_type IN (${SALES_DOC_SQL}) AND shipping_cost > 0 AND invoice_date BETWEEN ? AND ?${scopeSql(sc, 'branch_id')} GROUP BY shipping_tax_rate`,
      [cid, from, to]
    );
    const inBills = await query(
      `SELECT pbi.gst_rate AS rate, SUM(pbi.taxable_amount) AS taxable, SUM(pbi.cgst_amount + pbi.sgst_amount + pbi.igst_amount) AS tax
       FROM purchase_bill_items pbi JOIN purchase_bills pb ON pb.id = pbi.bill_id
       WHERE pb.company_id = ? AND pb.status = 'APPROVED' AND pb.bill_date BETWEEN ? AND ?${scopeSql(sc, 'pb.branch_id')} GROUP BY pbi.gst_rate`,
      [cid, from, to]
    );
    const inRet = await query(
      `SELECT pri.gst_rate AS rate, -SUM(pri.taxable_amount) AS taxable, -SUM(pri.cgst_amount + pri.sgst_amount + pri.igst_amount) AS tax
       FROM purchase_return_items pri JOIN purchase_returns pr ON pr.id = pri.return_id
       WHERE pr.company_id = ? AND pr.status = 'APPROVED' AND pr.return_date BETWEEN ? AND ?${scopeSql(sc, RETURN_BRANCH('pr'))} GROUP BY pri.gst_rate`,
      [cid, from, to]
    );
    const inExp = await query(
      `SELECT gst_rate AS rate, SUM(taxable_amount) AS taxable, SUM(cgst_amount + sgst_amount + igst_amount) AS tax
       FROM expenses WHERE company_id = ? AND itc_eligible = 1 AND expense_date BETWEEN ? AND ?${scopeSql(sc, 'branch_id')} GROUP BY gst_rate`,
      [cid, from, to]
    );
    const map = new Map();
    const add = (list, side) => list.forEach((r) => {
      const k = Number(r.rate);
      const row = map.get(k) || { rate: `${k}%`, sort: k, out_taxable: 0, out_tax: 0, in_taxable: 0, in_tax: 0 };
      row[`${side}_taxable`] = round2(row[`${side}_taxable`] + Number(r.taxable || 0));
      row[`${side}_tax`] = round2(row[`${side}_tax`] + Number(r.tax || 0));
      map.set(k, row);
    });
    add(out, 'out');
    add(shipping, 'out');
    add(inBills, 'in');
    add(inRet, 'in');
    add(inExp, 'in');
    const rows = Array.from(map.values()).sort((a, b) => a.sort - b.sort).map(({ sort, ...r }) => ({ ...r, net: round2(r.out_tax - r.in_tax) }));
    return {
      columns: [col('rate', 'GST Rate'), col('out_taxable', 'Sales Taxable', 'money'), col('out_tax', 'Output GST', 'money'), col('in_taxable', 'Purchases Taxable', 'money'), col('in_tax', 'Input GST (ITC)', 'money'), col('net', 'Net GST Payable', 'money')],
      rows,
      totals: { rate: 'Total', ...sumBy(rows, ['out_taxable', 'out_tax', 'in_taxable', 'in_tax', 'net']) },
    };
  },
};

async function salesByLineType(cid, from, to, lineType, sc) {
  const rows = await query(
    `SELECT sii.item_name AS item, MAX(sii.hsn_sac) AS hsn, SUM(sii.qty) AS qty, MAX(sii.unit) AS unit,
            SUM(sii.taxable_amount) AS taxable, SUM(sii.cgst_amount + sii.sgst_amount + sii.igst_amount) AS tax, SUM(sii.line_total) AS total
     FROM sales_invoice_items sii JOIN sales_invoices si ON si.id = sii.invoice_id
     WHERE si.company_id = ? AND si.status = 'FINALIZED' AND si.doc_type IN (${SALES_DOC_SQL}) AND si.invoice_date BETWEEN ? AND ?${scopeSql(sc, 'si.branch_id')} AND sii.line_type = ?
     GROUP BY sii.item_name ORDER BY total DESC`,
    [cid, from, to, lineType]
  );
  return {
    columns: [col('item', lineType === 'SERVICE' ? 'Service' : 'Product'), col('hsn', lineType === 'SERVICE' ? 'SAC' : 'HSN'), col('qty', 'Qty', 'number'), col('unit', 'Unit'), col('taxable', 'Taxable', 'money'), col('tax', 'GST', 'money'), col('total', 'Total', 'money')],
    rows,
    totals: { item: 'Total', ...sumBy(rows, ['qty', 'taxable', 'tax', 'total']) },
  };
}

async function purchaseByType(cid, from, to, itemType, sc) {
  const typeFilter = itemType === 'SERVICE' ? `it.item_type = 'SERVICE'` : `(it.item_type = 'GOODS' OR it.id IS NULL)`;
  const rows = await query(
    `SELECT pbi.item_name AS item, MAX(pbi.hsn_sac) AS hsn, SUM(pbi.qty) AS qty, MAX(pbi.unit) AS unit,
            SUM(pbi.taxable_amount) AS taxable, SUM(pbi.cgst_amount + pbi.sgst_amount + pbi.igst_amount) AS tax, SUM(pbi.line_total) AS total,
            ROUND(SUM(pbi.taxable_amount) / NULLIF(SUM(pbi.qty), 0), 2) AS avg_rate
     FROM purchase_bill_items pbi JOIN purchase_bills pb ON pb.id = pbi.bill_id LEFT JOIN items it ON it.id = pbi.item_id
     WHERE pb.company_id = ? AND pb.status = 'APPROVED' AND pb.bill_date BETWEEN ? AND ?${scopeSql(sc, 'pb.branch_id')} AND ${typeFilter}
     GROUP BY pbi.item_name ORDER BY total DESC`,
    [cid, from, to]
  );
  return {
    columns: [col('item', itemType === 'SERVICE' ? 'Service' : 'Product'), col('hsn', 'HSN/SAC'), col('qty', 'Qty', 'number'), col('unit', 'Unit'), col('avg_rate', 'Avg Rate', 'money'), col('taxable', 'Taxable', 'money'), col('tax', 'GST', 'money'), col('total', 'Total', 'money')],
    rows,
    totals: { item: 'Total', ...sumBy(rows, ['qty', 'taxable', 'tax', 'total']) },
  };
}

export function defaultRange() {
  const now = new Date();
  const fyStart = now.getUTCMonth() >= 3 ? now.getUTCFullYear() : now.getUTCFullYear() - 1;
  return { from: `${fyStart}-04-01`, to: `${fyStart + 1}-03-31` };
}

/** Reports built from the ledger, which isn't split by branch yet: always for the whole company. */
export const COMPANY_WIDE_REPORTS = new Set(['profit-loss', 'balance-sheet', 'cash-bank']);

export async function runBusinessReport(key, companyId, from, to, scope = null) {
  const fn = REPORTS[key];
  if (!fn) return null;
  const range = defaultRange();
  const f = /^\d{4}-\d{2}-\d{2}$/.test(String(from || '')) ? from : range.from;
  const t = /^\d{4}-\d{2}-\d{2}$/.test(String(to || '')) ? to : range.to;
  const narrowed = Boolean(scope?.ids);
  const sc = COMPANY_WIDE_REPORTS.has(key) ? null : scope;
  const result = await fn(companyId, f, t, sc);
  if (narrowed && COMPANY_WIDE_REPORTS.has(key)) {
    result.note = `Shown for the whole company: the books of account aren't split by branch.${result.note ? ` ${result.note}` : ''}`;
  } else if (narrowed && key === 'stock') {
    result.note = 'Stock in hand is held company-wide; purchased and sold quantities are for the selected branch.';
  }
  const coerce = (r) => {
    const o = { ...r };
    for (const c of result.columns) {
      if ((c.type === 'money' || c.type === 'number' || c.type === 'percent') && o[c.key] !== null && o[c.key] !== undefined && o[c.key] !== '') {
        o[c.key] = Number(o[c.key]);
      }
    }
    return o;
  };
  return { key, title: TITLES[key], from: f, to: t, branchLabel: scope?.label || 'All branches', companyWide: COMPANY_WIDE_REPORTS.has(key), ...result, rows: result.rows.map(coerce), totals: result.totals ? coerce(result.totals) : null };
}

export function reportsToCsv(report) {
  const esc = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
  const lines = [report.columns.map((c) => esc(c.label)).join(',')];
  for (const r of report.rows) lines.push(report.columns.map((c) => esc(r[c.key])).join(','));
  if (report.totals) lines.push(report.columns.map((c) => esc(report.totals[c.key])).join(','));
  return lines.join('\n');
}

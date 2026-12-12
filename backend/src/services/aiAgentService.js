import { env } from '../config/env.js';
import { query } from '../db/pool.js';
import { round2 } from './gstEngine.js';
import { SALES_DOC_SQL, GST_ONLY_DOC_TYPES, isNonGstCompany } from './docTypes.js';
import { ADJUSTMENT_REASONS } from './stockAdjustmentService.js';
import { resolveAiProvider } from './geminiInvoiceService.js';
import { fyLabelForDate, fyRange, todayIST } from './financialYearService.js';
import { accountBalances, gstPosition, partyBalances, tradingProfit } from './accountsService.js';
import { aiScopeSql, aiTargetBranch, branchPromptLines, resolveAiScope } from './aiBranchScope.js';

/**
 * TechX AI assistant: a chat that can look things up and PROPOSE changes.
 *
 * - Read tools run immediately (search parties/items, balances, summaries, dues).
 * - Write tools never write. They resolve names to records, validate, and save a
 *   PENDING row in ai_agent_actions with the exact API request and a preview.
 *   The user taps Confirm; only then is the request replayed against our own
 *   API with the user's token, so every normal permission, subscription and
 *   validation rule applies. Nothing is ever deleted or cancelled by the AI.
 * - Gemini is used when GEMINI_API_KEY is set, otherwise OpenAI.
 */

const PAYMENT_MODES = ['UPI', 'NEFT_RTGS', 'BANK_TRANSFER', 'CASH', 'CARD', 'CHEQUE'];
const MAX_STEPS = 6;
const n = (v) => Number(v || 0);
const inr = (v) => `₹${n(v).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const isDate = (v) => /^\d{4}-\d{2}-\d{2}$/.test(String(v || ''));

const S = {
  str: (description, extra = {}) => ({ type: 'string', description, ...extra }),
  num: (description) => ({ type: 'number', description }),
  obj: (properties, required = []) => ({ type: 'object', properties, required }),
};

export const TOOLS = [
  { name: 'find_parties', description: 'Search customers / vendors by (part of) name, phone or GSTIN.', parameters: S.obj({ query: S.str('Name, phone or GSTIN') }, ['query']) },
  { name: 'find_items', description: 'Search products / services by (part of) name or HSN.', parameters: S.obj({ query: S.str('Item name or HSN') }, ['query']) },
  { name: 'party_balance', description: 'How much a customer owes us or we owe a vendor, with their open invoices / bills.', parameters: S.obj({ partyName: S.str('Customer or vendor name'), branch: S.str('Branch name or code the user named, or "all". Omit to use the branch the user is working in.') }, ['partyName']) },
  {
    name: 'business_summary',
    description: 'Sales, purchases, gross & net profit, expenses, receivables, payables, cash/bank and GST payable for a period. Defaults to this financial year to date.',
    parameters: S.obj({ from: S.str('Start date YYYY-MM-DD'), to: S.str('End date YYYY-MM-DD'), branch: S.str('Branch name or code the user named, or "all". Omit to use the branch the user is working in.') }),
  },
  {
    name: 'branch_comparison',
    description: 'Compare branches side by side for a period: sales, purchases, expenses, receipts and amount still to collect per branch. Defaults to this financial year to date.',
    parameters: S.obj({ from: S.str('Start date YYYY-MM-DD'), to: S.str('End date YYYY-MM-DD') }),
  },
  { name: 'overdue_invoices', description: 'Unpaid customer invoices past their due date, oldest first.', parameters: S.obj({ minDaysOverdue: S.num('Only invoices overdue by at least this many days (default 0)'), branch: S.str('Branch name or code the user named, or "all". Omit to use the branch the user is working in.') }) },
  { name: 'last_invoice', description: 'The most recent invoice for a customer, with its item lines and rates. Use it for "same as last time", "repeat last order" or to check usual rates, then call propose_invoice with those lines.', parameters: S.obj({ partyName: S.str('Customer name') }, ['partyName']) },
  { name: 'payment_reminders', description: 'Prepare WhatsApp payment reminders for customers with overdue invoices. The app shows one Send button per customer; you only summarise.', parameters: S.obj({ minDaysOverdue: S.num('Only invoices overdue by at least this many days (default 1)'), branch: S.str('Branch name or code the user named, or "all". Omit to use the branch the user is working in.') }) },
  {
    name: 'propose_invoice',
    description: 'Prepare a sales document for the user to confirm. It is saved as a DRAFT only after the user confirms. Use existing item names where possible. partyName may be a new customer; they are created automatically.',
    parameters: S.obj(
      {
        docType: S.str('TAX_INVOICE (default), QUOTATION or PROFORMA', { enum: ['TAX_INVOICE', 'QUOTATION', 'PROFORMA'] }),
        partyName: S.str('Customer name (new customers are added automatically)'),
        invoiceDate: S.str('YYYY-MM-DD, default today'),
        items: {
          type: 'array',
          description: 'Lines',
          items: S.obj(
            {
              itemName: S.str('Item name'),
              qty: S.num('Quantity'),
              rate: S.num('Rate per unit before GST. Omit to use the item’s sale price.'),
              gstRate: S.num('GST % (0, 5, 12, 18, 28). Omit to use the item’s rate.'),
            },
            ['itemName', 'qty']
          ),
        },
        notes: S.str('Notes printed on the document'),
        branch: S.str('Branch to create it in, only if the user names one. Omit to use the branch the user is working in.'),
      },
      ['partyName', 'items']
    ),
  },
  {
    name: 'propose_payment',
    description: 'Prepare a payment for the user to confirm: money received from a customer (INCOMING) or paid to a vendor (OUTGOING). It is applied to the oldest open invoices / bills; any extra stays as an advance.',
    parameters: S.obj(
      {
        direction: S.str('INCOMING or OUTGOING', { enum: ['INCOMING', 'OUTGOING'] }),
        partyName: S.str('Existing customer / vendor name'),
        amount: S.num('Amount in rupees'),
        paymentMode: S.str('Mode', { enum: PAYMENT_MODES }),
        paymentDate: S.str('YYYY-MM-DD, default today'),
        referenceNo: S.str('UTR / cheque no.'),
      },
      ['direction', 'partyName', 'amount']
    ),
  },
  {
    name: 'propose_expense',
    description: 'Prepare a business expense (rent, electricity, salary, freight…) for the user to confirm. vendorName is free text: the payee does NOT need to be a saved customer/vendor, so call this directly without searching parties.',
    parameters: S.obj(
      {
        category: S.str('e.g. Rent, Utilities, Salaries, Freight & Transport, Office & Operations'),
        vendorName: S.str('Paid to'),
        taxableAmount: S.num('Amount before GST'),
        gstRate: S.num('GST % on the bill, 0 if none'),
        paymentMode: S.str('Mode', { enum: PAYMENT_MODES }),
        expenseDate: S.str('YYYY-MM-DD, default today'),
        notes: S.str('Notes'),
        branch: S.str('Branch to create it in, only if the user names one. Omit to use the branch the user is working in.'),
      },
      ['category', 'vendorName', 'taxableAmount']
    ),
  },
  {
    name: 'propose_party',
    description: 'Prepare a new customer or vendor for the user to confirm.',
    parameters: S.obj(
      {
        type: S.str('CUSTOMER, VENDOR or BOTH', { enum: ['CUSTOMER', 'VENDOR', 'BOTH'] }),
        name: S.str('Business / person name'),
        gstin: S.str('15-character GSTIN if registered'),
        phone: S.str('Mobile'),
        email: S.str('Email'),
        stateCode: S.str('2-digit GST state code, e.g. 27 for Maharashtra'),
      },
      ['type', 'name']
    ),
  },
  {
    name: 'propose_item',
    description: 'Prepare a new product or service for the user to confirm.',
    parameters: S.obj(
      {
        name: S.str('Item name'),
        itemType: S.str('GOODS or SERVICE', { enum: ['GOODS', 'SERVICE'] }),
        salePrice: S.num('Sale rate before GST'),
        purchasePrice: S.num('Purchase rate before GST'),
        gstRate: S.num('GST %'),
        unit: S.str('Nos, Kg, Mtr, Box, Hrs…'),
        hsnSac: S.str('HSN / SAC code'),
        openingQty: S.num('Opening stock quantity (goods only)'),
      },
      ['name', 'salePrice']
    ),
  },
  {
    name: 'propose_stock_adjustment',
    description: 'Prepare a stock correction (damaged, lost, found, count correction, opening stock) for the user to confirm.',
    parameters: S.obj(
      {
        itemName: S.str('Existing product name'),
        mode: S.str('ADD, REMOVE or SET (set the quantity to this number)', { enum: ['ADD', 'REMOVE', 'SET'] }),
        qty: S.num('Quantity'),
        reason: S.str('Reason', { enum: ADJUSTMENT_REASONS }),
        notes: S.str('Notes'),
      },
      ['itemName', 'mode', 'qty', 'reason']
    ),
  },
];

export const systemPrompt = (company, branch = null) =>
  [
    `You are TechX AI, the assistant inside TechX Invoice AI, a GST billing app for Indian businesses. You work for "${company.legal_name}" (GST state code ${company.state_code}). Today is ${todayIST()} (${fyLabelForDate(todayIST())}).`,
    'Answer in the language the user writes in (English, Hindi, Gujarati or Hinglish). Keep replies short and practical. Use ₹ and Indian number format.',
    'Always use the tools to get real numbers — never guess amounts, balances or names.',
    'To create or record anything, call the matching propose_* tool. These only PREPARE the change; the user must tap Confirm on the card. Never claim something is saved or sent. After proposing, tell the user in one line to check the card and tap Confirm. Exception: expenses and payments are saved straight away with an Undo button, so for those say it is recorded and can be undone from the card.',
    'For invoices and quotations: if the customer is not saved yet, call propose_invoice anyway with their name \u2014 the new customer is added automatically. Do not ask whether to add them. If no item is named, use one line "Goods / Services", qty 1, rate = the amount, gstRate 18 unless the user gives another rate. Only ask when several saved customers match.',
    'To add a customer, vendor or item, call propose_party / propose_item as soon as you have the required fields; GSTIN, phone, email and other details are optional, so never ask for them first (the user can add them on the card).',
    'For payments the customer/vendor must already exist: if not found, offer to add them. Expenses do NOT need a saved vendor \u2014 any payee name is fine.',
    'For "same as last time" / "repeat last order" call last_invoice first, then propose_invoice with those lines. Omit rate to use the customer\u2019s usual (last charged) rate.',
    'For payment reminders call payment_reminders; the app shows a WhatsApp button per customer. You cannot delete, cancel, edit finalized invoices, change settings or file GST returns.',
    'You are not a chartered accountant; for tax or legal judgement calls suggest confirming with their CA.',
    ...branchPromptLines(branch),
  ].join('\n');

// ------------------------------------------------------------- lookups
async function findParties(companyId, q, types = null) {
  const like = `%${String(q || '').trim()}%`;
  const typeSql = types ? ` AND type IN (${types.map(() => '?').join(',')})` : '';
  return query(
    `SELECT id, name, type, gstin, phone, state_code FROM parties WHERE company_id = ? AND (name LIKE ? OR phone LIKE ? OR gstin LIKE ?)${typeSql} ORDER BY name LIMIT 8`,
    [companyId, like, like, like, ...(types || [])]
  );
}

/** Exactly one record or a message for the model explaining what is wrong. */
function pickOne(rows, name, what) {
  const exact = rows.filter((r) => r.name.toLowerCase() === String(name).trim().toLowerCase());
  if (exact.length === 1) return { row: exact[0] };
  if (rows.length === 1) return { row: rows[0] };
  if (!rows.length) return { error: `No ${what} named "${name}" was found. Ask the user to check the name, or offer to add it.` };
  return { error: `Several ${what}s match "${name}": ${rows.map((r) => r.name).join(', ')}. Ask the user which one.` };
}

async function findItems(companyId, q) {
  const like = `%${String(q || '').trim()}%`;
  return query(
    `SELECT id, name, item_type, hsn_sac, unit, sale_price, purchase_price, gst_rate, stock_qty FROM items WHERE company_id = ? AND (name LIKE ? OR hsn_sac LIKE ?) ORDER BY name LIMIT 8`,
    [companyId, like, like]
  );
}

/** Overdue customer invoices grouped per customer, for WhatsApp payment reminders. */
export async function overdueReminders(companyId, minDays = 0, branchSql = '') {
  const rows = await query(
    `SELECT s.id, s.invoice_number, s.invoice_date, s.due_date, s.balance_due, s.public_token, p.id AS party_id, p.name AS party, p.phone,
            DATEDIFF(?, COALESCE(s.due_date, s.invoice_date)) AS days
     FROM sales_invoices s JOIN parties p ON p.id = s.party_id
     WHERE s.company_id = ? AND s.status = 'FINALIZED' AND s.doc_type IN (${SALES_DOC_SQL}) AND s.balance_due > 0
       AND DATEDIFF(?, COALESCE(s.due_date, s.invoice_date)) >= ?${branchSql}
     ORDER BY p.name, days DESC`,
    [todayIST(), companyId, todayIST(), Math.max(1, Math.round(n(minDays)))]
  );
  const by = new Map();
  for (const r of rows) {
    if (!by.has(r.party_id)) by.set(r.party_id, { partyId: r.party_id, name: r.party, phone: r.phone || '', total: 0, maxDays: 0, invoices: [] });
    const g = by.get(r.party_id);
    g.total = round2(g.total + n(r.balance_due));
    g.maxDays = Math.max(g.maxDays, Number(r.days));
    g.invoices.push({ id: r.id, number: r.invoice_number, due: String(r.due_date || r.invoice_date).slice(0, 10), days: Number(r.days), balance: n(r.balance_due), token: r.public_token || null });
  }
  return [...by.values()].sort((a, b) => b.total - a.total).slice(0, 30);
}

// ------------------------------------------------------------- read tools
/** The branches a read tool covers, from its `branch` argument and the user's branch context. */
function scopeOf(ctx, a) {
  return resolveAiScope(ctx.branch, a?.branch);
}
const scoped = (ctx, scope, col) => aiScopeSql(scope, col, ctx.branch?.hoId);
const withLabel = (scope, out) => (scope.label ? { branch: scope.label, ...out } : out);

/** Sales, purchases and expenses of some branches (stock is company-wide, so no cost of goods). */
async function branchTotals(ctx, scope, from, to) {
  const cid = ctx.company.id;
  const [s] = await query(
    `SELECT COALESCE(SUM(CASE WHEN doc_type = 'CREDIT_NOTE' THEN -1 ELSE 1 END * (grand_total - (cgst_total + sgst_total + igst_total))), 0) AS sales,
            COUNT(CASE WHEN doc_type IN (${SALES_DOC_SQL}) THEN 1 END) AS cnt
     FROM sales_invoices WHERE company_id = ? AND invoice_date BETWEEN ? AND ? AND status = 'FINALIZED'
       AND doc_type IN (${SALES_DOC_SQL}, 'CREDIT_NOTE', 'DEBIT_NOTE')${scoped(ctx, scope, 'branch_id')}`,
    [cid, from, to]
  );
  const [b] = await query(
    `SELECT COALESCE(SUM(grand_total - (cgst_total + sgst_total + igst_total)), 0) AS amt FROM purchase_bills
     WHERE company_id = ? AND bill_date BETWEEN ? AND ? AND status = 'APPROVED'${scoped(ctx, scope, 'branch_id')}`,
    [cid, from, to]
  );
  const [e] = await query(
    `SELECT COALESCE(SUM(taxable_amount + CASE WHEN itc_eligible = 1 THEN 0 ELSE cgst_amount + sgst_amount + igst_amount END), 0) AS amt FROM expenses
     WHERE company_id = ? AND expense_date BETWEEN ? AND ?${scoped(ctx, scope, 'branch_id')}`,
    [cid, from, to]
  );
  const [r] = await query(
    `SELECT COALESCE(SUM(amount), 0) AS amt FROM payments
     WHERE company_id = ? AND direction = 'INCOMING' AND payment_date BETWEEN ? AND ?${scoped(ctx, scope, 'branch_id')}`,
    [cid, from, to]
  );
  const [due] = await query(
    `SELECT COALESCE(SUM(balance_due), 0) AS amt FROM sales_invoices
     WHERE company_id = ? AND status = 'FINALIZED' AND doc_type IN (${SALES_DOC_SQL}) AND balance_due > 0${scoped(ctx, scope, 'branch_id')}`,
    [cid]
  );
  const [pay] = await query(
    `SELECT COALESCE(SUM(balance_due), 0) AS amt FROM purchase_bills
     WHERE company_id = ? AND status = 'APPROVED' AND balance_due > 0${scoped(ctx, scope, 'branch_id')}`,
    [cid]
  );
  return {
    netSales: round2(s.sales),
    invoices: Number(s.cnt),
    netPurchases: round2(b.amt),
    expenses: round2(e.amt),
    received: round2(r.amt),
    toCollect: round2(due.amt),
    toPay: round2(pay.amt),
  };
}

const READ = {
  async last_invoice(ctx, a) {
    const pick = pickOne(await findParties(ctx.company.id, a.partyName, ['CUSTOMER', 'BOTH']), a.partyName, 'customer');
    if (pick.error) return { error: pick.error };
    // Rates from any branch the user can see.
    const scope = resolveAiScope(ctx.branch, 'all');
    const [inv] = await query(
      `SELECT id, invoice_number, invoice_date, doc_type, grand_total FROM sales_invoices
       WHERE company_id = ? AND party_id = ? AND status <> 'CANCELLED' AND doc_type IN (${SALES_DOC_SQL}, 'QUOTATION', 'PROFORMA')${scoped(ctx, scope, 'branch_id')}
       ORDER BY invoice_date DESC, id DESC LIMIT 1`,
      [ctx.company.id, pick.row.id]
    );
    if (!inv) return { customer: pick.row.name, message: 'No earlier invoice for this customer.' };
    const lines = await query(`SELECT item_name, qty, unit, rate, gst_rate FROM sales_invoice_items WHERE invoice_id = ? ORDER BY sort_order, id`, [inv.id]);
    return {
      customer: pick.row.name,
      invoice: { number: inv.invoice_number, date: String(inv.invoice_date).slice(0, 10), total: n(inv.grand_total) },
      lines: lines.map((l) => ({ itemName: l.item_name, qty: n(l.qty), unit: l.unit, rate: n(l.rate), gstRate: n(l.gst_rate) })),
    };
  },
  async payment_reminders(ctx, a) {
    const scope = scopeOf(ctx, a);
    if (scope.error) return { error: scope.error };
    const list = await overdueReminders(ctx.company.id, a.minDaysOverdue || 1, scoped(ctx, scope, 's.branch_id'));
    ctx.reminders = list;
    return withLabel(scope, { customers: list.length, total: round2(list.reduce((t, c) => t + c.total, 0)), withoutPhone: list.filter((c) => !c.phone).map((c) => c.name), note: 'The reminder buttons are shown to the user under your reply.' });
  },
  async find_parties(ctx, a) {
    const rows = await findParties(ctx.company.id, a.query);
    return { results: rows.map((r) => ({ name: r.name, type: r.type, gstin: r.gstin || null, phone: r.phone || null })) };
  },
  async find_items(ctx, a) {
    const rows = await findItems(ctx.company.id, a.query);
    return { results: rows.map((r) => ({ name: r.name, type: r.item_type, hsn: r.hsn_sac, unit: r.unit, salePrice: n(r.sale_price), purchasePrice: n(r.purchase_price), gstRate: n(r.gst_rate), stock: r.item_type === 'GOODS' ? n(r.stock_qty) : null })) };
  },
  async party_balance(ctx, a) {
    const scope = scopeOf(ctx, a);
    if (scope.error) return { error: scope.error };
    const pick = pickOne(await findParties(ctx.company.id, a.partyName), a.partyName, 'customer or vendor');
    if (pick.error) return { error: pick.error };
    const p = pick.row;
    const invoices = await query(
      `SELECT invoice_number, invoice_date, due_date, grand_total, balance_due FROM sales_invoices
       WHERE company_id = ? AND party_id = ? AND status = 'FINALIZED' AND doc_type IN (${SALES_DOC_SQL}) AND balance_due > 0${scoped(ctx, scope, 'branch_id')} ORDER BY invoice_date LIMIT 15`,
      [ctx.company.id, p.id]
    );
    const bills = await query(
      `SELECT vendor_invoice_no, bill_date, grand_total, balance_due AS balance FROM purchase_bills
       WHERE company_id = ? AND vendor_id = ? AND status = 'APPROVED' AND balance_due > 0${scoped(ctx, scope, 'branch_id')} ORDER BY bill_date LIMIT 15`,
      [ctx.company.id, p.id]
    );
    let b;
    let basis;
    if (scope.whole) {
      // Whole company: the ledger balance, which also counts opening balances and advances.
      b = n((await partyBalances(ctx.company.id, todayIST())).find((x) => x.id === p.id)?.balance);
    } else {
      // One or some branches: open invoices minus open bills of those branches (advances are company-wide).
      const [x] = await query(
        `SELECT
           (SELECT COALESCE(SUM(balance_due), 0) FROM sales_invoices WHERE company_id = ? AND party_id = ? AND status = 'FINALIZED' AND doc_type IN (${SALES_DOC_SQL}) AND balance_due > 0${scoped(ctx, scope, 'branch_id')}) AS recv,
           (SELECT COALESCE(SUM(balance_due), 0) FROM purchase_bills WHERE company_id = ? AND vendor_id = ? AND status = 'APPROVED' AND balance_due > 0${scoped(ctx, scope, 'branch_id')}) AS pay`,
        [ctx.company.id, p.id, ctx.company.id, p.id]
      );
      b = round2(n(x.recv) - n(x.pay));
      basis = `Open invoices and bills of ${scope.label} only; advances and opening balances are not split by branch.`;
    }
    return withLabel(scope, {
      party: p.name,
      netBalance: b,
      meaning: b > 0 ? `${p.name} owes you ${inr(b)}` : b < 0 ? `You owe ${p.name} ${inr(-b)}${scope.whole ? ' (or they paid in advance)' : ''}` : 'Fully settled',
      ...(basis ? { basis } : {}),
      openInvoices: invoices.map((i) => ({ number: i.invoice_number, date: String(i.invoice_date).slice(0, 10), due: i.due_date ? String(i.due_date).slice(0, 10) : null, total: n(i.grand_total), balance: n(i.balance_due) })),
      openBills: bills.map((x) => ({ number: x.vendor_invoice_no, date: String(x.bill_date).slice(0, 10), total: n(x.grand_total), balance: n(x.balance) })),
    });
  },
  async business_summary(ctx, a) {
    const scope = scopeOf(ctx, a);
    if (scope.error) return { error: scope.error };
    const to = isDate(a.to) ? a.to : todayIST();
    const from = isDate(a.from) ? a.from : fyRange(fyLabelForDate(to)).from;
    if (!scope.whole) {
      // Stock, cash/bank and GST are kept for the whole company, so a branch gets its trading figures only.
      const t = await branchTotals(ctx, scope, from, to);
      return {
        branch: scope.label,
        period: { from, to },
        netSales: t.netSales,
        invoices: t.invoices,
        netPurchases: t.netPurchases,
        expenses: t.expenses,
        salesLessPurchasesAndExpenses: round2(t.netSales - t.netPurchases - t.expenses),
        receivedFromCustomers: t.received,
        receivable: t.toCollect,
        payable: t.toPay,
        note: 'Branch figures: profit after stock, cash/bank and GST payable are only available for the whole company.',
      };
    }
    const [t, parties, accounts] = await Promise.all([tradingProfit(ctx.company.id, from, to), partyBalances(ctx.company.id, to), accountBalances(ctx.company.id, to)]);
    const taxesPaid = accounts.filter((x) => x.kind === 'DUTIES_TAXES').reduce((s, x) => s + n(x.balance), 0);
    const gst = await gstPosition(ctx.company.id, to, taxesPaid);
    const debtors = parties.filter((p) => p.balance > 0).sort((x, y) => y.balance - x.balance);
    const creditors = parties.filter((p) => p.balance < 0).sort((x, y) => x.balance - y.balance);
    return withLabel(scope, {
      period: { from, to },
      netSales: t.netSales,
      netPurchases: t.netPurchases,
      grossProfit: t.grossProfit,
      expenses: t.expenses,
      netProfit: t.netProfit,
      receivable: round2(debtors.reduce((s, p) => s + p.balance, 0)),
      topDebtors: debtors.slice(0, 5).map((p) => ({ name: p.name, amount: p.balance })),
      payable: round2(-creditors.reduce((s, p) => s + p.balance, 0)),
      topCreditors: creditors.slice(0, 5).map((p) => ({ name: p.name, amount: -p.balance })),
      cashAndBank: accounts.filter((x) => x.kind === 'CASH' || x.kind === 'BANK').map((x) => ({ account: x.name, balance: n(x.balance) })),
      gstPayableAllPeriods: gst.net,
    });
  },
  async branch_comparison(ctx, a) {
    const bctx = ctx.branch;
    if (!bctx || !bctx.multi) return { message: 'This business has only one branch.' };
    const to = isDate(a.to) ? a.to : todayIST();
    const from = isDate(a.from) ? a.from : fyRange(fyLabelForDate(to)).from;
    const rows = [];
    for (const b of bctx.branches) {
      rows.push({ branch: b.name, ...(await branchTotals(ctx, { ids: [b.id], label: b.name, whole: false }, from, to)) });
    }
    return {
      period: { from, to },
      ...(bctx.all ? {} : { note: 'Only the branches this user can see.' }),
      branches: rows.sort((x, y) => y.netSales - x.netSales),
    };
  },
  async overdue_invoices(ctx, a) {
    const scope = scopeOf(ctx, a);
    if (scope.error) return { error: scope.error };
    const days = Math.max(0, Math.round(n(a.minDaysOverdue)));
    const rows = await query(
      `SELECT s.invoice_number, s.invoice_date, s.due_date, s.balance_due, p.name AS party, DATEDIFF(?, COALESCE(s.due_date, s.invoice_date)) AS days
       FROM sales_invoices s JOIN parties p ON p.id = s.party_id
       WHERE s.company_id = ? AND s.status = 'FINALIZED' AND s.doc_type IN (${SALES_DOC_SQL}) AND s.balance_due > 0
         AND DATEDIFF(?, COALESCE(s.due_date, s.invoice_date)) >= ?${scoped(ctx, scope, 's.branch_id')}
       ORDER BY days DESC LIMIT 25`,
      [todayIST(), ctx.company.id, todayIST(), Math.max(days, 1)]
    );
    return withLabel(scope, {
      count: rows.length,
      total: round2(rows.reduce((s, r) => s + n(r.balance_due), 0)),
      invoices: rows.map((r) => ({ number: r.invoice_number, customer: r.party, due: String(r.due_date || r.invoice_date).slice(0, 10), daysOverdue: Number(r.days), balance: n(r.balance_due) })),
    });
  },
};

// ------------------------------------------------------------- write (propose) tools
async function saveProposal(ctx, actionType, method, endpoint, payload, preview) {
  const ins = await query(
    `INSERT INTO ai_agent_actions (company_id, user_id, action_type, method, endpoint, payload_json, preview_json) VALUES (?, ?, ?, ?, ?, ?, ?)`,
    [ctx.company.id, ctx.user.id, actionType, method, endpoint, JSON.stringify(payload), JSON.stringify(preview)]
  );
  const action = { id: ins.insertId, actionType, status: 'PENDING', preview };
  ctx.actions.push(action);
  return { status: 'awaiting_user_confirmation', actionId: ins.insertId, summary: preview.title };
}

const DOC_LABEL = { TAX_INVOICE: 'Tax invoice', QUOTATION: 'Quotation', PROFORMA: 'Proforma invoice', BILL_OF_SUPPLY: 'Bill of supply' };

const PROPOSE = {
  async propose_invoice(ctx, a) {
    const found = await findParties(ctx.company.id, a.partyName, ['CUSTOMER', 'BOTH']);
    const pick = pickOne(found, a.partyName, 'customer');
    if (pick.error && found.length > 1) return { error: pick.error };
    // Unknown customer: add them automatically together with the invoice.
    const newParty = pick.row ? null : { type: 'CUSTOMER', name: String(a.partyName).trim().slice(0, 160), stateCode: ctx.company.state_code };
    const party = pick.row || { id: null, name: newParty.name, state_code: ctx.company.state_code };
    const lines = [];
    for (const l of Array.isArray(a.items) ? a.items : []) {
      const qty = n(l.qty);
      if (!(qty > 0)) return { error: `Quantity for "${l.itemName}" must be above zero.` };
      const found = await findItems(ctx.company.id, l.itemName);
      const ip = pickOne(found, l.itemName, 'item');
      if (ip.error && found.length > 1) return { error: ip.error };
      const it = ip.row;
      let usual = null;
      if ((l.rate === undefined || l.rate === null) && it && party.id) {
        const [lr] = await query(
          `SELECT l2.rate FROM sales_invoice_items l2 JOIN sales_invoices s2 ON s2.id = l2.invoice_id
           WHERE s2.company_id = ? AND s2.party_id = ? AND l2.item_id = ? AND s2.status <> 'CANCELLED' ORDER BY s2.invoice_date DESC, s2.id DESC LIMIT 1`,
          [ctx.company.id, party.id, it.id]
        );
        if (lr) usual = n(lr.rate);
      }
      // Rate: what the user said, else what this customer was charged last time, else the item's sale price.
      const rate = l.rate !== undefined && l.rate !== null ? n(l.rate) : usual ?? n(it?.sale_price);
      const gstRate = l.gstRate !== undefined && l.gstRate !== null ? n(l.gstRate) : it ? n(it.gst_rate) : null;
      if (!it && (!(rate > 0) || gstRate === null)) return { error: `"${l.itemName}" is not in the item list. Ask the user for its rate and GST %, or offer to add the item.` };
      if (!(rate > 0)) return { error: `"${it.name}" has no sale price. Ask the user for the rate.` };
      lines.push({
        itemId: it?.id || null,
        itemName: it?.name || String(l.itemName).slice(0, 200),
        hsnSac: it?.hsn_sac || '',
        unit: it?.unit || 'Nos',
        qty,
        rate,
        discountPct: 0,
        gstRate,
        lineType: it?.item_type === 'SERVICE' ? 'SERVICE' : 'GOODS',
      });
    }
    if (!lines.length) return { error: 'Add at least one item line.' };
    const nonGst = isNonGstCompany(ctx.company);
    let docType = DOC_LABEL[a.docType] ? a.docType : 'TAX_INVOICE';
    if (nonGst && GST_ONLY_DOC_TYPES.includes(docType)) docType = 'BILL_OF_SUPPLY';
    const invoiceDate = isDate(a.invoiceDate) ? a.invoiceDate : todayIST();
    const target = aiTargetBranch(ctx.branch, a.branch);
    if (target.error) return { error: target.error };
    const taxable = round2(lines.reduce((s, l) => s + l.qty * l.rate, 0));
    const tax = nonGst ? 0 : round2(lines.reduce((s, l) => s + (l.qty * l.rate * l.gstRate) / 100, 0));
    return saveProposal(
      ctx,
      'INVOICE',
      'POST',
      '/sales',
      { docType, partyId: party.id, newParty: newParty || undefined, invoiceDate, status: 'DRAFT', placeOfSupplyCode: party.state_code || ctx.company.state_code, items: lines, notes: a.notes ? String(a.notes).slice(0, 1000) : undefined, branchId: target.id || undefined },
      {
        title: `${DOC_LABEL[docType]} (draft) for ${party.name}`,
        rows: [...(newParty ? [['Customer', `${party.name} (new, will be added)`]] : []), ...(target.name ? [['Branch', target.name]] : []), ['Date', invoiceDate], ...lines.map((l) => [`${l.itemName}${l.itemId ? '' : ' (new line)'}`, nonGst ? `${l.qty} ${l.unit} × ${inr(l.rate)}` : `${l.qty} ${l.unit} × ${inr(l.rate)} + ${l.gstRate}% GST`]), ['Taxable value', inr(taxable)], ['GST', inr(tax)]],
        total: round2(taxable + tax),
        note: 'Saved as a draft. Open it to review and finalize.',
      }
    );
  },
  async propose_payment(ctx, a) {
    const dir = a.direction === 'OUTGOING' ? 'OUTGOING' : 'INCOMING';
    const pick = pickOne(await findParties(ctx.company.id, a.partyName, dir === 'INCOMING' ? ['CUSTOMER', 'BOTH'] : ['VENDOR', 'BOTH']), a.partyName, dir === 'INCOMING' ? 'customer' : 'vendor');
    if (pick.error) return { error: pick.error };
    const amount = round2(a.amount);
    if (!(amount > 0)) return { error: 'Amount must be above zero.' };
    const mode = PAYMENT_MODES.includes(a.paymentMode) ? a.paymentMode : 'UPI';
    const date = isDate(a.paymentDate) ? a.paymentDate : todayIST();
    return saveProposal(
      ctx,
      'PAYMENT',
      'POST',
      '/payments',
      { direction: dir, partyId: pick.row.id, amount, paymentMode: mode, paymentDate: date, referenceNo: a.referenceNo ? String(a.referenceNo).slice(0, 80) : undefined, autoAllocate: true },
      {
        title: dir === 'INCOMING' ? `Payment received from ${pick.row.name}` : `Payment made to ${pick.row.name}`,
        rows: [['Date', date], ['Mode', mode.replace('_', '/')], ...(a.referenceNo ? [['Reference', String(a.referenceNo)]] : []), ['Applied to', 'Oldest open invoices first; any extra stays as advance']],
        total: amount,
      }
    );
  },
  async propose_expense(ctx, a) {
    const taxable = round2(a.taxableAmount);
    if (!(taxable > 0)) return { error: 'Amount must be above zero.' };
    const gstRate = n(a.gstRate);
    const mode = PAYMENT_MODES.includes(a.paymentMode) ? a.paymentMode : 'UPI';
    const date = isDate(a.expenseDate) ? a.expenseDate : todayIST();
    const total = round2(taxable * (1 + gstRate / 100));
    const target = aiTargetBranch(ctx.branch, a.branch);
    if (target.error) return { error: target.error };
    return saveProposal(
      ctx,
      'EXPENSE',
      'POST',
      '/expenses',
      { category: String(a.category || 'Office & Operations').slice(0, 80), vendorName: String(a.vendorName).slice(0, 160), taxableAmount: taxable, gstRate, itcEligible: gstRate > 0, paymentMode: mode, expenseDate: date, notes: a.notes ? String(a.notes).slice(0, 500) : '', branchId: target.id || undefined },
      { title: `Expense: ${a.category} — ${a.vendorName}`, rows: [...(target.name ? [['Branch', target.name]] : []), ['Date', date], ['Amount', inr(taxable)], ['GST', `${gstRate}%`], ['Paid by', mode.replace('_', '/')]], total }
    );
  },
  async propose_party(ctx, a) {
    const name = String(a.name || '').trim();
    if (!name) return { error: 'Name is required.' };
    const dup = (await findParties(ctx.company.id, name)).find((p) => p.name.toLowerCase() === name.toLowerCase());
    if (dup) return { error: `"${dup.name}" already exists as a ${dup.type.toLowerCase()}.` };
    const gstin = a.gstin ? String(a.gstin).toUpperCase().replace(/\s/g, '') : '';
    if (gstin && !/^[0-9]{2}[A-Z0-9]{13}$/.test(gstin)) return { error: 'That GSTIN does not look valid (15 characters, starting with the 2-digit state code). Ask the user to check it.' };
    const stateCode = gstin ? gstin.slice(0, 2) : /^\d{2}$/.test(String(a.stateCode || '')) ? a.stateCode : ctx.company.state_code;
    const type = ['CUSTOMER', 'VENDOR', 'BOTH'].includes(a.type) ? a.type : 'CUSTOMER';
    return saveProposal(
      ctx,
      'PARTY',
      'POST',
      '/parties',
      { type, name, gstin: gstin || undefined, phone: a.phone || undefined, email: a.email || undefined, stateCode },
      { title: `New ${type.toLowerCase()}: ${name}`, rows: [['GSTIN', gstin || 'Unregistered'], ['State code', stateCode], ...(a.phone ? [['Phone', String(a.phone)]] : []), ...(a.email ? [['Email', String(a.email)]] : [])] }
    );
  },
  async propose_item(ctx, a) {
    const name = String(a.name || '').trim();
    if (!name) return { error: 'Item name is required.' };
    const dup = (await findItems(ctx.company.id, name)).find((i) => i.name.toLowerCase() === name.toLowerCase());
    if (dup) return { error: `"${dup.name}" already exists.` };
    if (!(n(a.salePrice) > 0)) return { error: 'Ask the user for the sale price (it must be more than 0).' };
    const itemType = a.itemType === 'SERVICE' ? 'SERVICE' : 'GOODS';
    const body = { name, itemType, salePrice: n(a.salePrice), purchasePrice: n(a.purchasePrice), gstRate: a.gstRate === undefined ? 18 : n(a.gstRate), unit: a.unit || (itemType === 'SERVICE' ? 'Hrs' : 'Nos'), hsnSac: a.hsnSac || '', stockQty: itemType === 'GOODS' ? n(a.openingQty) : 0 };
    return saveProposal(ctx, 'ITEM', 'POST', '/items', body, {
      title: `New ${itemType === 'SERVICE' ? 'service' : 'product'}: ${name}`,
      rows: [['Sale price', inr(body.salePrice)], ['Purchase price', inr(body.purchasePrice)], ['GST', `${body.gstRate}%`], ['Unit', body.unit], ...(body.hsnSac ? [['HSN/SAC', body.hsnSac]] : []), ...(itemType === 'GOODS' ? [['Opening stock', String(body.stockQty)]] : [])],
    });
  },
  async propose_stock_adjustment(ctx, a) {
    const pick = pickOne((await findItems(ctx.company.id, a.itemName)).filter((i) => i.item_type === 'GOODS'), a.itemName, 'product');
    if (pick.error) return { error: pick.error };
    const qty = n(a.qty);
    if (!(qty >= 0) || (a.mode !== 'SET' && !(qty > 0))) return { error: 'Quantity must be above zero.' };
    const mode = ['ADD', 'REMOVE', 'SET'].includes(a.mode) ? a.mode : 'ADD';
    const reason = ADJUSTMENT_REASONS.includes(a.reason) ? a.reason : 'Other';
    const before = n(pick.row.stock_qty);
    const after = mode === 'SET' ? qty : mode === 'ADD' ? before + qty : before - qty;
    if (after < 0) return { error: `Only ${before} in stock; cannot remove ${qty}.` };
    return saveProposal(
      ctx,
      'STOCK',
      'POST',
      '/inventory/adjustments',
      { reason, notes: a.notes ? String(a.notes).slice(0, 500) : `Via TechX AI`, lines: [{ itemId: pick.row.id, mode, qty }] },
      { title: `Stock ${mode === 'SET' ? 'correction' : mode === 'ADD' ? 'added' : 'removed'}: ${pick.row.name}`, rows: [['Reason', reason], ['Stock now', String(before)], ['Stock after', String(after)]] }
    );
  },
};

export const TOOL_HANDLER_NAMES = () => [...Object.keys(READ), ...Object.keys(PROPOSE)];

/** Read tools that expose company financials; same gate as the Reports page. */
export const FINANCIAL_READ_TOOLS = new Set(['party_balance', 'business_summary', 'branch_comparison', 'overdue_invoices', 'payment_reminders']);

async function runToolDb(ctx, name, args) {
  try {
    if (FINANCIAL_READ_TOOLS.has(name) && !(ctx.company?.permissions || []).includes('reports.view')) {
      return { error: 'Your role does not allow viewing balances or financial reports. Ask the workspace owner for access.' };
    }
    if (READ[name]) return await READ[name](ctx, args || {});
    if (PROPOSE[name]) return await PROPOSE[name](ctx, args || {});
    return { error: `Unknown tool ${name}` };
  } catch (err) {
    return { error: `Tool failed: ${err.message}` };
  }
}

// ------------------------------------------------------------- model adapters
async function callGeminiApi(system, contents) {
  const modelId = env.geminiModel || 'gemini-2.5-flash';
  const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(modelId)}:generateContent?key=${encodeURIComponent(env.geminiApiKey)}`, {
    method: 'POST',
    signal: AbortSignal.timeout(45000),
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      systemInstruction: { parts: [{ text: system }] },
      contents,
      tools: [{ functionDeclarations: TOOLS }],
      generationConfig: { temperature: 0.2 },
    }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(data?.error?.message || `AI service error ${res.status}`), { status: 502 });
  const content = data?.candidates?.[0]?.content || { role: 'model', parts: [] };
  return { modelId, content, tokens: n(data?.usageMetadata?.totalTokenCount) };
}

async function callOpenAIApi(messages) {
  const modelId = env.openaiModel || 'gpt-4o';
  const res = await fetch('https://api.openai.com/v1/chat/completions', {
    method: 'POST',
    signal: AbortSignal.timeout(45000),
    headers: { Authorization: `Bearer ${env.openaiApiKey}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ model: modelId, temperature: 0.2, messages, tools: TOOLS.map((t) => ({ type: 'function', function: t })) }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(data?.error?.message || `AI service error ${res.status}`), { status: 502 });
  return { modelId, message: data?.choices?.[0]?.message || { role: 'assistant', content: '' }, tokens: n(data?.usage?.total_tokens) };
}

/**
 * history: [{ role: 'user' | 'assistant', text }] (last turn is the new user message).
 * Returns { reply, actions, provider, modelId, tokens }.
 */
export async function runAgent({ company, user, history, branch = null }, deps = {}) {
  // deps lets tests and the eval script swap the model calls and the tools (no DB, no network).
  const { callGemini = callGeminiApi, callOpenAI = callOpenAIApi, runTool = runToolDb, provider = resolveAiProvider() } = deps;
  if (!provider) throw Object.assign(new Error('The AI assistant is not configured yet.'), { status: 503 });
  const ctx = { company, user, branch, actions: [], reminders: null };
  const system = systemPrompt(company, branch);
  const turns = history.slice(-12).map((m) => ({ role: m.role === 'assistant' ? 'assistant' : 'user', text: String(m.text || '').slice(0, 4000) })).filter((m) => m.text);
  let tokens = 0;
  let reply = '';
  let modelId = null;

  if (provider === 'gemini') {
    const contents = turns.map((m) => ({ role: m.role === 'assistant' ? 'model' : 'user', parts: [{ text: m.text }] }));
    for (let step = 0; step < MAX_STEPS; step++) {
      const out = await callGemini(system, contents);
      modelId = out.modelId;
      tokens += out.tokens;
      const parts = out.content.parts || [];
      contents.push({ role: 'model', parts });
      const calls = parts.filter((p) => p.functionCall);
      const text = parts.filter((p) => p.text && !p.thought).map((p) => p.text).join('').trim();
      if (!calls.length) {
        reply = text;
        break;
      }
      const responses = [];
      for (const c of calls) {
        responses.push({ functionResponse: { name: c.functionCall.name, response: await runTool(ctx, c.functionCall.name, c.functionCall.args) } });
      }
      contents.push({ role: 'user', parts: responses });
      reply = text;
    }
  } else {
    const messages = [{ role: 'system', content: system }, ...turns.map((m) => ({ role: m.role, content: m.text }))];
    for (let step = 0; step < MAX_STEPS; step++) {
      const out = await callOpenAI(messages);
      modelId = out.modelId;
      tokens += out.tokens;
      const msg = out.message;
      messages.push(msg);
      if (!msg.tool_calls?.length) {
        reply = String(msg.content || '').trim();
        break;
      }
      for (const c of msg.tool_calls) {
        let args = {};
        try {
          args = JSON.parse(c.function.arguments || '{}');
        } catch {
          args = {};
        }
        const result = await runTool(ctx, c.function.name, args);
        messages.push({ role: 'tool', tool_call_id: c.id, content: JSON.stringify(result) });
      }
      reply = String(msg.content || '').trim();
    }
  }
  if (!reply) reply = ctx.actions.length ? 'Please check the details below and tap Confirm.' : 'Sorry, I could not work that out. Could you rephrase?';
  return { reply, actions: ctx.actions, reminders: ctx.reminders, provider, modelId, tokens };
}

import { query } from '../db/pool.js';
import { round2 } from './gstEngine.js';
import { SALES_DOC_TYPES, sqlList } from './docTypes.js';
import { fyLabelForDate, fyRange } from './financialYearService.js';

/**
 * Simple books for small businesses, built on top of the billing data:
 *
 *  - ledger_accounts: cash, bank, capital, loans, fixed / other assets, other
 *    liabilities and "GST paid" — each with an opening balance.
 *  - account_entries: money moved between two accounts (capital introduced,
 *    drawings, loan received / repaid, asset bought, GST paid, cash ↔ bank).
 *  - Customer receipts / vendor payouts and expenses hit the cash or bank
 *    account they were paid through (CASH mode → default cash, others →
 *    default bank, unless an account was chosen).
 *
 * From these and the sales / purchase documents we derive the cash & bank
 * book, a trading P&L (with opening and closing stock) and a balance sheet.
 * Every figure uses the same sources as the party ledgers, so the balance
 * sheet balances except for any gap in the opening balances, which is shown
 * as "Difference in opening balances" (as Tally does).
 */

export const ACCOUNT_KINDS = {
  CASH: { label: 'Cash', side: 'ASSET', money: true },
  BANK: { label: 'Bank', side: 'ASSET', money: true },
  CAPITAL: { label: 'Capital', side: 'LIABILITY' },
  LOAN: { label: 'Loan (borrowed)', side: 'LIABILITY' },
  FIXED_ASSET: { label: 'Fixed asset', side: 'ASSET' },
  OTHER_ASSET: { label: 'Other asset (deposits, loans given)', side: 'ASSET' },
  OTHER_LIABILITY: { label: 'Other liability (provisions, payables)', side: 'LIABILITY' },
  DUTIES_TAXES: { label: 'GST / taxes paid to government', side: 'ASSET' },
};

/** Ready-made entry types for the "Add entry" form: which kinds may be on each side. */
export const ENTRY_TYPES = {
  CAPITAL_IN: { label: 'Capital introduced', from: ['CAPITAL'], to: ['CASH', 'BANK'] },
  DRAWINGS: { label: 'Drawings (owner withdrawal)', from: ['CASH', 'BANK'], to: ['CAPITAL'] },
  LOAN_IN: { label: 'Loan received', from: ['LOAN'], to: ['CASH', 'BANK'] },
  LOAN_REPAY: { label: 'Loan repaid', from: ['CASH', 'BANK'], to: ['LOAN'] },
  ASSET_BUY: { label: 'Fixed asset bought', from: ['CASH', 'BANK'], to: ['FIXED_ASSET', 'OTHER_ASSET'] },
  ASSET_SALE: { label: 'Asset sold / deposit returned', from: ['FIXED_ASSET', 'OTHER_ASSET'], to: ['CASH', 'BANK'] },
  GST_PAID: { label: 'GST / tax paid to government', from: ['CASH', 'BANK'], to: ['DUTIES_TAXES'] },
  CONTRA: { label: 'Cash ↔ bank transfer', from: ['CASH', 'BANK'], to: ['CASH', 'BANK'] },
  OTHER: { label: 'Other', from: Object.keys(ACCOUNT_KINDS), to: Object.keys(ACCOUNT_KINDS) },
};

const DEFAULTS = [
  ['Cash in hand', 'CASH'],
  ['Bank account', 'BANK'],
  ['Capital account', 'CAPITAL'],
  ['GST paid to government', 'DUTIES_TAXES'],
];

const SALES_SQL = sqlList(SALES_DOC_TYPES);
const isAsset = (kind) => (ACCOUNT_KINDS[kind]?.side || 'ASSET') === 'ASSET';
const n = (v) => Number(v || 0);
const prevDay = (ymd) => new Date(Date.parse(`${ymd}T00:00:00Z`) - 86400000).toISOString().slice(0, 10);

/** Creates the default accounts the first time a company opens its books. */
export async function ensureDefaultAccounts(companyId) {
  const have = await query(`SELECT kind FROM ledger_accounts WHERE company_id = ? AND is_default = 1`, [companyId]);
  const kinds = new Set(have.map((r) => r.kind));
  for (const [name, kind] of DEFAULTS) {
    if (!kinds.has(kind)) {
      await query(`INSERT INTO ledger_accounts (company_id, name, kind, is_default) VALUES (?, ?, ?, 1)`, [companyId, name, kind]);
    }
  }
  return query(`SELECT * FROM ledger_accounts WHERE company_id = ? ORDER BY FIELD(kind, 'CASH','BANK','CAPITAL','LOAN','FIXED_ASSET','OTHER_ASSET','OTHER_LIABILITY','DUTIES_TAXES'), is_default DESC, id`, [companyId]);
}

/**
 * SQL expression giving the cash/bank account a payment or expense went through:
 * the account picked on it, else its branch's own cash / bank account (the first
 * active one of that kind assigned to the branch), else the company default.
 */
function moneyAccountSql(alias, d) {
  const pick = (kind, fallback) => {
    const cases = [...d.byBranch.entries()].filter(([, v]) => v[kind]).map(([bid, v]) => `WHEN ${Number(bid)} THEN ${Number(v[kind])}`);
    return cases.length ? `CASE ${alias}.branch_id ${cases.join(' ')} ELSE ${Number(fallback)} END` : String(Number(fallback));
  };
  return `COALESCE(${alias}.account_id, CASE WHEN UPPER(${alias}.payment_mode) = 'CASH' THEN ${pick('cash', d.cash.id)} ELSE ${pick('bank', d.bank.id)} END)`;
}

async function defaults(companyId) {
  const accounts = await ensureDefaultAccounts(companyId);
  const def = (k) => accounts.find((a) => a.kind === k && a.is_default) || accounts.find((a) => a.kind === k && !a.branch_id) || accounts.find((a) => a.kind === k);
  // Each branch's own cash / bank account (lowest id first), used when a payment names none.
  // The head office keeps using the company's default accounts.
  const [ho] = await query(`SELECT id FROM branches WHERE company_id = ? AND is_default = 1 LIMIT 1`, [companyId]).catch(() => []);
  const byBranch = new Map();
  for (const a of [...accounts].sort((x, y) => x.id - y.id)) {
    if (!a.branch_id || (ho && Number(a.branch_id) === Number(ho.id)) || !Number(a.active ?? 1) || (a.kind !== 'CASH' && a.kind !== 'BANK')) continue;
    const slot = byBranch.get(Number(a.branch_id)) || {};
    const key = a.kind === 'CASH' ? 'cash' : 'bank';
    if (!slot[key]) slot[key] = a.id;
    byBranch.set(Number(a.branch_id), slot);
  }
  return { accounts, cash: def('CASH'), bank: def('BANK'), capital: def('CAPITAL'), taxes: def('DUTIES_TAXES'), byBranch };
}

/** Balance of every account on `asOf` (inclusive). Asset accounts: debit balance; liabilities: credit balance. */
export async function accountBalances(companyId, asOf) {
  const d = await defaults(companyId);
  const { accounts } = d;
  const flows = new Map(accounts.map((a) => [a.id, 0]));
  const add = (id, v) => flows.set(Number(id), round2((flows.get(Number(id)) || 0) + n(v)));

  const pay = await query(
    `SELECT ${moneyAccountSql('p', d)} AS acc, SUM(CASE WHEN p.direction = 'INCOMING' THEN p.amount ELSE -p.amount END) AS net
     FROM payments p WHERE p.company_id = ? AND p.payment_date <= ? GROUP BY acc`,
    [companyId, asOf]
  );
  for (const r of pay) add(r.acc, r.net);
  const exp = await query(
    `SELECT ${moneyAccountSql('e', d)} AS acc, SUM(COALESCE(e.net_payable, e.total_amount - e.tds_amount)) AS out_amt
     FROM expenses e WHERE e.company_id = ? AND e.expense_date <= ? GROUP BY acc`,
    [companyId, asOf]
  );
  for (const r of exp) add(r.acc, -n(r.out_amt));
  const ent = await query(`SELECT from_account_id, to_account_id, amount FROM account_entries WHERE company_id = ? AND entry_date <= ?`, [companyId, asOf]);
  const kindOf = new Map(accounts.map((a) => [a.id, a.kind]));
  for (const e of ent) {
    const amt = n(e.amount);
    add(e.to_account_id, isAsset(kindOf.get(e.to_account_id)) ? amt : -amt);
    add(e.from_account_id, isAsset(kindOf.get(e.from_account_id)) ? -amt : amt);
  }
  return accounts.map((a) => ({ ...a, balance: round2(n(a.opening_balance) + (flows.get(a.id) || 0)) }));
}

/**
 * Net quantity that came IN per item strictly after `afterDate` (null = all
 * movements ever). Stock on a date = current stock − movements after it.
 */
async function stockMovementsAfter(companyId, afterDate) {
  const cond = (col) => (afterDate ? `AND ${col} > ?` : '');
  const p = (extra = []) => (afterDate ? [companyId, afterDate, ...extra] : [companyId, ...extra]);
  const net = new Map();
  const add = (rows, sign) => rows.forEach((r) => net.set(r.item_id, n(net.get(r.item_id)) + sign * n(r.q)));
  add(await query(
    `SELECT l.item_id, SUM(l.qty) q FROM sales_invoice_items l JOIN sales_invoices s ON s.id = l.invoice_id
     WHERE s.company_id = ? ${cond('s.invoice_date')} AND s.status = 'FINALIZED' AND s.doc_type IN (${SALES_SQL}) AND l.item_id IS NOT NULL GROUP BY l.item_id`, p()), -1);
  add(await query(
    `SELECT l.item_id, SUM(l.qty) q FROM sales_invoice_items l JOIN sales_invoices s ON s.id = l.invoice_id
     WHERE s.company_id = ? ${cond('s.invoice_date')} AND s.status = 'FINALIZED' AND s.doc_type = 'CREDIT_NOTE' AND s.returns_stock = 1 AND l.item_id IS NOT NULL GROUP BY l.item_id`, p()), 1);
  add(await query(
    `SELECT l.item_id, SUM(l.qty) q FROM purchase_bill_items l JOIN purchase_bills b ON b.id = l.bill_id
     WHERE b.company_id = ? ${cond('b.bill_date')} AND b.status = 'APPROVED' AND l.item_id IS NOT NULL GROUP BY l.item_id`, p()), 1);
  add(await query(
    `SELECT l.item_id, SUM(l.qty) q FROM purchase_return_items l JOIN purchase_returns r ON r.id = l.return_id
     WHERE r.company_id = ? ${cond('r.return_date')} AND r.status = 'APPROVED' AND l.item_id IS NOT NULL GROUP BY l.item_id`, p()), -1);
  add(await query(
    `SELECT l.item_id, SUM(l.qty_change) q FROM stock_adjustment_items l JOIN stock_adjustments a ON a.id = l.adjustment_id
     WHERE a.company_id = ? ${cond('a.adj_date')} AND a.status = 'POSTED' AND a.reason <> 'Opening stock' GROUP BY l.item_id`, p()), 1);
  // "Opening stock" adjustments are not movements: that stock was there when the books began.
  return net;
}

/**
 * Stock value at the end of `date` (null = before any recorded movement, i.e.
 * the opening stock), at weighted average cost.
 */
export async function stockValueAt(companyId, date) {
  const items = await query(`SELECT id, name, stock_qty, purchase_price FROM items WHERE company_id = ? AND item_type = 'GOODS'`, [companyId]);
  const after = await stockMovementsAfter(companyId, date);
  // Weighted average cost: opening quantity at the item's purchase price plus every
  // purchase up to the date at its actual rate. Falls back to the purchase price.
  const avg = new Map();
  if (date) {
    const bought = await query(
      `SELECT l.item_id, SUM(l.qty) AS q, SUM(l.taxable_amount) AS v FROM purchase_bill_items l JOIN purchase_bills b ON b.id = l.bill_id
       WHERE b.company_id = ? AND b.status = 'APPROVED' AND b.bill_date <= ? AND l.item_id IS NOT NULL AND l.qty > 0 GROUP BY l.item_id`,
      [companyId, date]
    );
    const opening = await stockMovementsAfter(companyId, null);
    const itemById = new Map(items.map((it) => [it.id, it]));
    for (const b of bought) {
      const it = itemById.get(b.item_id);
      if (!it) continue;
      const openQty = Math.max(0, n(it.stock_qty) - n(opening.get(it.id)));
      const q = openQty + n(b.q);
      if (q > 0) avg.set(it.id, round2((openQty * n(it.purchase_price) + n(b.v)) / q));
    }
  }
  let value = 0;
  const lines = [];
  for (const it of items) {
    const qty = Math.max(0, n(it.stock_qty) - n(after.get(it.id)));
    const rate = avg.has(it.id) ? avg.get(it.id) : n(it.purchase_price);
    const v = round2(qty * rate);
    value += v;
    if (qty) lines.push({ item: it.name, qty, rate, value: v });
  }
  return { value: round2(value), lines, method: 'Weighted average cost' };
}

/** Trading + profit & loss for [from, to]; from = null means "since the books began". */
export async function tradingProfit(companyId, from, to) {
  const range = from ? 'BETWEEN ? AND ?' : '<= ?';
  const rp = (extra = []) => (from ? [companyId, from, to, ...extra] : [companyId, to, ...extra]);
  const [s] = await query(
    `SELECT COALESCE(SUM(CASE WHEN doc_type = 'CREDIT_NOTE' THEN 0 WHEN doc_type = 'DEBIT_NOTE' THEN 0 ELSE grand_total - (cgst_total + sgst_total + igst_total) END), 0) AS sales,
            COALESCE(SUM(CASE WHEN doc_type = 'DEBIT_NOTE' THEN grand_total - (cgst_total + sgst_total + igst_total) ELSE 0 END), 0) AS dn,
            COALESCE(SUM(CASE WHEN doc_type = 'CREDIT_NOTE' THEN grand_total - (cgst_total + sgst_total + igst_total) ELSE 0 END), 0) AS cn
     FROM sales_invoices WHERE company_id = ? AND invoice_date ${range} AND status = 'FINALIZED' AND doc_type IN (${SALES_SQL}, 'CREDIT_NOTE', 'DEBIT_NOTE')`,
    rp()
  );
  const [b] = await query(
    `SELECT COALESCE(SUM(grand_total - (cgst_total + sgst_total + igst_total)), 0) AS amt FROM purchase_bills WHERE company_id = ? AND bill_date ${range} AND status = 'APPROVED'`,
    rp()
  );
  const [r] = await query(
    `SELECT COALESCE(SUM(grand_total - (cgst_total + sgst_total + igst_total)), 0) AS amt FROM purchase_returns WHERE company_id = ? AND return_date ${range} AND status = 'APPROVED'`,
    rp()
  );
  const cats = await query(
    `SELECT category, SUM(taxable_amount + CASE WHEN itc_eligible = 1 THEN 0 ELSE cgst_amount + sgst_amount + igst_amount END) AS amt
     FROM expenses WHERE company_id = ? AND expense_date ${range} GROUP BY category ORDER BY amt DESC`,
    rp()
  );
  const opening = await stockValueAt(companyId, from ? prevDay(from) : null);
  const closing = await stockValueAt(companyId, to);
  const netSales = round2(n(s.sales) + n(s.dn) - n(s.cn));
  const netPurchases = round2(n(b.amt) - n(r.amt));
  const cogs = round2(opening.value + netPurchases - closing.value);
  const gross = round2(netSales - cogs);
  const expenses = round2(cats.reduce((t, c) => t + n(c.amt), 0));
  return {
    sales: round2(n(s.sales)), debitNotes: round2(n(s.dn)), creditNotes: round2(n(s.cn)), netSales,
    purchases: round2(n(b.amt)), purchaseReturns: round2(n(r.amt)), netPurchases,
    openingStock: opening.value, closingStock: closing.value, cogs, grossProfit: gross,
    expenseLines: cats.map((c) => ({ category: c.category, amount: round2(c.amt) })), expenses,
    netProfit: round2(gross - expenses),
  };
}

/** Net balance of every party on a date: positive = they owe us (debtor), negative = we owe them. */
export async function partyBalances(companyId, asOf) {
  const rows = await query(
    `SELECT p.id, p.name, p.opening_balance,
       COALESCE((SELECT SUM(CASE WHEN s.doc_type = 'CREDIT_NOTE' THEN -s.grand_total ELSE s.grand_total END) FROM sales_invoices s
                 WHERE s.party_id = p.id AND s.status = 'FINALIZED' AND s.doc_type IN (${SALES_SQL}, 'CREDIT_NOTE', 'DEBIT_NOTE') AND s.invoice_date <= ?), 0) AS sales,
       COALESCE((SELECT SUM(b.grand_total) FROM purchase_bills b WHERE b.vendor_id = p.id AND b.status = 'APPROVED' AND b.bill_date <= ?), 0) AS bills,
       COALESCE((SELECT SUM(r.grand_total) FROM purchase_returns r WHERE r.vendor_id = p.id AND r.status = 'APPROVED' AND r.return_date <= ?), 0) AS rets,
       COALESCE((SELECT SUM(CASE WHEN x.direction = 'INCOMING' THEN -x.amount ELSE x.amount END) FROM payments x WHERE x.party_id = p.id AND x.payment_date <= ?), 0) AS pays
     FROM parties p WHERE p.company_id = ?`,
    [asOf, asOf, asOf, asOf, companyId]
  );
  return rows.map((r) => ({ id: r.id, name: r.name, opening: n(r.opening_balance), balance: round2(n(r.opening_balance) + n(r.sales) - n(r.bills) + n(r.rets) + n(r.pays)) }));
}

/** GST position on a date: output tax − input credit − tax paid. Positive = payable. */
export async function gstPosition(companyId, asOf, taxesAccountBalance = 0) {
  const [o] = await query(
    `SELECT COALESCE(SUM(CASE WHEN doc_type = 'CREDIT_NOTE' THEN -1 ELSE 1 END * (cgst_total + sgst_total + igst_total)), 0) AS tax
     FROM sales_invoices WHERE company_id = ? AND status = 'FINALIZED' AND doc_type IN (${SALES_SQL}, 'CREDIT_NOTE', 'DEBIT_NOTE') AND invoice_date <= ?`,
    [companyId, asOf]
  );
  const [b] = await query(`SELECT COALESCE(SUM(cgst_total + sgst_total + igst_total), 0) AS tax FROM purchase_bills WHERE company_id = ? AND status = 'APPROVED' AND bill_date <= ?`, [companyId, asOf]);
  const [r] = await query(`SELECT COALESCE(SUM(cgst_total + sgst_total + igst_total), 0) AS tax FROM purchase_returns WHERE company_id = ? AND status = 'APPROVED' AND return_date <= ?`, [companyId, asOf]);
  const [e] = await query(
    `SELECT COALESCE(SUM(CASE WHEN itc_eligible = 1 THEN cgst_amount + sgst_amount + igst_amount ELSE 0 END), 0) AS itc, COALESCE(SUM(tds_amount), 0) AS tds,
            COALESCE(SUM(CASE WHEN reverse_charge = 1 THEN cgst_amount + sgst_amount + igst_amount ELSE 0 END), 0) AS rcm
     FROM expenses WHERE company_id = ? AND expense_date <= ?`,
    [companyId, asOf]
  );
  // GST on advances for services not yet adjusted against an invoice.
  const [adv] = await query(
    `SELECT COALESCE(SUM((p.amount - COALESCE((SELECT SUM(a.amount) FROM payment_allocations a WHERE a.payment_id = p.id AND a.allocated_on <= ?), 0)) * p.advance_gst_rate / (100 + p.advance_gst_rate)), 0) AS tax
     FROM payments p WHERE p.company_id = ? AND p.advance_gst_rate > 0 AND p.payment_date <= ?`,
    [asOf, companyId, asOf]
  );
  const output = round2(n(o.tax) + n(e.rcm) + n(adv.tax)); // reverse-charge and advance tax are our liability
  const input = round2(n(b.tax) - n(r.tax) + n(e.itc));
  return { output, input, paid: round2(taxesAccountBalance), net: round2(output - input - taxesAccountBalance), tdsPayable: round2(n(e.tds)) };
}

/**
 * Balance sheet as on `asOf`, with the trading P&L of the financial year up to
 * that date. Liabilities side includes capital + profit; any mismatch from
 * incomplete opening balances is shown as a separate line.
 */
export async function balanceSheet(companyId, asOf) {
  const fy = fyLabelForDate(asOf);
  const fyStart = fyRange(fy).from;
  const [accounts, parties, stock, current, earlier, booksOpeningStock] = await Promise.all([
    accountBalances(companyId, asOf),
    partyBalances(companyId, asOf),
    stockValueAt(companyId, asOf),
    tradingProfit(companyId, fyStart, asOf),
    tradingProfit(companyId, null, prevDay(fyStart)),
    stockValueAt(companyId, null),
  ]);
  const byKind = (k) => accounts.filter((a) => a.kind === k);
  const sum = (list) => round2(list.reduce((t, a) => t + n(a.balance), 0));
  const taxesPaid = sum(byKind('DUTIES_TAXES'));
  const gst = await gstPosition(companyId, asOf, taxesPaid);

  const debtors = round2(parties.filter((p) => p.balance > 0).reduce((t, p) => t + p.balance, 0));
  const creditors = round2(parties.filter((p) => p.balance < 0).reduce((t, p) => t - p.balance, 0));

  const capitalAccounts = byKind('CAPITAL');
  const capital = sum(capitalAccounts);
  const loans = byKind('LOAN');
  const otherLiab = byKind('OTHER_LIABILITY');
  const fixed = byKind('FIXED_ASSET');
  const otherAssets = byKind('OTHER_ASSET');
  const money = accounts.filter((a) => ACCOUNT_KINDS[a.kind]?.money);

  const liabilities = [
    { group: 'Capital account', lines: [
      ...capitalAccounts.map((a) => ({ name: a.name, amount: n(a.balance) })),
      { name: 'Profit of earlier years', amount: earlier.netProfit },
      { name: `Net profit for ${fy} (to date)`, amount: current.netProfit },
    ] },
    { group: 'Loans', lines: loans.map((a) => ({ name: a.name, amount: n(a.balance) })) },
    { group: 'Current liabilities', lines: [
      { name: 'Sundry creditors (vendors & customer advances)', amount: creditors },
      ...(gst.net > 0 ? [{ name: 'GST payable (output − input credit − paid)', amount: gst.net }] : []),
      ...(gst.tdsPayable > 0 ? [{ name: 'TDS deducted, payable to government', amount: gst.tdsPayable }] : []),
      ...otherLiab.map((a) => ({ name: a.name, amount: n(a.balance) })),
    ] },
  ];
  const assets = [
    { group: 'Fixed assets', lines: fixed.map((a) => ({ name: a.name, amount: n(a.balance) })) },
    { group: 'Current assets', lines: [
      { name: 'Closing stock (weighted average cost)', amount: stock.value },
      { name: 'Sundry debtors (customers & vendor advances)', amount: debtors },
      ...(gst.net < 0 ? [{ name: 'GST input credit available', amount: -gst.net }] : []),
      ...otherAssets.map((a) => ({ name: a.name, amount: n(a.balance) })),
      ...money.map((a) => ({ name: a.name, amount: n(a.balance) })),
    ] },
  ];
  const total = (side) => round2(side.reduce((t, g) => t + g.lines.reduce((x, l) => x + n(l.amount), 0), 0));
  let totalL = total(liabilities);
  let totalA = total(assets);
  // Stock entered on items when the books began is owner's capital brought into the business. Without an
  // opening capital entry for it, credit it to capital (up to the gap) instead of showing it as a difference.
  let openingStockCapital = 0;
  const gap = round2(totalA - totalL);
  if (gap >= 0.01 && booksOpeningStock.value > 0) {
    openingStockCapital = round2(Math.min(gap, booksOpeningStock.value));
    liabilities[0].lines.splice(capitalAccounts.length, 0, { name: 'Opening stock brought in (capital)', amount: openingStockCapital });
    totalL = total(liabilities);
  }
  const difference = round2(totalA - totalL);
  if (Math.abs(difference) >= 0.01) {
    const line = { name: 'Difference in opening balances', amount: Math.abs(difference), difference: true };
    if (difference > 0) liabilities.push({ group: 'Opening balance difference', lines: [line] });
    else assets.push({ group: 'Opening balance difference', lines: [line] });
    totalL = total(liabilities);
    totalA = total(assets);
  }
  return { asOf, fy, liabilities, assets, totalLiabilities: totalL, totalAssets: totalA, difference, openingStockCapital, profit: current, gst, stock };
}

/**
 * Trial balance as on `asOf`: every ledger head with its debit or credit
 * balance for the financial year to date. Built from the same figures as the
 * balance sheet, so the two always agree (closing stock is not a ledger head).
 */
export async function trialBalance(companyId, asOf) {
  const bs = await balanceSheet(companyId, asOf);
  const p = bs.profit;
  const [accounts, parties] = await Promise.all([accountBalances(companyId, asOf), partyBalances(companyId, asOf)]);
  const fyStart = fyRange(bs.fy).from;
  const earlier = (bs.liabilities[0].lines.find((l) => l.name === 'Profit of earlier years') || {}).amount || 0;
  const rows = [];
  // sign > 0 → debit, < 0 → credit
  const add = (group, name, amount, debitNormal = true) => {
    const v = round2(debitNormal ? amount : -amount);
    if (Math.abs(v) < 0.01) return;
    rows.push({ group, name, debit: v > 0 ? v : 0, credit: v < 0 ? -v : 0 });
  };
  for (const a of accounts) {
    const debitNormal = !['CAPITAL', 'LOAN', 'OTHER_LIABILITY'].includes(a.kind);
    add(ACCOUNT_KINDS[a.kind]?.label || a.kind, a.name, n(a.balance), debitNormal);
  }
  add('Capital account', 'Opening stock brought in (capital)', bs.openingStockCapital || 0, false);
  add('Capital account', 'Profit / loss of earlier years', earlier, false);
  for (const x of parties) add(x.balance >= 0 ? 'Sundry debtors' : 'Sundry creditors', x.name, x.balance, true);
  add('Stock', `Opening stock (${fyStart})`, p.openingStock, true);
  add('Trading', 'Sales', p.sales, false);
  add('Trading', 'Debit notes (sales)', p.debitNotes, false);
  add('Trading', 'Credit notes / sales returns', p.creditNotes, true);
  add('Trading', 'Purchases', p.purchases, true);
  add('Trading', 'Purchase returns', p.purchaseReturns, false);
  for (const e of p.expenseLines) add('Indirect expenses', e.category || 'Other expenses', e.amount, true);
  add('Duties & taxes', 'GST (output − input credit − paid)', bs.gst.net + bs.gst.paid, false);
  add('Duties & taxes', 'TDS payable', bs.gst.tdsPayable, false);
  if (Math.abs(bs.difference) >= 0.01) add('Opening balance difference', 'Difference in opening balances', bs.difference, false);
  const totalDebit = round2(rows.reduce((t, r) => t + r.debit, 0));
  const totalCredit = round2(rows.reduce((t, r) => t + r.credit, 0));
  return { asOf, fy: bs.fy, closingStock: p.closingStock, rows, totalDebit, totalCredit, difference: round2(totalDebit - totalCredit) };
}

/** Cash / bank book for one account: opening, every movement in the range, closing. */
export async function accountStatement(companyId, accountId, from, to) {
  const d = await defaults(companyId);
  const { accounts } = d;
  const acc = accounts.find((a) => Number(a.id) === Number(accountId));
  if (!acc) throw Object.assign(new Error('Account not found.'), { status: 404 });
  const openingRow = (await accountBalances(companyId, prevDay(from))).find((a) => a.id === acc.id);
  const asset = isAsset(acc.kind);
  const rows = [];
  if (ACCOUNT_KINDS[acc.kind]?.money) {
    const pays = await query(
      `SELECT p.id, p.payment_date AS d, p.direction, p.amount, p.payment_mode, p.reference_no, pt.name AS party
       FROM payments p JOIN parties pt ON pt.id = p.party_id
       WHERE p.company_id = ? AND p.payment_date BETWEEN ? AND ? AND ${moneyAccountSql('p', d)} = ?`,
      [companyId, from, to, acc.id]
    );
    for (const p of pays) {
      rows.push({ source: 'PAYMENT', sourceId: p.id, date: p.d, type: p.direction === 'INCOMING' ? 'Receipt' : 'Payment', particulars: `${p.party} · ${p.payment_mode}${p.reference_no ? ` · ${p.reference_no}` : ''}`, inflow: p.direction === 'INCOMING' ? n(p.amount) : 0, outflow: p.direction === 'INCOMING' ? 0 : n(p.amount) });
    }
    const exps = await query(
      `SELECT e.id, e.expense_date AS d, e.category, e.vendor_name, COALESCE(e.net_payable, e.total_amount - e.tds_amount) AS amt
       FROM expenses e WHERE e.company_id = ? AND e.expense_date BETWEEN ? AND ? AND ${moneyAccountSql('e', d)} = ?`,
      [companyId, from, to, acc.id]
    );
    for (const e of exps) rows.push({ source: 'EXPENSE', sourceId: e.id, date: e.d, type: 'Expense', particulars: `${e.category} · ${e.vendor_name}`, inflow: 0, outflow: n(e.amt) });
  }
  const ents = await query(
    `SELECT ae.*, fa.name AS from_name, ta.name AS to_name FROM account_entries ae
     JOIN ledger_accounts fa ON fa.id = ae.from_account_id JOIN ledger_accounts ta ON ta.id = ae.to_account_id
     WHERE ae.company_id = ? AND ae.entry_date BETWEEN ? AND ? AND (ae.from_account_id = ? OR ae.to_account_id = ?)`,
    [companyId, from, to, acc.id, acc.id]
  );
  for (const e of ents) {
    const incoming = Number(e.to_account_id) === Number(acc.id);
    const label = ENTRY_TYPES[e.entry_type]?.label || 'Entry';
    const other = incoming ? e.from_name : e.to_name;
    const amt = n(e.amount);
    // For liability accounts "in" means the balance grows (e.g. more capital / loan).
    const grows = asset ? incoming : !incoming;
    rows.push({ source: 'ENTRY', sourceId: e.id, date: e.entry_date, type: label, particulars: `${incoming ? 'From' : 'To'} ${other}${e.narration ? ` · ${e.narration}` : ''}`, inflow: grows ? amt : 0, outflow: grows ? 0 : amt, entryId: e.id });
  }
  const ymd = (v) => (v instanceof Date ? v.toISOString().slice(0, 10) : String(v).slice(0, 10));
  rows.sort((a, b) => ymd(a.date).localeCompare(ymd(b.date)));
  let running = n(openingRow?.balance);
  const lines = rows.map((r) => {
    running = round2(running + r.inflow - r.outflow);
    return { ...r, date: ymd(r.date), balance: running };
  });
  return {
    account: acc,
    opening: round2(n(openingRow?.balance)),
    lines,
    totalIn: round2(lines.reduce((t, l) => t + l.inflow, 0)),
    totalOut: round2(lines.reduce((t, l) => t + l.outflow, 0)),
    closing: running,
  };
}

/**
 * Bank reconciliation for one bank / cash account up to `asOf`: every book
 * entry with the date it cleared in the bank (null = not yet in the bank
 * statement), and balance as per bank = books − deposits not yet cleared +
 * withdrawals not yet cleared.
 */
export async function bankReconciliation(companyId, accountId, from, asOf) {
  const st = await accountStatement(companyId, accountId, from, asOf);
  const marks = await query(`SELECT source, source_id, bank_date FROM bank_reconciliations WHERE company_id = ? AND account_id = ?`, [companyId, accountId]);
  const byKey = new Map(marks.map((m) => [`${m.source}:${m.source_id}`, m.bank_date ? String(m.bank_date instanceof Date ? m.bank_date.toISOString() : m.bank_date).slice(0, 10) : null]));
  const lines = st.lines.filter((l) => l.source).map((l) => {
    const bankDate = byKey.get(`${l.source}:${l.sourceId}`) || null;
    return { ...l, bankDate: bankDate && bankDate <= asOf ? bankDate : null };
  });
  // Entries before `from` that never cleared still affect the bank balance.
  const olderOpen = (await accountStatement(companyId, accountId, '2000-01-01', prevDay(from))).lines
    .filter((l) => l.source && !byKey.get(`${l.source}:${l.sourceId}`))
    .map((l) => ({ ...l, bankDate: null, older: true }));
  const all = [...olderOpen, ...lines];
  const unclearedIn = round2(all.filter((l) => !l.bankDate).reduce((t, l) => t + l.inflow, 0));
  const unclearedOut = round2(all.filter((l) => !l.bankDate).reduce((t, l) => t + l.outflow, 0));
  return {
    account: st.account,
    from,
    asOf,
    lines: all,
    booksBalance: st.closing,
    unclearedIn,
    unclearedOut,
    bankBalance: round2(st.closing - unclearedIn + unclearedOut),
  };
}

export async function saveBankDates(companyId, accountId, items) {
  let saved = 0;
  for (const it of items || []) {
    if (!['PAYMENT', 'EXPENSE', 'ENTRY'].includes(it.source) || !Number(it.sourceId)) continue;
    const d = it.bankDate && /^\d{4}-\d{2}-\d{2}$/.test(it.bankDate) ? it.bankDate : null;
    await query(
      `INSERT INTO bank_reconciliations (company_id, account_id, source, source_id, bank_date) VALUES (?, ?, ?, ?, ?)
       ON DUPLICATE KEY UPDATE bank_date = VALUES(bank_date), account_id = VALUES(account_id)`,
      [companyId, accountId, it.source, Number(it.sourceId), d]
    );
    saved += 1;
  }
  return saved;
}

import { answerAssistantQuery } from './assistantService.js';
import { accountBalances, gstPosition, tradingProfit } from './accountsService.js';
import { fyLabelForDate, fyRange, todayIST } from './financialYearService.js';
import { overdueReminders } from './aiAgentService.js';
import { query } from '../db/pool.js';
import { SALES_DOC_SQL } from './docTypes.js';

/**
 * Database-first answers for the AI chat. Plain English questions that simple
 * rules can answer exactly (dues, sales, expenses, stock, profit, GST, cash/bank)
 * are answered straight from the books — no AI call, no tokens, no credits.
 * Returns null when the message should go to the AI: requests to create or
 * record something, follow-ups that need the chat context, other languages,
 * or anything the rules do not recognise.
 */
const ACTION = /\b(add|make|create|record|enter|save|generate|raise|prepare|draft|new|adjust|remove|set|book|log|issue|send|got|received|receive|paid|pay|deposit|withdraw|update|change|edit|delete|cancel)\b/;
const FOLLOW_UP = /\b(it|that|this one|those|them|same|again|above|previous|yes|no|ok|okay|confirm)\b/;
const QUESTION = /\?|\b(how much|how many|what|which|who|show|list|tell|total|kitna|kitne|kaun|batao|compare|vs|versus|top|best|stock)\b/;
const inr = (v) => `₹${Number(v || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

export async function quickAnswer({ company, history }) {
  const last = String(history[history.length - 1]?.text || '').trim();
  const q = last.toLowerCase();
  if (!last || last.length > 200) return null;
  if (/[^\x00-\x7F₹]/.test(last.replace(/₹/g, ''))) return null; // Hindi / Gujarati script → AI
  // Payment reminders: "remind everyone overdue more than 30 days", "send payment reminders"
  if (/\b(remind|reminder|reminders|yaad)\b/.test(q) && !/\b(set|schedule|every|daily|weekly)\b/.test(q)) {
    const days = Number((q.match(/(\d+)\s*(day|din)/) || [])[1] || 1);
    const list = await overdueReminders(company.id, days);
    const total = list.reduce((t, c) => t + c.total, 0);
    return {
      reply: list.length
        ? `${list.length} customer(s) owe ${inr(total)} overdue by ${days > 1 ? `${days}+ days` : 'at least a day'}. Tap Send to open WhatsApp with a ready reminder for each.`
        : `No customer invoices are overdue by ${days > 1 ? `${days}+ days` : 'at least a day'}.`,
      records: [],
      reminders: list,
    };
  }
  const gstQuestion = /\bgst\b/.test(q) && /\b(how much|kitna|what|payable|liability)\b/.test(q) && !/\b(record|add|enter|save)\b/.test(q);
  if ((ACTION.test(q) && !gstQuestion) || !QUESTION.test(q)) return null;
  if (history.filter((m) => m.role === 'user').length > 1 && FOLLOW_UP.test(q)) return null;

  const to = todayIST();
  const from = fyRange(fyLabelForDate(to)).from;
  const fy = fyLabelForDate(to);

  if (/\b(profit|loss|margin|kamai|munafa)\b/.test(q)) {
    const t = await tradingProfit(company.id, from, to);
    return {
      reply: `${fy} so far: net sales ${inr(t.netSales)}, gross profit ${inr(t.grossProfit)}, expenses ${inr(t.expenses)} → net ${t.netProfit >= 0 ? 'profit' : 'loss'} of ${inr(Math.abs(t.netProfit))}.`,
      records: [{ id: 'pl', title: 'Trading and Profit & Loss', subtitle: `${from} to ${to}`, amount: t.netProfit, link: '/reports?view=business&report=profit-loss' }],
    };
  }
  if (/\bgst\b/.test(q) && /\b(pay|payable|liability|due|owe|net)\b/.test(q)) {
    const accounts = await accountBalances(company.id, to);
    const paid = accounts.filter((a) => a.kind === 'DUTIES_TAXES').reduce((s, a) => s + Number(a.balance || 0), 0);
    const g = await gstPosition(company.id, to, paid);
    return {
      reply: g.net >= 0
        ? `GST payable (all periods to date): ${inr(g.net)} — output ${inr(g.output)} minus input credit ${inr(g.input)} minus GST paid ${inr(g.paid)}.`
        : `You have ${inr(-g.net)} input credit carried forward (output ${inr(g.output)}, input credit ${inr(g.input)}, paid ${inr(g.paid)}).`,
      records: [{ id: 'g3b', title: 'GSTR-3B for this month', subtitle: 'Open the return', amount: g.net, link: '/reports?view=gst&tab=GSTR3B' }],
    };
  }
  if (/\b(cash|bank)\b/.test(q) && /\b(balance|in hand|how much|kitna)\b/.test(q)) {
    const accounts = (await accountBalances(company.id, to)).filter((a) => a.kind === 'CASH' || a.kind === 'BANK');
    return {
      reply: accounts.map((a) => `${a.name}: ${inr(a.balance)}`).join(' · ') || 'No cash or bank accounts yet.',
      records: [{ id: 'acc', title: 'Cash & bank book', subtitle: 'Accounts', amount: accounts.reduce((s, a) => s + Number(a.balance || 0), 0), link: '/accounts' }],
    };
  }

  const monthRange = (offset) => {
    const d = new Date(`${to}T00:00:00Z`);
    const start = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + offset, 1));
    const end = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + offset + 1, 0));
    return [start.toISOString().slice(0, 10), offset === 0 ? to : end.toISOString().slice(0, 10)];
  };
  const salesBetween = async ([a, b]) =>
    (await query(
      `SELECT COUNT(*) AS cnt, COALESCE(SUM(CASE WHEN doc_type = 'CREDIT_NOTE' THEN -1 ELSE 1 END * (grand_total - cgst_total - sgst_total - igst_total)), 0) AS amt
       FROM sales_invoices WHERE company_id = ? AND status = 'FINALIZED' AND doc_type IN (${SALES_DOC_SQL}, 'CREDIT_NOTE') AND invoice_date BETWEEN ? AND ?`,
      [company.id, a, b]
    ))[0];

  // This month vs last month
  if (/\b(this month)\b/.test(q) && /\b(last month|previous month)\b/.test(q) || /\b(compare|comparison|vs|versus|growth)\b/.test(q) && /\b(month|sales)\b/.test(q)) {
    const [cur, prev] = [monthRange(0), monthRange(-1)];
    const [a, b] = [await salesBetween(cur), await salesBetween(prev)];
    const change = Number(b.amt) ? ((Number(a.amt) - Number(b.amt)) / Number(b.amt)) * 100 : null;
    return {
      reply: `Sales this month (to date): ${inr(a.amt)} from ${a.cnt} invoice(s). Last month: ${inr(b.amt)} from ${b.cnt} invoice(s).${change === null ? '' : ` That is ${change >= 0 ? 'up' : 'down'} ${Math.abs(change).toFixed(1)}%.`} (Before GST, after credit notes.)`,
      records: [{ id: 'sales-m', title: 'Sales report', subtitle: `${cur[0]} to ${cur[1]}`, amount: Number(a.amt), link: '/reports?view=business' }],
    };
  }
  // Top customers
  if (/\b(top|best|biggest|largest|main)\b/.test(q) && /\b(customer|customers|client|clients|buyer|buyers)\b/.test(q)) {
    const rows = await query(
      `SELECT p.id, p.name, SUM(CASE WHEN s.doc_type = 'CREDIT_NOTE' THEN -1 ELSE 1 END * (s.grand_total - s.cgst_total - s.sgst_total - s.igst_total)) AS amt, COUNT(*) AS cnt
       FROM sales_invoices s JOIN parties p ON p.id = s.party_id
       WHERE s.company_id = ? AND s.status = 'FINALIZED' AND s.doc_type IN (${SALES_DOC_SQL}, 'CREDIT_NOTE') AND s.invoice_date BETWEEN ? AND ?
       GROUP BY p.id, p.name ORDER BY amt DESC LIMIT 5`,
      [company.id, from, to]
    );
    return {
      reply: rows.length ? `Top customers in ${fy} by sales (before GST):` : `No sales yet in ${fy}.`,
      records: rows.map((r) => ({ id: `c${r.id}`, title: r.name, subtitle: `${r.cnt} invoice(s)`, amount: Number(r.amt), link: '/parties' })),
    };
  }
  // Top / best-selling items
  if (/\b(top|best|most|fast|highest)\b/.test(q) && /\b(item|items|product|products|selling|sold|seller)\b/.test(q)) {
    const rows = await query(
      `SELECT COALESCE(l.item_id, 0) AS id, l.item_name AS name, SUM(l.qty) AS qty, SUM(l.taxable_amount) AS amt
       FROM sales_invoice_items l JOIN sales_invoices s ON s.id = l.invoice_id
       WHERE s.company_id = ? AND s.status = 'FINALIZED' AND s.doc_type IN (${SALES_DOC_SQL}) AND s.invoice_date BETWEEN ? AND ?
       GROUP BY COALESCE(l.item_id, 0), l.item_name ORDER BY amt DESC LIMIT 5`,
      [company.id, from, to]
    );
    return {
      reply: rows.length ? `Best-selling items in ${fy} (by value, before GST):` : `No item sales yet in ${fy}.`,
      records: rows.map((r, i) => ({ id: `i${r.id}-${i}`, title: r.name, subtitle: `${Number(r.qty).toLocaleString('en-IN')} sold`, amount: Number(r.amt), link: '/items' })),
    };
  }
  // Stock of a specific item: "stock of havells switch", "how many polycab wire left"
  const stockMatch = q.match(/\bstock (?:of|for) (.+?)\??$/) || q.match(/\bhow (?:many|much) (.+?) (?:left|in stock|available|remaining)\b/);
  if (stockMatch) {
    const name = stockMatch[1].replace(/\b(do i have|we have|the|my)\b/g, '').trim();
    const rows = await query(
      `SELECT id, name, stock_qty, unit FROM items WHERE company_id = ? AND item_type = 'GOODS' AND name LIKE ? ORDER BY name LIMIT 6`,
      [company.id, `%${name}%`]
    );
    if (rows.length) {
      return {
        reply: rows.map((r) => `${r.name}: ${Number(r.stock_qty).toLocaleString('en-IN')} ${r.unit || ''}`.trim()).join(' · '),
        records: rows.map((r) => ({ id: `s${r.id}`, title: r.name, subtitle: 'In stock', amountLabel: `${Number(r.stock_qty).toLocaleString('en-IN')} ${r.unit || ''}`, link: '/items' })),
      };
    }
  }

  const r = await answerAssistantQuery({ company, prompt: last, noFallback: true });
  if (!r) return null;
  return { reply: r.summary, records: (r.records || []).slice(0, 8) };
}

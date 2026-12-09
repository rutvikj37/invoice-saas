import { answerAssistantQuery } from './assistantService.js';
import { accountBalances, gstPosition, tradingProfit } from './accountsService.js';
import { fyLabelForDate, fyRange, todayIST } from './financialYearService.js';
import { overdueReminders } from './aiAgentService.js';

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
const QUESTION = /\?|\b(how much|how many|what|which|who|show|list|tell|total|kitna|kitne|kaun|batao)\b/;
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

  const r = await answerAssistantQuery({ company, prompt: last, noFallback: true });
  if (!r) return null;
  return { reply: r.summary, records: (r.records || []).slice(0, 8) };
}

/**
 * TechX's own SaaS sales analytics for the super-admin console:
 * what we sold (plans, renewals, AI top-ups), to whom, and what is coming up for renewal.
 * Client business data (their invoices / purchases) is deliberately not part of this.
 *
 * Revenue counts only Razorpay-confirmed money:
 *   - subscriptions with a razorpay_payment_id (new purchases after activation + renewals)
 *   - paid_orders still waiting for account activation (paid, no subscription row yet)
 *   - ai_credit_topups with status PAID
 * Amounts are net of GST (amount_inr is the post-discount subtotal); GST is reported separately.
 */
import { query } from '../db/pool.js';

const IST_OFFSET_MS = 330 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;

const num = (v) => Number(v || 0);
const round2 = (v) => Math.round(num(v) * 100) / 100;

function istMonthKey(date) {
  const d = new Date(new Date(date).getTime() + IST_OFFSET_MS);
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
}

function lastMonthKeys(count, now = new Date()) {
  const d = new Date(now.getTime() + IST_OFFSET_MS);
  const keys = [];
  for (let i = count - 1; i >= 0; i -= 1) {
    const x = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() - i, 1));
    keys.push(`${x.getUTCFullYear()}-${String(x.getUTCMonth() + 1).padStart(2, '0')}`);
  }
  return keys;
}

/** Start of the current Indian financial year (1 April, IST) as a UTC Date. */
function fyStart(now = new Date()) {
  const d = new Date(now.getTime() + IST_OFFSET_MS);
  const year = d.getUTCMonth() >= 3 ? d.getUTCFullYear() : d.getUTCFullYear() - 1;
  return new Date(Date.UTC(year, 3, 1) - IST_OFFSET_MS);
}

function pctChange(current, previous) {
  if (!previous) return current ? null : 0;
  return Math.round(((current - previous) / previous) * 1000) / 10;
}

export async function getSalesAnalytics({ months = 12 } = {}) {
  const monthCount = Math.min(Math.max(Number(months) || 12, 3), 36);
  const now = new Date();

  const [subs, pendingOrders, topups, signups] = await Promise.all([
    query(
      `SELECT s.id, s.user_id, s.plan_code, s.plan_name, s.amount_inr, s.discount_inr, s.promo_code,
              s.gst_inr, s.status, s.starts_at, s.expires_at, s.created_at,
              (s.razorpay_payment_id IS NOT NULL AND s.razorpay_payment_id <> '') AS is_paid,
              u.email, u.full_name, c.legal_name AS company_name
       FROM subscriptions s
       JOIN users u ON u.id = s.user_id AND u.role <> 'SUPER_ADMIN'
       LEFT JOIN companies c ON c.id = (SELECT MIN(c2.id) FROM companies c2 WHERE c2.owner_user_id = u.id)
       ORDER BY s.user_id, s.created_at, s.id`
    ),
    query(
      `SELECT id, plan_code, plan_name, amount_inr, gst_inr, promo_code, discount_inr,
              buyer_name, buyer_email, buyer_company, created_at
       FROM paid_orders WHERE status = 'PAID_PENDING_ACCOUNT'`
    ),
    query(
      `SELECT t.id, t.user_id, t.pack_code, t.pack_name, t.credits_added, t.amount_inr, t.gst_inr,
              COALESCE(t.paid_at, t.created_at) AS paid_at, u.email, u.full_name, c.legal_name AS company_name
       FROM ai_credit_topups t
       JOIN users u ON u.id = t.user_id
       LEFT JOIN companies c ON c.id = t.company_id
       WHERE t.status = 'PAID'`
    ),
    query(`SELECT created_at FROM users WHERE role <> 'SUPER_ADMIN'`),
  ]);

  // ---- Build one list of revenue events ----
  const events = [];
  const subsByUser = new Map();
  for (const s of subs) {
    if (!subsByUser.has(s.user_id)) subsByUser.set(s.user_id, []);
    subsByUser.get(s.user_id).push(s);
  }
  for (const list of subsByUser.values()) {
    let seenPaid = false;
    for (const s of list) {
      if (!Number(s.is_paid)) continue;
      events.push({
        kind: seenPaid ? 'RENEWAL' : 'NEW',
        at: s.created_at,
        amount: num(s.amount_inr),
        gst: num(s.gst_inr),
        discount: num(s.discount_inr),
        promo: s.promo_code || null,
        plan: s.plan_name,
        planCode: s.plan_code,
        customer: s.company_name || s.full_name,
        email: s.email,
      });
      seenPaid = true;
    }
  }
  for (const o of pendingOrders) {
    events.push({
      kind: 'NEW',
      pendingActivation: true,
      at: o.created_at,
      amount: num(o.amount_inr),
      gst: num(o.gst_inr),
      discount: num(o.discount_inr),
      promo: o.promo_code || null,
      plan: o.plan_name,
      planCode: o.plan_code,
      customer: o.buyer_company || o.buyer_name || o.buyer_email,
      email: o.buyer_email,
    });
  }
  for (const t of topups) {
    events.push({
      kind: 'TOPUP',
      at: t.paid_at,
      amount: num(t.amount_inr),
      gst: num(t.gst_inr),
      discount: 0,
      promo: null,
      plan: t.pack_name,
      planCode: t.pack_code,
      credits: num(t.credits_added),
      customer: t.company_name || t.full_name,
      email: t.email,
    });
  }
  events.sort((a, b) => new Date(b.at) - new Date(a.at));

  // ---- Monthly series ----
  const keys = lastMonthKeys(monthCount, now);
  const monthly = new Map(keys.map((k) => [k, {
    month: k, newRevenue: 0, renewalRevenue: 0, topupRevenue: 0, total: 0,
    newCustomers: 0, renewals: 0, topups: 0, signups: 0,
  }]));
  for (const e of events) {
    const m = monthly.get(istMonthKey(e.at));
    if (!m) continue;
    if (e.kind === 'NEW') { m.newRevenue += e.amount; m.newCustomers += 1; }
    else if (e.kind === 'RENEWAL') { m.renewalRevenue += e.amount; m.renewals += 1; }
    else { m.topupRevenue += e.amount; m.topups += 1; }
    m.total += e.amount;
  }
  for (const u of signups) {
    const m = monthly.get(istMonthKey(u.created_at));
    if (m) m.signups += 1;
  }
  const series = [...monthly.values()].map((m) => ({
    ...m,
    newRevenue: round2(m.newRevenue),
    renewalRevenue: round2(m.renewalRevenue),
    topupRevenue: round2(m.topupRevenue),
    total: round2(m.total),
  }));

  // ---- Headline KPIs ----
  const thisKey = istMonthKey(now);
  const prevKey = lastMonthKeys(2, now)[0];
  const sumWhere = (pred) => round2(events.filter(pred).reduce((acc, e) => acc + e.amount, 0));
  const thisMonth = sumWhere((e) => istMonthKey(e.at) === thisKey);
  const lastMonth = sumWhere((e) => istMonthKey(e.at) === prevKey);
  const fyFrom = fyStart(now);
  const fyRevenue = sumWhere((e) => new Date(e.at) >= fyFrom);
  const lifetimeRevenue = sumWhere(() => true);
  const lifetimeGst = round2(events.reduce((acc, e) => acc + e.gst, 0));

  // Current paying subscription per customer (latest paid sub that hasn't expired).
  const activePaid = [];
  const trials = [];
  for (const list of subsByUser.values()) {
    const livePaid = list.filter((s) => Number(s.is_paid) && s.status === 'ACTIVE' && new Date(s.expires_at) > now);
    const latest = list[list.length - 1];
    if (livePaid.length) activePaid.push(livePaid[livePaid.length - 1]);
    else if (latest.status === 'TRIAL' && new Date(latest.expires_at) > now) trials.push(latest);
  }
  const annualise = (s) => {
    const days = Math.max(1, Math.round((new Date(s.expires_at) - new Date(s.starts_at)) / DAY_MS));
    return num(s.amount_inr) * (365 / Math.min(Math.max(days, 28), 3650));
  };
  const arr = round2(activePaid.reduce((acc, s) => acc + annualise(s), 0));

  // ---- Renewal pipeline & churn ----
  const in30 = new Date(now.getTime() + 30 * DAY_MS);
  const in90 = new Date(now.getTime() + 90 * DAY_MS);
  const upcomingRenewals = activePaid
    .filter((s) => new Date(s.expires_at) <= in90)
    .sort((a, b) => new Date(a.expires_at) - new Date(b.expires_at))
    .map((s) => ({
      subscriptionId: s.id,
      customer: s.company_name || s.full_name,
      email: s.email,
      plan: s.plan_name,
      amount: num(s.amount_inr),
      expiresAt: s.expires_at,
      daysLeft: Math.ceil((new Date(s.expires_at) - now) / DAY_MS),
    }));
  const renewalsDue30 = upcomingRenewals.filter((r) => new Date(r.expiresAt) <= in30);

  // A paid term that ended in the last 12 months either renewed (a later paid sub exists) or churned.
  const yearAgo = new Date(now.getTime() - 365 * DAY_MS);
  let termsEnded = 0;
  let termsRenewed = 0;
  const churned = [];
  for (const list of subsByUser.values()) {
    list.forEach((s, i) => {
      if (!Number(s.is_paid)) return;
      const end = new Date(s.expires_at);
      const laterPaid = list.slice(i + 1).some((x) => Number(x.is_paid));
      if (end > now && !laterPaid) return; // still running
      if (end < yearAgo && !laterPaid) return;
      if (laterPaid) {
        const next = list.slice(i + 1).find((x) => Number(x.is_paid));
        if (new Date(next.created_at) < yearAgo) return;
        termsEnded += 1;
        termsRenewed += 1;
        return;
      }
      termsEnded += 1;
      churned.push({
        customer: s.company_name || s.full_name,
        email: s.email,
        plan: s.plan_name,
        amount: num(s.amount_inr),
        expiredAt: s.expires_at,
      });
    });
  }
  churned.sort((a, b) => new Date(b.expiredAt) - new Date(a.expiredAt));

  // ---- Breakdowns ----
  const group = (items, keyFn, init) => {
    const map = new Map();
    for (const it of items) {
      const k = keyFn(it);
      if (!map.has(k)) map.set(k, init(it));
      const row = map.get(k);
      row.count += 1;
      row.revenue += it.amount;
      if (row.discount !== undefined) row.discount += it.discount;
      if (row.credits !== undefined) row.credits += it.credits || 0;
    }
    return [...map.values()]
      .map((r) => ({ ...r, revenue: round2(r.revenue), ...(r.discount !== undefined ? { discount: round2(r.discount) } : {}) }))
      .sort((a, b) => b.revenue - a.revenue);
  };
  const planSales = events.filter((e) => e.kind !== 'TOPUP');
  const byPlan = group(planSales, (e) => e.plan, (e) => ({ plan: e.plan, planCode: e.planCode, count: 0, revenue: 0, renewals: 0 }));
  for (const row of byPlan) row.renewals = planSales.filter((e) => e.plan === row.plan && e.kind === 'RENEWAL').length;
  const byPromo = group(planSales.filter((e) => e.promo), (e) => e.promo, (e) => ({ code: e.promo, count: 0, revenue: 0, discount: 0 }));
  const byTopup = group(events.filter((e) => e.kind === 'TOPUP'), (e) => e.plan, (e) => ({ pack: e.plan, count: 0, revenue: 0, credits: 0 }));

  const totalSignups = signups.length;
  const payingCustomersEver = new Set(events.filter((e) => e.kind !== 'TOPUP').map((e) => e.email)).size;

  return {
    generatedAt: now.toISOString(),
    months: monthCount,
    kpis: {
      lifetimeRevenue,
      lifetimeGst,
      fyRevenue,
      fyStart: fyFrom.toISOString(),
      thisMonthRevenue: thisMonth,
      lastMonthRevenue: lastMonth,
      momChangePct: pctChange(thisMonth, lastMonth),
      arr,
      mrr: round2(arr / 12),
      activePaying: activePaid.length,
      activeTrials: trials.length,
      arpa: activePaid.length ? round2(arr / activePaid.length) : 0,
      renewalsDue30Count: renewalsDue30.length,
      renewalsDue30Value: round2(renewalsDue30.reduce((acc, r) => acc + r.amount, 0)),
      renewalRatePct: termsEnded ? Math.round((termsRenewed / termsEnded) * 1000) / 10 : null,
      churned12m: churned.filter((c) => new Date(c.expiredAt) >= yearAgo).length,
      pendingActivations: pendingOrders.length,
      pendingActivationValue: round2(pendingOrders.reduce((acc, o) => acc + num(o.amount_inr), 0)),
      totalSignups,
      payingCustomersEver,
      signupToPaidPct: totalSignups ? Math.round((payingCustomersEver / totalSignups) * 1000) / 10 : null,
      discountsGiven: round2(planSales.reduce((acc, e) => acc + e.discount, 0)),
      topupRevenue: sumWhere((e) => e.kind === 'TOPUP'),
    },
    series,
    byPlan,
    byPromo,
    byTopup,
    upcomingRenewals,
    churned: churned.slice(0, 25),
    recentSales: events.slice(0, 20).map((e) => ({
      kind: e.kind,
      at: e.at,
      customer: e.customer,
      email: e.email,
      item: e.plan,
      amount: e.amount,
      gst: e.gst,
      promo: e.promo,
      pendingActivation: !!e.pendingActivation,
    })),
  };
}

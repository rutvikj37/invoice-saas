import React, { useEffect, useState } from 'react';
import { confirmAction, toast, loadError } from '../components/ui/feedback.jsx';
import { CheckCircle2, FileDown, Mail, RefreshCw, Sparkles, Zap } from 'lucide-react';
import { apiRequest, openBlob } from '../api/client.js';
import { PlanPicker } from '../components/billing/PlanPicker.jsx';
import { useAuth } from '../context/AuthContext.jsx';
import { Badge, statusVariant } from '../components/ui/Badge.jsx';
import { formatDate, formatINR } from '../utils/format.js';
import { loadRazorpayScript } from '../utils/razorpayCheckout.js';

export function BillingPage() {
  const { user, refreshMe } = useAuth();
  const [data, setData] = useState({
    current: null,
    history: [],
    plans: [],
    topupPacks: [],
    topups: [],
    razorpayConfigured: false,
  });
  const [renewing, setRenewing] = useState(false);
  const [buyingPack, setBuyingPack] = useState('');
  const [emailingTopupId, setEmailingTopupId] = useState(null);
  const [emailingSubId, setEmailingSubId] = useState(null);
  const [lastTopupInvoice, setLastTopupInvoice] = useState(null);
  const [promoInput, setPromoInput] = useState('');
  const [appliedPromo, setAppliedPromo] = useState(null);
  const [promoError, setPromoError] = useState('');
  const [promoBusy, setPromoBusy] = useState(false);
  const [successMsg, setSuccessMsg] = useState('');
  const [error, setError] = useState('');

  const [selectedPlan, setSelectedPlan] = useState('');
  const load = () => apiRequest('/billing/subscription').then(setData).catch(loadError);
  useEffect(() => {
    load();
  }, []);

  const handleApplyPromo = async () => {
    const code = promoInput.trim().toUpperCase();
    if (!code) {
      setPromoError('Enter a promo code');
      return;
    }
    setPromoError('');
    setPromoBusy(true);
    try {
      const res = await apiRequest('/billing/promo/validate', { method: 'POST', body: { code, planCode: plan?.code } });
      setAppliedPromo(res);
      setPromoInput(res.promo.code);
    } catch (err) {
      setAppliedPromo(null);
      setPromoError(err.message || 'Invalid promo code.');
    } finally {
      setPromoBusy(false);
    }
  };

  const handleRenew = async () => {
    setError('');
    setSuccessMsg('');
    setRenewing(true);
    try {
      const ok = await loadRazorpayScript();
      if (!ok) throw new Error('Failed to load Razorpay SDK.');
      const order = await apiRequest('/billing/subscription/renew/create-order', {
        method: 'POST',
        body: { planCode: plan?.code, ...(appliedPromo?.promo?.code ? { promoCode: appliedPromo.promo.code } : {}) },
      });
      const rzp = new window.Razorpay({
        key: order.keyId,
        amount: order.amountPaise,
        currency: order.currency,
        name: 'TechX Invoice AI',
        description: `${order.plan.name} plan renewal · ${order.plan.durationLabel || ''}${order.promoCode ? ` (${order.promoCode})` : ''}`,
        order_id: order.orderId,
        prefill: { name: user?.full_name || '', email: user?.email || '', contact: user?.phone || '' },
        remember_customer: false,
        theme: { color: '#1D4ED8' },
        handler: async (resp) => {
          await apiRequest('/billing/subscription/renew/verify', {
            method: 'POST',
            body: { ...resp, promoCode: order.promoCode || '' },
          });
          await refreshMe();
          load();
          setSuccessMsg('Subscription renewed successfully.');
        },
      });
      rzp.open();
    } catch (err) {
      setError(err.message);
    } finally {
      setRenewing(false);
    }
  };

  const handleTopUp = async (pack) => {
    setError('');
    setSuccessMsg('');
    setBuyingPack(pack.code);
    try {
      const ok = await loadRazorpayScript();
      if (!ok) throw new Error('Failed to load Razorpay SDK.');
      const order = await apiRequest('/billing/topup/create-order', {
        method: 'POST',
        body: { packCode: pack.code },
      });

      const rzp = new window.Razorpay({
        key: order.keyId,
        amount: order.amountPaise,
        currency: order.currency,
        name: 'TechX Invoice AI',
        description: `${pack.name} (+${pack.gstPct}% GST)`,
        order_id: order.orderId,
        prefill: { name: user?.full_name || '', email: user?.email || '', contact: user?.phone || '' },
        remember_customer: false,
        theme: { color: '#1D4ED8' },
        modal: {
          ondismiss: () => setBuyingPack(''),
        },
        handler: async (resp) => {
          try {
            const verified = await apiRequest('/billing/topup/verify', {
              method: 'POST',
              body: { ...resp, packCode: pack.code },
            });
            await refreshMe();
            load();
            window.dispatchEvent(new Event('techx:notifications-refresh'));
            if (verified.topup?.id) {
              setLastTopupInvoice({
                id: verified.topup.id,
                invoiceNumber: verified.invoiceNumber || verified.topup.invoice_number,
              });
            }
            setSuccessMsg(verified.message || `Added +${pack.credits} AI scan credits.`);
          } catch (vErr) {
            setError(vErr.message);
          } finally {
            setBuyingPack('');
          }
        },
      });
      rzp.on('payment.failed', (resp) => {
        setBuyingPack('');
        setError(resp?.error?.description || 'Top-up payment failed.');
      });
      rzp.open();
    } catch (err) {
      setBuyingPack('');
      setError(err.message);
    }
  };

  const handleEmailInvoice = async (topup) => {
    setError('');
    setSuccessMsg('');
    setEmailingTopupId(topup.id);
    try {
      const res = await apiRequest(`/billing/topups/${topup.id}/email-invoice`, { method: 'POST', body: {} });
      setSuccessMsg(`Tax invoice ${res.invoiceNumber} emailed to ${res.sentTo}.`);
    } catch (err) {
      setError(err.message);
    } finally {
      setEmailingTopupId(null);
    }
  };

  const handleEmailSubInvoice = async (sub) => {
    setError('');
    setSuccessMsg('');
    setEmailingSubId(sub.id);
    try {
      const res = await apiRequest(`/billing/subscriptions/${sub.id}/email-invoice`, { method: 'POST', body: {} });
      setSuccessMsg(`Subscription tax invoice ${res.invoiceNumber} emailed to ${res.sentTo}.`);
    } catch (err) {
      setError(err.message);
    } finally {
      setEmailingSubId(null);
    }
  };

  const cur = data.current;
  const plans = data.plans || [];
  const plan = plans.find((p) => p.code === selectedPlan) || plans.find((p) => p.popular) || plans[0];
  const isExpired = !cur || cur.status !== 'ACTIVE' || (cur.expires_at && new Date(cur.expires_at) < new Date());
  const remaining = isExpired ? 0 : Math.max(0, Number(cur.ai_credits_total || 0) - Number(cur.ai_credits_used || 0));

  return (
    <div className="flex flex-col gap-6">
      <div>
        <h1 className="font-headline text-headline-lg">Subscription & AI Credit Top-Ups</h1>
        <p className="text-body-md text-light-on-surface-variant">
          Manage your TechX plan, check AI scan balance, and purchase instant AI credit top-up packs.
        </p>
      </div>

      {error && <div className="p-3 rounded-md bg-light-error-container text-light-on-error-container text-body-sm">{error}</div>}
      {successMsg && (
        <div className="p-3 rounded-md bg-success-container text-on-success-container text-body-sm flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 shrink-0" />
            <span>{successMsg}</span>
          </div>
          {lastTopupInvoice && (
            <button
              type="button"
              onClick={() => openBlob(`/billing/topups/${lastTopupInvoice.id}/invoice?download=1`, `${lastTopupInvoice.invoiceNumber}.pdf`).catch((e) => setError(e.message))}
              className="h-8 px-3 rounded-md bg-white/90 text-light-on-surface border border-light-outline-variant font-label text-label-sm inline-flex items-center gap-1.5"
            >
              <FileDown className="w-3.5 h-3.5" /> Download Invoice ({lastTopupInvoice.invoiceNumber})
            </button>
          )}
        </div>
      )}

      {cur && (
        <div className="bg-light-surface-container-lowest border border-light-outline-variant rounded-xl p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="flex flex-col gap-1">
            <div className="flex items-center gap-2.5">
              <span className="font-title text-title-lg">{cur.plan_name}</span>
              <Badge dot variant={statusVariant(cur.status)}>{cur.status}</Badge>
            </div>
            <div className="text-body-sm text-light-on-surface-variant">
              Valid until {formatDate(cur.expires_at)} · AI Credits:{' '}
              <strong>{isExpired ? '0 remaining (Expired)' : `${remaining} remaining`}</strong> ({cur.ai_credits_used} / {cur.ai_credits_total} used · 1 image = 1 credit; fresh credits with every renewal)
            </div>
          </div>
          <div className="flex flex-col items-end gap-2 shrink-0">
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => openBlob(`/billing/subscriptions/${cur.id}/invoice?download=1`, `${cur.invoice_number || `TX-SUB-${String(cur.id).padStart(4, '0')}`}.pdf`).catch((e) => setError(e.message))}
                className="inline-flex items-center gap-1.5 h-10 px-3.5 rounded-md border border-light-outline-variant bg-light-surface hover:bg-light-surface-container font-label text-label-md"
              >
                <FileDown className="w-4 h-4" /> Tax Invoice PDF
              </button>
              <button
                type="button"
                disabled={renewing}
                onClick={handleRenew}
                className="inline-flex items-center gap-2 h-10 px-4 rounded-md bg-light-primary text-light-on-primary font-label text-label-md shrink-0"
              >
                <RefreshCw className="w-4 h-4" />
                <span>
                  {renewing
                    ? 'Opening Razorpay...'
                    : `Renew ${plan?.name || ''} (${formatINR(appliedPromo ? appliedPromo.subtotal : (plan?.priceInr || 0))} + GST)`}
                </span>
              </button>
            </div>
            <div className="flex flex-wrap items-center justify-end gap-1.5">
              {appliedPromo ? (
                <span className="inline-flex items-center gap-1.5 text-xs text-emerald-700 bg-emerald-50 border border-emerald-200 rounded px-2 py-1">
                  <strong>{appliedPromo.promo.code}</strong> (−₹{appliedPromo.discountInr})
                  <button
                    type="button"
                    onClick={() => {
                      setAppliedPromo(null);
                      setPromoInput('');
                    }}
                    className="underline ml-1"
                  >
                    Remove
                  </button>
                </span>
              ) : (
                <>
                  <input
                    type="text"
                    value={promoInput}
                    onChange={(e) => setPromoInput(e.target.value.toUpperCase())}
                    placeholder="Renewal promo code"
                    className="h-8 w-36 px-2 rounded border border-light-outline-variant bg-light-surface text-xs font-mono uppercase"
                  />
                  <button
                    type="button"
                    disabled={promoBusy}
                    onClick={handleApplyPromo}
                    className="h-8 px-2.5 rounded border border-light-outline-variant bg-light-surface hover:bg-light-surface-container text-xs font-semibold"
                  >
                    {promoBusy ? '...' : 'Apply'}
                  </button>
                </>
              )}
              {promoError && <span className="text-xs text-red-600">{promoError}</span>}
            </div>
          </div>
        </div>
      )}

      {/* AI Credit Top-Up Packs */}
      {data.topupPacks?.length > 0 && (
        <div className="flex flex-col gap-3">
          <div>
            <h2 className="font-title text-title-lg inline-flex items-center gap-2">
              <Sparkles className="w-5 h-5 text-light-primary" /> Buy Extra AI Credits (Top-Up)
            </h2>
            <p className="text-body-sm text-light-on-surface-variant">
              Need more invoice scans? Top-up credits stack onto your active annual plan immediately (1 image = 1 credit; all plan credits expire at year-end).
            </p>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            {data.topupPacks.map((pack) => {
              const isFeatured = pack.featured ?? pack.code === 'TOPUP_150';
              return (
              <div
                key={pack.code}
                className={`bg-light-surface-container-lowest rounded-xl p-5 border flex flex-col justify-between gap-4 ${
                  isFeatured ? 'border-light-primary shadow-sm' : 'border-light-outline-variant'
                }`}
              >
                <div className="flex flex-col gap-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-title text-title-md">+{pack.credits} Credits</span>
                    {pack.badge && <Badge variant={isFeatured ? 'primary' : 'neutral'}>{pack.badge}</Badge>}
                  </div>
                  <div className="font-headline text-headline-lg tabular-nums">
                    {formatINR(pack.priceInr)}{' '}
                    <span className="text-body-sm font-normal text-light-outline">
                      +{pack.gstPct}% GST ({formatINR(pack.totalInr)} total)
                    </span>
                  </div>
                  <div className="text-body-sm text-light-on-surface-variant">
                    ₹{(Number(pack.priceInr) / Math.max(1, Number(pack.credits))).toFixed(2)} per bill image · Instant activation
                  </div>
                </div>
                <button
                  type="button"
                  disabled={Boolean(buyingPack) || !cur}
                  onClick={() => handleTopUp(pack)}
                  className="h-10 px-4 rounded-md bg-light-primary text-light-on-primary hover:bg-light-on-primary-container font-label text-label-md inline-flex items-center justify-center gap-2 disabled:opacity-50"
                >
                  <Zap className="w-4 h-4" />
                  {buyingPack === pack.code ? 'Opening Razorpay...' : `Buy +${pack.credits} Credits`}
                </button>
              </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Subscription & Renewal Tax Invoices */}
      {data.history?.length > 0 && (
        <div className="bg-light-surface-container-lowest border border-light-outline-variant rounded-xl overflow-hidden">
          <div className="px-5 py-3.5 border-b border-light-outline-variant font-title text-title-md">
            Subscription &amp; Renewal Invoices
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="bg-light-surface-container border-b border-light-outline-variant">
                  <th className="px-4 py-3 font-label text-label-md">Invoice #</th>
                  <th className="px-4 py-3 font-label text-label-md">Plan</th>
                  <th className="px-4 py-3 font-label text-label-md">Valid Period</th>
                  <th className="px-4 py-3 font-label text-label-md">Paid (incl. GST)</th>
                  <th className="px-4 py-3 font-label text-label-md">Status</th>
                  <th className="px-4 py-3 font-label text-label-md text-right">Invoice</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-light-outline-variant">
                {data.history.map((sub) => {
                  const invNo = sub.invoice_number || `TX-SUB-${String(sub.id).padStart(4, '0')}`;
                  return (
                    <tr key={sub.id}>
                      <td className="px-4 py-3 font-mono text-mono-sm text-light-primary">{invNo}</td>
                      <td className="px-4 py-3 font-medium">{sub.plan_name}</td>
                      <td className="px-4 py-3 text-body-sm tabular-nums">
                        {formatDate(sub.starts_at || sub.created_at)} – {formatDate(sub.expires_at)}
                      </td>
                      <td className="px-4 py-3 tabular-nums">{formatINR(sub.total_inr || sub.amount_inr)}</td>
                      <td className="px-4 py-3"><Badge variant={statusVariant(sub.status)}>{sub.status}</Badge></td>
                      <td className="px-4 py-3 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => openBlob(`/billing/subscriptions/${sub.id}/invoice?download=1`, `${invNo}.pdf`).catch((e) => setError(e.message))}
                            className="h-8 px-2.5 rounded border border-light-outline-variant bg-light-surface hover:bg-light-surface-container text-label-sm font-label inline-flex items-center gap-1"
                          >
                            <FileDown className="w-3.5 h-3.5" /> PDF
                          </button>
                          <button
                            type="button"
                            disabled={emailingSubId === sub.id}
                            onClick={() => handleEmailSubInvoice(sub)}
                            className="h-8 px-2.5 rounded border border-light-outline-variant bg-light-surface hover:bg-light-surface-container text-label-sm font-label inline-flex items-center gap-1 disabled:opacity-50"
                          >
                            <Mail className="w-3.5 h-3.5" /> {emailingSubId === sub.id ? 'Sending...' : 'Email'}
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Top-Up Purchase History */}
      {data.topups?.length > 0 && (
        <div className="bg-light-surface-container-lowest border border-light-outline-variant rounded-xl overflow-hidden">
          <div className="px-5 py-3.5 border-b border-light-outline-variant font-title text-title-md">
            AI Credit Top-Up History
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="bg-light-surface-container border-b border-light-outline-variant">
                  <th className="px-4 py-3 font-label text-label-md">Invoice #</th>
                  <th className="px-4 py-3 font-label text-label-md">Date</th>
                  <th className="px-4 py-3 font-label text-label-md">Pack</th>
                  <th className="px-4 py-3 font-label text-label-md">Credits Added</th>
                  <th className="px-4 py-3 font-label text-label-md">Paid (incl. GST)</th>
                  <th className="px-4 py-3 font-label text-label-md">Payment ID</th>
                  <th className="px-4 py-3 font-label text-label-md text-right">Invoice</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-light-outline-variant">
                {data.topups.map((t) => {
                  const invNo = t.invoice_number || `TX-TOP-${String(t.id).padStart(4, '0')}`;
                  return (
                  <tr key={t.id}>
                    <td className="px-4 py-3 font-mono text-mono-sm text-light-primary">{invNo}</td>
                    <td className="px-4 py-3 text-body-sm">{formatDate(t.paid_at || t.created_at)}</td>
                    <td className="px-4 py-3 font-medium">{t.pack_name}</td>
                    <td className="px-4 py-3 font-semibold text-success tabular-nums">+{t.credits_added}</td>
                    <td className="px-4 py-3 tabular-nums">{formatINR(t.total_inr)}</td>
                    <td className="px-4 py-3 font-mono text-mono-sm text-light-outline">{t.razorpay_payment_id}</td>
                    <td className="px-4 py-3 text-right whitespace-nowrap">
                      <div className="inline-flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => openBlob(`/billing/topups/${t.id}/invoice?download=1`, `${invNo}.pdf`).catch((e) => setError(e.message))}
                          className="h-8 px-2.5 rounded border border-light-outline-variant bg-light-surface hover:bg-light-surface-container text-label-sm font-label inline-flex items-center gap-1"
                        >
                          <FileDown className="w-3.5 h-3.5" /> PDF
                        </button>
                        <button
                          type="button"
                          disabled={emailingTopupId === t.id}
                          onClick={() => handleEmailInvoice(t)}
                          title="Send tax invoice PDF to email"
                          className="h-8 px-2.5 rounded border border-light-outline-variant bg-light-surface hover:bg-light-surface-container text-label-sm font-label inline-flex items-center gap-1 disabled:opacity-50"
                        >
                          <Mail className="w-3.5 h-3.5" /> {emailingTopupId === t.id ? 'Sending...' : 'Email'}
                        </button>
                      </div>
                    </td>
                  </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {plans.length > 0 && (
        <div className="bg-light-surface-container-lowest border border-light-outline-variant rounded-xl p-6 flex flex-col gap-4">
          <div>
            <div className="font-title text-title-lg">Plans</div>
            <p className="text-body-sm text-light-on-surface-variant">Pick the plan to renew with. Your new period starts when the payment succeeds.</p>
          </div>
          <PlanPicker plans={plans} value={plan?.code} onChange={(code) => { setSelectedPlan(code); setAppliedPromo(null); }} />
          <ul className="text-body-sm text-light-on-surface-variant grid sm:grid-cols-2 gap-2">
            {(plan?.features || []).map((f) => (
              <li key={f} className="flex items-start gap-2">
                <CheckCircle2 className="w-4 h-4 text-success shrink-0 mt-0.5" />
                <span>{f}</span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}

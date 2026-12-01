import React, { useEffect, useState } from 'react';
import { CheckCircle2, RefreshCw } from 'lucide-react';
import { apiRequest } from '../api/client.js';
import { useAuth } from '../context/AuthContext.jsx';
import { Badge, statusVariant } from '../components/ui/Badge.jsx';
import { formatDate, formatINR } from '../utils/format.js';

function loadRazorpayScript() {
  return new Promise((resolve) => {
    if (window.Razorpay) return resolve(true);
    const script = document.createElement('script');
    script.src = 'https://checkout.razorpay.com/v1/checkout.js';
    script.onload = () => resolve(true);
    script.onerror = () => resolve(false);
    document.body.appendChild(script);
  });
}

export function BillingPage() {
  const { user, refreshMe } = useAuth();
  const [data, setData] = useState({ current: null, history: [], plans: [], razorpayConfigured: false });
  const [renewing, setRenewing] = useState(false);
  const [error, setError] = useState('');

  const load = () => apiRequest('/billing/subscription').then(setData).catch(() => {});
  useEffect(() => {
    load();
  }, []);

  const handleRenew = async () => {
    setError('');
    setRenewing(true);
    try {
      const ok = await loadRazorpayScript();
      if (!ok) throw new Error('Failed to load Razorpay SDK.');
      const order = await apiRequest('/billing/subscription/renew/create-order', { method: 'POST', body: {} });
      const rzp = new window.Razorpay({
        key: order.keyId,
        amount: order.amountPaise,
        currency: order.currency,
        name: 'TechX Invoice AI',
        description: `${order.plan.name} Renewal`,
        order_id: order.orderId,
        prefill: { name: user?.full_name || '', email: user?.email || '' },
        theme: { color: '#1D4ED8' },
        handler: async (resp) => {
          await apiRequest('/billing/subscription/renew/verify', {
            method: 'POST',
            body: resp,
          });
          await refreshMe();
          load();
        },
      });
      rzp.open();
    } catch (err) {
      setError(err.message);
    } finally {
      setRenewing(false);
    }
  };

  const cur = data.current;
  const plan = data.plans?.[0];

  return (
    <div className="flex flex-col gap-6">
      <div>
        <h1 className="font-headline text-headline-lg">Subscription & Billing</h1>
        <p className="text-body-md text-light-on-surface-variant">Manage your TechX ₹999/year annual subscription and AI scan credits.</p>
      </div>

      {error && <div className="p-3 rounded-md bg-light-error-container text-light-on-error-container text-body-sm">{error}</div>}

      {cur && (
        <div className="bg-light-surface-container-lowest border border-light-outline-variant rounded-xl p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="flex flex-col gap-1">
            <div className="flex items-center gap-2.5">
              <span className="font-title text-title-lg">{cur.plan_name}</span>
              <Badge dot variant={statusVariant(cur.status)}>{cur.status}</Badge>
            </div>
            <div className="text-body-sm text-light-on-surface-variant">
              Valid until {formatDate(cur.expires_at)} · AI Credits: {cur.ai_credits_used} / {cur.ai_credits_total} used
            </div>
          </div>
          <button
            type="button"
            disabled={renewing}
            onClick={handleRenew}
            className="inline-flex items-center gap-2 h-10 px-4 rounded-md bg-light-primary text-light-on-primary font-label text-label-md"
          >
            <RefreshCw className="w-4 h-4" />
            <span>{renewing ? 'Opening Razorpay...' : `Renew with Razorpay (${formatINR(plan?.priceInr || 999)})`}</span>
          </button>
        </div>
      )}

      {plan && (
        <div className="max-w-xl bg-light-surface-container-lowest border border-light-outline-variant rounded-xl p-6 flex flex-col gap-4">
          <div className="flex items-center justify-between">
            <div className="font-title text-title-lg">{plan.name}</div>
            <Badge variant="primary">{plan.badge}</Badge>
          </div>
          <div className="font-headline text-headline-lg tabular-nums">
            {formatINR(plan.priceInr)} <span className="text-body-md font-normal text-light-outline">/ year (+{plan.gstPct}% GST)</span>
          </div>
          <ul className="text-body-sm text-light-on-surface-variant flex flex-col gap-2">
            {(plan.features || []).map((f) => (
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

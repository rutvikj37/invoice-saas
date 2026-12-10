import React, { useEffect, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { ArrowLeft, CheckCircle2, CreditCard, Lock, ReceiptIndianRupee, Sparkles } from 'lucide-react';
import { apiRequest } from '../api/client.js';
import { formatINR } from '../utils/format.js';
import { launchDirectRazorpay } from '../utils/razorpayCheckout.js';
import { PlanPicker } from '../components/billing/PlanPicker.jsx';
import { BuyerDetailsFields, validateBuyerDetails } from '../components/billing/BuyerDetailsModal.jsx';

export function PricingCheckoutPage() {
  const navigate = useNavigate();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [activePromo, setActivePromo] = useState(null);
  const [promoInput, setPromoInput] = useState('');
  const [appliedPromo, setAppliedPromo] = useState(null);
  const [promoBusy, setPromoBusy] = useState(false);
  const [promoError, setPromoError] = useState('');
  const [buyer, setBuyer] = useState({ fullName: '', email: '', phone: '', companyName: '', gstin: '' });
  const [buyerErrors, setBuyerErrors] = useState({});
  const [searchParams] = useSearchParams();
  const [plans, setPlans] = useState([]);
  const [planCode, setPlanCode] = useState(searchParams.get('plan') || '');
  const plan = plans.find((p) => p.code === planCode) || plans.find((p) => p.popular) || plans[0] || {
    code: '', name: 'Plan', priceInr: 0, gstPct: 18, aiCredits: 0, durationLabel: '', features: [],
  };

  useEffect(() => {
    apiRequest('/billing/plans')
      .then((d) => {
        const list = d.plans || [];
        setPlans(list);
        setPlanCode((cur) => (list.some((p) => p.code === cur) ? cur : (list.find((p) => p.popular) || list[0])?.code || ''));
      })
      .catch(() => {});
    apiRequest('/billing/public-config')
      .then((d) => {
        if (d.activePromo) setActivePromo(d.activePromo);
      })
      .catch(() => {});
  }, []);

  const choosePlan = (code) => {
    setPlanCode(code);
    setAppliedPromo(null);
    setPromoError('');
  };

  const handleApplyPromo = async (codeOverride) => {
    const code = String(codeOverride ?? promoInput).trim().toUpperCase();
    if (!code) {
      setPromoError('Please enter a promo code.');
      return;
    }
    setPromoError('');
    setPromoBusy(true);
    try {
      const res = await apiRequest('/billing/promo/validate', {
        method: 'POST',
        body: { code, planCode: plan.code },
      });
      setAppliedPromo({
        ...res.promo,
        discountInr: res.discountInr,
        subtotal: res.subtotal,
        gstAmount: res.gstAmount,
        totalAmount: res.totalAmount,
      });
      setPromoInput(res.promo.code);
    } catch (err) {
      setAppliedPromo(null);
      setPromoError(err.message || 'Invalid promo code.');
    } finally {
      setPromoBusy(false);
    }
  };

  const baseSubtotal = Number(plan.priceInr || 0);
  const gstPct = Number(plan.gstPct || 18);
  const subtotal = appliedPromo ? Number(appliedPromo.subtotal) : baseSubtotal;
  const gst = appliedPromo ? Number(appliedPromo.gstAmount) : Number(((subtotal * gstPct) / 100).toFixed(2));
  const total = appliedPromo ? Number(appliedPromo.totalAmount) : Number((subtotal + gst).toFixed(2));

  const startPay = () => {
    const { errors, clean } = validateBuyerDetails(buyer);
    setBuyerErrors(errors);
    if (Object.keys(errors).length) {
      setError('Please fill in your details before paying.');
      return;
    }
    launchDirectRazorpay({ navigate, setBusy, setError, prefill: clean, promoCode: appliedPromo?.code || '', planCode: plan.code });
  };

  return (
    <div className="min-h-screen bg-light-surface flex flex-col">
      <header className="h-16 bg-light-surface-container-lowest border-b border-light-outline-variant px-4 sm:px-6 flex items-center justify-between">
        <Link to="/" className="flex items-center gap-2.5">
          <span className="inline-flex items-center justify-center w-8 h-8 rounded-md bg-light-primary text-light-on-primary">
            <ReceiptIndianRupee className="w-4 h-4" />
          </span>
          <span className="font-title text-title-md">TechX Invoice AI</span>
        </Link>
        <Link to="/login" className="font-label text-label-md text-light-primary hover:underline">
          Already have an account? Login
        </Link>
      </header>

      <main className="flex-1 max-w-xl w-full mx-auto px-4 py-10">
        <Link to="/" className="inline-flex items-center gap-1.5 text-label-md text-light-on-surface-variant hover:text-light-on-surface mb-6">
          <ArrowLeft className="w-4 h-4" /> Back to overview
        </Link>

        <div className="bg-light-surface-container-lowest border border-light-outline-variant rounded-xl p-6 sm:p-8 flex flex-col gap-5">
          <div className="flex items-center justify-between">
            <div>
              <h1 className="font-headline text-headline-md">Choose your plan</h1>
              <p className="text-body-sm text-light-on-surface-variant">Pay with Razorpay, then create your account with Email &amp; Password.</p>
            </div>
            <CreditCard className="w-6 h-6 text-light-primary shrink-0" />
          </div>

          {error && (
            <div className="p-3 rounded-md bg-light-error-container text-light-on-error-container text-body-sm">{error}</div>
          )}

          <PlanPicker plans={plans} value={plan.code} onChange={choosePlan} compact />

          <div className="p-4 rounded-lg bg-light-surface border border-light-outline-variant flex items-center justify-between">
            <div className="text-body-sm text-light-on-surface-variant inline-flex items-center gap-1.5">
              <Sparkles className="w-4 h-4 text-light-primary" /> {plan.aiCredits} AI scan credits included · {plan.durationLabel}
            </div>
            <span className="font-title text-title-md tabular-nums">{formatINR(total)}</span>
          </div>

          <ul className="flex flex-col gap-2 text-body-sm text-light-on-surface-variant">
            {(plan.features || []).map((f) => (
              <li key={f} className="flex items-start gap-2">
                <CheckCircle2 className="w-4 h-4 text-success shrink-0 mt-0.5" />
                <span>{f}</span>
              </li>
            ))}
          </ul>

          <div className="border-t border-light-outline-variant pt-4 flex flex-col gap-1.5 text-body-md">
            <div className="flex justify-between">
              <span className="text-light-on-surface-variant">{plan.name} plan ({plan.durationLabel})</span>
              <span className="tabular-nums">{formatINR(baseSubtotal)}</span>
            </div>
            {appliedPromo && (
              <div className="flex justify-between text-emerald-700 font-medium">
                <span>Promo ({appliedPromo.code})</span>
                <span className="tabular-nums">−{formatINR(appliedPromo.discountInr)}</span>
              </div>
            )}
            <div className="flex justify-between">
              <span className="text-light-on-surface-variant">GST ({gstPct}%)</span>
              <span className="tabular-nums">{formatINR(gst)}</span>
            </div>
            <div className="flex justify-between font-title text-title-lg pt-2 border-t border-light-outline-variant">
              <span>Total Payable</span>
              <span className="tabular-nums text-light-primary">{formatINR(total)}</span>
            </div>
          </div>

          <div className="rounded-lg border border-light-outline-variant bg-light-surface p-3 flex flex-col gap-2">
            {activePromo && !appliedPromo && (
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs bg-amber-50 border border-amber-200 text-amber-900 rounded px-2.5 py-1.5">
                <span>
                  Limited-Time Offer: Flat <strong>₹{activePromo.discountInr} off</strong> with{' '}
                  <strong className="font-mono">{activePromo.code}</strong>
                </span>
                <button
                  type="button"
                  disabled={promoBusy}
                  onClick={() => handleApplyPromo(activePromo.code)}
                  className="font-bold text-light-primary hover:underline cursor-pointer"
                >
                  Apply {activePromo.code}
                </button>
              </div>
            )}
            {appliedPromo ? (
              <div className="flex items-center justify-between gap-2 text-xs text-emerald-800 bg-emerald-50 border border-emerald-200 rounded px-2.5 py-1.5">
                <span>
                  Promo <strong>{appliedPromo.code}</strong> applied (−{formatINR(appliedPromo.discountInr)})
                </span>
                <button
                  type="button"
                  onClick={() => {
                    setAppliedPromo(null);
                    setPromoInput('');
                    setPromoError('');
                  }}
                  className="font-semibold underline cursor-pointer"
                >
                  Remove
                </button>
              </div>
            ) : (
              <div className="flex items-center gap-2">
                <input
                  type="text"
                  value={promoInput}
                  onChange={(e) => setPromoInput(e.target.value.toUpperCase())}
                  placeholder={activePromo ? `Promo code (e.g. ${activePromo.code})` : 'Promo code'}
                  className="flex-1 h-9 px-2.5 rounded border border-light-outline-variant bg-light-surface-container-lowest text-sm font-mono uppercase"
                />
                <button
                  type="button"
                  disabled={promoBusy}
                  onClick={() => handleApplyPromo()}
                  className="h-9 px-3 rounded border border-light-outline-variant bg-light-surface-container-lowest hover:bg-light-surface-container text-label-md font-semibold cursor-pointer"
                >
                  {promoBusy ? '...' : 'Apply'}
                </button>
              </div>
            )}
            {promoError && <div className="text-xs text-red-600">{promoError}</div>}
          </div>

          <div className="rounded-lg border border-light-outline-variant bg-light-surface p-4 flex flex-col gap-3">
            <div>
              <h2 className="font-title text-title-md">Your details</h2>
              <p className="text-body-sm text-light-on-surface-variant">Your receipt and account activation link will be sent to this email.</p>
            </div>
            <BuyerDetailsFields values={buyer} onChange={setBuyer} errors={buyerErrors} disabled={busy} />
          </div>

          <button
            type="button"
            disabled={busy}
            onClick={startPay}
            className="cta-pulse h-12 rounded-md bg-gradient-to-r from-[#1D4ED8] via-[#2563EB] to-[#1D4ED8] text-white font-label text-label-lg inline-flex items-center justify-center gap-2 cursor-pointer"
          >
            <Lock className="w-4 h-4" />
            <span>{busy ? 'Opening Razorpay...' : `Pay ${formatINR(total)} with Razorpay`}</span>
          </button>

          <p className="text-center text-body-sm text-light-on-surface-variant">
            By continuing, you agree to our{' '}
            <Link to="/terms" className="text-light-primary hover:underline">Terms of Service</Link>,{' '}
            <Link to="/privacy" className="text-light-primary hover:underline">Privacy Policy</Link>, and{' '}
            <Link to="/refund" className="text-light-primary hover:underline">Cancellation &amp; Refund Policy</Link>.
          </p>
        </div>
      </main>
    </div>
  );
}

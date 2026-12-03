import React, { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { ArrowLeft, CheckCircle2, CreditCard, Lock, ReceiptIndianRupee, Sparkles } from 'lucide-react';
import { apiRequest } from '../api/client.js';
import { formatINR } from '../utils/format.js';
import { launchDirectRazorpay } from '../utils/razorpayCheckout.js';

export function PricingCheckoutPage() {
  const navigate = useNavigate();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [plan, setPlan] = useState({
    code: 'STARTER_ANNUAL',
    name: 'TechX Annual Plan',
    priceInr: 1999,
    gstPct: 18,
    aiCredits: 100,
    features: [
      'Unlimited GST & Non-GST Invoices',
      'Purchase Management & Inventory Tracking',
      '100 AI Bill Scan Credits / year (1 image = 1 credit)',
      'GSTR-1 Preparation, PDF & Excel/CSV Reports',
    ],
  });

  useEffect(() => {
    apiRequest('/billing/plans')
      .then((d) => {
        if (d.plans?.[0]) setPlan(d.plans[0]);
      })
      .catch(() => {});
  }, []);

  const subtotal = Number(plan.priceInr || 1999);
  const gstPct = Number(plan.gstPct || 18);
  const gst = Number(((subtotal * gstPct) / 100).toFixed(2));
  const total = Number((subtotal + gst).toFixed(2));

  const startPay = () => launchDirectRazorpay({ navigate, setBusy, setError });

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
              <h1 className="font-headline text-headline-md">{plan.name}</h1>
              <p className="text-body-sm text-light-on-surface-variant">Pay with Razorpay, then create your account with Email &amp; Password.</p>
            </div>
            <CreditCard className="w-6 h-6 text-light-primary shrink-0" />
          </div>

          {error && (
            <div className="p-3 rounded-md bg-light-error-container text-light-on-error-container text-body-sm">{error}</div>
          )}

          <div className="p-4 rounded-lg bg-light-surface border border-light-outline-variant flex items-center justify-between">
            <div className="text-body-sm text-light-on-surface-variant inline-flex items-center gap-1.5">
              <Sparkles className="w-4 h-4 text-light-primary" /> {plan.aiCredits} AI Scan Credits / year included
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
              <span className="text-light-on-surface-variant">Annual Plan</span>
              <span className="tabular-nums">{formatINR(subtotal)}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-light-on-surface-variant">GST ({gstPct}%)</span>
              <span className="tabular-nums">{formatINR(gst)}</span>
            </div>
            <div className="flex justify-between font-title text-title-lg pt-2 border-t border-light-outline-variant">
              <span>Total Payable</span>
              <span className="tabular-nums text-light-primary">{formatINR(total)}</span>
            </div>
          </div>

          <button
            type="button"
            disabled={busy}
            onClick={startPay}
            className="h-12 rounded-md bg-[#1D4ED8] hover:bg-[#1E40AF] text-white font-label text-label-lg inline-flex items-center justify-center gap-2 transition-colors"
          >
            <Lock className="w-4 h-4" />
            <span>{busy ? 'Opening Razorpay...' : `Pay ${formatINR(total)} with Razorpay`}</span>
          </button>

          <p className="text-center text-body-sm text-light-on-surface-variant">
            By continuing, you agree to our{' '}
            <Link to="/terms" className="text-light-primary hover:underline">Terms of Service</Link>,{' '}
            <Link to="/privacy" className="text-light-primary hover:underline">Privacy Policy</Link>, and{' '}
            <Link to="/refund" className="text-light-primary hover:underline">7-Day Refund Policy</Link>.
          </p>
        </div>
      </main>
    </div>
  );
}

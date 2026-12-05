import React, { useEffect, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { ArrowRight, CheckCircle2, ReceiptIndianRupee, Sparkles } from 'lucide-react';

const REDIRECT_SECONDS = 5;

export function ThankYouPage() {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const token = searchParams.get('token') || '';
  const [secondsLeft, setSecondsLeft] = useState(REDIRECT_SECONDS);

  const activatePath = token
    ? `/activate?token=${encodeURIComponent(token)}`
    : '/activate';

  useEffect(() => {
    if (!token) return undefined;

    const tick = window.setInterval(() => {
      setSecondsLeft((s) => (s > 0 ? s - 1 : 0));
    }, 1000);

    const go = window.setTimeout(() => {
      navigate(activatePath, { replace: true });
    }, REDIRECT_SECONDS * 1000);

    return () => {
      window.clearInterval(tick);
      window.clearTimeout(go);
    };
  }, [token, activatePath, navigate]);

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

      <main className="flex-1 flex items-center justify-center px-4 py-10">
        <div className="max-w-lg w-full bg-light-surface-container-lowest border border-light-outline-variant rounded-xl p-8 sm:p-10 text-center flex flex-col items-center gap-5">
          <div className="w-16 h-16 rounded-full bg-success-container text-success flex items-center justify-center">
            <CheckCircle2 className="w-9 h-9" />
          </div>

          <div className="flex flex-col gap-2">
            <h1 className="font-headline text-headline-md text-light-on-surface">Thank you!</h1>
            <p className="text-body-md text-light-on-surface-variant">
              Your payment was successful. Next, create your free TechX Invoice AI account to unlock GST billing, purchases, inventory and reports.
            </p>
          </div>

          <div className="w-full p-3.5 rounded-lg bg-light-primary-container/40 text-light-on-primary-container text-body-sm inline-flex items-center justify-center gap-2">
            <Sparkles className="w-4 h-4 shrink-0" />
            {token
              ? `Redirecting to Create Free Account in ${secondsLeft}s…`
              : 'Continue below to create your free account.'}
          </div>

          {!token && (
            <p className="text-body-sm text-light-error" role="alert">
              Missing activation token. If you just paid, use the link from your confirmation email or contact support.
            </p>
          )}

          <button
            type="button"
            onClick={() => navigate(activatePath, { replace: true })}
            disabled={!token}
            className="w-full h-12 rounded-md bg-light-primary text-light-on-primary hover:bg-light-on-primary-container font-label text-label-lg inline-flex items-center justify-center gap-2 disabled:opacity-50"
          >
            Create Free Account
            <ArrowRight className="w-4 h-4" />
          </button>

          <p className="text-body-sm text-light-on-surface-variant">
            Step 1 of 2 complete — payment done. Account setup takes under a minute.
          </p>
        </div>
      </main>
    </div>
  );
}

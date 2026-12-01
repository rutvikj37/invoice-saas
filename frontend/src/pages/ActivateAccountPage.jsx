import React, { useEffect, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { CheckCircle2, Lock, Mail, ReceiptIndianRupee, ShieldAlert, User } from 'lucide-react';
import { apiRequest } from '../api/client.js';
import { useAuth } from '../context/AuthContext.jsx';
import { GoogleSignInButton } from '../components/auth/GoogleSignInButton.jsx';
import { formatINR } from '../utils/format.js';

export function ActivateAccountPage() {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const { setSession } = useAuth();

  const token = searchParams.get('token') || '';
  const [order, setOrder] = useState(null);
  const [googleClientId, setGoogleClientId] = useState(null);
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');

  const [form, setForm] = useState({
    fullName: '',
    email: '',
    phone: '',
    password: '',
  });

  useEffect(() => {
    if (!token) {
      setError('Missing Razorpay payment activation token.');
      setLoading(false);
      return;
    }
    Promise.all([
      apiRequest(`/billing/activation/${encodeURIComponent(token)}`),
      apiRequest('/billing/public-config'),
    ])
      .then(([actRes, cfgRes]) => {
        setOrder(actRes.order);
        setGoogleClientId(cfgRes.googleClientId || null);
        setForm((prev) => ({
          ...prev,
          fullName: actRes.order?.buyer_name || '',
          email: actRes.order?.buyer_email || '',
          phone: actRes.order?.buyer_phone || '',
        }));
      })
      .catch((err) => setError(err.message))
      .finally(() => setLoading(false));
  }, [token]);

  const handleEmailCreate = async (e) => {
    e.preventDefault();
    setError('');
    setSubmitting(true);
    try {
      const res = await apiRequest('/billing/activate-account', {
        method: 'POST',
        body: {
          activationToken: token,
          provider: 'EMAIL',
          fullName: form.fullName,
          email: form.email,
          phone: form.phone,
          password: form.password,
        },
      });
      setSession(res);
      navigate(res.company?.onboarding_completed ? '/dashboard' : '/onboarding');
    } catch (err) {
      setError(err.message);
    } finally {
      setSubmitting(false);
    }
  };

  const handleGoogleCreate = async (credential) => {
    setError('');
    setSubmitting(true);
    try {
      const res = await apiRequest('/billing/activate-account', {
        method: 'POST',
        body: {
          activationToken: token,
          provider: 'GOOGLE',
          credential,
          phone: form.phone,
        },
      });
      setSession(res);
      navigate(res.company?.onboarding_completed ? '/dashboard' : '/onboarding');
    } catch (err) {
      setError(err.message);
    } finally {
      setSubmitting(false);
    }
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
          Already activated? Login
        </Link>
      </header>

      <main className="flex-1 max-w-xl w-full mx-auto px-4 py-8 sm:py-10 flex flex-col gap-6">
        <div className="grid grid-cols-3 gap-2 text-center text-label-sm">
          <div className="py-2 px-2 rounded-md bg-success-container text-on-success-container">1. Paid via Razorpay</div>
          <div className="py-2 px-2 rounded-md bg-light-primary text-light-on-primary">2. Create Account</div>
          <div className="py-2 px-2 rounded-md bg-light-surface-container text-light-on-surface-variant">3. Setup &amp; Use</div>
        </div>

        {loading ? (
          <div className="bg-light-surface-container-lowest border border-light-outline-variant rounded-xl p-8 text-center text-light-on-surface-variant">
            Verifying your Razorpay payment...
          </div>
        ) : !order ? (
          <div className="bg-light-surface-container-lowest border border-light-outline-variant rounded-xl p-8 text-center flex flex-col items-center gap-4">
            <ShieldAlert className="w-10 h-10 text-light-error" />
            <div className="font-title text-title-lg">Payment Activation Unavailable</div>
            <p className="text-body-sm text-light-on-surface-variant">{error}</p>
            <Link to="/pricing" className="h-10 px-5 rounded-md bg-light-primary text-light-on-primary inline-flex items-center font-label text-label-md">
              Go to Checkout
            </Link>
          </div>
        ) : order.status === 'ACTIVATED' ? (
          <div className="bg-light-surface-container-lowest border border-light-outline-variant rounded-xl p-8 text-center flex flex-col items-center gap-4">
            <CheckCircle2 className="w-10 h-10 text-success" />
            <div className="font-title text-title-lg">Account Already Created</div>
            <p className="text-body-sm text-light-on-surface-variant">
              This payment has already been linked to an account. Please sign in to open your workspace.
            </p>
            <Link to="/login" className="h-10 px-5 rounded-md bg-light-primary text-light-on-primary inline-flex items-center font-label text-label-md">
              Sign In
            </Link>
          </div>
        ) : (
          <div className="bg-light-surface-container-lowest border border-light-outline-variant rounded-xl p-6 sm:p-8 flex flex-col gap-5">
            <div className="p-3.5 rounded-lg bg-success-container text-on-success-container flex items-center justify-between gap-3 text-body-sm">
              <div className="flex items-center gap-2">
                <CheckCircle2 className="w-5 h-5 shrink-0" />
                <div>
                  <div className="font-label text-label-md">Payment Confirmed ({formatINR(order.total_inr)})</div>
                  <div className="font-mono text-[11px]">Ref: {order.razorpay_payment_id}</div>
                </div>
              </div>
              <span className="font-label text-label-sm">{order.plan_name}</span>
            </div>

            <div>
              <h1 className="font-headline text-headline-md">Step 2: Create Your Account</h1>
              <p className="text-body-sm text-light-on-surface-variant mt-1">
                Create your login with Google or Email &amp; Password to access your GST billing workspace.
              </p>
            </div>

            {error && (
              <div className="p-3 rounded-md bg-light-error-container text-light-on-error-container text-body-sm">
                {error}
              </div>
            )}

            {/* Option A: Create Account with Google */}
            <div className="flex flex-col gap-2">
              <div className="font-label text-label-md text-light-on-surface">Quick Create with Google</div>
              <GoogleSignInButton
                clientId={googleClientId}
                text="signup_with"
                onCredential={handleGoogleCreate}
                onError={setError}
              />
            </div>

            <div className="flex items-center gap-3 text-label-sm text-light-outline">
              <div className="flex-1 h-px bg-light-outline-variant" />
              <span>OR CREATE WITH EMAIL &amp; PASSWORD</span>
              <div className="flex-1 h-px bg-light-outline-variant" />
            </div>

            {/* Option B: Create Account with Email + Password */}
            <form onSubmit={handleEmailCreate} className="flex flex-col gap-3.5">
              <label className="flex flex-col gap-1">
                <span className="font-label text-label-md">Full Name *</span>
                <div className="relative">
                  <User className="w-4 h-4 text-light-outline absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    required
                    value={form.fullName}
                    onChange={(e) => setForm({ ...form, fullName: e.target.value })}
                    className="w-full h-10 pl-9 pr-3 rounded-md border border-light-outline-variant bg-light-surface"
                  />
                </div>
              </label>

              <label className="flex flex-col gap-1">
                <span className="font-label text-label-md">Work Email *</span>
                <div className="relative">
                  <Mail className="w-4 h-4 text-light-outline absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="email"
                    required
                    value={form.email}
                    onChange={(e) => setForm({ ...form, email: e.target.value })}
                    placeholder="owner@yourbusiness.in"
                    className="w-full h-10 pl-9 pr-3 rounded-md border border-light-outline-variant bg-light-surface"
                  />
                </div>
              </label>

              <label className="flex flex-col gap-1">
                <span className="font-label text-label-md">Create Password (min 6 chars) *</span>
                <div className="relative">
                  <Lock className="w-4 h-4 text-light-outline absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="password"
                    required
                    minLength={6}
                    value={form.password}
                    onChange={(e) => setForm({ ...form, password: e.target.value })}
                    placeholder="••••••••"
                    className="w-full h-10 pl-9 pr-3 rounded-md border border-light-outline-variant bg-light-surface"
                  />
                </div>
              </label>

              <button
                type="submit"
                disabled={submitting}
                className="h-11 rounded-md bg-light-primary text-light-on-primary hover:bg-light-on-primary-container font-label text-label-lg"
              >
                {submitting ? 'Creating Workspace Account...' : 'Create Account & Start Setup →'}
              </button>
            </form>
          </div>
        )}
      </main>
    </div>
  );
}

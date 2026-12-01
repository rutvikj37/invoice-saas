import React, { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { KeyRound, Lock, Mail, ReceiptIndianRupee } from 'lucide-react';
import { apiRequest } from '../api/client.js';
import { useAuth } from '../context/AuthContext.jsx';
import { GoogleSignInButton } from '../components/auth/GoogleSignInButton.jsx';

export function LoginPage() {
  const navigate = useNavigate();
  const { setSession } = useAuth();

  const [tab, setTab] = useState('PASSWORD'); // PASSWORD | OTP | FORGOT
  const [googleClientId, setGoogleClientId] = useState(null);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [otpSent, setOtpSent] = useState(false);
  const [otp, setOtp] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    apiRequest('/billing/public-config')
      .then((d) => setGoogleClientId(d.googleClientId || null))
      .catch(() => {});
  }, []);

  const handlePasswordLogin = async (e) => {
    e.preventDefault();
    setError('');
    setLoading(true);
    try {
      const res = await apiRequest('/auth/password-login', {
        method: 'POST',
        body: { email, password },
      });
      setSession(res);
      navigate(res.company?.onboarding_completed ? '/dashboard' : '/onboarding');
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  };

  const requestOtp = async (e) => {
    e.preventDefault();
    setError('');
    setLoading(true);
    try {
      await apiRequest('/auth/request-otp', {
        method: 'POST',
        body: { email },
      });
      setOtpSent(true);
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  };

  const verifyOtp = async (e) => {
    e.preventDefault();
    setError('');
    setLoading(true);
    try {
      const res = await apiRequest('/auth/verify-otp', {
        method: 'POST',
        body: { email, otp },
      });
      setSession(res);
      navigate(res.company?.onboarding_completed ? '/dashboard' : '/onboarding');
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  };

  const handleResetPassword = async (e) => {
    e.preventDefault();
    setError('');
    setLoading(true);
    try {
      const res = await apiRequest('/auth/reset-password', {
        method: 'POST',
        body: { email, otp, newPassword },
      });
      setSession(res);
      navigate(res.company?.onboarding_completed ? '/dashboard' : '/onboarding');
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  };

  const handleGoogleCredential = async (credential) => {
    setError('');
    setLoading(true);
    try {
      const res = await apiRequest('/auth/google', {
        method: 'POST',
        body: { credential },
      });
      setSession(res);
      navigate(res.company?.onboarding_completed ? '/dashboard' : '/onboarding');
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen bg-light-surface flex flex-col justify-center px-4 py-10">
      <div className="max-w-md w-full mx-auto flex flex-col gap-6">
        <div className="text-center flex flex-col items-center gap-2">
          <Link to="/" className="inline-flex items-center justify-center w-11 h-11 rounded-lg bg-light-primary text-light-on-primary">
            <ReceiptIndianRupee className="w-6 h-6" />
          </Link>
          <h1 className="font-headline text-headline-md text-light-on-surface">TechX Invoice AI</h1>
          <p className="text-body-md text-light-on-surface-variant">Sign in to your paid business workspace</p>
        </div>

        <div className="bg-light-surface-container-lowest border border-light-outline-variant rounded-xl p-6 flex flex-col gap-5">
          {/* Login with Google */}
          <GoogleSignInButton
            clientId={googleClientId}
            text="signin_with"
            onCredential={handleGoogleCredential}
            onError={setError}
          />

          <div className="flex items-center gap-3 text-label-sm text-light-outline">
            <div className="flex-1 h-px bg-light-outline-variant" />
            <span>OR SIGN IN WITH EMAIL</span>
            <div className="flex-1 h-px bg-light-outline-variant" />
          </div>

          <div className="grid grid-cols-2 p-1 rounded-md bg-light-surface-container">
            <button
              type="button"
              onClick={() => {
                setTab('PASSWORD');
                setError('');
              }}
              className={`h-8 rounded-sm font-label text-label-md transition-colors ${
                tab === 'PASSWORD' ? 'bg-light-surface-container-lowest text-light-on-surface shadow-sm' : 'text-light-on-surface-variant'
              }`}
            >
              Password
            </button>
            <button
              type="button"
              onClick={() => {
                setTab('OTP');
                setError('');
              }}
              className={`h-8 rounded-sm font-label text-label-md transition-colors ${
                tab === 'OTP' ? 'bg-light-surface-container-lowest text-light-on-surface shadow-sm' : 'text-light-on-surface-variant'
              }`}
            >
              Email OTP
            </button>
          </div>

          {error && (
            <div className="p-3 rounded-md bg-light-error-container text-light-on-error-container text-body-sm">
              {error}
            </div>
          )}

          {tab === 'PASSWORD' ? (
            <form onSubmit={handlePasswordLogin} className="flex flex-col gap-4">
              <label className="flex flex-col gap-1.5">
                <span className="font-label text-label-md">Work Email</span>
                <div className="relative">
                  <Mail className="w-4 h-4 text-light-outline absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="email"
                    required
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="owner@yourbusiness.in"
                    className="w-full h-10 pl-9 pr-3 rounded-md border border-light-outline-variant bg-light-surface text-body-md"
                  />
                </div>
              </label>
              <label className="flex flex-col gap-1.5">
                <div className="flex items-center justify-between">
                  <span className="font-label text-label-md">Password</span>
                  <button
                    type="button"
                    onClick={() => {
                      setTab('FORGOT');
                      setOtpSent(false);
                      setOtp('');
                      setNewPassword('');
                      setError('');
                    }}
                    className="text-label-sm text-light-primary hover:underline"
                  >
                    Forgot password?
                  </button>
                </div>
                <div className="relative">
                  <Lock className="w-4 h-4 text-light-outline absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="password"
                    required
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="••••••••"
                    className="w-full h-10 pl-9 pr-3 rounded-md border border-light-outline-variant bg-light-surface text-body-md"
                  />
                </div>
              </label>
              <button
                type="submit"
                disabled={loading}
                className="h-10 rounded-md bg-light-primary text-light-on-primary hover:bg-light-on-primary-container font-label text-label-lg"
              >
                {loading ? 'Signing in...' : 'Sign In'}
              </button>
            </form>
          ) : tab === 'FORGOT' ? (
            !otpSent ? (
              <form onSubmit={requestOtp} className="flex flex-col gap-4">
                <div className="text-body-sm text-light-on-surface-variant">
                  Enter your registered email to receive a 6-digit reset verification code.
                </div>
                <label className="flex flex-col gap-1.5">
                  <span className="font-label text-label-md">Registered Work Email</span>
                  <div className="relative">
                    <Mail className="w-4 h-4 text-light-outline absolute left-3 top-1/2 -translate-y-1/2" />
                    <input
                      type="email"
                      required
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      placeholder="owner@yourbusiness.in"
                      className="w-full h-10 pl-9 pr-3 rounded-md border border-light-outline-variant bg-light-surface text-body-md"
                    />
                  </div>
                </label>
                <button
                  type="submit"
                  disabled={loading}
                  className="h-10 rounded-md bg-light-primary text-light-on-primary hover:bg-light-on-primary-container font-label text-label-lg"
                >
                  {loading ? 'Sending Reset Code...' : 'Send Reset OTP'}
                </button>
                <button
                  type="button"
                  onClick={() => setTab('PASSWORD')}
                  className="text-label-md text-light-primary hover:underline"
                >
                  Back to Password Login
                </button>
              </form>
            ) : (
              <form onSubmit={handleResetPassword} className="flex flex-col gap-4">
                <div className="text-body-sm text-light-on-surface-variant">
                  Reset code sent to <strong className="text-light-on-surface">{email}</strong>.
                </div>
                <label className="flex flex-col gap-1.5">
                  <span className="font-label text-label-md">6-Digit OTP Code</span>
                  <input
                    type="text"
                    maxLength={6}
                    required
                    value={otp}
                    onChange={(e) => setOtp(e.target.value)}
                    placeholder="000000"
                    className="w-full h-10 px-3 rounded-md border border-light-outline-variant bg-light-surface font-mono tracking-widest"
                  />
                </label>
                <label className="flex flex-col gap-1.5">
                  <span className="font-label text-label-md">New Password (min 6 chars)</span>
                  <input
                    type="password"
                    minLength={6}
                    required
                    value={newPassword}
                    onChange={(e) => setNewPassword(e.target.value)}
                    placeholder="Enter new password"
                    className="w-full h-10 px-3 rounded-md border border-light-outline-variant bg-light-surface text-body-md"
                  />
                </label>
                <button
                  type="submit"
                  disabled={loading}
                  className="h-10 rounded-md bg-light-primary text-light-on-primary hover:bg-light-on-primary-container font-label text-label-lg"
                >
                  {loading ? 'Updating Password...' : 'Reset Password & Sign In'}
                </button>
              </form>
            )
          ) : !otpSent ? (
            <form onSubmit={requestOtp} className="flex flex-col gap-4">
              <label className="flex flex-col gap-1.5">
                <span className="font-label text-label-md">Registered Work Email</span>
                <div className="relative">
                  <Mail className="w-4 h-4 text-light-outline absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="email"
                    required
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="owner@yourbusiness.in"
                    className="w-full h-10 pl-9 pr-3 rounded-md border border-light-outline-variant bg-light-surface text-body-md"
                  />
                </div>
              </label>
              <button
                type="submit"
                disabled={loading}
                className="h-10 rounded-md bg-light-primary text-light-on-primary hover:bg-light-on-primary-container font-label text-label-lg"
              >
                {loading ? 'Sending OTP...' : 'Send Verification OTP'}
              </button>
            </form>
          ) : (
            <form onSubmit={verifyOtp} className="flex flex-col gap-4">
              <div className="text-body-sm text-light-on-surface-variant">
                6-digit verification code sent to <strong className="text-light-on-surface">{email}</strong>.
              </div>
              <label className="flex flex-col gap-1.5">
                <span className="font-label text-label-md">Enter 6-digit OTP</span>
                <div className="relative">
                  <KeyRound className="w-4 h-4 text-light-outline absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    maxLength={6}
                    required
                    value={otp}
                    onChange={(e) => setOtp(e.target.value)}
                    placeholder="000000"
                    className="w-full h-10 pl-9 pr-3 rounded-md border border-light-outline-variant bg-light-surface font-mono tracking-widest"
                  />
                </div>
              </label>
              <button
                type="submit"
                disabled={loading}
                className="h-10 rounded-md bg-light-primary text-light-on-primary hover:bg-light-on-primary-container font-label text-label-lg"
              >
                {loading ? 'Verifying...' : 'Verify & Continue'}
              </button>
              <button
                type="button"
                onClick={() => setOtpSent(false)}
                className="text-label-md text-light-primary hover:underline"
              >
                Use a different email
              </button>
            </form>
          )}
        </div>

        <p className="text-center text-body-sm text-light-on-surface-variant">
          New customer?{' '}
          <Link to="/pricing" className="text-light-primary font-medium hover:underline">
            Purchase TechX Annual Plan (₹999/year)
          </Link>
          {' · '}
          <Link to="/admin/login" className="text-light-on-surface-variant hover:text-light-on-surface underline">
            Operator Admin Portal
          </Link>
        </p>
      </div>
    </div>
  );
}

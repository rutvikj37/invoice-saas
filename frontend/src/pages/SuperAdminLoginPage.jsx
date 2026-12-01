import React, { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { ArrowRight, Lock, Mail, ShieldCheck } from 'lucide-react';
import { apiRequest } from '../api/client.js';
import { useAuth } from '../context/AuthContext.jsx';

export function SuperAdminLoginPage() {
  const navigate = useNavigate();
  const { setSession } = useAuth();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError('');
    setLoading(true);
    try {
      const res = await apiRequest('/auth/admin-login', {
        method: 'POST',
        body: { email, password },
      });
      setSession(res);
      navigate('/admin');
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen bg-dark-surface text-dark-on-surface flex flex-col items-center justify-center p-4 sm:p-6">
      <div className="w-full max-w-md flex flex-col gap-6">
        <div className="flex flex-col items-center text-center gap-2">
          <div className="w-12 h-12 rounded-xl bg-light-primary text-light-on-primary flex items-center justify-center shadow-sm">
            <ShieldCheck className="w-6 h-6" />
          </div>
          <div className="font-title text-title-lg text-dark-on-surface">TechX Platform Ops</div>
          <span className="px-3 py-1 rounded-full bg-dark-surface-container border border-dark-outline-variant font-label text-label-sm text-dark-primary">
            Internal Super Admin Portal
          </span>
        </div>

        <section className="bg-light-surface-container-lowest text-light-on-surface border border-light-outline-variant rounded-2xl p-6 sm:p-8 flex flex-col gap-5">
          <div>
            <h1 className="font-headline text-headline-md text-light-on-surface">Operator Sign In</h1>
            <p className="font-body text-body-sm text-light-on-surface-variant mt-1">
              Sign in with your authorized operator email and password.
            </p>
          </div>

          {error && (
            <div className="p-3 rounded-md bg-light-error-container text-light-on-error-container text-body-sm">
              {error}
            </div>
          )}

          <form onSubmit={handleSubmit} autoComplete="off" className="flex flex-col gap-4">
            <label className="flex flex-col gap-1.5">
              <span className="font-label text-label-md text-light-on-surface">Operator Email</span>
              <div className="relative">
                <Mail className="w-4 h-4 text-light-outline absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="email"
                  name="operator-email"
                  autoComplete="off"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="Enter operator email"
                  className="w-full h-10 pl-9 pr-3 rounded-md border border-light-outline-variant bg-light-surface text-body-sm font-mono"
                />
              </div>
            </label>

            <label className="flex flex-col gap-1.5">
              <span className="font-label text-label-md text-light-on-surface">Password</span>
              <div className="relative">
                <Lock className="w-4 h-4 text-light-outline absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="password"
                  name="operator-password"
                  autoComplete="new-password"
                  required
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="Enter password"
                  className="w-full h-10 pl-9 pr-3 rounded-md border border-light-outline-variant bg-light-surface text-body-sm"
                />
              </div>
            </label>

            <button
              type="submit"
              disabled={loading}
              className="h-10 rounded-md bg-light-primary text-light-on-primary hover:bg-light-on-primary-container font-label text-label-lg inline-flex items-center justify-center gap-2"
            >
              <span>{loading ? 'Verifying Operator...' : 'Sign In to Admin Console'}</span>
              <ArrowRight className="w-4 h-4" />
            </button>
          </form>
        </section>

        <div className="text-center text-body-sm text-dark-on-surface-variant flex items-center justify-center gap-4">
          <span>Isolated from tenant workspaces · All logins audited</span>
          <Link to="/login" className="text-dark-primary hover:underline">Client Login</Link>
        </div>
      </div>
    </div>
  );
}

import { useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import {
  AlertCircle,
  ArrowRight,
  Database,
  Lock,
  ShieldCheck,
  UserCheck,
} from 'lucide-react';
import { useAuth } from '../hooks/useAuth.js';
import { DEMO_PROFILES } from '../data/demoData.js';

export default function LoginPage() {
  const [searchParams] = useSearchParams();
  const initialRole = searchParams.get('role') || 'citizen';
  const [selectedRoleTab, setSelectedRoleTab] = useState(initialRole);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');

  const { backendStatus, isDemoMode, signInWithPassword, signInDemoUser } = useAuth();
  const navigate = useNavigate();

  function redirectByRole(role) {
    if (role === 'admin') navigate('/admin');
    else if (role === 'officer') navigate('/officer');
    else navigate('/citizen');
  }

  async function handleSubmit(e) {
    e.preventDefault();
    setError('');
    if (!email.trim() || !password) {
      setError('Email and password are required.');
      return;
    }
    setSubmitting(true);
    try {
      const prof = await signInWithPassword({ email: email.trim(), password });
      redirectByRole(prof.role);
    } catch (err) {
      setError(err.message || 'Sign in failed.');
    } finally {
      setSubmitting(false);
    }
  }

  function handleDemoLogin(demoId) {
    setError('');
    const prof = signInDemoUser(demoId);
    redirectByRole(prof.role);
  }

  return (
    <div className="min-h-screen bg-slate-50 px-4 py-10 sm:px-6">
      <div className="mx-auto max-w-4xl">
        <div className="mb-8 flex items-center justify-between">
          <Link to="/" className="flex items-center gap-2.5">
            <span className="flex h-9 w-9 items-center justify-center rounded-lg bg-[#0f2942] text-white">
              <ShieldCheck className="h-5 w-5 text-teal-400" />
            </span>
            <div>
              <span className="block text-base font-bold text-[#0f2942]">CivicLoop</span>
              <span className="block text-xs text-slate-500">Accountable Grievance Portal</span>
            </div>
          </Link>
          <Link to="/register" className="text-xs font-semibold text-teal-700 hover:underline">
            New citizen? Create an account →
          </Link>
        </div>

        <div className="grid gap-6 lg:grid-cols-12">
          {/* Standard Auth Form */}
          <div className="rounded-2xl border border-slate-200 bg-white p-6 shadow-xs lg:col-span-7">
            <h1 className="text-xl font-bold text-[#0f2942]">Sign in to CivicLoop</h1>
            <p className="mt-1 text-sm text-slate-600">
              Select your portal role and authenticate with your Supabase credentials.
            </p>

            <div className="mt-5 grid grid-cols-3 gap-2 rounded-xl bg-slate-100 p-1">
              {[
                { key: 'citizen', label: 'Citizen' },
                { key: 'officer', label: 'Officer' },
                { key: 'admin', label: 'Admin' },
              ].map((tab) => (
                <button
                  key={tab.key}
                  type="button"
                  onClick={() => setSelectedRoleTab(tab.key)}
                  className={`rounded-lg py-2 text-xs font-semibold transition ${
                    selectedRoleTab === tab.key
                      ? 'bg-[#0f2942] text-white shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>

            {!backendStatus.connected && (
              <div className="mt-4 rounded-xl border border-amber-200 bg-amber-50 p-3.5 text-xs text-amber-950">
                <div className="flex items-start gap-2">
                  <Database className="mt-0.5 h-4 w-4 shrink-0 text-amber-700" />
                  <div>
                    <p className="font-bold">Supabase backend is not connected yet</p>
                    <p className="mt-1 text-amber-900">
                      To enable live authentication, add <code className="rounded bg-amber-100 px-1">VITE_SUPABASE_URL</code> and{' '}
                      <code className="rounded bg-amber-100 px-1">VITE_SUPABASE_ANON_KEY</code> to <code className="rounded bg-amber-100 px-1">.env</code> and run{' '}
                      <code className="rounded bg-amber-100 px-1">supabase/schema.sql</code>. Meanwhile, use the Simulated Demo Sandbox on the right.
                    </p>
                  </div>
                </div>
              </div>
            )}

            {error && (
              <div className="mt-4 flex items-start gap-2 rounded-xl border border-rose-200 bg-rose-50 p-3 text-xs text-rose-800">
                <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
                <span>{error}</span>
              </div>
            )}

            <form onSubmit={handleSubmit} className="mt-5 space-y-4">
              <div>
                <label className="block text-xs font-semibold text-slate-700" htmlFor="login-email">
                  Email Address ({selectedRoleTab})
                </label>
                <input
                  id="login-email"
                  type="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder={`name@civicloop.org`}
                  className="mt-1.5 w-full rounded-xl border border-slate-300 px-3.5 py-2.5 text-sm focus:border-teal-600 focus:outline-none"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700" htmlFor="login-password">
                  Password
                </label>
                <input
                  id="login-password"
                  type="password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="••••••••"
                  className="mt-1.5 w-full rounded-xl border border-slate-300 px-3.5 py-2.5 text-sm focus:border-teal-600 focus:outline-none"
                />
              </div>

              <button
                type="submit"
                disabled={submitting || !backendStatus.connected}
                className="flex w-full items-center justify-center gap-2 rounded-xl bg-[#0f2942] px-4 py-2.5 text-sm font-semibold text-white transition hover:bg-[#163759] disabled:cursor-not-allowed disabled:opacity-50"
              >
                <Lock className="h-4 w-4 text-teal-400" />
                {submitting ? 'Signing in…' : 'Sign In with Supabase Auth'}
              </button>
            </form>

            {selectedRoleTab !== 'citizen' && (
              <p className="mt-4 text-xs text-slate-500">
                Security note: Officer and Administrator accounts are provisioned by an admin in Supabase Auth
                and cannot be self-registered from the public form.
              </p>
            )}
          </div>

          {/* Demo Sandbox Panel */}
          <div className="rounded-2xl border border-slate-200 bg-white p-6 shadow-xs lg:col-span-5">
            <div className="inline-flex items-center gap-1.5 rounded-full bg-amber-100 px-2.5 py-0.5 text-[11px] font-bold text-amber-900">
              SIMULATED DEMO SANDBOX
            </div>
            <h2 className="mt-3 text-base font-bold text-[#0f2942]">
              Hackathon Demo Personas
            </h2>
            <p className="mt-1 text-xs leading-relaxed text-slate-600">
              {isDemoMode
                ? 'Explore all workflows locally using clearly labelled demonstration data.'
                : 'Live Supabase mode is active; demo persona switching is disabled.'}
            </p>

            <div className="mt-4 space-y-2.5">
              {DEMO_PROFILES.map((demo) => (
                <button
                  key={demo.id}
                  type="button"
                  disabled={!isDemoMode}
                  onClick={() => handleDemoLogin(demo.id)}
                  className="flex w-full items-center justify-between rounded-xl border border-slate-200 bg-slate-50 p-3 text-left transition hover:border-teal-500 hover:bg-teal-50/40 disabled:cursor-not-allowed disabled:opacity-50"
                >
                  <div>
                    <p className="text-sm font-bold text-slate-900">{demo.full_name}</p>
                    <p className="text-xs text-teal-700 font-medium">{demo.badge}</p>
                    <p className="text-[11px] text-slate-500">{demo.email}</p>
                  </div>
                  <div className="flex items-center gap-1 text-xs font-semibold text-[#0f2942]">
                    <UserCheck className="h-4 w-4 text-teal-600" />
                    <ArrowRight className="h-3.5 w-3.5" />
                  </div>
                </button>
              ))}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

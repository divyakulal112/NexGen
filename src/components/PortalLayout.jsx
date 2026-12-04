import { useState } from 'react';
import { Link, NavLink, useNavigate } from 'react-router-dom';
import {
  AlertTriangle,
  Database,
  LogOut,
  Menu,
  ShieldCheck,
  Sparkles,
  X,
} from 'lucide-react';
import { useAuth } from '../hooks/useAuth.js';
import { DEMO_PROFILES } from '../data/demoData.js';

export default function PortalLayout({ title, subtitle, navItems = [], children }) {
  const { profile, backendStatus, isDemoMode, signOut, signInDemoUser } = useAuth();
  const [mobileOpen, setMobileOpen] = useState(false);
  const navigate = useNavigate();

  function handleDemoSwitch(nextId) {
    const switched = signInDemoUser(nextId);
    const dest =
      switched.role === 'admin'
        ? '/admin'
        : switched.role === 'officer'
        ? '/officer'
        : '/citizen';
    navigate(dest);
  }

  async function handleLogout() {
    await signOut();
    navigate('/login');
  }

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900">
      {/* Honest Backend / Demo Mode Banner */}
      <div
        className={`border-b px-4 py-2 text-xs font-medium ${
          backendStatus.connected
            ? 'border-emerald-200 bg-emerald-50 text-emerald-900'
            : 'border-amber-200 bg-amber-50 text-amber-950'
        }`}
      >
        <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            {backendStatus.connected ? (
              <Database className="h-3.5 w-3.5 text-emerald-700" />
            ) : (
              <AlertTriangle className="h-3.5 w-3.5 text-amber-700" />
            )}
            <span>
              {backendStatus.connected
                ? `Live Supabase Connected (${backendStatus.detail})`
                : 'SIMULATED DEMO DATA — Supabase credentials not configured in .env (not live government data)'}
            </span>
          </div>
          <div className="flex items-center gap-3">
            <Link to="/demo" className="underline hover:text-[#0f2942]">
              Hackathon Demo Guide
            </Link>
            {isDemoMode && profile && (
              <label className="flex items-center gap-1.5">
                <span className="hidden sm:inline text-amber-800">Switch Demo Persona:</span>
                <select
                  aria-label="Switch demo persona"
                  value={profile.id}
                  onChange={(e) => handleDemoSwitch(e.target.value)}
                  className="rounded border border-amber-300 bg-white px-2 py-0.5 text-xs font-semibold text-slate-800"
                >
                  {DEMO_PROFILES.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.full_name} ({p.role})
                    </option>
                  ))}
                </select>
              </label>
            )}
          </div>
        </div>
      </div>

      {/* Top Navigation */}
      <header className="sticky top-0 z-30 border-b border-slate-200 bg-white">
        <div className="mx-auto flex max-w-7xl items-center justify-between px-4 py-3 sm:px-6">
          <div className="flex items-center gap-3">
            <Link to="/" className="flex items-center gap-2.5">
              <span className="flex h-9 w-9 items-center justify-center rounded-lg bg-[#0f2942] text-white">
                <ShieldCheck className="h-5 w-5 text-teal-400" />
              </span>
              <div>
                <span className="block text-base font-bold tracking-tight text-[#0f2942]">
                  CivicLoop
                </span>
                <span className="hidden text-[11px] text-slate-500 sm:block">
                  Every complaint deserves an accountable resolution.
                </span>
              </div>
            </Link>
          </div>

          <nav className="hidden items-center gap-1 md:flex">
            {navItems.map((item) => (
              <NavLink
                key={item.to}
                to={item.to}
                end={item.end}
                className={({ isActive }) =>
                  `inline-flex items-center gap-1.5 rounded-lg px-3 py-2 text-sm font-medium transition ${
                    isActive
                      ? 'bg-[#0f2942] text-white'
                      : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
                  }`
                }
              >
                {item.icon && <item.icon className="h-4 w-4" />}
                {item.label}
              </NavLink>
            ))}
          </nav>

          <div className="flex items-center gap-2">
            {profile && (
              <div className="hidden text-right sm:block">
                <p className="text-xs font-semibold text-slate-900">{profile.full_name}</p>
                <p className="text-[11px] uppercase tracking-wider text-teal-700">
                  {profile.role}
                  {isDemoMode ? ' · Demo' : ''}
                </p>
              </div>
            )}
            {profile ? (
              <button
                type="button"
                onClick={handleLogout}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-100"
              >
                <LogOut className="h-3.5 w-3.5" />
                <span className="hidden sm:inline">Sign Out</span>
              </button>
            ) : (
              <Link
                to="/login"
                className="inline-flex items-center gap-1.5 rounded-lg bg-[#0f2942] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#163759]"
              >
                <Sparkles className="h-3.5 w-3.5 text-teal-400" />
                Sign In
              </Link>
            )}

            <button
              type="button"
              onClick={() => setMobileOpen((v) => !v)}
              className="rounded-lg border border-slate-200 p-2 text-slate-600 md:hidden"
              aria-label="Toggle navigation menu"
            >
              {mobileOpen ? <X className="h-4 w-4" /> : <Menu className="h-4 w-4" />}
            </button>
          </div>
        </div>

        {mobileOpen && (
          <div className="border-t border-slate-200 bg-white px-4 py-3 md:hidden">
            <div className="flex flex-col gap-1">
              {navItems.map((item) => (
                <NavLink
                  key={item.to}
                  to={item.to}
                  end={item.end}
                  onClick={() => setMobileOpen(false)}
                  className={({ isActive }) =>
                    `flex items-center gap-2 rounded-lg px-3 py-2 text-sm font-medium ${
                      isActive ? 'bg-[#0f2942] text-white' : 'text-slate-700 hover:bg-slate-100'
                    }`
                  }
                >
                  {item.icon && <item.icon className="h-4 w-4" />}
                  {item.label}
                </NavLink>
              ))}
            </div>
          </div>
        )}
      </header>

      {/* Main Content */}
      <main className="mx-auto max-w-7xl px-4 py-6 sm:px-6">
        {(title || subtitle) && (
          <div className="mb-6 flex flex-wrap items-end justify-between gap-3">
            <div>
              {title && <h1 className="text-2xl font-bold tracking-tight text-[#0f2942]">{title}</h1>}
              {subtitle && <p className="mt-1 text-sm text-slate-600">{subtitle}</p>}
            </div>
          </div>
        )}
        {children}
      </main>
    </div>
  );
}

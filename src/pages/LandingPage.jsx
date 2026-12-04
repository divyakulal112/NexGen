import { Link } from 'react-router-dom';
import {
  ArrowRight,
  Camera,
  CheckCircle2,
  ClipboardCheck,
  Clock,
  GitBranch,
  MapPin,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  UserCheck,
  Users,
} from 'lucide-react';
import { useAuth } from '../hooks/useAuth.js';

const ROUTING_PAIRS = [
  { category: 'Potholes', department: 'Road Maintenance', sla: '12h accept / 72h resolve' },
  { category: 'Garbage', department: 'Sanitation', sla: '8h accept / 24h resolve' },
  { category: 'Drainage', department: 'Drainage Department', sla: '6h accept / 48h resolve' },
  { category: 'Streetlights', department: 'Electrical Department', sla: '12h accept / 36h resolve' },
  { category: 'Water supply', department: 'Water Supply Department', sla: '6h accept / 24h resolve' },
];

const PILLARS = [
  {
    icon: GitBranch,
    title: 'Zero Orphan Cases',
    desc: 'Every complaint is auto-routed via ward & category rules or queued directly for admin routing—never dropped silently.',
  },
  {
    icon: UserCheck,
    title: 'Accepted Ownership',
    desc: 'Departments must formally accept responsibility before a configurable SLA deadline or trigger automatic escalation.',
  },
  {
    icon: Camera,
    title: 'Evidence-Backed Closure',
    desc: 'Officers cannot close a ticket alone. They upload completion proof and the citizen confirms or disputes.',
  },
  {
    icon: ShieldAlert,
    title: 'Transparent Priority Formula',
    desc: '40% Safety Risk + 30% Severity + 20% Resident Impact + 10% Time Unresolved—with logged supervisor overrides.',
  },
];

export default function LandingPage() {
  const { profile, backendStatus } = useAuth();

  const portalHref =
    profile?.role === 'admin'
      ? '/admin'
      : profile?.role === 'officer'
      ? '/officer'
      : '/citizen';

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900">
      {/* Top Bar */}
      <header className="border-b border-slate-200 bg-white">
        <div className="mx-auto flex max-w-7xl items-center justify-between px-4 py-3.5 sm:px-6">
          <Link to="/" className="flex items-center gap-2.5">
            <span className="flex h-9 w-9 items-center justify-center rounded-lg bg-[#0f2942] text-white">
              <ShieldCheck className="h-5 w-5 text-teal-400" />
            </span>
            <div>
              <span className="block text-lg font-bold tracking-tight text-[#0f2942]">
                CivicLoop
              </span>
              <span className="hidden text-[11px] text-slate-500 sm:block">
                Accountable Civic Grievance Resolution
              </span>
            </div>
          </Link>

          <div className="flex items-center gap-2.5">
            <Link
              to="/demo"
              className="hidden rounded-lg border border-slate-200 px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-100 sm:inline-flex"
            >
              Demo Guide
            </Link>
            {profile ? (
              <Link
                to={portalHref}
                className="inline-flex items-center gap-1.5 rounded-lg bg-[#0f2942] px-4 py-2 text-xs font-semibold text-white hover:bg-[#163759]"
              >
                Open {profile.role} Portal
                <ArrowRight className="h-3.5 w-3.5" />
              </Link>
            ) : (
              <>
                <Link
                  to="/login"
                  className="rounded-lg border border-slate-200 px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-100"
                >
                  Sign In
                </Link>
                <Link
                  to="/register"
                  className="rounded-lg bg-teal-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-teal-700"
                >
                  Register Citizen
                </Link>
              </>
            )}
          </div>
        </div>
      </header>

      {/* Hero Section */}
      <section className="bg-[#0f2942] text-white">
        <div className="mx-auto grid max-w-7xl gap-10 px-4 py-14 sm:px-6 lg:grid-cols-12 lg:items-center lg:py-20">
          <div className="lg:col-span-7">
            <div className="inline-flex items-center gap-2 rounded-full border border-teal-400/30 bg-teal-500/10 px-3 py-1 text-xs font-semibold text-teal-300">
              <Sparkles className="h-3.5 w-3.5" />
              No complaint should become an orphan case
            </div>
            <h1 className="mt-4 text-3xl font-extrabold tracking-tight sm:text-5xl">
              Every complaint deserves an accountable resolution.
            </h1>
            <p className="mt-4 max-w-2xl text-base leading-relaxed text-slate-300 sm:text-lg">
              CivicLoop enforces end-to-end municipal accountability—from ward-aware auto-routing
              and SLA-bound officer acceptance to photo-verified closure and citizen dispute review.
            </p>

            <div className="mt-8 flex flex-wrap gap-3">
              <Link
                to={profile ? portalHref : '/login'}
                className="inline-flex items-center gap-2 rounded-xl bg-teal-500 px-5 py-3 text-sm font-bold text-[#08182b] transition hover:bg-teal-400"
              >
                {profile ? 'Go to My Dashboard' : 'Launch Citizen / Officer / Admin Portal'}
                <ArrowRight className="h-4 w-4" />
              </Link>
              <Link
                to="/demo"
                className="inline-flex items-center gap-2 rounded-xl border border-white/25 bg-white/10 px-5 py-3 text-sm font-semibold text-white transition hover:bg-white/20"
              >
                Walkthrough Demo Scenario
              </Link>
            </div>

            <div className="mt-6 rounded-xl border border-white/15 bg-white/5 px-4 py-3 text-xs text-slate-200">
              <span className="font-semibold text-teal-300">Backend Status: </span>
              {backendStatus.label}
              {!backendStatus.connected && (
                <span className="block pt-1 text-slate-300">
                  {backendStatus.detail}
                </span>
              )}
            </div>
          </div>

          <div className="lg:col-span-5">
            <div className="rounded-2xl border border-white/15 bg-white/5 p-5 backdrop-blur-xs">
              <p className="text-xs font-bold uppercase tracking-wider text-teal-300">
                Enforced Accountability Lifecycle
              </p>
              <ol className="mt-4 space-y-2.5 text-sm">
                {[
                  ['1. Submitted', 'Citizen logs issue with GPS coordinates & photo evidence'],
                  ['2. Assigned', 'Auto-routed by category + ward override with SLA timer'],
                  ['3. Accepted', 'Department officer formally accepts ownership'],
                  ['4. In Progress', 'Inspection notes & field progress logged on timeline'],
                  ['5. Awaiting Verification', 'Completion photo uploaded (officers cannot self-close)'],
                  ['6. Closed / Disputed', 'Citizen verifies resolution or escalates dispute to Admin'],
                ].map(([stage, desc]) => (
                  <li
                    key={stage}
                    className="flex items-start gap-2.5 rounded-lg border border-white/10 bg-white/5 px-3 py-2"
                  >
                    <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-teal-400" />
                    <div>
                      <span className="font-semibold text-white">{stage}</span>
                      <span className="block text-xs text-slate-300">{desc}</span>
                    </div>
                  </li>
                ))}
              </ol>
            </div>
          </div>
        </div>
      </section>

      {/* Accountability Pillars */}
      <section className="mx-auto max-w-7xl px-4 py-14 sm:px-6">
        <div className="mb-8">
          <h2 className="text-2xl font-bold text-[#0f2942]">Built for Verifiable Governance</h2>
          <p className="mt-1 text-sm text-slate-600">
            Every state transition is logged in an append-only audit trail with role-scoped Row Level Security.
          </p>
        </div>

        <div className="grid gap-5 sm:grid-cols-2 lg:grid-cols-4">
          {PILLARS.map((item) => (
            <div
              key={item.title}
              className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs"
            >
              <div className="inline-flex rounded-xl bg-teal-50 p-2.5 text-teal-700">
                <item.icon className="h-5 w-5" />
              </div>
              <h3 className="mt-4 text-base font-bold text-slate-900">{item.title}</h3>
              <p className="mt-1.5 text-sm leading-relaxed text-slate-600">{item.desc}</p>
            </div>
          ))}
        </div>
      </section>

      {/* Role Portals + Auto-Routing Table */}
      <section className="border-t border-slate-200 bg-white py-14">
        <div className="mx-auto grid max-w-7xl gap-8 px-4 sm:px-6 lg:grid-cols-2">
          <div>
            <h2 className="text-xl font-bold text-[#0f2942]">Role-Separated Portals</h2>
            <p className="mt-1 text-sm text-slate-600">
              Strict separation between citizens, department officers, and municipal administrators.
            </p>
            <div className="mt-5 space-y-3">
              {[
                {
                  icon: MapPin,
                  title: 'Citizen Portal',
                  desc: 'Submit geotagged complaints, track real-time department ownership, and confirm or dispute completion photos.',
                  to: '/login?role=citizen',
                },
                {
                  icon: ClipboardCheck,
                  title: 'Department Officer Portal',
                  desc: 'Accept or reject assignments with reasons, log inspection updates, upload completion proof, or request inter-department handoffs.',
                  to: '/login?role=officer',
                },
                {
                  icon: Users,
                  title: 'Administrator Console',
                  desc: 'Monitor SLA escalations, review citizen disputes, detect recurring geographic hotspots, and manage wards & departments.',
                  to: '/login?role=admin',
                },
              ].map((roleCard) => (
                <Link
                  key={roleCard.title}
                  to={roleCard.to}
                  className="flex items-start gap-3.5 rounded-xl border border-slate-200 bg-slate-50/70 p-4 transition hover:border-teal-400 hover:bg-white"
                >
                  <div className="rounded-lg bg-[#0f2942] p-2.5 text-teal-300">
                    <roleCard.icon className="h-5 w-5" />
                  </div>
                  <div className="flex-1">
                    <div className="flex items-center justify-between">
                      <h3 className="text-sm font-bold text-slate-900">{roleCard.title}</h3>
                      <ArrowRight className="h-4 w-4 text-slate-400" />
                    </div>
                    <p className="mt-1 text-xs leading-relaxed text-slate-600">{roleCard.desc}</p>
                  </div>
                </Link>
              ))}
            </div>
          </div>

          <div>
            <h2 className="text-xl font-bold text-[#0f2942]">Automatic Department Routing</h2>
            <p className="mt-1 text-sm text-slate-600">
              Complaints map automatically to responsible departments, with ward-level overrides and admin fallback.
            </p>
            <div className="mt-5 overflow-hidden rounded-xl border border-slate-200">
              <table className="w-full text-left text-sm">
                <thead className="bg-slate-50 text-xs uppercase tracking-wider text-slate-500">
                  <tr>
                    <th className="px-4 py-3">Category</th>
                    <th className="px-4 py-3">Assigned Department</th>
                    <th className="px-4 py-3">Default SLA</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 bg-white text-xs sm:text-sm">
                  {ROUTING_PAIRS.map((row) => (
                    <tr key={row.category}>
                      <td className="px-4 py-3 font-semibold text-slate-900">{row.category}</td>
                      <td className="px-4 py-3 text-teal-700 font-medium">{row.department}</td>
                      <td className="px-4 py-3 text-slate-600">
                        <span className="inline-flex items-center gap-1">
                          <Clock className="h-3.5 w-3.5 text-slate-400" />
                          {row.sla}
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      </section>
    </div>
  );
}

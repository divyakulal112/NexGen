import { useMemo } from 'react';
import { Link } from 'react-router-dom';
import {
  AlertCircle,
  CheckCircle2,
  Clock,
  FileText,
  PlusCircle,
  Wrench,
} from 'lucide-react';
import PortalLayout from '../../components/PortalLayout.jsx';
import PriorityBreakdown from '../../components/PriorityBreakdown.jsx';
import StatCard from '../../components/StatCard.jsx';
import StatusBadge from '../../components/StatusBadge.jsx';
import { useAuth } from '../../hooks/useAuth.js';
import { useCivicBundle } from '../../hooks/useCivicBundle.js';
import { CITIZEN_NAV } from '../../lib/portalNav.js';

export default function CitizenDashboardPage() {
  const { profile } = useAuth();
  const { bundle, loading, error } = useCivicBundle(profile);

  const metrics = useMemo(() => {
    const list = bundle?.complaints || [];
    const total = list.length;
    const pending = list.filter((c) => ['submitted', 'assigned', 'accepted'].includes(c.status)).length;
    const inProgress = list.filter((c) =>
      ['in_progress', 'awaiting_verification', 'disputed', 'escalated'].includes(c.status)
    ).length;
    const resolved = list.filter((c) => c.status === 'closed').length;
    const awaitingVerify = list.filter((c) => c.status === 'awaiting_verification');
    return { total, pending, inProgress, resolved, awaitingVerify };
  }, [bundle]);

  const deptName = (id) =>
    bundle?.departments?.find((d) => d.id === id)?.name || 'Pending Admin Routing';

  return (
    <PortalLayout
      title={`Welcome, ${profile?.full_name || 'Citizen'}`}
      subtitle="Track every complaint you submitted, inspect department progress, and verify resolutions with evidence."
      navItems={CITIZEN_NAV}
    >
      {error && (
        <div className="mb-5 flex items-center gap-2 rounded-xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-800">
          <AlertCircle className="h-4 w-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {loading ? (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {[1, 2, 3, 4].map((n) => (
            <div key={n} className="h-28 animate-pulse rounded-xl border border-slate-200 bg-white" />
          ))}
        </div>
      ) : (
        <>
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <StatCard label="Total Complaints" value={metrics.total} icon={FileText} tone="navy" />
            <StatCard label="Pending Acceptance" value={metrics.pending} icon={Clock} tone="amber" />
            <StatCard label="Active / Verification" value={metrics.inProgress} icon={Wrench} tone="indigo" />
            <StatCard label="Resolved & Closed" value={metrics.resolved} icon={CheckCircle2} tone="emerald" />
          </div>

          {/* Action Banner for Awaiting Verification */}
          {metrics.awaitingVerify.length > 0 && (
            <div className="mt-6 rounded-2xl border border-teal-300 bg-teal-50 p-4 sm:p-5">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <p className="text-xs font-bold uppercase tracking-wider text-teal-800">
                    Citizen Verification Required ({metrics.awaitingVerify.length})
                  </p>
                  <p className="mt-1 text-sm text-teal-950">
                    A department uploaded completion evidence. Review the proof and confirm or dispute closure.
                  </p>
                </div>
                <Link
                  to={`/citizen/complaints/${metrics.awaitingVerify[0].id}`}
                  className="rounded-xl bg-teal-700 px-4 py-2 text-xs font-semibold text-white hover:bg-teal-800"
                >
                  Review {metrics.awaitingVerify[0].tracking_code}
                </Link>
              </div>
            </div>
          )}

          <div className="mt-6 grid gap-6 lg:grid-cols-12">
            {/* Active Complaints */}
            <section className="space-y-4 lg:col-span-8">
              <div className="flex items-center justify-between">
                <h2 className="text-lg font-bold text-[#0f2942]">My Complaints</h2>
                <Link
                  to="/citizen/submit"
                  className="inline-flex items-center gap-1.5 rounded-xl bg-[#0f2942] px-3.5 py-2 text-xs font-semibold text-white hover:bg-[#163759]"
                >
                  <PlusCircle className="h-4 w-4 text-teal-400" />
                  New Complaint
                </Link>
              </div>

              {(bundle?.complaints || []).length === 0 ? (
                <div className="rounded-2xl border border-dashed border-slate-300 bg-white p-8 text-center">
                  <p className="text-sm font-semibold text-slate-700">No complaints submitted yet.</p>
                  <p className="mt-1 text-xs text-slate-500">
                    Report a civic issue with GPS location and photo evidence to start tracking.
                  </p>
                  <Link
                    to="/citizen/submit"
                    className="mt-4 inline-flex items-center gap-1.5 rounded-xl bg-teal-600 px-4 py-2 text-xs font-semibold text-white hover:bg-teal-700"
                  >
                    <PlusCircle className="h-4 w-4" />
                    Submit First Complaint
                  </Link>
                </div>
              ) : (
                <div className="space-y-3">
                  {bundle.complaints.map((c) => (
                    <Link
                      key={c.id}
                      to={`/citizen/complaints/${c.id}`}
                      className="block rounded-2xl border border-slate-200 bg-white p-4 shadow-xs transition hover:border-teal-400"
                    >
                      <div className="flex flex-wrap items-start justify-between gap-2">
                        <div>
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="font-mono text-xs font-bold text-[#0f2942]">
                              {c.tracking_code}
                            </span>
                            <span className="rounded bg-slate-100 px-2 py-0.5 text-xs font-medium text-slate-700">
                              {c.category}
                            </span>
                            <PriorityBreakdown complaint={c} compact />
                          </div>
                          <h3 className="mt-1.5 text-base font-bold text-slate-900">{c.title}</h3>
                        </div>
                        <StatusBadge status={c.status} needsAdminRouting={c.needs_admin_routing} />
                      </div>

                      <p className="mt-1.5 line-clamp-2 text-sm text-slate-600">{c.description}</p>

                      <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 pt-2.5 text-xs text-slate-500">
                        <span>
                          Dept: <strong className="text-slate-700">{deptName(c.department_id)}</strong>
                        </span>
                        <span>{c.location_text}</span>
                        <span>{new Date(c.created_at).toLocaleDateString()}</span>
                      </div>
                    </Link>
                  ))}
                </div>
              )}
            </section>

            {/* Recent Activity */}
            <aside className="space-y-4 lg:col-span-4">
              <h2 className="text-lg font-bold text-[#0f2942]">Recent Activity</h2>
              <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-xs">
                {(bundle?.complaint_events || []).length === 0 ? (
                  <p className="text-xs text-slate-500">No recent updates yet.</p>
                ) : (
                  <ul className="space-y-3">
                    {[...(bundle?.complaint_events || [])]
                      .reverse()
                      .slice(0, 7)
                      .map((evt) => (
                        <li
                          key={evt.id}
                          className="border-b border-slate-100 pb-2.5 last:border-b-0 last:pb-0"
                        >
                          <p className="text-xs font-bold uppercase text-[#0f2942]">
                            {evt.event_type.replaceAll('_', ' ')}
                          </p>
                          <p className="mt-0.5 text-xs text-slate-600">{evt.note}</p>
                          <p className="mt-1 text-[11px] text-slate-400">
                            {new Date(evt.created_at).toLocaleString()}
                          </p>
                        </li>
                      ))}
                  </ul>
                )}
              </div>
            </aside>
          </div>
        </>
      )}
    </PortalLayout>
  );
}

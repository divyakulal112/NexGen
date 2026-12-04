import { useCallback, useMemo, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  BarChart3,
  CheckCircle2,
  Clock,
  FileCheck2,
  Repeat,
  Scale,
  Settings,
  ShieldAlert,
  Timer,
  Wrench,
} from 'lucide-react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import ComplaintTimeline from '../../components/ComplaintTimeline.jsx';
import LeafletMap from '../../components/LeafletMap.jsx';
import PortalLayout from '../../components/PortalLayout.jsx';
import PriorityBreakdown from '../../components/PriorityBreakdown.jsx';
import StatCard from '../../components/StatCard.jsx';
import StatusBadge from '../../components/StatusBadge.jsx';
import { useAuth } from '../../hooks/useAuth.js';
import { useCivicBundle } from '../../hooks/useCivicBundle.js';
import {
  detectRecurringIssues,
  formatDurationHours,
  isAcceptanceOverdue,
  isResolutionOverdue,
} from '../../lib/accountability.js';
import { ADMIN_NAV } from '../../lib/portalNav.js';
import {
  adminOverridePriority,
  adminReassignComplaint,
  adminReviewDispute,
  adminRunEscalationSweep,
  adminSaveArea,
  adminSaveDepartment,
} from '../../services/civicService.js';
import { GovernanceConfigPanel, RecurringIssuesPanel } from './AdminGovernancePanels.jsx';

export default function AdminDashboardPage() {
  const { profile } = useAuth();
  const [activeTab, setActiveTab] = useState('overview');
  const [selectedComplaintId, setSelectedComplaintId] = useState('');
  const handleLoaded = useCallback((data) => {
    setSelectedComplaintId((prev) => {
      if (prev || !data.complaints?.length) return prev;
      const prioritized =
        data.complaints.find((c) => c.status === 'disputed') || data.complaints[0];
      return prioritized.id;
    });
  }, []);
  const { bundle, loading, error, setError, reload: loadData } = useCivicBundle(profile, {
    onLoaded: handleLoaded,
  });
  const [submitting, setSubmitting] = useState(false);
  const [actionMsg, setActionMsg] = useState('');

  // Action states
  const [reassignDeptId, setReassignDeptId] = useState('');
  const [reassignReason, setReassignReason] = useState('');
  const [overrideScore, setOverrideScore] = useState(85);
  const [overrideReason, setOverrideReason] = useState('');
  const [disputeNote, setDisputeNote] = useState('');

  const metrics = useMemo(() => {
    const list = bundle?.complaints || [];
    const evidence = bundle?.evidence || [];

    const total = list.length;
    const pending = list.filter((c) => ['submitted', 'assigned', 'accepted'].includes(c.status)).length;
    const unaccepted = list.filter((c) => c.status === 'assigned').length;
    const inProgress = list.filter((c) => c.status === 'in_progress').length;
    const overdueList = list.filter(
      (c) => isAcceptanceOverdue(c) || isResolutionOverdue(c) || c.status === 'escalated'
    );
    const disputedList = list.filter((c) => c.status === 'disputed');
    const closedList = list.filter((c) => c.status === 'closed');

    const avgResolutionHours =
      closedList.length > 0
        ? closedList.reduce((acc, c) => {
            const end = new Date(c.closed_at || c.resolved_at || c.updated_at).getTime();
            const start = new Date(c.created_at).getTime();
            return acc + Math.max(0, (end - start) / 3600000);
          }, 0) / closedList.length
        : 0;

    const evidenceBackedClosed = closedList.filter((c) =>
      evidence.some((ev) => ev.complaint_id === c.id && ev.evidence_type === 'completion')
    ).length;
    const evidencePct =
      closedList.length > 0 ? Math.round((evidenceBackedClosed / closedList.length) * 100) : 100;

    return {
      total,
      pending,
      unaccepted,
      inProgress,
      overdue: overdueList.length,
      overdueList,
      disputed: disputedList.length,
      disputedList,
      closed: closedList.length,
      avgResolutionHours,
      evidencePct,
    };
  }, [bundle]);

  const charts = useMemo(() => {
    const complaints = bundle?.complaints || [];
    const departments = bundle?.departments || [];
    const areas = bundle?.areas || [];

    const deptChart = departments.map((d) => {
      const owned = complaints.filter((c) => c.department_id === d.id);
      return {
        name: d.code,
        Active: owned.filter((c) => c.status !== 'closed').length,
        Closed: owned.filter((c) => c.status === 'closed').length,
      };
    });

    const catMap = {};
    complaints.forEach((c) => {
      catMap[c.category] = (catMap[c.category] || 0) + 1;
    });
    const categoryChart = Object.entries(catMap).map(([name, count]) => ({ name, Complaints: count }));

    const areaChart = areas.map((a) => ({
      name: a.ward_code,
      Complaints: complaints.filter((c) => c.area_id === a.id).length,
    }));

    return { deptChart, categoryChart, areaChart };
  }, [bundle]);

  const recurringClusters = useMemo(
    () => detectRecurringIssues(bundle?.complaints || [], { radiusMeters: 350, windowDays: 45 }),
    [bundle]
  );

  const selectedComplaint = bundle?.complaints?.find((c) => c.id === selectedComplaintId) || null;
  const selectedEvents = (bundle?.complaint_events || []).filter(
    (e) => e.complaint_id === selectedComplaintId
  );
  const selectedEvidence = (bundle?.evidence || []).filter(
    (ev) => ev.complaint_id === selectedComplaintId
  );
  const selectedFeedback = (bundle?.feedback || []).filter(
    (f) => f.complaint_id === selectedComplaintId
  );

  async function runAdminAction(fn, message) {
    setError('');
    setActionMsg('');
    setSubmitting(true);
    try {
      await fn();
      setActionMsg(message);
      await loadData();
    } catch (err) {
      setError(err.message);
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <PortalLayout
      title="Administrator & Supervisory Console"
      subtitle="Monitor accountability SLAs, resolve disputes, inspect recurring hotspots, and manage municipal routing."
      navItems={ADMIN_NAV}
    >
      {error && (
        <div className="mb-4 flex items-center gap-2 rounded-xl border border-rose-200 bg-rose-50 p-3 text-xs text-rose-800">
          <AlertCircle className="h-4 w-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}
      {actionMsg && (
        <div className="mb-4 flex items-center gap-2 rounded-xl border border-emerald-200 bg-emerald-50 p-3 text-xs text-emerald-800">
          <CheckCircle2 className="h-4 w-4 shrink-0" />
          <span>{actionMsg}</span>
        </div>
      )}

      {loading ? (
        <div className="grid gap-4 sm:grid-cols-3 lg:grid-cols-5">
          {[1, 2, 3, 4, 5].map((n) => (
            <div key={n} className="h-24 animate-pulse rounded-xl border border-slate-200 bg-white" />
          ))}
        </div>
      ) : (
        <>
          {/* 9 Core Admin KPIs */}
          <div className="grid gap-3 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-5">
            <StatCard label="Total Complaints" value={metrics.total} icon={BarChart3} tone="navy" />
            <StatCard label="Pending Queue" value={metrics.pending} icon={Clock} tone="amber" />
            <StatCard
              label="Unaccepted"
              value={metrics.unaccepted}
              hint="Awaiting dept acceptance"
              icon={AlertTriangle}
              tone="amber"
            />
            <StatCard label="In Progress" value={metrics.inProgress} icon={Wrench} tone="indigo" />
            <StatCard label="Overdue / Escalated" value={metrics.overdue} icon={ShieldAlert} tone="rose" />
            <StatCard label="Disputed" value={metrics.disputed} icon={Scale} tone="rose" />
            <StatCard label="Closed" value={metrics.closed} icon={CheckCircle2} tone="emerald" />
            <StatCard
              label="Avg Resolution Time"
              value={formatDurationHours(metrics.avgResolutionHours)}
              icon={Timer}
              tone="teal"
            />
            <StatCard
              label="Evidence-Backed Closure"
              value={`${metrics.evidencePct}%`}
              hint="Verified with photo proof"
              icon={FileCheck2}
              tone="emerald"
            />
          </div>

          {/* Unaccepted / Overdue Alert Strip + Sweep */}
          {(metrics.unaccepted > 0 || metrics.overdue > 0 || metrics.disputed > 0) && (
            <div className="mt-5 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-rose-200 bg-rose-50 px-4 py-3 text-xs text-rose-950">
              <div className="flex items-center gap-2">
                <AlertTriangle className="h-4 w-4 shrink-0 text-rose-700" />
                <span>
                  <strong>Supervisory Alerts:</strong> {metrics.unaccepted} unaccepted assignment(s),{' '}
                  {metrics.overdue} overdue/escalated case(s), and {metrics.disputed} citizen dispute(s).
                </span>
              </div>
              <div className="flex gap-2">
                <button
                  type="button"
                  disabled={submitting}
                  onClick={() =>
                    runAdminAction(async () => {
                      const count = await adminRunEscalationSweep(profile);
                      if (count === 0) {
                        setActionMsg('SLA sweep complete: no additional unescalated breaches found.');
                      }
                    }, 'SLA escalation sweep completed.')
                  }
                  className="rounded-lg bg-rose-700 px-3 py-1.5 font-semibold text-white hover:bg-rose-800 disabled:opacity-50"
                >
                  Run SLA Escalation Sweep
                </button>
                <button
                  type="button"
                  onClick={() => setActiveTab('cases')}
                  className="rounded-lg border border-rose-300 bg-white px-3 py-1.5 font-semibold text-rose-900 hover:bg-rose-100"
                >
                  Review Disputes & Cases
                </button>
              </div>
            </div>
          )}

          {/* Admin Section Tabs */}
          <div className="mt-6 flex flex-wrap gap-2 border-b border-slate-200 pb-3">
            {[
              { id: 'overview', label: 'Analytics & Live Map', icon: BarChart3 },
              { id: 'cases', label: `Case & Dispute Review (${metrics.disputed + metrics.overdue})`, icon: Scale },
              { id: 'recurring', label: `Recurring Hotspots (${recurringClusters.length})`, icon: Repeat },
              { id: 'config', label: 'Departments & Wards', icon: Settings },
            ].map((t) => (
              <button
                key={t.id}
                type="button"
                onClick={() => setActiveTab(t.id)}
                className={`inline-flex items-center gap-1.5 rounded-xl px-4 py-2 text-xs font-semibold transition ${
                  activeTab === t.id
                    ? 'bg-[#0f2942] text-white'
                    : 'border border-slate-200 bg-white text-slate-700 hover:bg-slate-100'
                }`}
              >
                <t.icon className="h-3.5 w-3.5" />
                {t.label}
              </button>
            ))}
          </div>

          {/* TAB 1: ANALYTICS & MAP */}
          {activeTab === 'overview' && (
            <div className="mt-6 space-y-6">
              <div className="grid gap-6 lg:grid-cols-3">
                {/* Department Performance */}
                <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-xs">
                  <h2 className="text-sm font-bold text-[#0f2942]">Department Performance</h2>
                  <div className="mt-3 h-60">
                    <ResponsiveContainer width="100%" height="100%">
                      <BarChart data={charts.deptChart}>
                        <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                        <XAxis dataKey="name" tick={{ fontSize: 11 }} />
                        <YAxis allowDecimals={false} tick={{ fontSize: 11 }} />
                        <Tooltip />
                        <Legend wrapperStyle={{ fontSize: 11 }} />
                        <Bar dataKey="Active" fill="#0f2942" radius={[4, 4, 0, 0]} />
                        <Bar dataKey="Closed" fill="#0d9488" radius={[4, 4, 0, 0]} />
                      </BarChart>
                    </ResponsiveContainer>
                  </div>
                </div>

                {/* Category-wise */}
                <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-xs">
                  <h2 className="text-sm font-bold text-[#0f2942]">Category Breakdown</h2>
                  <div className="mt-3 h-60">
                    <ResponsiveContainer width="100%" height="100%">
                      <BarChart data={charts.categoryChart}>
                        <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                        <XAxis dataKey="name" tick={{ fontSize: 10 }} />
                        <YAxis allowDecimals={false} tick={{ fontSize: 11 }} />
                        <Tooltip />
                        <Bar dataKey="Complaints" fill="#0d9488" radius={[4, 4, 0, 0]} />
                      </BarChart>
                    </ResponsiveContainer>
                  </div>
                </div>

                {/* Area-wise */}
                <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-xs">
                  <h2 className="text-sm font-bold text-[#0f2942]">Ward / Area Volume</h2>
                  <div className="mt-3 h-60">
                    <ResponsiveContainer width="100%" height="100%">
                      <BarChart data={charts.areaChart}>
                        <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                        <XAxis dataKey="name" tick={{ fontSize: 11 }} />
                        <YAxis allowDecimals={false} tick={{ fontSize: 11 }} />
                        <Tooltip />
                        <Bar dataKey="Complaints" fill="#1e4976" radius={[4, 4, 0, 0]} />
                      </BarChart>
                    </ResponsiveContainer>
                  </div>
                </div>
              </div>

              {/* Complaint Location Map */}
              <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs">
                <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h2 className="text-base font-bold text-[#0f2942]">
                      Citywide Complaint & Recurring Hotspot Map
                    </h2>
                    <p className="text-xs text-slate-500">
                      Red rings highlight recurring multi-complaint clusters (&le; 350m). Click any pin for details.
                    </p>
                  </div>
                </div>
                <LeafletMap
                  markers={(bundle?.complaints || []).map((c) => ({
                    lat: c.latitude,
                    lng: c.longitude,
                    status: c.status,
                    popup: {
                      trackingCode: c.tracking_code,
                      category: c.category,
                      title: c.title,
                      status: c.status,
                    },
                  }))}
                  circles={recurringClusters.map((cl) => ({
                    lat: cl.centerLat,
                    lng: cl.centerLng,
                    radiusMeters: cl.radiusMeters,
                    label: `${cl.totalCount} recurring ${cl.category} complaints`,
                  }))}
                  heightClass="h-80"
                />
              </div>
            </div>
          )}

          {/* TAB 2: CASE, DISPUTE, REASSIGNMENT & OVERRIDE */}
          {activeTab === 'cases' && (
            <div className="mt-6 grid gap-6 lg:grid-cols-12">
              <div className="space-y-2.5 lg:col-span-5">
                <h2 className="text-sm font-bold uppercase tracking-wider text-slate-500">
                  All Complaints ({bundle?.complaints?.length || 0})
                </h2>
                <div className="max-h-[680px] space-y-2.5 overflow-y-auto pr-1">
                  {(bundle?.complaints || []).map((c) => {
                    const overdue = isAcceptanceOverdue(c) || isResolutionOverdue(c);
                    return (
                      <button
                        key={c.id}
                        type="button"
                        onClick={() => {
                          setSelectedComplaintId(c.id);
                          setReassignDeptId(c.department_id || '');
                        }}
                        className={`w-full rounded-xl border p-3.5 text-left transition ${
                          selectedComplaintId === c.id
                            ? 'border-[#0f2942] bg-slate-100/80'
                            : 'border-slate-200 bg-white hover:border-teal-400'
                        }`}
                      >
                        <div className="flex flex-wrap items-center justify-between gap-1.5">
                          <span className="font-mono text-xs font-bold text-[#0f2942]">
                            {c.tracking_code}
                          </span>
                          <StatusBadge status={c.status} needsAdminRouting={c.needs_admin_routing} />
                        </div>
                        <p className="mt-1 text-sm font-bold text-slate-900">{c.title}</p>
                        <div className="mt-1.5 flex flex-wrap items-center gap-2 text-xs text-slate-500">
                          <span>{c.category}</span>
                          <PriorityBreakdown complaint={c} compact />
                          {overdue && (
                            <span className="rounded bg-red-100 px-1.5 py-0.5 text-[10px] font-bold text-red-900">
                              OVERDUE
                            </span>
                          )}
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="space-y-5 lg:col-span-7">
                {!selectedComplaint ? (
                  <div className="rounded-2xl border border-slate-200 bg-white p-8 text-center text-sm text-slate-500">
                    Select a complaint on the left to review disputes, reassign departments, or override priority.
                  </div>
                ) : (
                  <>
                    <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs">
                      <div className="flex flex-wrap items-start justify-between gap-2">
                        <div>
                          <span className="font-mono text-xs font-bold text-[#0f2942]">
                            {selectedComplaint.tracking_code}
                          </span>
                          <h3 className="mt-1 text-lg font-bold text-slate-900">
                            {selectedComplaint.title}
                          </h3>
                        </div>
                        <StatusBadge
                          status={selectedComplaint.status}
                          needsAdminRouting={selectedComplaint.needs_admin_routing}
                        />
                      </div>
                      <p className="mt-2 text-sm text-slate-700">{selectedComplaint.description}</p>
                    </div>

                    {/* Dispute Review Box */}
                    {selectedComplaint.status === 'disputed' && (
                      <div className="rounded-2xl border-2 border-rose-400 bg-rose-50/60 p-5">
                        <h3 className="text-base font-bold text-rose-950">
                          Citizen Dispute Review
                        </h3>
                        {selectedFeedback
                          .filter((f) => f.decision === 'disputed')
                          .map((f) => (
                            <p key={f.id} className="mt-1.5 rounded-lg bg-white p-3 text-xs text-rose-900">
                              <strong>Citizen Reason:</strong> {f.dispute_reason || f.comment}
                            </p>
                          ))}

                        {selectedEvidence.length > 0 && (
                          <div className="mt-3 grid gap-2 sm:grid-cols-2">
                            {selectedEvidence.map((ev) => (
                              <div key={ev.id} className="overflow-hidden rounded-lg border border-slate-200 bg-white">
                                <img src={ev.file_url} alt={ev.caption} className="h-32 w-full object-cover" />
                                <p className="p-2 text-[11px] text-slate-700">
                                  <strong>{ev.evidence_type.toUpperCase()}:</strong> {ev.caption}
                                </p>
                              </div>
                            ))}
                          </div>
                        )}

                        <div className="mt-4 space-y-2.5">
                          <textarea
                            rows={2}
                            value={disputeNote}
                            onChange={(e) => setDisputeNote(e.target.value)}
                            placeholder="Supervisory review note (mandatory)…"
                            className="w-full rounded-lg border border-slate-300 bg-white p-2.5 text-xs"
                          />
                          <div className="flex flex-wrap gap-2">
                            <button
                              type="button"
                              disabled={submitting}
                              onClick={() =>
                                runAdminAction(
                                  () =>
                                    adminReviewDispute(
                                      {
                                        complaintId: selectedComplaint.id,
                                        action: 'reopen',
                                        note: disputeNote,
                                      },
                                      profile
                                    ).then(() => setDisputeNote('')),
                                  'Complaint reopened to In Progress for departmental rework.'
                                )
                              }
                              className="rounded-lg bg-[#0f2942] px-3.5 py-2 text-xs font-semibold text-white hover:bg-[#163759]"
                            >
                              Reopen for Rework
                            </button>
                            <button
                              type="button"
                              disabled={submitting || !reassignDeptId}
                              onClick={() =>
                                runAdminAction(
                                  () =>
                                    adminReviewDispute(
                                      {
                                        complaintId: selectedComplaint.id,
                                        action: 'reassign',
                                        targetDepartmentId: reassignDeptId,
                                        note: disputeNote,
                                      },
                                      profile
                                    ).then(() => setDisputeNote('')),
                                  'Disputed complaint reassigned to selected department.'
                                )
                              }
                              className="rounded-lg bg-teal-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-teal-700 disabled:opacity-50"
                            >
                              Reassign to Dept Selected Below
                            </button>
                            <button
                              type="button"
                              disabled={submitting}
                              onClick={() =>
                                runAdminAction(
                                  () =>
                                    adminReviewDispute(
                                      {
                                        complaintId: selectedComplaint.id,
                                        action: 'uphold_closure',
                                        note: disputeNote,
                                      },
                                      profile
                                    ).then(() => setDisputeNote('')),
                                  'Admin upheld closure with recorded justification.'
                                )
                              }
                              className="rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-xs font-semibold text-slate-800 hover:bg-slate-100"
                            >
                              Uphold Closure
                            </button>
                          </div>
                        </div>
                      </div>
                    )}

                    {/* Reassign & Priority Override */}
                    <div className="grid gap-4 md:grid-cols-2">
                      <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-xs">
                        <h4 className="text-sm font-bold text-[#0f2942]">
                          Reassign Department
                        </h4>
                        <select
                          value={reassignDeptId}
                          onChange={(e) => setReassignDeptId(e.target.value)}
                          className="mt-2.5 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs"
                        >
                          <option value="">Select department…</option>
                          {(bundle?.departments || []).map((d) => (
                            <option key={d.id} value={d.id}>
                              {d.name}
                            </option>
                          ))}
                        </select>
                        <input
                          type="text"
                          value={reassignReason}
                          onChange={(e) => setReassignReason(e.target.value)}
                          placeholder="Reason for assignment…"
                          className="mt-2 w-full rounded-lg border border-slate-300 px-3 py-2 text-xs"
                        />
                        <button
                          type="button"
                          disabled={submitting}
                          onClick={() =>
                            runAdminAction(
                              () =>
                                adminReassignComplaint(
                                  {
                                    complaintId: selectedComplaint.id,
                                    targetDepartmentId: reassignDeptId,
                                    reason: reassignReason || 'Supervisory reassignment',
                                  },
                                  profile
                                ).then(() => setReassignReason('')),
                              'Complaint assigned with fresh acceptance SLA.'
                            )
                          }
                          className="mt-2.5 w-full rounded-lg bg-[#0f2942] px-3 py-2 text-xs font-semibold text-white hover:bg-[#163759]"
                        >
                          Assign / Reassign
                        </button>
                      </div>

                      <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-xs">
                        <h4 className="text-sm font-bold text-[#0f2942]">
                          Override Priority Score
                        </h4>
                        <label className="mt-2 block text-xs text-slate-600">
                          New Score (0–100): <strong>{overrideScore}</strong>
                          <input
                            type="range"
                            min="0"
                            max="100"
                            value={overrideScore}
                            onChange={(e) => setOverrideScore(Number(e.target.value))}
                            className="mt-1 w-full accent-teal-600"
                          />
                        </label>
                        <input
                          type="text"
                          value={overrideReason}
                          onChange={(e) => setOverrideReason(e.target.value)}
                          placeholder="Mandatory override reason…"
                          className="mt-2 w-full rounded-lg border border-slate-300 px-3 py-2 text-xs"
                        />
                        <button
                          type="button"
                          disabled={submitting}
                          onClick={() =>
                            runAdminAction(
                              () =>
                                adminOverridePriority(
                                  {
                                    complaintId: selectedComplaint.id,
                                    overrideScore,
                                    reason: overrideReason,
                                  },
                                  profile
                                ).then(() => setOverrideReason('')),
                              'Priority override recorded on audit timeline.'
                            )
                          }
                          className="mt-2.5 w-full rounded-lg bg-teal-600 px-3 py-2 text-xs font-semibold text-white hover:bg-teal-700"
                        >
                          Record Priority Override
                        </button>
                      </div>
                    </div>

                    <PriorityBreakdown complaint={selectedComplaint} />

                    <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs">
                      <ComplaintTimeline
                        complaint={selectedComplaint}
                        events={selectedEvents}
                        departments={bundle?.departments || []}
                      />
                    </div>
                  </>
                )}
              </div>
            </div>
          )}

          {/* TAB 3: RECURRING ISSUES */}
          {activeTab === 'recurring' && (
            <div className="mt-6">
              <RecurringIssuesPanel
                clusters={recurringClusters}
                areas={bundle?.areas || []}
              />
            </div>
          )}

          {/* TAB 4: DEPARTMENTS & WARDS */}
          {activeTab === 'config' && (
            <div className="mt-6">
              <GovernanceConfigPanel
                departments={bundle?.departments || []}
                areas={bundle?.areas || []}
                submitting={submitting}
                onSaveDepartment={(dept) =>
                  runAdminAction(
                    () => adminSaveDepartment(dept, profile),
                    'Department configuration saved.'
                  )
                }
                onSaveArea={(area) =>
                  runAdminAction(() => adminSaveArea(area, profile), 'Service area configuration saved.')
                }
              />
            </div>
          )}
        </>
      )}
    </PortalLayout>
  );
}

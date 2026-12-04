import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  AlertCircle,
  AlertTriangle,
  ArrowRightLeft,
  CheckCircle2,
  ClipboardCheck,
  Clock,
  Inbox,
  Wrench,
} from 'lucide-react';
import PortalLayout from '../../components/PortalLayout.jsx';
import PriorityBreakdown from '../../components/PriorityBreakdown.jsx';
import StatCard from '../../components/StatCard.jsx';
import StatusBadge from '../../components/StatusBadge.jsx';
import { useAuth } from '../../hooks/useAuth.js';
import { useCivicBundle } from '../../hooks/useCivicBundle.js';
import {
  calculatePriorityScore,
  isAcceptanceOverdue,
  isResolutionOverdue,
} from '../../lib/accountability.js';
import { OFFICER_NAV } from '../../lib/portalNav.js';
import { acceptTransfer, rejectTransfer } from '../../services/civicService.js';

export default function OfficerDashboardPage() {
  const { profile } = useAuth();
  const { bundle, loading, error, setError, reload: loadData } = useCivicBundle(profile);
  const [tab, setTab] = useState('all');
  const [actionMsg, setActionMsg] = useState('');

  const myDept = bundle?.departments?.find((d) => d.id === profile?.department_id);

  const incomingTransfers = useMemo(() => {
    if (!bundle || !profile?.department_id) return [];
    return (bundle.assignments || []).filter(
      (a) =>
        a.assignment_type === 'transfer' &&
        a.to_department_id === profile.department_id &&
        a.status === 'pending'
    );
  }, [bundle, profile]);

  const deptComplaints = useMemo(() => {
    const list = (bundle?.complaints || []).filter(
      (c) => c.department_id === profile?.department_id || profile?.role === 'admin'
    );
    return [...list].sort((a, b) => {
      const pa = calculatePriorityScore({
        safetyRisk: a.safety_risk,
        severity: a.severity,
        residentImpact: a.resident_impact,
        createdAt: a.created_at,
        closedAt: a.closed_at,
        overrideScore: a.priority_override_score,
      }).total;
      const pb = calculatePriorityScore({
        safetyRisk: b.safety_risk,
        severity: b.severity,
        residentImpact: b.resident_impact,
        createdAt: b.created_at,
        closedAt: b.closed_at,
        overrideScore: b.priority_override_score,
      }).total;
      return pb - pa;
    });
  }, [bundle, profile]);

  const counts = useMemo(() => {
    const awaitingAcceptance = deptComplaints.filter((c) => c.status === 'assigned').length;
    const accepted = deptComplaints.filter((c) => c.status === 'accepted').length;
    const inProgress = deptComplaints.filter((c) => c.status === 'in_progress').length;
    const overdue = deptComplaints.filter(
      (c) => isAcceptanceOverdue(c) || isResolutionOverdue(c) || c.status === 'escalated'
    ).length;
    const completed = deptComplaints.filter((c) =>
      ['awaiting_verification', 'closed'].includes(c.status)
    ).length;
    return {
      assigned: deptComplaints.length,
      awaitingAcceptance,
      accepted,
      inProgress,
      overdue,
      completed,
    };
  }, [deptComplaints]);

  const visibleList = useMemo(() => {
    if (tab === 'awaiting') return deptComplaints.filter((c) => c.status === 'assigned');
    if (tab === 'accepted') return deptComplaints.filter((c) => c.status === 'accepted');
    if (tab === 'in_progress') return deptComplaints.filter((c) => c.status === 'in_progress');
    if (tab === 'overdue') {
      return deptComplaints.filter(
        (c) => isAcceptanceOverdue(c) || isResolutionOverdue(c) || c.status === 'escalated'
      );
    }
    if (tab === 'completed') {
      return deptComplaints.filter((c) => ['awaiting_verification', 'closed'].includes(c.status));
    }
    return deptComplaints;
  }, [deptComplaints, tab]);

  const firstSubmissionPhoto = (complaintId) =>
    bundle?.evidence?.find(
      (ev) => ev.complaint_id === complaintId && ev.evidence_type === 'submission'
    )?.file_url || null;

  async function handleTransferDecision(assignment, accept) {
    setError('');
    setActionMsg('');
    try {
      if (accept) {
        await acceptTransfer(
          { assignmentId: assignment.id, complaintId: assignment.complaint_id },
          profile
        );
        setActionMsg('Department transfer accepted. Ownership updated.');
      } else {
        await rejectTransfer(
          {
            assignmentId: assignment.id,
            complaintId: assignment.complaint_id,
            reason: 'Outside departmental technical scope',
          },
          profile
        );
        setActionMsg('Transfer declined. Originating department retains ownership.');
      }
      await loadData();
    } catch (err) {
      setError(err.message);
    }
  }

  return (
    <PortalLayout
      title={myDept ? `${myDept.name} — Officer Portal` : 'Department Officer Portal'}
      subtitle="Accept assigned ownership before SLA expiry, log field inspections, and submit completion evidence."
      navItems={OFFICER_NAV}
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
        <div className="grid gap-4 sm:grid-cols-3 lg:grid-cols-6">
          {[1, 2, 3, 4, 5, 6].map((n) => (
            <div key={n} className="h-24 animate-pulse rounded-xl border border-slate-200 bg-white" />
          ))}
        </div>
      ) : (
        <>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-6">
            <StatCard label="Assigned" value={counts.assigned} icon={Inbox} tone="navy" />
            <StatCard label="Awaiting Accept" value={counts.awaitingAcceptance} icon={Clock} tone="amber" />
            <StatCard label="Accepted" value={counts.accepted} icon={ClipboardCheck} tone="teal" />
            <StatCard label="In Progress" value={counts.inProgress} icon={Wrench} tone="indigo" />
            <StatCard label="Overdue / SLA" value={counts.overdue} icon={AlertTriangle} tone="rose" />
            <StatCard label="Completed" value={counts.completed} icon={CheckCircle2} tone="emerald" />
          </div>

          {/* Incoming Transfers */}
          {incomingTransfers.length > 0 && (
            <div className="mt-6 rounded-2xl border border-indigo-200 bg-indigo-50/70 p-4">
              <div className="flex items-center gap-2 text-indigo-950">
                <ArrowRightLeft className="h-4 w-4 text-indigo-700" />
                <h2 className="text-sm font-bold">
                  Incoming Department Transfer Requests ({incomingTransfers.length})
                </h2>
              </div>
              <div className="mt-3 space-y-2.5">
                {incomingTransfers.map((tr) => {
                  const cmp = bundle?.complaints?.find((c) => c.id === tr.complaint_id);
                  const fromDept = bundle?.departments?.find(
                    (d) => d.id === tr.from_department_id
                  );
                  return (
                    <div
                      key={tr.id}
                      className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-indigo-200 bg-white p-3.5 text-xs"
                    >
                      <div>
                        <p className="font-bold text-slate-900">
                          {cmp?.tracking_code} — {cmp?.title}
                        </p>
                        <p className="mt-0.5 text-slate-600">
                          From <strong>{fromDept?.name || 'Previous Dept'}</strong> · Reason:{' '}
                          {tr.reason}
                        </p>
                      </div>
                      <div className="flex gap-2">
                        <button
                          type="button"
                          onClick={() => handleTransferDecision(tr, true)}
                          className="rounded-lg bg-teal-600 px-3 py-1.5 font-semibold text-white hover:bg-teal-700"
                        >
                          Accept Transfer
                        </button>
                        <button
                          type="button"
                          onClick={() => handleTransferDecision(tr, false)}
                          className="rounded-lg border border-rose-300 bg-rose-50 px-3 py-1.5 font-semibold text-rose-800 hover:bg-rose-100"
                        >
                          Decline
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {/* Filter Tabs */}
          <div className="mt-6 flex flex-wrap gap-2">
            {[
              { id: 'all', label: `All (${counts.assigned})` },
              { id: 'awaiting', label: `Awaiting Acceptance (${counts.awaitingAcceptance})` },
              { id: 'accepted', label: `Accepted (${counts.accepted})` },
              { id: 'in_progress', label: `In Progress (${counts.inProgress})` },
              { id: 'overdue', label: `Overdue (${counts.overdue})` },
              { id: 'completed', label: `Completed (${counts.completed})` },
            ].map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => setTab(item.id)}
                className={`rounded-xl px-3.5 py-2 text-xs font-semibold transition ${
                  tab === item.id
                    ? 'bg-[#0f2942] text-white'
                    : 'border border-slate-200 bg-white text-slate-600 hover:bg-slate-100'
                }`}
              >
                {item.label}
              </button>
            ))}
          </div>

          {/* Case Cards */}
          <div className="mt-4 space-y-3">
            {visibleList.length === 0 ? (
              <div className="rounded-2xl border border-dashed border-slate-300 bg-white p-8 text-center text-sm text-slate-500">
                No complaints in this queue filter.
              </div>
            ) : (
              visibleList.map((c) => {
                const photo = firstSubmissionPhoto(c.id);
                const overdue = isAcceptanceOverdue(c) || isResolutionOverdue(c);
                return (
                  <Link
                    key={c.id}
                    to={`/officer/cases/${c.id}`}
                    className="flex flex-col gap-4 rounded-2xl border border-slate-200 bg-white p-4 shadow-xs transition hover:border-teal-500 sm:flex-row"
                  >
                    {photo && (
                      <img
                        src={photo}
                        alt={c.title}
                        className="h-28 w-full shrink-0 rounded-xl border border-slate-200 object-cover sm:w-40"
                      />
                    )}
                    <div className="flex-1">
                      <div className="flex flex-wrap items-start justify-between gap-2">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-mono text-xs font-bold text-[#0f2942]">
                            {c.tracking_code}
                          </span>
                          <span className="rounded bg-slate-100 px-2 py-0.5 text-xs font-medium text-slate-700">
                            {c.category}
                          </span>
                          <PriorityBreakdown complaint={c} compact />
                          {overdue && (
                            <span className="rounded bg-red-100 px-2 py-0.5 text-[11px] font-bold text-red-900">
                              SLA OVERDUE
                            </span>
                          )}
                        </div>
                        <StatusBadge status={c.status} />
                      </div>

                      <h3 className="mt-1.5 text-base font-bold text-slate-900">{c.title}</h3>
                      <p className="mt-1 line-clamp-2 text-sm text-slate-600">{c.description}</p>

                      <div className="mt-3 flex flex-wrap gap-4 text-xs text-slate-500">
                        <span>Location: {c.location_text}</span>
                        <span>Submitted: {new Date(c.created_at).toLocaleDateString()}</span>
                        {c.acceptance_deadline_at && c.status === 'assigned' && (
                          <span className="font-semibold text-amber-800">
                            Accept by: {new Date(c.acceptance_deadline_at).toLocaleString()}
                          </span>
                        )}
                      </div>
                    </div>
                  </Link>
                );
              })
            )}
          </div>
        </>
      )}
    </PortalLayout>
  );
}

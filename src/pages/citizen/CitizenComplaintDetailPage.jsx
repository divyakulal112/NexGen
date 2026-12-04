import { useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import {
  AlertCircle,
  ArrowLeft,
  CheckCircle2,
  MapPin,
  ShieldAlert,
  ThumbsDown,
  ThumbsUp,
} from 'lucide-react';
import ComplaintTimeline from '../../components/ComplaintTimeline.jsx';
import LeafletMap from '../../components/LeafletMap.jsx';
import PortalLayout from '../../components/PortalLayout.jsx';
import PriorityBreakdown from '../../components/PriorityBreakdown.jsx';
import StatusBadge from '../../components/StatusBadge.jsx';
import { useAuth } from '../../hooks/useAuth.js';
import { useCivicBundle } from '../../hooks/useCivicBundle.js';
import { isValidCoordinate, validateImageFile } from '../../lib/accountability.js';
import { CITIZEN_NAV } from '../../lib/portalNav.js';
import {
  confirmResolution,
  disputeResolution,
} from '../../services/civicService.js';

export default function CitizenComplaintDetailPage() {
  const { id } = useParams();
  const { profile } = useAuth();
  const { bundle, loading, error, setError, reload: loadData } = useCivicBundle(profile);
  const [actionMsg, setActionMsg] = useState('');

  // Verification / Dispute states
  const [rating, setRating] = useState(5);
  const [confirmComment, setConfirmComment] = useState('');
  const [disputeReason, setDisputeReason] = useState('');
  const [disputePhoto, setDisputePhoto] = useState(null);
  const [submitting, setSubmitting] = useState(false);

  const complaint = bundle?.complaints?.find((c) => c.id === id);
  const events = (bundle?.complaint_events || []).filter((e) => e.complaint_id === id);
  const evidence = (bundle?.evidence || []).filter((ev) => ev.complaint_id === id);
  const feedbacks = (bundle?.feedback || []).filter((f) => f.complaint_id === id);
  const dept = bundle?.departments?.find((d) => d.id === complaint?.department_id);
  const area = bundle?.areas?.find((a) => a.id === complaint?.area_id);

  const completionEvidence = evidence.filter((ev) => ev.evidence_type === 'completion');

  async function handleConfirm() {
    setError('');
    setActionMsg('');
    setSubmitting(true);
    try {
      await confirmResolution({ complaintId: complaint.id, rating, comment: confirmComment }, profile);
      setActionMsg('Resolution confirmed! Complaint is now verified and closed.');
      await loadData();
    } catch (err) {
      setError(err.message);
    } finally {
      setSubmitting(false);
    }
  }

  async function handleDispute(e) {
    e.preventDefault();
    setError('');
    setActionMsg('');
    setSubmitting(true);
    try {
      await disputeResolution(
        { complaintId: complaint.id, disputeReason, photoFile: disputePhoto },
        profile
      );
      setActionMsg('Dispute recorded and escalated to Administrator for review.');
      setDisputeReason('');
      setDisputePhoto(null);
      await loadData();
    } catch (err) {
      setError(err.message);
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <PortalLayout
      title={complaint ? `${complaint.tracking_code} — ${complaint.title}` : 'Complaint Tracker'}
      subtitle="Transparent accountability record, evidence gallery, and citizen resolution verification."
      navItems={CITIZEN_NAV}
    >
      <div className="mb-4">
        <Link
          to="/citizen"
          className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#0f2942] hover:underline"
        >
          <ArrowLeft className="h-3.5 w-3.5" />
          Back to Citizen Dashboard
        </Link>
      </div>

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
        <div className="h-64 animate-pulse rounded-2xl border border-slate-200 bg-white" />
      ) : !complaint ? (
        <div className="rounded-2xl border border-slate-200 bg-white p-8 text-center text-sm text-slate-600">
          Complaint not found or you do not have permission to view this private record.
        </div>
      ) : (
        <div className="grid gap-6 lg:grid-cols-12">
          <div className="space-y-6 lg:col-span-8">
            {/* Summary Card */}
            <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-mono text-xs font-bold text-[#0f2942]">
                    {complaint.tracking_code}
                  </span>
                  <span className="rounded bg-slate-100 px-2 py-0.5 text-xs font-semibold text-slate-700">
                    {complaint.category}
                  </span>
                </div>
                <StatusBadge
                  status={complaint.status}
                  needsAdminRouting={complaint.needs_admin_routing}
                />
              </div>

              <p className="mt-3 text-sm leading-relaxed text-slate-700">{complaint.description}</p>

              <dl className="mt-4 grid gap-3 rounded-xl bg-slate-50 p-3.5 text-xs sm:grid-cols-3">
                <div>
                  <dt className="text-slate-500">Assigned Department</dt>
                  <dd className="mt-0.5 font-semibold text-slate-900">
                    {dept?.name || 'Pending Admin Routing'}
                  </dd>
                </div>
                <div>
                  <dt className="text-slate-500">Ward / Area</dt>
                  <dd className="mt-0.5 font-semibold text-slate-900">{area?.name || 'Unassigned'}</dd>
                </div>
                <div>
                  <dt className="text-slate-500">Submitted On</dt>
                  <dd className="mt-0.5 font-semibold text-slate-900">
                    {new Date(complaint.created_at).toLocaleString()}
                  </dd>
                </div>
              </dl>
            </div>

            {/* Citizen Verification Box */}
            {complaint.status === 'awaiting_verification' && (
              <div className="rounded-2xl border-2 border-teal-500 bg-white p-5 shadow-xs">
                <div className="flex items-center gap-2 text-teal-800">
                  <ShieldAlert className="h-5 w-5" />
                  <h2 className="text-base font-bold">Resolution Verification Required</h2>
                </div>
                <p className="mt-1 text-sm text-slate-600">
                  Review the department’s completion evidence below. Confirm to close this case or dispute
                  to escalate directly to the Administrator.
                </p>

                {completionEvidence.length > 0 && (
                  <div className="mt-4 grid gap-3 sm:grid-cols-2">
                    {completionEvidence.map((ev) => (
                      <div key={ev.id} className="overflow-hidden rounded-xl border border-slate-200">
                        <img src={ev.file_url} alt={ev.caption} className="h-44 w-full object-cover" />
                        <p className="bg-slate-50 p-2.5 text-xs text-slate-700">{ev.caption}</p>
                      </div>
                    ))}
                  </div>
                )}

                <div className="mt-5 grid gap-5 border-t border-slate-200 pt-4 md:grid-cols-2">
                  {/* Confirm */}
                  <div className="rounded-xl border border-emerald-200 bg-emerald-50/50 p-4">
                    <h3 className="text-sm font-bold text-emerald-900">Confirm Resolution</h3>
                    <div className="mt-3 space-y-2.5">
                      <label className="block text-xs font-medium text-slate-700">
                        Satisfaction Rating
                        <select
                          value={rating}
                          onChange={(e) => setRating(Number(e.target.value))}
                          className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                        >
                          {[5, 4, 3, 2, 1].map((n) => (
                            <option key={n} value={n}>
                              {n} / 5
                            </option>
                          ))}
                        </select>
                      </label>
                      <textarea
                        rows={2}
                        value={confirmComment}
                        onChange={(e) => setConfirmComment(e.target.value)}
                        placeholder="Optional feedback comment…"
                        className="w-full rounded-lg border border-slate-300 bg-white p-2 text-xs"
                      />
                      <button
                        type="button"
                        disabled={submitting}
                        onClick={handleConfirm}
                        className="flex w-full items-center justify-center gap-1.5 rounded-lg bg-emerald-600 px-3 py-2 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-50"
                      >
                        <ThumbsUp className="h-3.5 w-3.5" />
                        Confirm & Close Case
                      </button>
                    </div>
                  </div>

                  {/* Dispute */}
                  <form
                    onSubmit={handleDispute}
                    className="rounded-xl border border-rose-200 bg-rose-50/50 p-4"
                  >
                    <h3 className="text-sm font-bold text-rose-900">Dispute Resolution</h3>
                    <div className="mt-3 space-y-2.5">
                      <textarea
                        rows={2}
                        required
                        value={disputeReason}
                        onChange={(e) => setDisputeReason(e.target.value)}
                        placeholder="Explain why the issue is still unresolved…"
                        className="w-full rounded-lg border border-slate-300 bg-white p-2 text-xs"
                      />
                      <input
                        type="file"
                        accept="image/jpeg,image/png,image/webp"
                        onChange={(e) => {
                          const file = e.target.files?.[0];
                          if (!file) return setDisputePhoto(null);
                          const check = validateImageFile(file);
                          if (!check.valid) {
                            setError(check.error);
                            e.target.value = '';
                            return;
                          }
                          setDisputePhoto(file);
                        }}
                        className="block w-full text-xs text-slate-600"
                      />
                      <button
                        type="submit"
                        disabled={submitting}
                        className="flex w-full items-center justify-center gap-1.5 rounded-lg bg-rose-600 px-3 py-2 text-xs font-semibold text-white hover:bg-rose-700 disabled:opacity-50"
                      >
                        <ThumbsDown className="h-3.5 w-3.5" />
                        Submit Dispute to Admin
                      </button>
                    </div>
                  </form>
                </div>
              </div>
            )}

            {/* Evidence Gallery */}
            <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs">
              <h2 className="text-base font-bold text-[#0f2942]">Evidence Ledger</h2>
              {evidence.length === 0 ? (
                <p className="mt-2 text-xs text-slate-500">No photographic evidence uploaded yet.</p>
              ) : (
                <div className="mt-3 grid gap-3 sm:grid-cols-2">
                  {evidence.map((ev) => (
                    <div key={ev.id} className="overflow-hidden rounded-xl border border-slate-200">
                      <img src={ev.file_url} alt={ev.caption} className="h-44 w-full object-cover" />
                      <div className="bg-slate-50 p-2.5 text-xs">
                        <span className="font-bold uppercase text-teal-700">{ev.evidence_type}</span>
                        <p className="mt-0.5 text-slate-700">{ev.caption}</p>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* Feedback & Admin Dispute Notes */}
            {feedbacks.length > 0 && (
              <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs">
                <h2 className="text-base font-bold text-[#0f2942]">Verification & Dispute History</h2>
                <div className="mt-3 space-y-2.5">
                  {feedbacks.map((fb) => (
                    <div key={fb.id} className="rounded-xl border border-slate-200 bg-slate-50 p-3 text-xs">
                      <div className="flex justify-between font-semibold">
                        <span className="uppercase text-[#0f2942]">{fb.decision}</span>
                        <span className="text-slate-500">
                          {new Date(fb.created_at).toLocaleString()}
                        </span>
                      </div>
                      <p className="mt-1 text-slate-700">{fb.dispute_reason || fb.comment}</p>
                      {fb.admin_resolution_note && (
                        <p className="mt-1.5 rounded bg-white p-2 text-teal-900">
                          <strong>Admin Review:</strong> {fb.admin_resolution_note}
                        </p>
                      )}
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* Timeline */}
            <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs">
              <ComplaintTimeline
                complaint={complaint}
                events={events}
                departments={bundle?.departments || []}
              />
            </div>
          </div>

          <aside className="space-y-6 lg:col-span-4">
            <PriorityBreakdown complaint={complaint} />

            <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-xs">
              <div className="mb-2 flex items-center gap-1.5 text-sm font-bold text-[#0f2942]">
                <MapPin className="h-4 w-4 text-teal-600" />
                Reported Location
              </div>
              <p className="mb-3 text-xs text-slate-600">{complaint.location_text}</p>
              {isValidCoordinate(complaint.latitude) && isValidCoordinate(complaint.longitude) && (
                <LeafletMap
                  center={[Number(complaint.latitude), Number(complaint.longitude)]}
                  markers={[
                    {
                      lat: complaint.latitude,
                      lng: complaint.longitude,
                      status: complaint.status,
                      popup: {
                        trackingCode: complaint.tracking_code,
                        locationText: complaint.location_text,
                      },
                    },
                  ]}
                  heightClass="h-56"
                />
              )}
            </div>
          </aside>
        </div>
      )}
    </PortalLayout>
  );
}

import { useCallback, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import {
  AlertCircle,
  ArrowLeft,
  ArrowRightLeft,
  Camera,
  CheckCircle2,
  ClipboardCheck,
  MapPin,
  Play,
  XCircle,
} from 'lucide-react';
import ComplaintTimeline from '../../components/ComplaintTimeline.jsx';
import LeafletMap from '../../components/LeafletMap.jsx';
import PortalLayout from '../../components/PortalLayout.jsx';
import PriorityBreakdown from '../../components/PriorityBreakdown.jsx';
import StatusBadge from '../../components/StatusBadge.jsx';
import { useAuth } from '../../hooks/useAuth.js';
import { useCivicBundle } from '../../hooks/useCivicBundle.js';
import { isValidCoordinate, validateImageFile } from '../../lib/accountability.js';
import { OFFICER_NAV } from '../../lib/portalNav.js';
import {
  acceptAssignment,
  addInspectionNote,
  rejectAssignment,
  requestTransfer,
  startWork,
  submitCompletionEvidence,
  updateProgress,
} from '../../services/civicService.js';

export default function OfficerCasePage() {
  const { id } = useParams();
  const { profile } = useAuth();
  const [progressPct, setProgressPct] = useState(60);
  const handleLoaded = useCallback(
    (data) => {
      const cmp = data.complaints?.find((c) => c.id === id);
      if (cmp) setProgressPct(Math.max(cmp.progress_percent || 25, 25));
    },
    [id]
  );
  const { bundle, loading, error, setError, reload: loadData } = useCivicBundle(profile, {
    onLoaded: handleLoaded,
  });
  const [submitting, setSubmitting] = useState(false);
  const [actionMsg, setActionMsg] = useState('');

  // Form states
  const [rejectReason, setRejectReason] = useState('');
  const [startNote, setStartNote] = useState('');
  const [progressNote, setProgressNote] = useState('');
  const [inspectionNote, setInspectionNote] = useState('');
  const [inspectionPhoto, setInspectionPhoto] = useState(null);
  const [completionPhoto, setCompletionPhoto] = useState(null);
  const [completionCaption, setCompletionCaption] = useState('');
  const [transferDeptId, setTransferDeptId] = useState('');
  const [transferReason, setTransferReason] = useState('');

  const complaint = bundle?.complaints?.find((c) => c.id === id);
  const events = (bundle?.complaint_events || []).filter((e) => e.complaint_id === id);
  const evidence = (bundle?.evidence || []).filter((ev) => ev.complaint_id === id);
  const departments = bundle?.departments || [];
  const otherDepartments = departments.filter(
    (d) => d.id !== complaint?.department_id && d.is_active !== false
  );

  async function runAction(fn, successText) {
    setError('');
    setActionMsg('');
    setSubmitting(true);
    try {
      await fn();
      setActionMsg(successText);
      await loadData();
    } catch (err) {
      setError(err.message);
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <PortalLayout
      title={complaint ? `${complaint.tracking_code} — Officer Workspace` : 'Officer Case Workspace'}
      subtitle="Every action records your Officer ID and timestamp in the append-only accountability ledger."
      navItems={OFFICER_NAV}
    >
      <div className="mb-4">
        <Link
          to="/officer"
          className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#0f2942] hover:underline"
        >
          <ArrowLeft className="h-3.5 w-3.5" />
          Back to Department Queue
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
          Complaint not found or outside your authorized department scope.
        </div>
      ) : (
        <div className="grid gap-6 lg:grid-cols-12">
          <div className="space-y-6 lg:col-span-8">
            {/* Case Details */}
            <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <span className="font-mono text-xs font-bold text-[#0f2942]">
                    {complaint.tracking_code}
                  </span>
                  <h2 className="mt-1 text-lg font-bold text-slate-900">{complaint.title}</h2>
                </div>
                <StatusBadge status={complaint.status} />
              </div>
              <p className="mt-2 text-sm text-slate-700">{complaint.description}</p>
              <div className="mt-3 flex flex-wrap gap-4 text-xs text-slate-500">
                <span>Category: {complaint.category}</span>
                <span>Location: {complaint.location_text}</span>
                <span>Progress: {complaint.progress_percent ?? 0}%</span>
              </div>
            </div>

            {/* Officer Actions */}
            <div className="space-y-4 rounded-2xl border border-slate-200 bg-white p-5 shadow-xs">
              <h3 className="text-base font-bold text-[#0f2942]">Department Accountability Actions</h3>

              {/* Step 1: Accept or Reject Assignment */}
              {complaint.status === 'assigned' && (
                <div className="grid gap-4 sm:grid-cols-2">
                  <div className="rounded-xl border border-teal-200 bg-teal-50/60 p-4">
                    <h4 className="text-sm font-bold text-teal-950">Accept Responsibility</h4>
                    <p className="mt-1 text-xs text-teal-800">
                      Records your formal acceptance timestamp and locks departmental ownership.
                    </p>
                    <button
                      type="button"
                      disabled={submitting}
                      onClick={() =>
                        runAction(
                          () => acceptAssignment({ complaintId: complaint.id }, profile),
                          'Assignment accepted. Ownership formally recorded.'
                        )
                      }
                      className="mt-3 inline-flex w-full items-center justify-center gap-1.5 rounded-lg bg-teal-600 px-3 py-2 text-xs font-semibold text-white hover:bg-teal-700 disabled:opacity-50"
                    >
                      <ClipboardCheck className="h-4 w-4" />
                      Accept Assignment
                    </button>
                  </div>

                  <div className="rounded-xl border border-rose-200 bg-rose-50/60 p-4">
                    <h4 className="text-sm font-bold text-rose-950">Reject Assignment</h4>
                    <textarea
                      rows={2}
                      value={rejectReason}
                      onChange={(e) => setRejectReason(e.target.value)}
                      placeholder="Mandatory rejection reason (escalates to Admin)…"
                      className="mt-2 w-full rounded-lg border border-slate-300 bg-white p-2 text-xs"
                    />
                    <button
                      type="button"
                      disabled={submitting}
                      onClick={() =>
                        runAction(
                          () =>
                            rejectAssignment(
                              { complaintId: complaint.id, reason: rejectReason },
                              profile
                            ),
                          'Assignment rejected with reason and escalated to Administrator.'
                        )
                      }
                      className="mt-2 inline-flex w-full items-center justify-center gap-1.5 rounded-lg bg-rose-600 px-3 py-2 text-xs font-semibold text-white hover:bg-rose-700 disabled:opacity-50"
                    >
                      <XCircle className="h-4 w-4" />
                      Reject & Escalate
                    </button>
                  </div>
                </div>
              )}

              {/* Step 2: Start Work */}
              {(complaint.status === 'accepted' || complaint.status === 'escalated') && (
                <div className="rounded-xl border border-indigo-200 bg-indigo-50/50 p-4">
                  <h4 className="text-sm font-bold text-indigo-950">Start Field Work</h4>
                  <div className="mt-2 flex flex-col gap-2 sm:flex-row">
                    <input
                      type="text"
                      value={startNote}
                      onChange={(e) => setStartNote(e.target.value)}
                      placeholder="Dispatch note (e.g., Jetting crew dispatched)…"
                      className="flex-1 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs"
                    />
                    <button
                      type="button"
                      disabled={submitting}
                      onClick={() =>
                        runAction(
                          () => startWork({ complaintId: complaint.id, note: startNote }, profile),
                          'Work started and logged on timeline.'
                        )
                      }
                      className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-indigo-600 px-4 py-2 text-xs font-semibold text-white hover:bg-indigo-700 disabled:opacity-50"
                    >
                      <Play className="h-3.5 w-3.5" />
                      Start Work
                    </button>
                  </div>
                </div>
              )}

              {/* Step 3: Progress + Inspection + Completion Evidence */}
              {['accepted', 'in_progress'].includes(complaint.status) && (
                <div className="grid gap-4 md:grid-cols-2">
                  {/* Update Progress */}
                  <div className="rounded-xl border border-slate-200 bg-slate-50 p-4">
                    <h4 className="text-sm font-bold text-slate-900">Update Progress</h4>
                    <label className="mt-2 block text-xs text-slate-600">
                      Completion: <strong>{progressPct}%</strong>
                      <input
                        type="range"
                        min="5"
                        max="95"
                        value={progressPct}
                        onChange={(e) => setProgressPct(Number(e.target.value))}
                        className="mt-1 w-full accent-[#0f2942]"
                      />
                    </label>
                    <input
                      type="text"
                      value={progressNote}
                      onChange={(e) => setProgressNote(e.target.value)}
                      placeholder="Progress update note…"
                      className="mt-2 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs"
                    />
                    <button
                      type="button"
                      disabled={submitting}
                      onClick={() =>
                        runAction(
                          () =>
                            updateProgress(
                              {
                                complaintId: complaint.id,
                                progressPercent: progressPct,
                                note: progressNote,
                              },
                              profile
                            ).then(() => setProgressNote('')),
                          'Progress update saved.'
                        )
                      }
                      className="mt-2.5 w-full rounded-lg bg-[#0f2942] px-3 py-2 text-xs font-semibold text-white hover:bg-[#163759] disabled:opacity-50"
                    >
                      Save Progress Update
                    </button>
                  </div>

                  {/* Inspection Note */}
                  <div className="rounded-xl border border-slate-200 bg-slate-50 p-4">
                    <h4 className="text-sm font-bold text-slate-900">Add Inspection Note</h4>
                    <textarea
                      rows={2}
                      value={inspectionNote}
                      onChange={(e) => setInspectionNote(e.target.value)}
                      placeholder="Site inspection findings…"
                      className="mt-2 w-full rounded-lg border border-slate-300 bg-white p-2 text-xs"
                    />
                    <input
                      type="file"
                      accept="image/jpeg,image/png,image/webp"
                      onChange={(e) => {
                        const file = e.target.files?.[0];
                        if (!file) return setInspectionPhoto(null);
                        const check = validateImageFile(file);
                        if (!check.valid) {
                          setError(check.error);
                          e.target.value = '';
                          return;
                        }
                        setInspectionPhoto(file);
                      }}
                      className="mt-2 block w-full text-xs text-slate-600"
                    />
                    <button
                      type="button"
                      disabled={submitting}
                      onClick={() =>
                        runAction(
                          () =>
                            addInspectionNote(
                              {
                                complaintId: complaint.id,
                                note: inspectionNote,
                                photoFile: inspectionPhoto,
                              },
                              profile
                            ).then(() => {
                              setInspectionNote('');
                              setInspectionPhoto(null);
                            }),
                          'Inspection note recorded.'
                        )
                      }
                      className="mt-2.5 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-800 hover:bg-slate-100 disabled:opacity-50"
                    >
                      Log Inspection Note
                    </button>
                  </div>
                </div>
              )}

              {/* Completion Evidence Upload (only when in_progress) */}
              {complaint.status === 'in_progress' && (
                <div className="rounded-xl border-2 border-teal-500 bg-teal-50/40 p-4">
                  <div className="flex items-center gap-2 text-teal-900">
                    <Camera className="h-4 w-4" />
                    <h4 className="text-sm font-bold">Upload Completion Evidence</h4>
                  </div>
                  <p className="mt-1 text-xs text-teal-800">
                    Officers cannot close a complaint directly. Upload photographic completion proof to
                    move this case to <strong>Awaiting Citizen Verification</strong>.
                  </p>
                  <div className="mt-3 grid gap-3 sm:grid-cols-2">
                    <input
                      type="file"
                      accept="image/jpeg,image/png,image/webp"
                      onChange={(e) => {
                        const file = e.target.files?.[0];
                        if (!file) return setCompletionPhoto(null);
                        const check = validateImageFile(file);
                        if (!check.valid) {
                          setError(check.error);
                          e.target.value = '';
                          return;
                        }
                        setCompletionPhoto(file);
                      }}
                      className="block w-full rounded-lg border border-slate-300 bg-white p-2 text-xs"
                    />
                    <input
                      type="text"
                      value={completionCaption}
                      onChange={(e) => setCompletionCaption(e.target.value)}
                      placeholder="Describe work completed…"
                      className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs"
                    />
                  </div>
                  <button
                    type="button"
                    disabled={submitting}
                    onClick={() =>
                      runAction(
                        () =>
                          submitCompletionEvidence(
                            {
                              complaintId: complaint.id,
                              photoFile: completionPhoto,
                              caption: completionCaption,
                            },
                            profile
                          ).then(() => {
                            setCompletionPhoto(null);
                            setCompletionCaption('');
                          }),
                        'Completion evidence uploaded! Citizen notified to verify resolution.'
                      )
                    }
                    className="mt-3 inline-flex items-center gap-2 rounded-lg bg-teal-600 px-4 py-2 text-xs font-semibold text-white hover:bg-teal-700 disabled:opacity-50"
                  >
                    <CheckCircle2 className="h-4 w-4" />
                    Submit Completion Evidence
                  </button>
                </div>
              )}

              {/* Department Transfer Request */}
              {['assigned', 'accepted', 'in_progress'].includes(complaint.status) && (
                <div className="rounded-xl border border-slate-200 bg-slate-50 p-4">
                  <div className="flex items-center gap-2 text-slate-900">
                    <ArrowRightLeft className="h-4 w-4 text-[#0f2942]" />
                    <h4 className="text-sm font-bold">Request Department Handoff / Transfer</h4>
                  </div>
                  <p className="mt-1 text-xs text-slate-600">
                    Ownership remains with your department until the receiving department explicitly accepts.
                  </p>
                  <div className="mt-3 grid gap-2.5 sm:grid-cols-3">
                    <select
                      value={transferDeptId}
                      onChange={(e) => setTransferDeptId(e.target.value)}
                      className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs"
                    >
                      <option value="">Select receiving department…</option>
                      {otherDepartments.map((d) => (
                        <option key={d.id} value={d.id}>
                          {d.name}
                        </option>
                      ))}
                    </select>
                    <input
                      type="text"
                      value={transferReason}
                      onChange={(e) => setTransferReason(e.target.value)}
                      placeholder="Handoff justification…"
                      className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs sm:col-span-2"
                    />
                  </div>
                  <button
                    type="button"
                    disabled={submitting}
                    onClick={() =>
                      runAction(
                        () =>
                          requestTransfer(
                            {
                              complaintId: complaint.id,
                              toDepartmentId: transferDeptId,
                              reason: transferReason,
                            },
                            profile
                          ).then(() => {
                            setTransferDeptId('');
                            setTransferReason('');
                          }),
                        'Transfer request sent. Awaiting receiving department acceptance.'
                      )
                    }
                    className="mt-2.5 rounded-lg border border-[#0f2942] bg-white px-3.5 py-1.5 text-xs font-semibold text-[#0f2942] hover:bg-slate-100 disabled:opacity-50"
                  >
                    Send Transfer Request
                  </button>
                </div>
              )}
            </div>

            {/* Evidence Gallery */}
            <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs">
              <h3 className="text-base font-bold text-[#0f2942]">Case Photographs & Evidence</h3>
              {evidence.length === 0 ? (
                <p className="mt-2 text-xs text-slate-500">No photographs attached yet.</p>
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

            <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs">
              <ComplaintTimeline
                complaint={complaint}
                events={events}
                departments={departments}
              />
            </div>
          </div>

          <aside className="space-y-6 lg:col-span-4">
            <PriorityBreakdown complaint={complaint} />
            <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-xs">
              <div className="mb-2 flex items-center gap-1.5 text-sm font-bold text-[#0f2942]">
                <MapPin className="h-4 w-4 text-teal-600" />
                Site Location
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

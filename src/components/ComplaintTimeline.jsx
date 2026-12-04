import { CheckCircle2, Clock } from 'lucide-react';
import { LIFECYCLE_CORE_STEPS } from '../lib/constants.js';

export default function ComplaintTimeline({ complaint, events = [], departments = [] }) {
  const deptName = (id) => departments.find((d) => d.id === id)?.name || null;

  const reachedStatuses = new Set(events.map((e) => e.to_status).filter(Boolean));
  if (complaint?.status) reachedStatuses.add(complaint.status);

  const currentIdx = LIFECYCLE_CORE_STEPS.findIndex((s) => s.key === complaint?.status);

  return (
    <div className="space-y-5">
      {/* Horizontal Lifecycle Stepper */}
      <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-4">
        <p className="mb-3 text-xs font-semibold uppercase tracking-wider text-slate-500">
          Lifecycle Progress (No Orphan Cases)
        </p>
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-6">
          {LIFECYCLE_CORE_STEPS.map((step, idx) => {
            const isCurrent = complaint?.status === step.key;
            const isDone =
              complaint?.status === 'closed' ||
              (currentIdx !== -1 && idx < currentIdx) ||
              (reachedStatuses.has(step.key) && !isCurrent);

            return (
              <div
                key={step.key}
                className={`flex items-center gap-2 rounded-lg border px-2.5 py-2 text-xs font-medium ${
                  isCurrent
                    ? 'border-teal-500 bg-teal-50 text-teal-900'
                    : isDone
                    ? 'border-emerald-200 bg-emerald-50/70 text-emerald-800'
                    : 'border-slate-200 bg-white text-slate-500'
                }`}
              >
                {isDone ? (
                  <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-emerald-600" />
                ) : (
                  <Clock className="h-3.5 w-3.5 shrink-0" />
                )}
                <span className="truncate">{step.label}</span>
              </div>
            );
          })}
        </div>
        {(complaint?.status === 'disputed' || complaint?.status === 'escalated') && (
          <p className="mt-2.5 text-xs font-semibold text-rose-700">
            Active Exception State: {complaint.status.toUpperCase()} — under supervisory accountability tracking.
          </p>
        )}
      </div>

      {/* Append-only event history */}
      <div className="space-y-3">
        <div className="flex items-center justify-between">
          <h4 className="text-sm font-semibold text-slate-900">
            Append-Only Accountability Audit Trail
          </h4>
          <span className="text-xs text-slate-500">{events.length} recorded events</span>
        </div>

        {events.length === 0 ? (
          <p className="rounded-lg border border-dashed border-slate-200 p-4 text-center text-xs text-slate-500">
            No timeline events recorded yet.
          </p>
        ) : (
          <ol className="relative ml-2 space-y-4 border-l-2 border-slate-200 pl-5">
            {events.map((evt) => {
              const dept = deptName(evt.department_id);
              return (
                <li key={evt.id} className="relative">
                  <span className="absolute -left-[27px] top-1.5 h-3 w-3 rounded-full border-2 border-white bg-[#0f2942]" />
                  <div className="rounded-lg border border-slate-200 bg-white p-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-xs font-bold uppercase tracking-wide text-[#0f2942]">
                        {evt.event_type.replaceAll('_', ' ')}
                      </span>
                      <span className="text-[11px] text-slate-500">
                        {new Date(evt.created_at).toLocaleString()}
                      </span>
                    </div>
                    <p className="mt-1 text-sm text-slate-700">{evt.note}</p>
                    <div className="mt-1.5 flex flex-wrap gap-2 text-[11px] text-slate-500">
                      <span className="rounded bg-slate-100 px-1.5 py-0.5 font-medium capitalize">
                        Actor: {evt.actor_role}
                      </span>
                      {evt.to_status && (
                        <span className="rounded bg-teal-50 px-1.5 py-0.5 font-medium text-teal-800">
                          Status → {evt.to_status}
                        </span>
                      )}
                      {dept && (
                        <span className="rounded bg-slate-100 px-1.5 py-0.5 font-medium">
                          Dept: {dept}
                        </span>
                      )}
                    </div>
                  </div>
                </li>
              );
            })}
          </ol>
        )}
      </div>
    </div>
  );
}

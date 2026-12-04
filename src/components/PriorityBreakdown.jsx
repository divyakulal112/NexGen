import { ShieldAlert } from 'lucide-react';
import { calculatePriorityScore } from '../lib/accountability.js';

export default function PriorityBreakdown({ complaint, compact = false }) {
  const priority = calculatePriorityScore({
    safetyRisk: complaint.safety_risk,
    severity: complaint.severity,
    residentImpact: complaint.resident_impact,
    createdAt: complaint.created_at,
    closedAt: complaint.closed_at,
    overrideScore: complaint.priority_override_score,
    overrideReason: complaint.priority_override_reason,
  });

  const bandColors = {
    Critical: 'bg-red-100 text-red-900 border-red-200',
    High: 'bg-amber-100 text-amber-900 border-amber-200',
    Medium: 'bg-sky-100 text-sky-900 border-sky-200',
    Low: 'bg-slate-100 text-slate-700 border-slate-200',
  };

  if (compact) {
    return (
      <span
        title={`Formula: 40% Safety (${priority.factors.safetyRisk}) + 30% Severity (${priority.factors.severity}) + 20% Impact (${priority.factors.residentImpact}) + 10% Age (${priority.factors.timeUnresolved})`}
        className={`inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-xs font-semibold ${bandColors[priority.band]}`}
      >
        {priority.total} · {priority.band}
        {priority.isOverridden && <span className="text-[10px] underline">(Override)</span>}
      </span>
    );
  }

  const rows = [
    { label: 'Safety Risk (40%)', raw: priority.factors.safetyRisk, pts: priority.weighted.safetyRisk },
    { label: 'Severity (30%)', raw: priority.factors.severity, pts: priority.weighted.severity },
    { label: 'Resident Impact (20%)', raw: priority.factors.residentImpact, pts: priority.weighted.residentImpact },
    { label: 'Time Unresolved (10%)', raw: priority.factors.timeUnresolved, pts: priority.weighted.timeUnresolved },
  ];

  return (
    <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <ShieldAlert className="h-4 w-4 text-[#0f2942]" />
          <h4 className="text-sm font-semibold text-slate-900">Accountability Priority Score</h4>
        </div>
        <span
          className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-xs font-bold ${bandColors[priority.band]}`}
        >
          {priority.total}/100 · {priority.band}
        </span>
      </div>

      <div className="mt-3 space-y-2">
        {rows.map((row) => (
          <div key={row.label} className="text-xs">
            <div className="flex justify-between text-slate-600">
              <span>{row.label}</span>
              <span className="font-medium text-slate-800">
                {row.raw}/100 (+{row.pts} pts)
              </span>
            </div>
            <div className="mt-1 h-1.5 w-full overflow-hidden rounded-full bg-slate-200">
              <div
                className="h-full rounded-full bg-[#0f2942]"
                style={{ width: `${row.raw}%` }}
              />
            </div>
          </div>
        ))}
      </div>

      {priority.isOverridden && (
        <div className="mt-3 rounded-lg border border-amber-200 bg-amber-50 p-2.5 text-xs text-amber-900">
          <p className="font-semibold">
            Supervisor Override Applied (Base formula: {priority.baseScore}/100 → Final: {priority.total}/100)
          </p>
          <p className="mt-0.5 text-amber-800">Reason: {priority.overrideReason}</p>
        </div>
      )}
    </div>
  );
}

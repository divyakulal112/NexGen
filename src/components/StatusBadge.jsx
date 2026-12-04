import { STATUS_META } from '../lib/constants.js';

export default function StatusBadge({ status, needsAdminRouting = false }) {
  const meta = STATUS_META[status] || {
    label: status || 'Unknown',
    badgeClass: 'bg-slate-100 text-slate-700 border-slate-200',
  };

  return (
    <span className="inline-flex flex-wrap items-center gap-1.5">
      <span
        className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-xs font-semibold ${meta.badgeClass}`}
      >
        {meta.label}
      </span>
      {needsAdminRouting && status === 'submitted' && (
        <span className="inline-flex items-center rounded-full border border-amber-300 bg-amber-50 px-2 py-0.5 text-[11px] font-medium text-amber-800">
          Needs Admin Routing
        </span>
      )}
    </span>
  );
}

import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { Search } from 'lucide-react';
import PortalLayout from '../../components/PortalLayout.jsx';
import PriorityBreakdown from '../../components/PriorityBreakdown.jsx';
import StatusBadge from '../../components/StatusBadge.jsx';
import { useAuth } from '../../hooks/useAuth.js';
import { COMPLAINT_STATUSES } from '../../lib/constants.js';
import { CITIZEN_NAV } from '../../lib/portalNav.js';
import { fetchCivicBundle } from '../../services/civicService.js';

export default function CitizenHistoryPage() {
  const { profile } = useAuth();
  const [bundle, setBundle] = useState(null);
  const [query, setQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState('all');
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    fetchCivicBundle(profile)
      .then(setBundle)
      .finally(() => setLoading(false));
  }, [profile]);

  const filtered = useMemo(() => {
    return (bundle?.complaints || []).filter((c) => {
      const matchesStatus = statusFilter === 'all' || c.status === statusFilter;
      const q = query.trim().toLowerCase();
      const matchesQuery =
        !q ||
        c.tracking_code.toLowerCase().includes(q) ||
        c.title.toLowerCase().includes(q) ||
        c.location_text.toLowerCase().includes(q);
      return matchesStatus && matchesQuery;
    });
  }, [bundle, query, statusFilter]);

  const deptName = (id) =>
    bundle?.departments?.find((d) => d.id === id)?.name || 'Pending Admin';

  return (
    <PortalLayout
      title="Complaint History"
      subtitle="Full history of your private civic submissions and current progress."
      navItems={CITIZEN_NAV}
    >
      <div className="mb-5 flex flex-wrap gap-3">
        <div className="relative flex-1 min-w-[220px]">
          <Search className="absolute left-3 top-2.5 h-4 w-4 text-slate-400" />
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search by tracking ID, title, or street…"
            className="w-full rounded-xl border border-slate-300 bg-white py-2 pl-9 pr-3 text-sm focus:border-teal-600 focus:outline-none"
          />
        </div>

        <select
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value)}
          className="rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm focus:border-teal-600 focus:outline-none"
        >
          <option value="all">All Statuses</option>
          {COMPLAINT_STATUSES.map((st) => (
            <option key={st} value={st}>
              {st.replaceAll('_', ' ')}
            </option>
          ))}
        </select>
      </div>

      {loading ? (
        <div className="h-48 animate-pulse rounded-2xl border border-slate-200 bg-white" />
      ) : (
        <div className="overflow-x-auto rounded-2xl border border-slate-200 bg-white shadow-xs">
          <table className="w-full text-left text-sm">
            <thead className="bg-slate-50 text-xs uppercase tracking-wider text-slate-500">
              <tr>
                <th className="px-4 py-3">Tracking ID</th>
                <th className="px-4 py-3">Issue</th>
                <th className="px-4 py-3">Department</th>
                <th className="px-4 py-3">Priority</th>
                <th className="px-4 py-3">Progress</th>
                <th className="px-4 py-3">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200">
              {filtered.length === 0 ? (
                <tr>
                  <td colSpan={6} className="px-4 py-8 text-center text-xs text-slate-500">
                    No matching complaints found.
                  </td>
                </tr>
              ) : (
                filtered.map((c) => (
                  <tr key={c.id} className="hover:bg-slate-50">
                    <td className="px-4 py-3 font-mono text-xs font-bold text-[#0f2942]">
                      <Link to={`/citizen/complaints/${c.id}`} className="hover:underline">
                        {c.tracking_code}
                      </Link>
                    </td>
                    <td className="px-4 py-3">
                      <Link
                        to={`/citizen/complaints/${c.id}`}
                        className="font-semibold text-slate-900 hover:text-teal-700"
                      >
                        {c.title}
                      </Link>
                      <p className="text-xs text-slate-500">{c.category} · {c.location_text}</p>
                    </td>
                    <td className="px-4 py-3 text-xs text-slate-700">{deptName(c.department_id)}</td>
                    <td className="px-4 py-3">
                      <PriorityBreakdown complaint={c} compact />
                    </td>
                    <td className="px-4 py-3 text-xs font-semibold text-slate-700">
                      {c.progress_percent ?? 0}%
                    </td>
                    <td className="px-4 py-3">
                      <StatusBadge status={c.status} needsAdminRouting={c.needs_admin_routing} />
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      )}
    </PortalLayout>
  );
}

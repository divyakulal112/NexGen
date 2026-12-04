import { useState } from 'react';
import { Building2, Layers, MapPinned, Repeat } from 'lucide-react';
import { CATEGORIES } from '../../lib/constants.js';
import StatusBadge from '../../components/StatusBadge.jsx';

export function RecurringIssuesPanel({ clusters = [], areas = [] }) {
  const areaName = (id) => areas.find((a) => a.id === id)?.name || 'Unknown Area';

  return (
    <div className="space-y-4">
      <div className="rounded-xl border border-indigo-200 bg-indigo-50/70 p-4 text-xs text-indigo-950">
        <p className="font-bold">Advisory Recurring Issue Detector (No Auto-Merging)</p>
        <p className="mt-1">
          Groups geographically nearby complaints (&le; 350m) sharing the same category across recent
          history to surface systemic infrastructure failures. Individual citizen records remain separate.
        </p>
      </div>

      {clusters.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-slate-300 bg-white p-8 text-center text-sm text-slate-500">
          No recurring geographic clusters detected within 350m.
        </div>
      ) : (
        <div className="grid gap-4 md:grid-cols-2">
          {clusters.map((cluster) => (
            <div
              key={cluster.clusterId}
              className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs"
            >
              <div className="flex items-start justify-between gap-2">
                <div>
                  <span className="inline-flex items-center gap-1 rounded-full bg-rose-100 px-2.5 py-0.5 text-xs font-bold text-rose-900">
                    <Repeat className="h-3.5 w-3.5" />
                    {cluster.totalCount} Nearby {cluster.category} Cases
                  </span>
                  <h3 className="mt-2 text-base font-bold text-[#0f2942]">
                    {areaName(cluster.areaId)}
                  </h3>
                  <p className="text-xs text-slate-500">
                    Around {cluster.locationSummary} ({cluster.centerLat}, {cluster.centerLng})
                  </p>
                </div>
                <div className="text-right text-xs">
                  <p className="font-bold text-rose-700">{cluster.openCount} Open</p>
                  <p className="text-slate-500">{cluster.closedCount} Prior Closed</p>
                </div>
              </div>

              <div className="mt-4 space-y-2 border-t border-slate-100 pt-3">
                {cluster.complaints.map((c) => (
                  <div
                    key={c.id}
                    className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-slate-50 px-3 py-2 text-xs"
                  >
                    <div>
                      <span className="font-mono font-bold text-[#0f2942]">{c.tracking_code}</span>{' '}
                      <span className="text-slate-800">{c.title}</span>
                    </div>
                    <StatusBadge status={c.status} />
                  </div>
                ))}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

export function GovernanceConfigPanel({
  departments = [],
  areas = [],
  onSaveDepartment,
  onSaveArea,
  submitting,
}) {
  const [deptForm, setDeptForm] = useState({
    code: '',
    name: '',
    description: '',
    acceptance_sla_hours: 12,
    resolution_sla_hours: 72,
    default_categories: [],
  });

  const [areaForm, setAreaForm] = useState({
    ward_code: '',
    name: '',
    zone: 'Central Zone',
    center_lat: 12.9716,
    center_lng: 77.5946,
    routing_overrides: {},
  });

  function toggleCategory(cat) {
    setDeptForm((prev) => ({
      ...prev,
      default_categories: prev.default_categories.includes(cat)
        ? prev.default_categories.filter((c) => c !== cat)
        : [...prev.default_categories, cat],
    }));
  }

  return (
    <div className="grid gap-6 lg:grid-cols-2">
      {/* Department Management */}
      <div className="space-y-4 rounded-2xl border border-slate-200 bg-white p-5 shadow-xs">
        <div className="flex items-center gap-2 text-[#0f2942]">
          <Building2 className="h-5 w-5 text-teal-600" />
          <h3 className="text-base font-bold">Department Management & SLAs</h3>
        </div>

        <div className="space-y-2">
          {departments.map((d) => (
            <div
              key={d.id}
              className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200 bg-slate-50 p-3 text-xs"
            >
              <div>
                <p className="font-bold text-slate-900">
                  [{d.code}] {d.name}
                </p>
                <p className="text-slate-600">
                  Categories: {(d.default_categories || []).join(', ') || 'None'} · Accept SLA:{' '}
                  {d.acceptance_sla_hours}h · Resolve SLA: {d.resolution_sla_hours}h
                </p>
              </div>
              <button
                type="button"
                onClick={() => setDeptForm({ ...d })}
                className="rounded-lg border border-slate-300 bg-white px-2.5 py-1 font-semibold text-slate-700 hover:bg-slate-100"
              >
                Edit
              </button>
            </div>
          ))}
        </div>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            onSaveDepartment(deptForm).then(() =>
              setDeptForm({
                code: '',
                name: '',
                description: '',
                acceptance_sla_hours: 12,
                resolution_sla_hours: 72,
                default_categories: [],
              })
            );
          }}
          className="space-y-3 border-t border-slate-200 pt-4"
        >
          <p className="text-xs font-bold uppercase text-slate-500">
            {deptForm.id ? 'Edit Department' : 'Add New Department'}
          </p>
          <div className="grid grid-cols-3 gap-2">
            <input
              type="text"
              required
              placeholder="Code (e.g., PARK)"
              value={deptForm.code}
              onChange={(e) => setDeptForm({ ...deptForm, code: e.target.value })}
              className="rounded-lg border border-slate-300 px-3 py-2 text-xs"
            />
            <input
              type="text"
              required
              placeholder="Department Name"
              value={deptForm.name}
              onChange={(e) => setDeptForm({ ...deptForm, name: e.target.value })}
              className="col-span-2 rounded-lg border border-slate-300 px-3 py-2 text-xs"
            />
          </div>
          <div className="grid grid-cols-2 gap-2">
            <label className="text-xs text-slate-600">
              Acceptance SLA (hours)
              <input
                type="number"
                min="1"
                value={deptForm.acceptance_sla_hours}
                onChange={(e) =>
                  setDeptForm({ ...deptForm, acceptance_sla_hours: Number(e.target.value) })
                }
                className="mt-1 w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs"
              />
            </label>
            <label className="text-xs text-slate-600">
              Resolution SLA (hours)
              <input
                type="number"
                min="1"
                value={deptForm.resolution_sla_hours}
                onChange={(e) =>
                  setDeptForm({ ...deptForm, resolution_sla_hours: Number(e.target.value) })
                }
                className="mt-1 w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs"
              />
            </label>
          </div>
          <div className="flex flex-wrap gap-2">
            {CATEGORIES.map((cat) => (
              <label
                key={cat}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1 text-xs"
              >
                <input
                  type="checkbox"
                  checked={(deptForm.default_categories || []).includes(cat)}
                  onChange={() => toggleCategory(cat)}
                />
                {cat}
              </label>
            ))}
          </div>
          <div className="flex gap-2">
            <button
              type="submit"
              disabled={submitting}
              className="rounded-lg bg-[#0f2942] px-4 py-2 text-xs font-semibold text-white hover:bg-[#163759]"
            >
              {deptForm.id ? 'Update Department' : 'Create Department'}
            </button>
            {deptForm.id && (
              <button
                type="button"
                onClick={() =>
                  setDeptForm({
                    code: '',
                    name: '',
                    description: '',
                    acceptance_sla_hours: 12,
                    resolution_sla_hours: 72,
                    default_categories: [],
                  })
                }
                className="rounded-lg border border-slate-300 px-3 py-2 text-xs font-semibold text-slate-600"
              >
                Cancel
              </button>
            )}
          </div>
        </form>
      </div>

      {/* Service-Area / Ward Management */}
      <div className="space-y-4 rounded-2xl border border-slate-200 bg-white p-5 shadow-xs">
        <div className="flex items-center gap-2 text-[#0f2942]">
          <MapPinned className="h-5 w-5 text-teal-600" />
          <h3 className="text-base font-bold">Service Areas & Ward Routing Overrides</h3>
        </div>

        <div className="space-y-2">
          {areas.map((a) => (
            <div
              key={a.id}
              className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200 bg-slate-50 p-3 text-xs"
            >
              <div>
                <p className="font-bold text-slate-900">
                  [{a.ward_code}] {a.name}
                </p>
                <p className="text-slate-600">
                  {a.zone} · ({a.center_lat}, {a.center_lng})
                  {Object.keys(a.routing_overrides || {}).length > 0 &&
                    ` · Overrides: ${Object.keys(a.routing_overrides).length}`}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setAreaForm({ ...a, routing_overrides: a.routing_overrides || {} })}
                className="rounded-lg border border-slate-300 bg-white px-2.5 py-1 font-semibold text-slate-700 hover:bg-slate-100"
              >
                Edit / Overrides
              </button>
            </div>
          ))}
        </div>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            onSaveArea(areaForm).then(() =>
              setAreaForm({
                ward_code: '',
                name: '',
                zone: 'Central Zone',
                center_lat: 12.9716,
                center_lng: 77.5946,
                routing_overrides: {},
              })
            );
          }}
          className="space-y-3 border-t border-slate-200 pt-4"
        >
          <p className="text-xs font-bold uppercase text-slate-500">
            {areaForm.id ? 'Edit Service Area' : 'Add Service Area / Ward'}
          </p>
          <div className="grid grid-cols-3 gap-2">
            <input
              type="text"
              required
              placeholder="W-21"
              value={areaForm.ward_code}
              onChange={(e) => setAreaForm({ ...areaForm, ward_code: e.target.value })}
              className="rounded-lg border border-slate-300 px-3 py-2 text-xs"
            />
            <input
              type="text"
              required
              placeholder="Ward Name"
              value={areaForm.name}
              onChange={(e) => setAreaForm({ ...areaForm, name: e.target.value })}
              className="col-span-2 rounded-lg border border-slate-300 px-3 py-2 text-xs"
            />
          </div>
          <div className="grid grid-cols-3 gap-2">
            <input
              type="text"
              placeholder="Zone"
              value={areaForm.zone}
              onChange={(e) => setAreaForm({ ...areaForm, zone: e.target.value })}
              className="rounded-lg border border-slate-300 px-3 py-2 text-xs"
            />
            <input
              type="number"
              step="0.0001"
              value={areaForm.center_lat}
              onChange={(e) => setAreaForm({ ...areaForm, center_lat: Number(e.target.value) })}
              className="rounded-lg border border-slate-300 px-3 py-2 text-xs"
            />
            <input
              type="number"
              step="0.0001"
              value={areaForm.center_lng}
              onChange={(e) => setAreaForm({ ...areaForm, center_lng: Number(e.target.value) })}
              className="rounded-lg border border-slate-300 px-3 py-2 text-xs"
            />
          </div>

          <div className="rounded-xl border border-slate-200 bg-slate-50 p-3">
            <p className="flex items-center gap-1.5 text-xs font-semibold text-slate-700">
              <Layers className="h-3.5 w-3.5 text-teal-600" />
              Optional Ward Category Routing Override
            </p>
            <div className="mt-2 grid gap-2 sm:grid-cols-2">
              {CATEGORIES.map((cat) => (
                <label key={cat} className="text-[11px] text-slate-600">
                  {cat}
                  <select
                    value={areaForm.routing_overrides?.[cat] || ''}
                    onChange={(e) => {
                      const next = { ...(areaForm.routing_overrides || {}) };
                      if (e.target.value) next[cat] = e.target.value;
                      else delete next[cat];
                      setAreaForm({ ...areaForm, routing_overrides: next });
                    }}
                    className="mt-0.5 w-full rounded border border-slate-300 bg-white px-2 py-1 text-xs"
                  >
                    <option value="">Default Routing</option>
                    {departments.map((d) => (
                      <option key={d.id} value={d.id}>
                        {d.name}
                      </option>
                    ))}
                  </select>
                </label>
              ))}
            </div>
          </div>

          <button
            type="submit"
            disabled={submitting}
            className="rounded-lg bg-teal-600 px-4 py-2 text-xs font-semibold text-white hover:bg-teal-700"
          >
            {areaForm.id ? 'Update Ward / Area' : 'Create Ward / Area'}
          </button>
        </form>
      </div>
    </div>
  );
}

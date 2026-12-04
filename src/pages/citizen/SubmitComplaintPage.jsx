import { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  AlertCircle,
  Camera,
  CheckCircle2,
  LocateFixed,
  Send,
} from 'lucide-react';
import LeafletMap from '../../components/LeafletMap.jsx';
import PortalLayout from '../../components/PortalLayout.jsx';
import { useAuth } from '../../hooks/useAuth.js';
import { resolveDepartmentRoute, validateImageFile } from '../../lib/accountability.js';
import { CATEGORIES, DEFAULT_CATEGORY_RISK_DEFAULTS } from '../../lib/constants.js';
import { CITIZEN_NAV } from '../../lib/portalNav.js';
import { fetchCivicBundle, submitComplaint } from '../../services/civicService.js';

export default function SubmitComplaintPage() {
  const { profile } = useAuth();
  const navigate = useNavigate();

  const [departments, setDepartments] = useState([]);
  const [areas, setAreas] = useState([]);
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [category, setCategory] = useState('Drainage');
  const [areaId, setAreaId] = useState('');
  const [locationText, setLocationText] = useState('');
  const [latitude, setLatitude] = useState(12.9784);
  const [longitude, setLongitude] = useState(77.6408);
  const [safetyRisk, setSafetyRisk] = useState(80);
  const [severity, setSeverity] = useState(76);
  const [residentImpact, setResidentImpact] = useState(82);
  const [photoFile, setPhotoFile] = useState(null);
  const [photoPreview, setPhotoPreview] = useState('');
  const [gpsStatus, setGpsStatus] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    fetchCivicBundle(profile)
      .then((data) => {
        setDepartments(data.departments || []);
        setAreas(data.areas || []);
        if (data.areas?.length > 0) {
          const initialArea =
            data.areas.find((a) => a.id === profile?.ward_id) || data.areas[0];
          setAreaId(initialArea.id);
          setLatitude(initialArea.center_lat);
          setLongitude(initialArea.center_lng);
        }
      })
      .catch(() => {});
  }, [profile]);

  function handleCategoryChange(nextCategory) {
    setCategory(nextCategory);
    const defaults = DEFAULT_CATEGORY_RISK_DEFAULTS[nextCategory];
    if (defaults) {
      setSafetyRisk(defaults.safetyRisk);
      setSeverity(defaults.severity);
      setResidentImpact(defaults.residentImpact);
    }
  }

  function handleAreaChange(nextAreaId) {
    setAreaId(nextAreaId);
    const chosen = areas.find((a) => a.id === nextAreaId);
    if (chosen) {
      setLatitude(chosen.center_lat);
      setLongitude(chosen.center_lng);
    }
  }

  function handleUseGps() {
    setError('');
    if (!navigator.geolocation) {
      setGpsStatus('Geolocation is unavailable in this browser. Pick a point on the map or enter location manually.');
      return;
    }
    setGpsStatus('Requesting GPS coordinates…');
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const lat = Number(pos.coords.latitude.toFixed(6));
        const lng = Number(pos.coords.longitude.toFixed(6));
        setLatitude(lat);
        setLongitude(lng);
        setGpsStatus(`GPS locked: ${lat}, ${lng}`);
      },
      () => {
        setGpsStatus('GPS permission denied or timed out. Use the interactive map or manual landmark field.');
      },
      { enableHighAccuracy: true, timeout: 8000 }
    );
  }

  function handlePhotoChange(e) {
    setError('');
    const file = e.target.files?.[0];
    if (!file) {
      setPhotoFile(null);
      setPhotoPreview('');
      return;
    }
    const check = validateImageFile(file);
    if (!check.valid) {
      setError(check.error);
      e.target.value = '';
      return;
    }
    setPhotoFile(file);
    setPhotoPreview(URL.createObjectURL(file));
  }

  const routePreview = useMemo(() => {
    const selectedArea = areas.find((a) => a.id === areaId) || null;
    return resolveDepartmentRoute({ category, area: selectedArea, departments });
  }, [areas, areaId, category, departments]);

  async function handleSubmit(e) {
    e.preventDefault();
    setError('');
    setSubmitting(true);
    try {
      const created = await submitComplaint(
        {
          title,
          description,
          category,
          areaId,
          locationText,
          latitude,
          longitude,
          photoFile,
          safetyRisk,
          severity,
          residentImpact,
        },
        profile
      );
      navigate(`/citizen/complaints/${created.id}`);
    } catch (err) {
      setError(err.message || 'Could not submit complaint.');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <PortalLayout
      title="Report a Civic Complaint"
      subtitle="Every submission is automatically routed to an accountable department with an acceptance SLA."
      navItems={CITIZEN_NAV}
    >
      <form onSubmit={handleSubmit} className="grid gap-6 lg:grid-cols-12">
        <div className="space-y-5 rounded-2xl border border-slate-200 bg-white p-5 shadow-xs lg:col-span-7">
          {error && (
            <div className="flex items-start gap-2 rounded-xl border border-rose-200 bg-rose-50 p-3 text-xs text-rose-800">
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
              <span>{error}</span>
            </div>
          )}

          <div>
            <label className="block text-xs font-semibold text-slate-700" htmlFor="cmp-title">
              Complaint Title *
            </label>
            <input
              id="cmp-title"
              type="text"
              required
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="e.g., Blocked stormwater drain overflowing onto main road"
              className="mt-1.5 w-full rounded-xl border border-slate-300 px-3.5 py-2.5 text-sm focus:border-teal-600 focus:outline-none"
            />
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <label className="block text-xs font-semibold text-slate-700" htmlFor="cmp-cat">
                Category *
              </label>
              <select
                id="cmp-cat"
                value={category}
                onChange={(e) => handleCategoryChange(e.target.value)}
                className="mt-1.5 w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-sm focus:border-teal-600 focus:outline-none"
              >
                {CATEGORIES.map((cat) => (
                  <option key={cat} value={cat}>
                    {cat}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700" htmlFor="cmp-ward">
                Ward / Service Area *
              </label>
              <select
                id="cmp-ward"
                value={areaId}
                onChange={(e) => handleAreaChange(e.target.value)}
                className="mt-1.5 w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-sm focus:border-teal-600 focus:outline-none"
              >
                {areas.map((area) => (
                  <option key={area.id} value={area.id}>
                    {area.name}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {/* Live Auto-Routing Preview */}
          <div className="rounded-xl border border-teal-200 bg-teal-50/70 p-3 text-xs text-teal-950">
            <span className="font-bold">Auto-Routing Preview: </span>
            {routePreview.department
              ? `${routePreview.department.name} (${routePreview.department.acceptance_sla_hours}h acceptance SLA)`
              : routePreview.reason}
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700" htmlFor="cmp-desc">
              Detailed Description *
            </label>
            <textarea
              id="cmp-desc"
              rows={4}
              required
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="Describe severity, safety hazard, landmarks, and how many residents are affected."
              className="mt-1.5 w-full rounded-xl border border-slate-300 px-3.5 py-2.5 text-sm focus:border-teal-600 focus:outline-none"
            />
          </div>

          {/* Urgency & Impact Inputs for Priority Formula */}
          <div className="rounded-xl border border-slate-200 bg-slate-50 p-4">
            <p className="text-xs font-bold text-slate-700">
              Impact Assessment (Used in Priority Formula: 40% Safety + 30% Severity + 20% Impact + 10% Age)
            </p>
            <div className="mt-3 grid gap-3 sm:grid-cols-3">
              <label className="text-xs text-slate-600">
                Safety Risk: <strong>{safetyRisk}</strong>
                <input
                  type="range"
                  min="10"
                  max="100"
                  value={safetyRisk}
                  onChange={(e) => setSafetyRisk(Number(e.target.value))}
                  className="mt-1 w-full accent-teal-600"
                />
              </label>
              <label className="text-xs text-slate-600">
                Severity: <strong>{severity}</strong>
                <input
                  type="range"
                  min="10"
                  max="100"
                  value={severity}
                  onChange={(e) => setSeverity(Number(e.target.value))}
                  className="mt-1 w-full accent-teal-600"
                />
              </label>
              <label className="text-xs text-slate-600">
                Resident Impact: <strong>{residentImpact}</strong>
                <input
                  type="range"
                  min="10"
                  max="100"
                  value={residentImpact}
                  onChange={(e) => setResidentImpact(Number(e.target.value))}
                  className="mt-1 w-full accent-teal-600"
                />
              </label>
            </div>
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700" htmlFor="cmp-photo">
              Site Photograph (JPEG, PNG, or WebP, max 5 MB)
            </label>
            <label
              htmlFor="cmp-photo"
              className="mt-1.5 flex cursor-pointer items-center justify-center gap-2 rounded-xl border border-dashed border-slate-300 bg-slate-50 px-4 py-4 text-xs font-medium text-slate-600 hover:border-teal-500 hover:bg-teal-50/30"
            >
              <Camera className="h-4 w-4 text-teal-700" />
              <span>{photoFile ? photoFile.name : 'Tap to upload issue photograph'}</span>
              <input
                id="cmp-photo"
                type="file"
                accept="image/jpeg,image/png,image/webp"
                onChange={handlePhotoChange}
                className="sr-only"
              />
            </label>
            {photoPreview && (
              <img
                src={photoPreview}
                alt="Submission preview"
                className="mt-3 h-40 w-full rounded-xl border border-slate-200 object-cover"
              />
            )}
          </div>
        </div>

        {/* Location & Map Picker */}
        <div className="space-y-4 rounded-2xl border border-slate-200 bg-white p-5 shadow-xs lg:col-span-5">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-bold text-[#0f2942]">Location & GPS Coordinates</h2>
            <button
              type="button"
              onClick={handleUseGps}
              className="inline-flex items-center gap-1.5 rounded-lg border border-teal-300 bg-teal-50 px-3 py-1.5 text-xs font-semibold text-teal-800 hover:bg-teal-100"
            >
              <LocateFixed className="h-3.5 w-3.5" />
              Use My GPS
            </button>
          </div>

          {gpsStatus && <p className="text-xs text-slate-600">{gpsStatus}</p>}

          <LeafletMap
            center={[latitude, longitude]}
            pickerPosition={{ lat: latitude, lng: longitude }}
            onPickPosition={({ lat, lng }) => {
              setLatitude(lat);
              setLongitude(lng);
              setGpsStatus(`Map pin placed at ${lat}, ${lng}`);
            }}
            heightClass="h-64"
          />
          <p className="text-[11px] text-slate-500">
            Tap anywhere on the OpenStreetMap above to refine the exact coordinates.
          </p>

          <div>
            <label className="block text-xs font-semibold text-slate-700" htmlFor="cmp-loc">
              Street Address / Landmark (Manual Fallback) *
            </label>
            <input
              id="cmp-loc"
              type="text"
              required
              value={locationText}
              onChange={(e) => setLocationText(e.target.value)}
              placeholder="e.g., Near 12th Main Bus Stop, Indiranagar"
              className="mt-1.5 w-full rounded-xl border border-slate-300 px-3.5 py-2.5 text-sm focus:border-teal-600 focus:outline-none"
            />
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-[11px] font-semibold text-slate-600" htmlFor="cmp-lat">
                Latitude
              </label>
              <input
                id="cmp-lat"
                type="number"
                step="0.000001"
                value={latitude}
                onChange={(e) => setLatitude(Number(e.target.value))}
                className="mt-1 w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs"
              />
            </div>
            <div>
              <label className="block text-[11px] font-semibold text-slate-600" htmlFor="cmp-lng">
                Longitude
              </label>
              <input
                id="cmp-lng"
                type="number"
                step="0.000001"
                value={longitude}
                onChange={(e) => setLongitude(Number(e.target.value))}
                className="mt-1 w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs"
              />
            </div>
          </div>

          <button
            type="submit"
            disabled={submitting}
            className="mt-2 flex w-full items-center justify-center gap-2 rounded-xl bg-[#0f2942] px-4 py-3 text-sm font-semibold text-white hover:bg-[#163759] disabled:opacity-50"
          >
            <Send className="h-4 w-4 text-teal-400" />
            {submitting ? 'Submitting & Routing…' : 'Submit Complaint'}
          </button>

          <p className="flex items-center gap-1.5 text-[11px] text-slate-500">
            <CheckCircle2 className="h-3.5 w-3.5 text-teal-600" />
            You will receive a unique tracking ID immediately upon submission.
          </p>
        </div>
      </form>
    </PortalLayout>
  );
}

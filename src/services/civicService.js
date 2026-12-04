import { buildInitialDemoState } from '../data/demoData.js';
import {
  calculatePriorityScore,
  isAcceptanceOverdue,
  isResolutionOverdue,
  isValidCoordinate,
  resolveDepartmentRoute,
  validateImageFile,
  validateTransition,
} from '../lib/accountability.js';
import { DEFAULT_CATEGORY_RISK_DEFAULTS, ROLES } from '../lib/constants.js';
import { isSupabaseConfigured, supabase } from '../lib/supabase.js';

const DEMO_STORAGE_KEY = 'civicloop_demo_state_v1';
const EVIDENCE_BUCKET = 'complaint-evidence';
const SIGNED_URL_TTL_SECONDS = 3600;
const ALLOWED_DISPUTE_ACTIONS = new Set(['reopen', 'reassign', 'uphold_closure']);

let testSupabaseOverride = null;

export function setSupabaseClientForTesting(client) {
  testSupabaseOverride = client || null;
}

function getActiveBackend() {
  if (testSupabaseOverride) {
    return { configured: true, client: testSupabaseOverride };
  }
  return { configured: Boolean(isSupabaseConfigured && supabase), client: supabase };
}

function createId(prefix = 'id') {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `${prefix}-${crypto.randomUUID()}`;
  }
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

function generateTrackingCode(existingCodes = new Set()) {
  const year = new Date().getUTCFullYear();
  for (let attempt = 0; attempt < 20; attempt += 1) {
    const token =
      typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
        ? crypto.randomUUID().replace(/-/g, '').slice(0, 6).toUpperCase()
        : Math.random().toString(36).slice(2, 8).toUpperCase().padEnd(6, '0');
    const code = `CL-${year}-${token}`;
    if (!existingCodes.has(code)) {
      return code;
    }
  }
  return `CL-${year}-${Date.now().toString(36).toUpperCase()}`;
}

function resolveCoordinate(value, fallback, axis) {
  if (value === null || value === undefined || value === '') {
    return isValidCoordinate(fallback) ? Number(fallback) : null;
  }
  if (!isValidCoordinate(value)) {
    throw new Error(`Invalid ${axis} coordinate.`);
  }
  const num = Number(value);
  if (axis === 'latitude' && (num < -90 || num > 90)) {
    throw new Error('Latitude must be between -90 and 90.');
  }
  if (axis === 'longitude' && (num < -180 || num > 180)) {
    throw new Error('Longitude must be between -180 and 180.');
  }
  return num;
}

function assertDbSuccess(result, fallbackMessage) {
  if (result?.error) {
    throw new Error(result.error.message || fallbackMessage);
  }
  return result?.data;
}

function readFileAsDataUrl(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new Error('Failed to read image file.'));
    reader.readAsDataURL(file);
  });
}

export function loadDemoState() {
  try {
    const raw = localStorage.getItem(DEMO_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed && Array.isArray(parsed.complaints) && Array.isArray(parsed.departments)) {
        return parsed;
      }
    }
  } catch {
    // Fall back to fresh initial state if storage is unreadable
  }
  const initial = buildInitialDemoState();
  saveDemoState(initial);
  return initial;
}

export function saveDemoState(state) {
  try {
    localStorage.setItem(DEMO_STORAGE_KEY, JSON.stringify(state));
  } catch {
    // Ignore storage quota errors in demo mode
  }
}

export function resetDemoState() {
  const fresh = buildInitialDemoState();
  saveDemoState(fresh);
  return fresh;
}

export function scopeComplaintsForProfile(complaints, assignments, profile) {
  if (!profile) return [];
  if (profile.role === ROLES.ADMIN) return complaints;
  if (profile.role === ROLES.CITIZEN) {
    return complaints.filter((c) => c.citizen_id === profile.id);
  }
  if (profile.role === ROLES.OFFICER) {
    return complaints.filter((c) => {
      if (c.department_id === profile.department_id) return true;
      return assignments.some(
        (a) =>
          a.complaint_id === c.id &&
          a.to_department_id === profile.department_id &&
          a.status === 'pending'
      );
    });
  }
  return [];
}

async function cleanupUploadedAsset(client, storagePath) {
  if (!client || !storagePath) return;
  try {
    await client.storage.from(EVIDENCE_BUCKET).remove([storagePath]);
  } catch {
    // Best-effort cleanup for uncommitted storage objects
  }
}

function assertUploadProfile(profile) {
  if (!profile?.id) {
    throw new Error('Authenticated user profile is required to upload evidence.');
  }
}

const MIME_EXTENSIONS = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
};

async function uploadEvidenceAsset({ file, complaintId, userId }) {
  const validation = validateImageFile(file);
  if (!validation.valid) {
    throw new Error(validation.error);
  }

  const { configured, client } = getActiveBackend();
  if (configured && client) {
    const ext = MIME_EXTENSIONS[String(file.type || '').toLowerCase()] || 'jpg';
    const uniq = Math.random().toString(36).slice(2, 8);
    const path = `${userId}/${complaintId}/${Date.now()}-${uniq}.${ext}`;
    const { error: uploadError } = await client.storage
      .from(EVIDENCE_BUCKET)
      .upload(path, file, { contentType: file.type, upsert: false });

    if (uploadError) {
      throw new Error(`Storage upload failed: ${uploadError.message}`);
    }

    return {
      fileUrl: path,
      storagePath: path,
      mimeType: file.type,
      fileSizeBytes: file.size,
    };
  }

  const dataUrl = await readFileAsDataUrl(file);
  return {
    fileUrl: dataUrl,
    storagePath: null,
    mimeType: file.type,
    fileSizeBytes: file.size,
  };
}

async function hydrateEvidenceSignedUrls(client, evidenceRows = []) {
  const paths = [...new Set(evidenceRows.map((ev) => ev.storage_path).filter(Boolean))];
  if (paths.length === 0) return evidenceRows;

  const { data: signedList, error: signError } = await client.storage
    .from(EVIDENCE_BUCKET)
    .createSignedUrls(paths, SIGNED_URL_TTL_SECONDS);

  if (signError) {
    throw new Error(`Failed to generate signed evidence URLs: ${signError.message}`);
  }

  const urlMap = new Map();
  for (const item of signedList || []) {
    if (item?.error) {
      throw new Error(
        `Failed to generate signed URL for evidence "${item?.path || 'unknown'}": ${item.error?.message || item.error
        }`
      );
    }
    if (item?.path && item?.signedUrl) {
      urlMap.set(item.path, item.signedUrl);
    }
  }

  for (const path of paths) {
    if (!urlMap.has(path)) {
      throw new Error(`Missing signed URL for evidence asset: ${path}`);
    }
  }

  return evidenceRows.map((ev) =>
    ev.storage_path
      ? { ...ev, file_url: urlMap.get(ev.storage_path) }
      : ev
  );
}

export async function fetchCivicBundle(profile) {
  const { configured, client } = getActiveBackend();
  if (!profile) {
    return {
      dataSource: configured ? 'supabase' : 'demo',
      departments: [],
      areas: [],
      profiles: [],
      complaints: [],
      assignments: [],
      complaint_events: [],
      evidence: [],
      feedback: [],
    };
  }

  if (configured && client) {
    const [
      deptRes,
      areaRes,
      complaintRes,
      assignmentRes,
      eventRes,
      evidenceRes,
      feedbackRes,
      profileRes,
    ] = await Promise.all([
      client.from('departments').select('*').order('name'),
      client.from('areas').select('*').order('ward_code'),
      client.from('complaints').select('*').order('created_at', { ascending: false }),
      client.from('assignments').select('*').order('created_at', { ascending: false }),
      client.from('complaint_events').select('*').order('created_at', { ascending: true }),
      client.from('evidence').select('*').order('created_at', { ascending: true }),
      client.from('feedback').select('*').order('created_at', { ascending: false }),
      profile.role === ROLES.ADMIN
        ? client.from('profiles').select('id, full_name, email, role, department_id, ward_id')
        : Promise.resolve({ data: [profile], error: null }),
    ]);

    const firstError =
      deptRes.error ||
      areaRes.error ||
      complaintRes.error ||
      assignmentRes.error ||
      eventRes.error ||
      evidenceRes.error ||
      feedbackRes.error ||
      profileRes.error;

    if (firstError) {
      throw new Error(firstError.message);
    }

    const hydratedEvidence = await hydrateEvidenceSignedUrls(client, evidenceRes.data || []);

    return {
      dataSource: 'supabase',
      departments: deptRes.data || [],
      areas: areaRes.data || [],
      profiles: profileRes.data || [],
      complaints: complaintRes.data || [],
      assignments: assignmentRes.data || [],
      complaint_events: eventRes.data || [],
      evidence: hydratedEvidence,
      feedback: feedbackRes.data || [],
    };
  }

  const state = loadDemoState();
  const visibleComplaints = scopeComplaintsForProfile(
    state.complaints,
    state.assignments,
    profile
  );
  const visibleIds = new Set(visibleComplaints.map((c) => c.id));

  return {
    dataSource: 'demo',
    departments: state.departments,
    areas: state.areas,
    profiles: state.profiles,
    complaints: [...visibleComplaints].sort(
      (a, b) => new Date(b.created_at) - new Date(a.created_at)
    ),
    assignments: state.assignments.filter((a) => visibleIds.has(a.complaint_id)),
    complaint_events: state.complaint_events
      .filter((e) => visibleIds.has(e.complaint_id))
      .sort((a, b) => new Date(a.created_at) - new Date(b.created_at)),
    evidence: state.evidence.filter((ev) => visibleIds.has(ev.complaint_id)),
    feedback: state.feedback.filter((f) => visibleIds.has(f.complaint_id)),
  };
}

export async function submitComplaint(payload, profile) {
  if (!profile || profile.role !== ROLES.CITIZEN) {
    throw new Error('Only authenticated citizens may submit complaints.');
  }
  const title = payload.title?.trim() || '';
  const description = payload.description?.trim() || '';
  const locationText = payload.locationText?.trim() || '';

  if (title.length < 5) throw new Error('Complaint title must be at least 5 characters.');
  if (description.length < 10) {
    throw new Error('Description must be at least 10 characters.');
  }
  if (!payload.category) throw new Error('Please select a complaint category.');
  if (locationText.length < 3) throw new Error('Please provide a location or landmark.');

  if (payload.photoFile) {
    const imgCheck = validateImageFile(payload.photoFile);
    if (!imgCheck.valid) throw new Error(imgCheck.error);
  }

  const nowIso = new Date().toISOString();
  const defaults = DEFAULT_CATEGORY_RISK_DEFAULTS[payload.category] || {
    safetyRisk: 60,
    severity: 60,
    residentImpact: 65,
  };
  const safetyRisk = defaults.safetyRisk;
  const severity = defaults.severity;
  const residentImpact = defaults.residentImpact;
  const priority = calculatePriorityScore({
    safetyRisk,
    severity,
    residentImpact,
    createdAt: nowIso,
  });

  const { configured, client } = getActiveBackend();
  if (configured && client) {
    const [{ data: departments, error: dErr }, { data: areas, error: aErr }] = await Promise.all([
      client.from('departments').select('*'),
      client.from('areas').select('*'),
    ]);
    if (dErr || aErr) throw new Error((dErr || aErr).message);

    const selectedArea = (areas || []).find((a) => a.id === payload.areaId) || null;
    const latitude = resolveCoordinate(payload.latitude, selectedArea?.center_lat, 'latitude');
    const longitude = resolveCoordinate(payload.longitude, selectedArea?.center_lng, 'longitude');

    const route = resolveDepartmentRoute({
      category: payload.category,
      area: selectedArea,
      departments: departments || [],
    });

    const dept = route.department;
    const acceptanceDeadline = dept
      ? new Date(Date.now() + dept.acceptance_sla_hours * 3600 * 1000).toISOString()
      : null;
    const resolutionDeadline = dept
      ? new Date(Date.now() + dept.resolution_sla_hours * 3600 * 1000).toISOString()
      : null;

    const { data: rpcData, error: cErr } = await client.rpc('submit_complaint_tx', {
      p_title: title,
      p_description: description,
      p_category: payload.category,
      p_area_id: selectedArea ? selectedArea.id : null,
      p_department_id: dept ? dept.id : null,
      p_location_text: locationText,
      p_latitude: latitude,
      p_longitude: longitude,
      p_safety_risk: safetyRisk,
      p_severity: severity,
      p_resident_impact: residentImpact,
      p_priority_score: priority.total,
      p_needs_admin_routing: route.needsAdminRouting,
      p_route_reason: route.reason,
      p_acceptance_deadline_at: acceptanceDeadline,
      p_resolution_deadline_at: resolutionDeadline,
    });
    if (cErr) throw new Error(cErr.message);

    const inserted = Array.isArray(rpcData) ? rpcData[0] : rpcData;
    if (!inserted?.id) {
      throw new Error('Complaint submission failed to return the created record.');
    }

    if (payload.photoFile) {
      assertUploadProfile(profile);
      const asset = await uploadEvidenceAsset({
        file: payload.photoFile,
        complaintId: inserted.id,
        userId: profile.id,
      });
      try {
        const { error: evErr } = await client.from('evidence').insert({
          complaint_id: inserted.id,
          uploaded_by: profile.id,
          evidence_type: 'submission',
          file_url: asset.fileUrl,
          storage_path: asset.storagePath,
          caption: 'Citizen submission photograph',
          mime_type: asset.mimeType,
          file_size_bytes: asset.fileSizeBytes,
        });
        if (evErr) {
          throw new Error(
            `Complaint ${inserted.tracking_code} was created, but saving the submission photograph failed: ${evErr.message}`
          );
        }
      } catch (err) {
        await cleanupUploadedAsset(client, asset.storagePath);
        throw err;
      }
    }

    return inserted;
  }

  // Demo mode
  const state = loadDemoState();
  const selectedArea = payload.areaId
    ? state.areas.find((a) => a.id === payload.areaId && a.is_active !== false) || null
    : null;
  if (payload.areaId && !selectedArea) {
    throw new Error('Selected service area does not exist or is inactive.');
  }
  const latitude = resolveCoordinate(payload.latitude, selectedArea?.center_lat, 'latitude');
  const longitude = resolveCoordinate(payload.longitude, selectedArea?.center_lng, 'longitude');

  const route = resolveDepartmentRoute({
    category: payload.category,
    area: selectedArea,
    departments: state.departments,
  });

  const dept = route.department;
  const acceptanceDeadline = dept
    ? new Date(Date.now() + dept.acceptance_sla_hours * 3600 * 1000).toISOString()
    : null;
  const resolutionDeadline = dept
    ? new Date(Date.now() + dept.resolution_sla_hours * 3600 * 1000).toISOString()
    : null;

  const complaintId = createId('cmp');
  const existingCodes = new Set(state.complaints.map((c) => c.tracking_code));
  const trackingCode = generateTrackingCode(existingCodes);

  const complaint = {
    id: complaintId,
    tracking_code: trackingCode,
    citizen_id: profile.id,
    title,
    description,
    category: payload.category,
    status: route.needsAdminRouting ? 'submitted' : 'assigned',
    department_id: dept ? dept.id : null,
    assigned_officer_id: null,
    area_id: selectedArea ? selectedArea.id : null,
    location_text: locationText,
    latitude,
    longitude,
    safety_risk: safetyRisk,
    severity,
    resident_impact: residentImpact,
    priority_score: priority.total,
    priority_override_score: null,
    priority_override_reason: null,
    needs_admin_routing: route.needsAdminRouting,
    progress_percent: 0,
    acceptance_deadline_at: acceptanceDeadline,
    resolution_deadline_at: resolutionDeadline,
    accepted_at: null,
    resolved_at: null,
    closed_at: null,
    created_at: nowIso,
    updated_at: nowIso,
  };

  state.complaints.unshift(complaint);

  if (payload.photoFile) {
    const asset = await uploadEvidenceAsset({
      file: payload.photoFile,
      complaintId,
      userId: profile.id,
    });
    state.evidence.push({
      id: createId('ev'),
      complaint_id: complaintId,
      uploaded_by: profile.id,
      evidence_type: 'submission',
      file_url: asset.fileUrl,
      caption: 'Citizen submission photograph',
      mime_type: asset.mimeType,
      created_at: nowIso,
    });
  }

  if (dept) {
    state.assignments.unshift({
      id: createId('asg'),
      complaint_id: complaintId,
      from_department_id: null,
      to_department_id: dept.id,
      assigned_by: profile.id,
      assigned_officer_id: null,
      assignment_type: 'auto_route',
      status: 'pending',
      reason: route.reason,
      rejection_reason: null,
      acceptance_deadline_at: acceptanceDeadline,
      accepted_at: null,
      responded_at: null,
      created_at: nowIso,
    });
  }

  state.complaint_events.push(
    {
      id: createId('evt'),
      complaint_id: complaintId,
      actor_id: profile.id,
      actor_role: profile.role,
      event_type: 'complaint_submitted',
      from_status: null,
      to_status: 'submitted',
      department_id: null,
      note: `Citizen submitted "${title}" (${payload.category}).`,
      created_at: nowIso,
    },
    {
      id: createId('evt'),
      complaint_id: complaintId,
      actor_id: null,
      actor_role: 'system',
      event_type: dept ? 'auto_routed' : 'queued_for_admin_routing',
      from_status: 'submitted',
      to_status: dept ? 'assigned' : 'submitted',
      department_id: dept ? dept.id : null,
      note: route.reason,
      created_at: nowIso,
    }
  );

  saveDemoState(state);
  return complaint;
}

function assertOfficerDeptAccess(complaint, profile, pendingTransferDeptId = null) {
  if (profile.role === ROLES.ADMIN) return;
  if (profile.role !== ROLES.OFFICER) {
    throw new Error('Only department officers or administrators can perform this action.');
  }
  const allowedDept = pendingTransferDeptId || complaint.department_id;
  if (!profile.department_id || profile.department_id !== allowedDept) {
    throw new Error('Access denied: complaint is not assigned to your department.');
  }
}

export async function acceptAssignment({ complaintId }, profile) {
  const nowIso = new Date().toISOString();
  const { configured, client } = getActiveBackend();

  if (configured && client) {
    const res = await client.rpc('accept_assignment_tx', {
      p_complaint_id: complaintId,
    });
    assertDbSuccess(res, 'Failed to accept assignment.');
    return;
  }

  const state = loadDemoState();
  const complaint = state.complaints.find((c) => c.id === complaintId);
  if (!complaint) throw new Error('Complaint not found.');
  assertOfficerDeptAccess(complaint, profile);

  const check = validateTransition({
    currentStatus: complaint.status,
    nextStatus: 'accepted',
    actorRole: profile.role,
  });
  if (!check.valid) throw new Error(check.reason);

  const prev = complaint.status;
  complaint.status = 'accepted';
  complaint.assigned_officer_id = profile.id;
  complaint.accepted_at = nowIso;
  complaint.updated_at = nowIso;

  state.assignments.forEach((a) => {
    if (a.complaint_id === complaintId && a.to_department_id === complaint.department_id && a.status === 'pending') {
      a.status = 'accepted';
      a.assigned_officer_id = profile.id;
      a.accepted_at = nowIso;
      a.responded_at = nowIso;
    }
  });

  state.complaint_events.push({
    id: createId('evt'),
    complaint_id: complaintId,
    actor_id: profile.id,
    actor_role: profile.role,
    event_type: 'assignment_accepted',
    from_status: prev,
    to_status: 'accepted',
    department_id: complaint.department_id,
    note: `Officer ${profile.full_name} accepted formal ownership.`,
    created_at: nowIso,
  });
  saveDemoState(state);
}

export async function rejectAssignment({ complaintId, reason }, profile) {
  const cleanReason = reason?.trim() || '';
  if (cleanReason.length < 5) {
    throw new Error('Please provide a clear rejection reason (at least 5 characters).');
  }
  const nowIso = new Date().toISOString();
  const { configured, client } = getActiveBackend();

  if (configured && client) {
    const res = await client.rpc('reject_assignment_tx', {
      p_complaint_id: complaintId,
      p_reason: cleanReason,
    });
    assertDbSuccess(res, 'Failed to reject assignment.');
    return;
  }

  const state = loadDemoState();
  const complaint = state.complaints.find((c) => c.id === complaintId);
  if (!complaint) throw new Error('Complaint not found.');
  assertOfficerDeptAccess(complaint, profile);

  const check = validateTransition({
    currentStatus: complaint.status,
    nextStatus: 'escalated',
    actorRole: profile.role,
  });
  if (!check.valid) throw new Error(check.reason);

  state.assignments.forEach((a) => {
    if (a.complaint_id === complaintId && a.to_department_id === complaint.department_id && a.status === 'pending') {
      a.status = 'rejected';
      a.rejection_reason = cleanReason;
      a.responded_at = nowIso;
    }
  });

  const prev = complaint.status;
  complaint.status = 'escalated';
  complaint.assigned_officer_id = null;
  complaint.needs_admin_routing = true;
  complaint.updated_at = nowIso;

  state.complaint_events.push({
    id: createId('evt'),
    complaint_id: complaintId,
    actor_id: profile.id,
    actor_role: profile.role,
    event_type: 'assignment_rejected',
    from_status: prev,
    to_status: 'escalated',
    department_id: complaint.department_id,
    note: `Assignment rejected by ${profile.full_name}: ${cleanReason}. Escalated to Admin.`,
    created_at: nowIso,
  });
  saveDemoState(state);
}

export async function startWork({ complaintId, note }, profile) {
  const nowIso = new Date().toISOString();
  const cleanNote = note?.trim() || 'Field inspection & repair work started.';
  const { configured, client } = getActiveBackend();

  if (configured && client) {
    const res = await client.rpc('start_work_tx', {
      p_complaint_id: complaintId,
      p_note: cleanNote,
    });
    assertDbSuccess(res, 'Failed to update complaint status to in progress.');
    return;
  }

  const state = loadDemoState();
  const complaint = state.complaints.find((c) => c.id === complaintId);
  if (!complaint) throw new Error('Complaint not found.');
  assertOfficerDeptAccess(complaint, profile);

  const check = validateTransition({
    currentStatus: complaint.status,
    nextStatus: 'in_progress',
    actorRole: profile.role,
  });
  if (!check.valid) throw new Error(check.reason);

  if (!complaint.department_id || complaint.needs_admin_routing || !complaint.accepted_at) {
    throw new Error('Complaint must have an accepted department assignment before work can start.');
  }
  const deptAssignments = state.assignments.filter(
    (a) => a.complaint_id === complaintId && a.to_department_id === complaint.department_id
  );
  const hasAcceptedAssignment =
    deptAssignments.some((a) => a.status === 'accepted') ||
    (deptAssignments.length === 0 && Boolean(complaint.accepted_at));
  if (!hasAcceptedAssignment) {
    throw new Error('Complaint must have an accepted department assignment before work can start.');
  }

  const prev = complaint.status;
  complaint.status = 'in_progress';
  complaint.assigned_officer_id = complaint.assigned_officer_id || profile.id;
  complaint.progress_percent = Math.max(complaint.progress_percent || 0, 25);
  complaint.updated_at = nowIso;

  state.complaint_events.push({
    id: createId('evt'),
    complaint_id: complaintId,
    actor_id: profile.id,
    actor_role: profile.role,
    event_type: 'work_started',
    from_status: prev,
    to_status: 'in_progress',
    department_id: complaint.department_id,
    note: cleanNote,
    created_at: nowIso,
  });
  saveDemoState(state);
}

export async function updateProgress({ complaintId, progressPercent, note }, profile) {
  const cleanNote = note?.trim();
  if (!cleanNote || cleanNote.length < 4) {
    throw new Error('Please add a progress or inspection note.');
  }
  const parsedPct = Number(progressPercent);
  const pct = Math.round(Math.max(5, Math.min(95, Number.isFinite(parsedPct) ? parsedPct : 50)));
  const nowIso = new Date().toISOString();
  const { configured, client } = getActiveBackend();

  if (configured && client) {
    const res = await client.rpc('update_progress_tx', {
      p_complaint_id: complaintId,
      p_progress_percent: pct,
      p_note: cleanNote,
    });
    assertDbSuccess(res, 'Failed to update complaint progress.');
    return;
  }

  const state = loadDemoState();
  const complaint = state.complaints.find((c) => c.id === complaintId);
  if (!complaint) throw new Error('Complaint not found.');
  assertOfficerDeptAccess(complaint, profile);

  if (!['accepted', 'in_progress'].includes(complaint.status)) {
    throw new Error(`Cannot update progress while complaint is in "${complaint.status}" status.`);
  }

  const currentPct = Number(complaint.progress_percent) || 0;
  if (pct < currentPct) {
    throw new Error(`Progress percent cannot decrease from ${currentPct} to ${pct}.`);
  }

  complaint.progress_percent = pct;
  complaint.updated_at = nowIso;
  state.complaint_events.push({
    id: createId('evt'),
    complaint_id: complaintId,
    actor_id: profile.id,
    actor_role: profile.role,
    event_type: 'progress_updated',
    from_status: complaint.status,
    to_status: complaint.status,
    department_id: complaint.department_id,
    note: `[${pct}%] ${cleanNote}`,
    created_at: nowIso,
  });
  saveDemoState(state);
}

export async function addInspectionNote({ complaintId, note, photoFile }, profile) {
  const cleanNote = note?.trim();
  if (!cleanNote || cleanNote.length < 4) {
    throw new Error('Inspection note must be at least 4 characters.');
  }
  const nowIso = new Date().toISOString();
  const { configured, client } = getActiveBackend();

  if (configured && client) {
    let asset = null;
    if (photoFile) {
      assertUploadProfile(profile);
      asset = await uploadEvidenceAsset({ file: photoFile, complaintId, userId: profile.id });
    }

    try {
      const rpcRes = await client.rpc('add_inspection_note_tx', {
        p_complaint_id: complaintId,
        p_note: cleanNote,
        p_storage_path: asset?.storagePath || null,
        p_mime_type: asset?.mimeType || null,
        p_file_size_bytes: asset?.fileSizeBytes ?? null,
      });
      assertDbSuccess(rpcRes, 'Failed to record inspection note event.');
    } catch (err) {
      if (asset?.storagePath) {
        await cleanupUploadedAsset(client, asset.storagePath);
      }
      throw err;
    }
    return;
  }

  const state = loadDemoState();
  const complaint = state.complaints.find((c) => c.id === complaintId);
  if (!complaint) throw new Error('Complaint not found.');
  assertOfficerDeptAccess(complaint, profile);

  if (photoFile) {
    const asset = await uploadEvidenceAsset({ file: photoFile, complaintId, userId: profile.id });
    state.evidence.push({
      id: createId('ev'),
      complaint_id: complaintId,
      uploaded_by: profile.id,
      evidence_type: 'inspection',
      file_url: asset.fileUrl,
      caption: cleanNote,
      mime_type: asset.mimeType,
      created_at: nowIso,
    });
  }

  complaint.updated_at = nowIso;
  state.complaint_events.push({
    id: createId('evt'),
    complaint_id: complaintId,
    actor_id: profile.id,
    actor_role: profile.role,
    event_type: 'inspection_note',
    from_status: complaint.status,
    to_status: complaint.status,
    department_id: complaint.department_id,
    note: cleanNote,
    created_at: nowIso,
  });
  saveDemoState(state);
}

export async function submitCompletionEvidence({ complaintId, photoFile, caption }, profile) {
  if (!photoFile) {
    throw new Error('Completion evidence photograph is mandatory before submitting for verification.');
  }
  const cleanCaption = caption?.trim() || 'Completion work verified on-site.';
  const nowIso = new Date().toISOString();
  const { configured, client } = getActiveBackend();

  if (configured && client) {
    const { data: complaint, error } = await client
      .from('complaints')
      .select('*')
      .eq('id', complaintId)
      .single();
    if (error) throw new Error(error.message);
    assertOfficerDeptAccess(complaint, profile);

    const check = validateTransition({
      currentStatus: complaint.status,
      nextStatus: 'awaiting_verification',
      actorRole: profile.role,
      hasCompletionEvidence: true,
    });
    if (!check.valid) throw new Error(check.reason);

    assertUploadProfile(profile);
    const asset = await uploadEvidenceAsset({ file: photoFile, complaintId, userId: profile.id });
    try {
      const rpcRes = await client.rpc('submit_completion_evidence_tx', {
        p_complaint_id: complaintId,
        p_file_url: asset.fileUrl,
        p_storage_path: asset.storagePath,
        p_caption: cleanCaption,
        p_mime_type: asset.mimeType,
        p_file_size_bytes: asset.fileSizeBytes ?? null,
      });
      assertDbSuccess(rpcRes, 'Failed to submit completion evidence.');
    } catch (err) {
      await cleanupUploadedAsset(client, asset.storagePath);
      throw err;
    }
    return;
  }

  const state = loadDemoState();
  const complaint = state.complaints.find((c) => c.id === complaintId);
  if (!complaint) throw new Error('Complaint not found.');
  assertOfficerDeptAccess(complaint, profile);

  const check = validateTransition({
    currentStatus: complaint.status,
    nextStatus: 'awaiting_verification',
    actorRole: profile.role,
    hasCompletionEvidence: true,
  });
  if (!check.valid) throw new Error(check.reason);

  const asset = await uploadEvidenceAsset({ file: photoFile, complaintId, userId: profile.id });
  state.evidence.push({
    id: createId('ev'),
    complaint_id: complaintId,
    uploaded_by: profile.id,
    evidence_type: 'completion',
    file_url: asset.fileUrl,
    caption: cleanCaption,
    mime_type: asset.mimeType,
    created_at: nowIso,
  });

  const prev = complaint.status;
  complaint.status = 'awaiting_verification';
  complaint.progress_percent = 100;
  complaint.resolved_at = nowIso;
  complaint.updated_at = nowIso;

  state.complaint_events.push({
    id: createId('evt'),
    complaint_id: complaintId,
    actor_id: profile.id,
    actor_role: profile.role,
    event_type: 'completion_evidence_submitted',
    from_status: prev,
    to_status: 'awaiting_verification',
    department_id: complaint.department_id,
    note: `Completion evidence submitted: ${cleanCaption}. Awaiting citizen confirmation.`,
    created_at: nowIso,
  });
  saveDemoState(state);
}

export async function requestTransfer({ complaintId, toDepartmentId, reason }, profile) {
  const cleanReason = reason?.trim() || '';
  if (cleanReason.length < 5) {
    throw new Error('Please explain why this complaint must be transferred.');
  }
  if (!toDepartmentId) throw new Error('Select a receiving department.');
  const nowIso = new Date().toISOString();
  const { configured, client } = getActiveBackend();

  if (configured && client) {
    const res = await client.rpc('request_transfer_tx', {
      p_complaint_id: complaintId,
      p_to_department_id: toDepartmentId,
      p_reason: cleanReason,
    });
    assertDbSuccess(res, 'Failed to create transfer assignment.');
    return;
  }

  const state = loadDemoState();
  const complaint = state.complaints.find((c) => c.id === complaintId);
  if (!complaint) throw new Error('Complaint not found.');
  assertOfficerDeptAccess(complaint, profile);

  if (!['assigned', 'accepted', 'in_progress'].includes(complaint.status)) {
    throw new Error(`Cannot request a transfer while complaint is in "${complaint.status}" status.`);
  }
  if (complaint.department_id === toDepartmentId) {
    throw new Error('Complaint is already owned by the selected department.');
  }
  const targetDept = state.departments.find((d) => d.id === toDepartmentId);
  if (!targetDept) {
    throw new Error('Selected receiving department was not found.');
  }
  if (targetDept.is_active === false) {
    throw new Error('Selected receiving department is inactive.');
  }
  const deadline = new Date(
    Date.now() + (targetDept.acceptance_sla_hours || 12) * 3600 * 1000
  ).toISOString();

  state.assignments.unshift({
    id: createId('asg'),
    complaint_id: complaintId,
    from_department_id: complaint.department_id,
    to_department_id: toDepartmentId,
    assigned_by: profile.id,
    assigned_officer_id: null,
    assignment_type: 'transfer',
    status: 'pending',
    reason: cleanReason,
    rejection_reason: null,
    acceptance_deadline_at: deadline,
    accepted_at: null,
    responded_at: null,
    created_at: nowIso,
  });

  state.complaint_events.push({
    id: createId('evt'),
    complaint_id: complaintId,
    actor_id: profile.id,
    actor_role: profile.role,
    event_type: 'transfer_requested',
    from_status: complaint.status,
    to_status: complaint.status,
    department_id: complaint.department_id,
    note: `Transfer requested to ${targetDept.name}: ${cleanReason}. Ownership stays until accepted.`,
    created_at: nowIso,
  });
  saveDemoState(state);
}

function validateTransferDecisionTarget(complaint, transfer, complaintId, profile) {
  if (!complaint || !transfer) {
    throw new Error('Transfer request not found.');
  }
  if (transfer.complaint_id !== complaintId || transfer.assignment_type !== 'transfer') {
    throw new Error('Transfer record does not belong to the selected complaint.');
  }
  if (transfer.status !== 'pending') {
    throw new Error('Only pending transfer requests can be accepted or declined.');
  }
  if (!['assigned', 'accepted', 'in_progress'].includes(complaint.status)) {
    throw new Error(`Transfers cannot be decided while complaint is in "${complaint.status}" status.`);
  }
  if (!complaint.department_id || transfer.from_department_id !== complaint.department_id) {
    throw new Error("Transfer source department does not match the complaint's current department.");
  }
  if (profile.role === ROLES.OFFICER) {
    if (!profile.department_id || transfer.to_department_id !== profile.department_id) {
      throw new Error('Access denied: transfer is not addressed to your department.');
    }
  } else if (profile.role !== ROLES.ADMIN) {
    throw new Error('Only department officers or administrators can perform this action.');
  }
}

export async function acceptTransfer({ assignmentId, complaintId }, profile) {
  if (!assignmentId || !complaintId) {
    throw new Error('Transfer assignment ID and complaint ID are required.');
  }
  const nowIso = new Date().toISOString();
  const { configured, client } = getActiveBackend();

  if (configured && client) {
    const res = await client.rpc('accept_transfer_tx', {
      p_assignment_id: assignmentId,
      p_complaint_id: complaintId,
    });
    assertDbSuccess(res, 'Failed to accept department transfer.');
    return;
  }

  const state = loadDemoState();
  const complaint = state.complaints.find((c) => c.id === complaintId);
  const transfer = state.assignments.find((a) => a.id === assignmentId);
  validateTransferDecisionTarget(complaint, transfer, complaintId, profile);

  state.assignments.forEach((a) => {
    if (
      a.complaint_id === complaintId &&
      a.id !== assignmentId &&
      (a.status === 'pending' || a.status === 'accepted')
    ) {
      a.status = 'superseded';
      a.responded_at = a.responded_at || nowIso;
    }
  });
  transfer.status = 'accepted';
  transfer.assigned_officer_id = profile.id;
  transfer.accepted_at = nowIso;
  transfer.responded_at = nowIso;

  const fromDept = state.departments.find((d) => d.id === transfer.from_department_id);
  const toDept = state.departments.find((d) => d.id === transfer.to_department_id);
  const prev = complaint.status;
  complaint.department_id = transfer.to_department_id;
  complaint.assigned_officer_id = profile.id;
  complaint.status = 'accepted';
  complaint.accepted_at = nowIso;
  complaint.updated_at = nowIso;

  state.complaint_events.push({
    id: createId('evt'),
    complaint_id: complaintId,
    actor_id: profile.id,
    actor_role: profile.role,
    event_type: 'transfer_accepted',
    from_status: prev,
    to_status: 'accepted',
    department_id: transfer.to_department_id,
    note: `Handoff accepted from ${fromDept?.name || 'previous dept'} to ${toDept?.name || 'receiving dept'}. Reason: ${transfer.reason}.`,
    created_at: nowIso,
  });
  saveDemoState(state);
}

export async function rejectTransfer({ assignmentId, complaintId, reason }, profile) {
  if (!assignmentId || !complaintId) {
    throw new Error('Transfer assignment ID and complaint ID are required.');
  }
  const cleanReason = reason?.trim() || 'Not within department scope';
  const nowIso = new Date().toISOString();
  const { configured, client } = getActiveBackend();

  if (configured && client) {
    const res = await client.rpc('reject_transfer_tx', {
      p_assignment_id: assignmentId,
      p_complaint_id: complaintId,
      p_reason: cleanReason,
    });
    assertDbSuccess(res, 'Failed to decline department transfer.');
    return;
  }

  const state = loadDemoState();
  const complaint = state.complaints.find((c) => c.id === complaintId);
  const transfer = state.assignments.find((a) => a.id === assignmentId);
  validateTransferDecisionTarget(complaint, transfer, complaintId, profile);

  transfer.status = 'rejected';
  transfer.rejection_reason = cleanReason;
  transfer.responded_at = nowIso;

  state.complaint_events.push({
    id: createId('evt'),
    complaint_id: complaintId,
    actor_id: profile.id,
    actor_role: profile.role,
    event_type: 'transfer_rejected',
    from_status: complaint.status,
    to_status: complaint.status,
    department_id: transfer.to_department_id,
    note: `Transfer declined by ${profile.full_name}: ${cleanReason}. Ownership remains unchanged.`,
    created_at: nowIso,
  });
  saveDemoState(state);
}

export async function confirmResolution({ complaintId, rating = 5, comment = '' }, profile) {
  const nowIso = new Date().toISOString();
  const numericRating = Number(rating);
  const safeRating =
    Number.isFinite(numericRating) && numericRating >= 1 && numericRating <= 5
      ? Math.round(numericRating)
      : 5;
  const cleanComment = comment?.trim() || 'Resolution verified by citizen.';
  const { configured, client } = getActiveBackend();

  if (configured && client) {
    const res = await client.rpc('confirm_resolution_tx', {
      p_complaint_id: complaintId,
      p_rating: safeRating,
      p_comment: cleanComment,
    });
    assertDbSuccess(res, 'Failed to confirm complaint resolution.');
    return;
  }

  const state = loadDemoState();
  const complaint = state.complaints.find((c) => c.id === complaintId);
  if (!complaint) throw new Error('Complaint not found.');
  if (profile?.role !== ROLES.CITIZEN || complaint.citizen_id !== profile.id) {
    throw new Error('Only the reporting citizen can verify and close this complaint.');
  }

  const check = validateTransition({
    currentStatus: complaint.status,
    nextStatus: 'closed',
    actorRole: profile.role,
  });
  if (!check.valid) throw new Error(check.reason);

  const prev = complaint.status;
  complaint.status = 'closed';
  complaint.closed_at = nowIso;
  complaint.updated_at = nowIso;

  state.feedback.unshift({
    id: createId('fb'),
    complaint_id: complaintId,
    citizen_id: complaint.citizen_id,
    decision: 'confirmed',
    rating: safeRating,
    comment: cleanComment,
    dispute_reason: null,
    admin_reviewed_by: null,
    admin_resolution_note: null,
    reviewed_at: null,
    created_at: nowIso,
  });

  state.complaint_events.push({
    id: createId('evt'),
    complaint_id: complaintId,
    actor_id: profile.id,
    actor_role: profile.role,
    event_type: 'resolution_confirmed',
    from_status: prev,
    to_status: 'closed',
    department_id: complaint.department_id,
    note: `Citizen confirmed evidence-backed resolution (rating ${safeRating}/5).`,
    created_at: nowIso,
  });
  saveDemoState(state);
}

export async function disputeResolution({ complaintId, disputeReason, photoFile }, profile) {
  const cleanReason = disputeReason?.trim() || '';
  if (cleanReason.length < 8) {
    throw new Error('Please explain why the resolution is disputed (at least 8 characters).');
  }
  const nowIso = new Date().toISOString();
  const { configured, client } = getActiveBackend();

  if (configured && client) {
    if (photoFile) {
      assertUploadProfile(profile);
    }

    const { data: complaint, error } = await client
      .from('complaints')
      .select('*')
      .eq('id', complaintId)
      .single();
    if (error) throw new Error(error.message);

    if (profile?.role !== ROLES.CITIZEN || complaint.citizen_id !== profile.id) {
      throw new Error('Only the reporting citizen can dispute this resolution.');
    }

    const check = validateTransition({
      currentStatus: complaint.status,
      nextStatus: 'disputed',
      actorRole: profile.role,
    });
    if (!check.valid) throw new Error(check.reason);

    let asset = null;
    if (photoFile) {
      asset = await uploadEvidenceAsset({ file: photoFile, complaintId, userId: profile.id });
    }

    try {
      const rpcRes = await client.rpc('dispute_resolution_tx', {
        p_complaint_id: complaintId,
        p_dispute_reason: cleanReason,
        p_file_url: asset?.fileUrl || null,
        p_storage_path: asset?.storagePath || null,
        p_mime_type: asset?.mimeType || null,
        p_file_size_bytes: asset?.fileSizeBytes ?? null,
      });
      assertDbSuccess(rpcRes, 'Failed to submit dispute resolution.');
    } catch (err) {
      if (asset?.storagePath) {
        await cleanupUploadedAsset(client, asset.storagePath);
      }
      throw err;
    }
    return;
  }

  const state = loadDemoState();
  const complaint = state.complaints.find((c) => c.id === complaintId);
  if (!complaint) throw new Error('Complaint not found.');
  if (profile?.role !== ROLES.CITIZEN || complaint.citizen_id !== profile.id) {
    throw new Error('Only the reporting citizen can dispute this resolution.');
  }

  const check = validateTransition({
    currentStatus: complaint.status,
    nextStatus: 'disputed',
    actorRole: profile.role,
  });
  if (!check.valid) throw new Error(check.reason);

  if (photoFile) {
    const asset = await uploadEvidenceAsset({ file: photoFile, complaintId, userId: profile.id });
    state.evidence.push({
      id: createId('ev'),
      complaint_id: complaintId,
      uploaded_by: profile.id,
      evidence_type: 'dispute',
      file_url: asset.fileUrl,
      caption: cleanReason,
      mime_type: asset.mimeType,
      created_at: nowIso,
    });
  }

  const prev = complaint.status;
  complaint.status = 'disputed';
  complaint.resolved_at = null;
  complaint.updated_at = nowIso;

  state.feedback.unshift({
    id: createId('fb'),
    complaint_id: complaintId,
    citizen_id: complaint.citizen_id,
    decision: 'disputed',
    rating: 1,
    comment: cleanReason,
    dispute_reason: cleanReason,
    admin_reviewed_by: null,
    admin_resolution_note: null,
    reviewed_at: null,
    created_at: nowIso,
  });

  state.complaint_events.push({
    id: createId('evt'),
    complaint_id: complaintId,
    actor_id: profile.id,
    actor_role: profile.role,
    event_type: 'resolution_disputed',
    from_status: prev,
    to_status: 'disputed',
    department_id: complaint.department_id,
    note: `Citizen disputed resolution: ${cleanReason}. Escalated to Administrator.`,
    created_at: nowIso,
  });
  saveDemoState(state);
}

function assertAdmin(profile) {
  if (!profile || profile.role !== ROLES.ADMIN) {
    throw new Error('Administrator privileges are required for this action.');
  }
}

export async function adminReassignComplaint(
  { complaintId, targetDepartmentId, reason = 'Administrative reassignment' },
  profile
) {
  assertAdmin(profile);
  if (!targetDepartmentId) throw new Error('Select a target department.');
  const nowIso = new Date().toISOString();
  const { configured, client } = getActiveBackend();

  if (configured && client) {
    const res = await client.rpc('admin_reassign_complaint_tx', {
      p_complaint_id: complaintId,
      p_target_department_id: targetDepartmentId,
      p_reason: reason,
    });
    assertDbSuccess(res, 'Failed to reassign complaint.');
    return;
  }

  const state = loadDemoState();
  const complaint = state.complaints.find((c) => c.id === complaintId);
  const targetDept = state.departments.find((d) => d.id === targetDepartmentId);
  if (!complaint || !targetDept) throw new Error('Complaint or department not found.');
  if (complaint.status === 'closed') {
    throw new Error('Closed complaints cannot be reassigned.');
  }
  if (!['submitted', 'assigned', 'accepted', 'in_progress', 'disputed', 'escalated'].includes(complaint.status)) {
    throw new Error(`Complaint in "${complaint.status}" status cannot be reassigned.`);
  }

  const acceptanceDeadline = new Date(
    Date.now() + targetDept.acceptance_sla_hours * 3600 * 1000
  ).toISOString();
  const resolutionDeadline = new Date(
    Date.now() + targetDept.resolution_sla_hours * 3600 * 1000
  ).toISOString();

  state.assignments.forEach((a) => {
    if (a.complaint_id === complaintId && (a.status === 'pending' || a.status === 'accepted')) {
      a.status = 'superseded';
      a.responded_at = nowIso;
    }
  });

  state.assignments.unshift({
    id: createId('asg'),
    complaint_id: complaintId,
    from_department_id: complaint.department_id,
    to_department_id: targetDepartmentId,
    assigned_by: profile.id,
    assigned_officer_id: null,
    assignment_type:
      complaint.status === 'escalated' ? 'escalation_reassign' : 'manual_assign',
    status: 'pending',
    reason,
    rejection_reason: null,
    acceptance_deadline_at: acceptanceDeadline,
    accepted_at: null,
    responded_at: null,
    created_at: nowIso,
  });

  const prev = complaint.status;
  complaint.status = 'assigned';
  complaint.department_id = targetDepartmentId;
  complaint.assigned_officer_id = null;
  complaint.needs_admin_routing = false;
  complaint.accepted_at = null;
  complaint.resolved_at = null;
  complaint.progress_percent =
    prev === 'disputed' ? 30 : Number(complaint.progress_percent) >= 100 ? 50 : complaint.progress_percent;
  complaint.acceptance_deadline_at = acceptanceDeadline;
  complaint.resolution_deadline_at = resolutionDeadline;
  complaint.updated_at = nowIso;

  state.complaint_events.push({
    id: createId('evt'),
    complaint_id: complaintId,
    actor_id: profile.id,
    actor_role: profile.role,
    event_type: 'admin_reassigned',
    from_status: prev,
    to_status: 'assigned',
    department_id: targetDepartmentId,
    note: `Admin reassigned to ${targetDept.name}: ${reason}`,
    created_at: nowIso,
  });
  saveDemoState(state);
}

export async function adminReviewDispute(
  { complaintId, action, targetDepartmentId, note },
  profile
) {
  assertAdmin(profile);
  if (!ALLOWED_DISPUTE_ACTIONS.has(action)) {
    throw new Error(`Unsupported dispute review action: "${action ?? ''}".`);
  }
  const cleanNote = note?.trim() || '';
  if (cleanNote.length < 5) {
    throw new Error('Please enter an administrative review note.');
  }
  if (action === 'reassign' && !targetDepartmentId) {
    throw new Error('Select a target department.');
  }
  const nowIso = new Date().toISOString();
  const { configured, client } = getActiveBackend();

  if (configured && client) {
    const res = await client.rpc('admin_review_dispute_tx', {
      p_complaint_id: complaintId,
      p_action: action,
      p_target_department_id: targetDepartmentId || null,
      p_note: cleanNote,
    });
    assertDbSuccess(res, 'Failed to review disputed complaint.');
    return;
  }

  const state = loadDemoState();
  const complaint = state.complaints.find((c) => c.id === complaintId);
  if (!complaint) throw new Error('Complaint not found.');
  if (complaint.status !== 'disputed') {
    throw new Error('Only disputed complaints can undergo dispute review.');
  }

  if (action === 'reassign') {
    await adminReassignComplaint(
      {
        complaintId,
        targetDepartmentId,
        reason: `Dispute review reassignment: ${cleanNote}`,
      },
      profile
    );
    const updatedState = loadDemoState();
    updatedState.feedback.forEach((f) => {
      if (f.complaint_id === complaintId && f.decision === 'disputed' && !f.reviewed_at) {
        f.admin_reviewed_by = profile.id;
        f.admin_resolution_note = cleanNote;
        f.reviewed_at = nowIso;
      }
    });
    saveDemoState(updatedState);
    return;
  }

  const nextStatus = action === 'uphold_closure' ? 'closed' : 'in_progress';
  const prev = complaint.status;
  complaint.status = nextStatus;
  complaint.progress_percent = nextStatus === 'closed' ? 100 : 50;
  complaint.resolved_at = nextStatus === 'closed' ? complaint.resolved_at || nowIso : null;
  complaint.closed_at = nextStatus === 'closed' ? nowIso : null;
  complaint.updated_at = nowIso;

  state.feedback.forEach((f) => {
    if (f.complaint_id === complaintId && f.decision === 'disputed' && !f.reviewed_at) {
      f.admin_reviewed_by = profile.id;
      f.admin_resolution_note = cleanNote;
      f.reviewed_at = nowIso;
    }
  });

  state.complaint_events.push({
    id: createId('evt'),
    complaint_id: complaintId,
    actor_id: profile.id,
    actor_role: profile.role,
    event_type: action === 'uphold_closure' ? 'dispute_closed_by_admin' : 'dispute_reopened',
    from_status: prev,
    to_status: nextStatus,
    department_id: complaint.department_id,
    note: `Admin dispute review (${action}): ${cleanNote}`,
    created_at: nowIso,
  });
  saveDemoState(state);
}

export async function adminOverridePriority({ complaintId, overrideScore, reason }, profile) {
  assertAdmin(profile);
  const numeric = Number(overrideScore);
  if (
    overrideScore === '' ||
    overrideScore === null ||
    overrideScore === undefined ||
    !Number.isFinite(numeric) ||
    numeric < 0 ||
    numeric > 100
  ) {
    throw new Error('Priority override score must be between 0 and 100.');
  }
  const cleanReason = reason?.trim() || '';
  if (cleanReason.length < 5) {
    throw new Error('A recorded justification reason is required to override priority.');
  }
  const nowIso = new Date().toISOString();
  const { configured, client } = getActiveBackend();

  if (configured && client) {
    const res = await client.rpc('admin_override_priority_tx', {
      p_complaint_id: complaintId,
      p_override_score: numeric,
      p_reason: cleanReason,
    });
    assertDbSuccess(res, 'Failed to override priority score.');
    return;
  }

  const state = loadDemoState();
  const complaint = state.complaints.find((c) => c.id === complaintId);
  if (!complaint) throw new Error('Complaint not found.');

  complaint.priority_override_score = numeric;
  complaint.priority_score = numeric;
  complaint.priority_override_reason = cleanReason;
  complaint.priority_overridden_by = profile.id;
  complaint.updated_at = nowIso;

  state.complaint_events.push({
    id: createId('evt'),
    complaint_id: complaintId,
    actor_id: profile.id,
    actor_role: profile.role,
    event_type: 'priority_overridden',
    from_status: complaint.status,
    to_status: complaint.status,
    department_id: complaint.department_id,
    note: `Priority overridden to ${numeric}/100: ${cleanReason}`,
    created_at: nowIso,
  });
  saveDemoState(state);
}

export async function adminRunEscalationSweep(profile) {
  assertAdmin(profile);
  const now = Date.now();
  const nowIso = new Date(now).toISOString();
  let escalatedCount = 0;
  const { configured, client } = getActiveBackend();

  if (configured && client) {
    const res = await client.rpc('admin_run_escalation_sweep_tx');
    const count = assertDbSuccess(res, 'Failed to run SLA escalation sweep.');
    return Number(count) || 0;
  }

  const state = loadDemoState();
  state.complaints.forEach((c) => {
    if (['closed', 'escalated', 'disputed', 'awaiting_verification'].includes(c.status)) return;
    if (isAcceptanceOverdue(c, now) || isResolutionOverdue(c, now)) {
      const reason = isAcceptanceOverdue(c, now)
        ? 'Acceptance SLA deadline exceeded without officer acceptance.'
        : 'Resolution SLA deadline exceeded.';
      const prev = c.status;
      c.status = 'escalated';
      c.updated_at = nowIso;
      state.complaint_events.push({
        id: createId('evt'),
        complaint_id: c.id,
        actor_id: profile.id,
        actor_role: profile.role,
        event_type: 'sla_escalated',
        from_status: prev,
        to_status: 'escalated',
        department_id: c.department_id,
        note: reason,
        created_at: nowIso,
      });
      escalatedCount += 1;
    }
  });
  saveDemoState(state);
  return escalatedCount;
}

export async function adminSaveDepartment(dept, profile) {
  assertAdmin(profile);
  if (!dept.name?.trim() || !dept.code?.trim()) {
    throw new Error('Department code and name are required.');
  }
  const acceptHours = Number(dept.acceptance_sla_hours);
  const resolveHours = Number(dept.resolution_sla_hours);
  const safeAccept = Number.isFinite(acceptHours) && acceptHours > 0 ? Math.round(acceptHours) : 12;
  const safeResolve = Number.isFinite(resolveHours) && resolveHours > 0 ? Math.round(resolveHours) : 72;
  const { configured, client } = getActiveBackend();

  if (configured && client) {
    const payload = {
      code: dept.code.trim().toUpperCase(),
      name: dept.name.trim(),
      description: dept.description?.trim() || '',
      default_categories: dept.default_categories || [],
      acceptance_sla_hours: safeAccept,
      resolution_sla_hours: safeResolve,
      is_active: dept.is_active !== false,
    };
    const res = dept.id
      ? await client.from('departments').update(payload).eq('id', dept.id)
      : await client.from('departments').insert(payload);
    assertDbSuccess(res, 'Failed to save department.');
    return;
  }

  const state = loadDemoState();
  if (dept.id) {
    const idx = state.departments.findIndex((d) => d.id === dept.id);
    if (idx !== -1) {
      state.departments[idx] = { ...state.departments[idx], ...dept };
    }
  } else {
    state.departments.push({
      id: createId('dept'),
      code: dept.code.trim().toUpperCase(),
      name: dept.name.trim(),
      description: dept.description?.trim() || '',
      default_categories: dept.default_categories || [],
      acceptance_sla_hours: safeAccept,
      resolution_sla_hours: safeResolve,
      is_active: dept.is_active !== false,
    });
  }
  saveDemoState(state);
}

export async function adminSaveArea(area, profile) {
  assertAdmin(profile);
  if (!area.ward_code?.trim() || !area.name?.trim()) {
    throw new Error('Ward code and area name are required.');
  }
  const centerLat = resolveCoordinate(area.center_lat, 12.9716, 'latitude');
  const centerLng = resolveCoordinate(area.center_lng, 77.5946, 'longitude');
  const { configured, client } = getActiveBackend();

  if (configured && client) {
    const payload = {
      ward_code: area.ward_code.trim().toUpperCase(),
      name: area.name.trim(),
      zone: area.zone?.trim() || 'Central Zone',
      center_lat: centerLat,
      center_lng: centerLng,
      routing_overrides: area.routing_overrides || {},
      is_active: area.is_active !== false,
    };
    const res = area.id
      ? await client.from('areas').update(payload).eq('id', area.id)
      : await client.from('areas').insert(payload);
    assertDbSuccess(res, 'Failed to save service area.');
    return;
  }

  const state = loadDemoState();
  if (area.id) {
    const idx = state.areas.findIndex((a) => a.id === area.id);
    if (idx !== -1) {
      state.areas[idx] = {
        ...state.areas[idx],
        ...area,
        center_lat: centerLat,
        center_lng: centerLng,
      };
    }
  } else {
    state.areas.push({
      id: createId('area'),
      ward_code: area.ward_code.trim().toUpperCase(),
      name: area.name.trim(),
      zone: area.zone?.trim() || 'Central Zone',
      center_lat: centerLat,
      center_lng: centerLng,
      routing_overrides: area.routing_overrides || {},
      is_active: area.is_active !== false,
    });
  }
  saveDemoState(state);
}

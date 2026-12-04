import { buildInitialDemoState } from '../data/demoData.js';
import {
  calculatePriorityScore,
  isAcceptanceOverdue,
  isResolutionOverdue,
  resolveDepartmentRoute,
  validateImageFile,
  validateTransition,
} from '../lib/accountability.js';
import { DEFAULT_CATEGORY_RISK_DEFAULTS, ROLES } from '../lib/constants.js';
import { isSupabaseConfigured, supabase } from '../lib/supabase.js';

const DEMO_STORAGE_KEY = 'civicloop_demo_state_v1';

function createId(prefix = 'id') {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `${prefix}-${crypto.randomUUID()}`;
  }
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

function generateTrackingCode(existingCount = 0) {
  const num = 1050 + existingCount + Math.floor(Math.random() * 90);
  return `CL-2026-${num}`;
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

async function uploadEvidenceAsset({ file, complaintId, userId }) {
  const validation = validateImageFile(file);
  if (!validation.valid) {
    throw new Error(validation.error);
  }

  if (isSupabaseConfigured && supabase) {
    const ext = (file.name.split('.').pop() || 'jpg').toLowerCase();
    const path = `${userId}/${complaintId}/${Date.now()}.${ext}`;
    const { error: uploadError } = await supabase.storage
      .from('complaint-evidence')
      .upload(path, file, { contentType: file.type, upsert: false });

    if (uploadError) {
      throw new Error(`Storage upload failed: ${uploadError.message}`);
    }

    const { data } = supabase.storage.from('complaint-evidence').getPublicUrl(path);
    return {
      fileUrl: data.publicUrl,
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

export async function fetchCivicBundle(profile) {
  if (!profile) {
    return {
      dataSource: isSupabaseConfigured ? 'supabase' : 'demo',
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

  if (isSupabaseConfigured && supabase) {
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
      supabase.from('departments').select('*').order('name'),
      supabase.from('areas').select('*').order('ward_code'),
      supabase.from('complaints').select('*').order('created_at', { ascending: false }),
      supabase.from('assignments').select('*').order('created_at', { ascending: false }),
      supabase.from('complaint_events').select('*').order('created_at', { ascending: true }),
      supabase.from('evidence').select('*').order('created_at', { ascending: true }),
      supabase.from('feedback').select('*').order('created_at', { ascending: false }),
      profile.role === ROLES.ADMIN
        ? supabase.from('profiles').select('id, full_name, email, role, department_id, ward_id')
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

    return {
      dataSource: 'supabase',
      departments: deptRes.data || [],
      areas: areaRes.data || [],
      profiles: profileRes.data || [],
      complaints: complaintRes.data || [],
      assignments: assignmentRes.data || [],
      complaint_events: eventRes.data || [],
      evidence: evidenceRes.data || [],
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
  const safetyRisk = Number(payload.safetyRisk ?? defaults.safetyRisk);
  const severity = Number(payload.severity ?? defaults.severity);
  const residentImpact = Number(payload.residentImpact ?? defaults.residentImpact);
  const priority = calculatePriorityScore({
    safetyRisk,
    severity,
    residentImpact,
    createdAt: nowIso,
  });

  if (isSupabaseConfigured && supabase) {
    const [{ data: departments, error: dErr }, { data: areas, error: aErr }] = await Promise.all([
      supabase.from('departments').select('*'),
      supabase.from('areas').select('*'),
    ]);
    if (dErr || aErr) throw new Error((dErr || aErr).message);

    const selectedArea = (areas || []).find((a) => a.id === payload.areaId) || null;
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

    const complaintId = crypto.randomUUID();
    const trackingCode = generateTrackingCode(Math.floor(Math.random() * 900));

    const { data: inserted, error: cErr } = await supabase
      .from('complaints')
      .insert({
        id: complaintId,
        tracking_code: trackingCode,
        citizen_id: profile.id,
        title,
        description,
        category: payload.category,
        status: route.needsAdminRouting ? 'submitted' : 'assigned',
        department_id: dept ? dept.id : null,
        area_id: selectedArea ? selectedArea.id : null,
        location_text: locationText,
        latitude: payload.latitude ?? selectedArea?.center_lat ?? null,
        longitude: payload.longitude ?? selectedArea?.center_lng ?? null,
        safety_risk: safetyRisk,
        severity,
        resident_impact: residentImpact,
        priority_score: priority.total,
        needs_admin_routing: route.needsAdminRouting,
        acceptance_deadline_at: acceptanceDeadline,
        resolution_deadline_at: resolutionDeadline,
      })
      .select()
      .single();

    if (cErr) throw new Error(cErr.message);

    if (payload.photoFile) {
      const asset = await uploadEvidenceAsset({
        file: payload.photoFile,
        complaintId: inserted.id,
        userId: profile.id,
      });
      await supabase.from('evidence').insert({
        complaint_id: inserted.id,
        uploaded_by: profile.id,
        evidence_type: 'submission',
        file_url: asset.fileUrl,
        storage_path: asset.storagePath,
        caption: 'Citizen submission photograph',
        mime_type: asset.mimeType,
        file_size_bytes: asset.fileSizeBytes,
      });
    }

    if (dept) {
      await supabase.from('assignments').insert({
        complaint_id: inserted.id,
        to_department_id: dept.id,
        assigned_by: profile.id,
        assignment_type: 'auto_route',
        status: 'pending',
        reason: route.reason,
        acceptance_deadline_at: acceptanceDeadline,
      });
    }

    const events = [
      {
        complaint_id: inserted.id,
        actor_id: profile.id,
        actor_role: profile.role,
        event_type: 'complaint_submitted',
        from_status: null,
        to_status: 'submitted',
        note: `Citizen submitted "${title}" in ${payload.category}.`,
      },
      {
        complaint_id: inserted.id,
        actor_id: profile.id,
        actor_role: 'system',
        event_type: dept ? 'auto_routed' : 'queued_for_admin_routing',
        from_status: 'submitted',
        to_status: dept ? 'assigned' : 'submitted',
        department_id: dept ? dept.id : null,
        note: route.reason,
      },
    ];
    await supabase.from('complaint_events').insert(events);

    return inserted;
  }

  // Demo mode
  const state = loadDemoState();
  const selectedArea = state.areas.find((a) => a.id === payload.areaId) || null;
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
  const trackingCode = generateTrackingCode(state.complaints.length);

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
    latitude:
      payload.latitude !== '' && payload.latitude !== null && payload.latitude !== undefined
        ? Number(payload.latitude)
        : selectedArea?.center_lat ?? null,
    longitude:
      payload.longitude !== '' && payload.longitude !== null && payload.longitude !== undefined
        ? Number(payload.longitude)
        : selectedArea?.center_lng ?? null,
    safety_risk: safetyRisk,
    severity,
    resident_impact: residentImpact,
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

  if (isSupabaseConfigured && supabase) {
    const { data: complaint, error } = await supabase
      .from('complaints')
      .select('*')
      .eq('id', complaintId)
      .single();
    if (error) throw new Error(error.message);
    assertOfficerDeptAccess(complaint, profile);

    const check = validateTransition({
      currentStatus: complaint.status,
      nextStatus: 'accepted',
      actorRole: profile.role,
    });
    if (!check.valid) throw new Error(check.reason);

    const { error: uErr } = await supabase
      .from('complaints')
      .update({
        status: 'accepted',
        assigned_officer_id: profile.id,
        accepted_at: nowIso,
      })
      .eq('id', complaintId);
    if (uErr) throw new Error(uErr.message);

    await supabase
      .from('assignments')
      .update({
        status: 'accepted',
        assigned_officer_id: profile.id,
        accepted_at: nowIso,
        responded_at: nowIso,
      })
      .eq('complaint_id', complaintId)
      .eq('to_department_id', complaint.department_id)
      .eq('status', 'pending');

    await supabase.from('complaint_events').insert({
      complaint_id: complaintId,
      actor_id: profile.id,
      actor_role: profile.role,
      event_type: 'assignment_accepted',
      from_status: complaint.status,
      to_status: 'accepted',
      department_id: complaint.department_id,
      note: `Officer ${profile.full_name} accepted responsibility.`,
    });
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

  if (isSupabaseConfigured && supabase) {
    const { data: complaint, error } = await supabase
      .from('complaints')
      .select('*')
      .eq('id', complaintId)
      .single();
    if (error) throw new Error(error.message);
    assertOfficerDeptAccess(complaint, profile);

    const check = validateTransition({
      currentStatus: complaint.status,
      nextStatus: 'escalated',
      actorRole: profile.role,
    });
    if (!check.valid) throw new Error(check.reason);

    await supabase
      .from('assignments')
      .update({
        status: 'rejected',
        rejection_reason: cleanReason,
        responded_at: nowIso,
      })
      .eq('complaint_id', complaintId)
      .eq('to_department_id', complaint.department_id)
      .eq('status', 'pending');

    const { error: uErr } = await supabase
      .from('complaints')
      .update({
        status: 'escalated',
        assigned_officer_id: null,
        needs_admin_routing: true,
      })
      .eq('id', complaintId);
    if (uErr) throw new Error(uErr.message);

    await supabase.from('complaint_events').insert({
      complaint_id: complaintId,
      actor_id: profile.id,
      actor_role: profile.role,
      event_type: 'assignment_rejected',
      from_status: complaint.status,
      to_status: 'escalated',
      department_id: complaint.department_id,
      note: `Assignment rejected by ${profile.full_name}: ${cleanReason}. Escalated to Admin to prevent orphan case.`,
    });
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

  if (isSupabaseConfigured && supabase) {
    const { data: complaint, error } = await supabase
      .from('complaints')
      .select('*')
      .eq('id', complaintId)
      .single();
    if (error) throw new Error(error.message);
    assertOfficerDeptAccess(complaint, profile);

    const check = validateTransition({
      currentStatus: complaint.status,
      nextStatus: 'in_progress',
      actorRole: profile.role,
    });
    if (!check.valid) throw new Error(check.reason);

    const { error: uErr } = await supabase
      .from('complaints')
      .update({
        status: 'in_progress',
        assigned_officer_id: complaint.assigned_officer_id || profile.id,
        progress_percent: Math.max(complaint.progress_percent || 0, 25),
      })
      .eq('id', complaintId);
    if (uErr) throw new Error(uErr.message);

    await supabase.from('complaint_events').insert({
      complaint_id: complaintId,
      actor_id: profile.id,
      actor_role: profile.role,
      event_type: 'work_started',
      from_status: complaint.status,
      to_status: 'in_progress',
      department_id: complaint.department_id,
      note: cleanNote,
    });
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
  const pct = Math.max(5, Math.min(95, Number(progressPercent) || 50));
  const nowIso = new Date().toISOString();

  if (isSupabaseConfigured && supabase) {
    const { data: complaint, error } = await supabase
      .from('complaints')
      .select('*')
      .eq('id', complaintId)
      .single();
    if (error) throw new Error(error.message);
    assertOfficerDeptAccess(complaint, profile);

    const { error: uErr } = await supabase
      .from('complaints')
      .update({ progress_percent: pct })
      .eq('id', complaintId);
    if (uErr) throw new Error(uErr.message);

    await supabase.from('complaint_events').insert({
      complaint_id: complaintId,
      actor_id: profile.id,
      actor_role: profile.role,
      event_type: 'progress_updated',
      from_status: complaint.status,
      to_status: complaint.status,
      department_id: complaint.department_id,
      note: `[${pct}%] ${cleanNote}`,
    });
    return;
  }

  const state = loadDemoState();
  const complaint = state.complaints.find((c) => c.id === complaintId);
  if (!complaint) throw new Error('Complaint not found.');
  assertOfficerDeptAccess(complaint, profile);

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

  if (isSupabaseConfigured && supabase) {
    const { data: complaint, error } = await supabase
      .from('complaints')
      .select('*')
      .eq('id', complaintId)
      .single();
    if (error) throw new Error(error.message);
    assertOfficerDeptAccess(complaint, profile);

    if (photoFile) {
      const asset = await uploadEvidenceAsset({ file: photoFile, complaintId, userId: profile.id });
      await supabase.from('evidence').insert({
        complaint_id: complaintId,
        uploaded_by: profile.id,
        evidence_type: 'inspection',
        file_url: asset.fileUrl,
        storage_path: asset.storagePath,
        caption: cleanNote,
        mime_type: asset.mimeType,
        file_size_bytes: asset.fileSizeBytes,
      });
    }

    await supabase.from('complaint_events').insert({
      complaint_id: complaintId,
      actor_id: profile.id,
      actor_role: profile.role,
      event_type: 'inspection_note',
      from_status: complaint.status,
      to_status: complaint.status,
      department_id: complaint.department_id,
      note: cleanNote,
    });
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

  if (isSupabaseConfigured && supabase) {
    const { data: complaint, error } = await supabase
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

    const asset = await uploadEvidenceAsset({ file: photoFile, complaintId, userId: profile.id });
    const { error: evErr } = await supabase.from('evidence').insert({
      complaint_id: complaintId,
      uploaded_by: profile.id,
      evidence_type: 'completion',
      file_url: asset.fileUrl,
      storage_path: asset.storagePath,
      caption: cleanCaption,
      mime_type: asset.mimeType,
      file_size_bytes: asset.fileSizeBytes,
    });
    if (evErr) throw new Error(evErr.message);

    const { error: uErr } = await supabase
      .from('complaints')
      .update({
        status: 'awaiting_verification',
        progress_percent: 100,
        resolved_at: nowIso,
      })
      .eq('id', complaintId);
    if (uErr) throw new Error(uErr.message);

    await supabase.from('complaint_events').insert({
      complaint_id: complaintId,
      actor_id: profile.id,
      actor_role: profile.role,
      event_type: 'completion_evidence_submitted',
      from_status: complaint.status,
      to_status: 'awaiting_verification',
      department_id: complaint.department_id,
      note: `Completion evidence submitted: ${cleanCaption}. Awaiting citizen confirmation.`,
    });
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

  if (isSupabaseConfigured && supabase) {
    const { data: complaint, error } = await supabase
      .from('complaints')
      .select('*')
      .eq('id', complaintId)
      .single();
    if (error) throw new Error(error.message);
    assertOfficerDeptAccess(complaint, profile);

    if (complaint.department_id === toDepartmentId) {
      throw new Error('Complaint is already owned by the selected department.');
    }

    const { data: targetDept } = await supabase
      .from('departments')
      .select('*')
      .eq('id', toDepartmentId)
      .single();

    const deadline = new Date(
      Date.now() + (targetDept?.acceptance_sla_hours || 12) * 3600 * 1000
    ).toISOString();

    const { error: aErr } = await supabase.from('assignments').insert({
      complaint_id: complaintId,
      from_department_id: complaint.department_id,
      to_department_id: toDepartmentId,
      assigned_by: profile.id,
      assignment_type: 'transfer',
      status: 'pending',
      reason: cleanReason,
      acceptance_deadline_at: deadline,
    });
    if (aErr) throw new Error(aErr.message);

    await supabase.from('complaint_events').insert({
      complaint_id: complaintId,
      actor_id: profile.id,
      actor_role: profile.role,
      event_type: 'transfer_requested',
      from_status: complaint.status,
      to_status: complaint.status,
      department_id: complaint.department_id,
      note: `Transfer requested to ${targetDept?.name || 'target department'}: ${cleanReason}. Ownership remains with current department until accepted.`,
    });
    return;
  }

  const state = loadDemoState();
  const complaint = state.complaints.find((c) => c.id === complaintId);
  if (!complaint) throw new Error('Complaint not found.');
  assertOfficerDeptAccess(complaint, profile);

  if (complaint.department_id === toDepartmentId) {
    throw new Error('Complaint is already owned by the selected department.');
  }
  const targetDept = state.departments.find((d) => d.id === toDepartmentId);
  const deadline = new Date(
    Date.now() + (targetDept?.acceptance_sla_hours || 12) * 3600 * 1000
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
    note: `Transfer requested to ${targetDept?.name || toDepartmentId}: ${cleanReason}. Ownership stays until accepted.`,
    created_at: nowIso,
  });
  saveDemoState(state);
}

export async function acceptTransfer({ assignmentId, complaintId }, profile) {
  const nowIso = new Date().toISOString();

  if (isSupabaseConfigured && supabase) {
    const [{ data: complaint }, { data: transfer }] = await Promise.all([
      supabase.from('complaints').select('*').eq('id', complaintId).single(),
      supabase.from('assignments').select('*').eq('id', assignmentId).single(),
    ]);
    if (!complaint || !transfer) throw new Error('Transfer request not found.');
    assertOfficerDeptAccess(complaint, profile, transfer.to_department_id);

    await supabase
      .from('assignments')
      .update({ status: 'superseded', responded_at: nowIso })
      .eq('complaint_id', complaintId)
      .eq('status', 'accepted');

    await supabase
      .from('assignments')
      .update({
        status: 'accepted',
        assigned_officer_id: profile.id,
        accepted_at: nowIso,
        responded_at: nowIso,
      })
      .eq('id', assignmentId);

    const { error: cErr } = await supabase
      .from('complaints')
      .update({
        department_id: transfer.to_department_id,
        assigned_officer_id: profile.id,
        status: 'accepted',
        accepted_at: nowIso,
      })
      .eq('id', complaintId);
    if (cErr) throw new Error(cErr.message);

    await supabase.from('complaint_events').insert({
      complaint_id: complaintId,
      actor_id: profile.id,
      actor_role: profile.role,
      event_type: 'transfer_accepted',
      from_status: complaint.status,
      to_status: 'accepted',
      department_id: transfer.to_department_id,
      note: `Transfer accepted by ${profile.full_name}. Reason: ${transfer.reason || 'Inter-departmental handoff'}.`,
    });
    return;
  }

  const state = loadDemoState();
  const complaint = state.complaints.find((c) => c.id === complaintId);
  const transfer = state.assignments.find((a) => a.id === assignmentId);
  if (!complaint || !transfer) throw new Error('Transfer request not found.');
  assertOfficerDeptAccess(complaint, profile, transfer.to_department_id);

  state.assignments.forEach((a) => {
    if (a.complaint_id === complaintId && a.status === 'accepted') {
      a.status = 'superseded';
      a.responded_at = nowIso;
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
  const cleanReason = reason?.trim() || 'Not within department scope';
  const nowIso = new Date().toISOString();

  if (isSupabaseConfigured && supabase) {
    const [{ data: complaint }, { data: transfer }] = await Promise.all([
      supabase.from('complaints').select('*').eq('id', complaintId).single(),
      supabase.from('assignments').select('*').eq('id', assignmentId).single(),
    ]);
    if (!complaint || !transfer) throw new Error('Transfer request not found.');
    assertOfficerDeptAccess(complaint, profile, transfer.to_department_id);

    await supabase
      .from('assignments')
      .update({ status: 'rejected', rejection_reason: cleanReason, responded_at: nowIso })
      .eq('id', assignmentId);

    await supabase.from('complaint_events').insert({
      complaint_id: complaintId,
      actor_id: profile.id,
      actor_role: profile.role,
      event_type: 'transfer_rejected',
      from_status: complaint.status,
      to_status: complaint.status,
      department_id: transfer.to_department_id,
      note: `Transfer declined by ${profile.full_name}: ${cleanReason}. Ownership remains with current department.`,
    });
    return;
  }

  const state = loadDemoState();
  const complaint = state.complaints.find((c) => c.id === complaintId);
  const transfer = state.assignments.find((a) => a.id === assignmentId);
  if (!complaint || !transfer) throw new Error('Transfer request not found.');
  assertOfficerDeptAccess(complaint, profile, transfer.to_department_id);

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

  if (isSupabaseConfigured && supabase) {
    const { data: complaint, error } = await supabase
      .from('complaints')
      .select('*')
      .eq('id', complaintId)
      .single();
    if (error) throw new Error(error.message);

    if (profile.role !== ROLES.ADMIN && complaint.citizen_id !== profile.id) {
      throw new Error('Only the reporting citizen can verify and close this complaint.');
    }

    const check = validateTransition({
      currentStatus: complaint.status,
      nextStatus: 'closed',
      actorRole: profile.role,
    });
    if (!check.valid) throw new Error(check.reason);

    const { error: uErr } = await supabase
      .from('complaints')
      .update({ status: 'closed', closed_at: nowIso })
      .eq('id', complaintId);
    if (uErr) throw new Error(uErr.message);

    await supabase.from('feedback').insert({
      complaint_id: complaintId,
      citizen_id: complaint.citizen_id,
      decision: 'confirmed',
      rating: Number(rating) || 5,
      comment: comment?.trim() || 'Resolution verified by citizen.',
    });

    await supabase.from('complaint_events').insert({
      complaint_id: complaintId,
      actor_id: profile.id,
      actor_role: profile.role,
      event_type: 'resolution_confirmed',
      from_status: complaint.status,
      to_status: 'closed',
      department_id: complaint.department_id,
      note: `Citizen confirmed evidence-backed resolution (rating ${rating}/5).`,
    });
    return;
  }

  const state = loadDemoState();
  const complaint = state.complaints.find((c) => c.id === complaintId);
  if (!complaint) throw new Error('Complaint not found.');
  if (profile.role !== ROLES.ADMIN && complaint.citizen_id !== profile.id) {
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
    rating: Number(rating) || 5,
    comment: comment?.trim() || 'Resolution verified by citizen.',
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
    note: `Citizen confirmed evidence-backed resolution (rating ${rating}/5).`,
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

  if (isSupabaseConfigured && supabase) {
    const { data: complaint, error } = await supabase
      .from('complaints')
      .select('*')
      .eq('id', complaintId)
      .single();
    if (error) throw new Error(error.message);

    if (profile.role !== ROLES.ADMIN && complaint.citizen_id !== profile.id) {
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
      await supabase.from('evidence').insert({
        complaint_id: complaintId,
        uploaded_by: profile.id,
        evidence_type: 'dispute',
        file_url: asset.fileUrl,
        storage_path: asset.storagePath,
        caption: cleanReason,
        mime_type: asset.mimeType,
        file_size_bytes: asset.fileSizeBytes,
      });
    }

    const { error: uErr } = await supabase
      .from('complaints')
      .update({ status: 'disputed', resolved_at: null })
      .eq('id', complaintId);
    if (uErr) throw new Error(uErr.message);

    await supabase.from('feedback').insert({
      complaint_id: complaintId,
      citizen_id: complaint.citizen_id,
      decision: 'disputed',
      rating: 1,
      dispute_reason: cleanReason,
      comment: cleanReason,
    });

    await supabase.from('complaint_events').insert({
      complaint_id: complaintId,
      actor_id: profile.id,
      actor_role: profile.role,
      event_type: 'resolution_disputed',
      from_status: complaint.status,
      to_status: 'disputed',
      department_id: complaint.department_id,
      note: `Citizen disputed resolution: ${cleanReason}. Routed to Administrator.`,
    });
    return;
  }

  const state = loadDemoState();
  const complaint = state.complaints.find((c) => c.id === complaintId);
  if (!complaint) throw new Error('Complaint not found.');
  if (profile.role !== ROLES.ADMIN && complaint.citizen_id !== profile.id) {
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

  if (isSupabaseConfigured && supabase) {
    const [{ data: complaint }, { data: targetDept }] = await Promise.all([
      supabase.from('complaints').select('*').eq('id', complaintId).single(),
      supabase.from('departments').select('*').eq('id', targetDepartmentId).single(),
    ]);
    if (!complaint || !targetDept) throw new Error('Complaint or department not found.');

    const acceptanceDeadline = new Date(
      Date.now() + targetDept.acceptance_sla_hours * 3600 * 1000
    ).toISOString();
    const resolutionDeadline = new Date(
      Date.now() + targetDept.resolution_sla_hours * 3600 * 1000
    ).toISOString();

    await supabase
      .from('assignments')
      .update({ status: 'superseded', responded_at: nowIso })
      .eq('complaint_id', complaintId)
      .in('status', ['pending', 'accepted']);

    await supabase.from('assignments').insert({
      complaint_id: complaintId,
      from_department_id: complaint.department_id,
      to_department_id: targetDepartmentId,
      assigned_by: profile.id,
      assignment_type:
        complaint.status === 'escalated' ? 'escalation_reassign' : 'manual_assign',
      status: 'pending',
      reason,
      acceptance_deadline_at: acceptanceDeadline,
    });

    const { error: uErr } = await supabase
      .from('complaints')
      .update({
        status: 'assigned',
        department_id: targetDepartmentId,
        assigned_officer_id: null,
        needs_admin_routing: false,
        progress_percent: complaint.status === 'disputed' ? 30 : complaint.progress_percent,
        acceptance_deadline_at: acceptanceDeadline,
        resolution_deadline_at: resolutionDeadline,
      })
      .eq('id', complaintId);
    if (uErr) throw new Error(uErr.message);

    await supabase.from('complaint_events').insert({
      complaint_id: complaintId,
      actor_id: profile.id,
      actor_role: profile.role,
      event_type: 'admin_reassigned',
      from_status: complaint.status,
      to_status: 'assigned',
      department_id: targetDepartmentId,
      note: `Admin reassigned to ${targetDept.name}: ${reason}`,
    });
    return;
  }

  const state = loadDemoState();
  const complaint = state.complaints.find((c) => c.id === complaintId);
  const targetDept = state.departments.find((d) => d.id === targetDepartmentId);
  if (!complaint || !targetDept) throw new Error('Complaint or department not found.');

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
  complaint.progress_percent = prev === 'disputed' ? 30 : complaint.progress_percent;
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
  const cleanNote = note?.trim() || '';
  if (cleanNote.length < 5) {
    throw new Error('Please enter an administrative review note.');
  }
  const nowIso = new Date().toISOString();

  if (action === 'reassign') {
    await adminReassignComplaint(
      {
        complaintId,
        targetDepartmentId,
        reason: `Dispute review reassignment: ${cleanNote}`,
      },
      profile
    );
    if (!isSupabaseConfigured) {
      const state = loadDemoState();
      state.feedback.forEach((f) => {
        if (f.complaint_id === complaintId && f.decision === 'disputed' && !f.reviewed_at) {
          f.admin_reviewed_by = profile.id;
          f.admin_resolution_note = cleanNote;
          f.reviewed_at = nowIso;
        }
      });
      saveDemoState(state);
    } else {
      await supabase
        .from('feedback')
        .update({
          admin_reviewed_by: profile.id,
          admin_resolution_note: cleanNote,
          reviewed_at: nowIso,
        })
        .eq('complaint_id', complaintId)
        .eq('decision', 'disputed')
        .is('reviewed_at', null);
    }
    return;
  }

  const nextStatus = action === 'uphold_closure' ? 'closed' : 'in_progress';

  if (isSupabaseConfigured && supabase) {
    const { data: complaint, error } = await supabase
      .from('complaints')
      .select('*')
      .eq('id', complaintId)
      .single();
    if (error) throw new Error(error.message);

    const { error: uErr } = await supabase
      .from('complaints')
      .update({
        status: nextStatus,
        progress_percent: nextStatus === 'closed' ? 100 : 50,
        closed_at: nextStatus === 'closed' ? nowIso : null,
      })
      .eq('id', complaintId);
    if (uErr) throw new Error(uErr.message);

    await supabase
      .from('feedback')
      .update({
        admin_reviewed_by: profile.id,
        admin_resolution_note: cleanNote,
        reviewed_at: nowIso,
      })
      .eq('complaint_id', complaintId)
      .eq('decision', 'disputed')
      .is('reviewed_at', null);

    await supabase.from('complaint_events').insert({
      complaint_id: complaintId,
      actor_id: profile.id,
      actor_role: profile.role,
      event_type: action === 'uphold_closure' ? 'dispute_closed_by_admin' : 'dispute_reopened',
      from_status: complaint.status,
      to_status: nextStatus,
      department_id: complaint.department_id,
      note: `Admin dispute review (${action}): ${cleanNote}`,
    });
    return;
  }

  const state = loadDemoState();
  const complaint = state.complaints.find((c) => c.id === complaintId);
  if (!complaint) throw new Error('Complaint not found.');

  const prev = complaint.status;
  complaint.status = nextStatus;
  complaint.progress_percent = nextStatus === 'closed' ? 100 : 50;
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
  if (!Number.isFinite(numeric) || numeric < 0 || numeric > 100) {
    throw new Error('Priority override score must be between 0 and 100.');
  }
  const cleanReason = reason?.trim() || '';
  if (cleanReason.length < 5) {
    throw new Error('A recorded justification reason is required to override priority.');
  }
  const nowIso = new Date().toISOString();

  if (isSupabaseConfigured && supabase) {
    const { data: complaint, error } = await supabase
      .from('complaints')
      .select('*')
      .eq('id', complaintId)
      .single();
    if (error) throw new Error(error.message);

    const { error: uErr } = await supabase
      .from('complaints')
      .update({
        priority_override_score: numeric,
        priority_override_reason: cleanReason,
        priority_overridden_by: profile.id,
        priority_score: numeric,
      })
      .eq('id', complaintId);
    if (uErr) throw new Error(uErr.message);

    await supabase.from('complaint_events').insert({
      complaint_id: complaintId,
      actor_id: profile.id,
      actor_role: profile.role,
      event_type: 'priority_overridden',
      from_status: complaint.status,
      to_status: complaint.status,
      department_id: complaint.department_id,
      note: `Priority overridden to ${numeric}/100: ${cleanReason}`,
    });
    return;
  }

  const state = loadDemoState();
  const complaint = state.complaints.find((c) => c.id === complaintId);
  if (!complaint) throw new Error('Complaint not found.');

  complaint.priority_override_score = numeric;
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

  if (isSupabaseConfigured && supabase) {
    const { data: complaints, error } = await supabase
      .from('complaints')
      .select('*')
      .neq('status', 'closed')
      .neq('status', 'escalated');
    if (error) throw new Error(error.message);

    for (const c of complaints || []) {
      if (isAcceptanceOverdue(c, now) || isResolutionOverdue(c, now)) {
        const reason = isAcceptanceOverdue(c, now)
          ? 'Acceptance SLA deadline exceeded without officer acceptance.'
          : 'Resolution SLA deadline exceeded.';
        await supabase.from('complaints').update({ status: 'escalated' }).eq('id', c.id);
        await supabase.from('complaint_events').insert({
          complaint_id: c.id,
          actor_id: profile.id,
          actor_role: profile.role,
          event_type: 'sla_escalated',
          from_status: c.status,
          to_status: 'escalated',
          department_id: c.department_id,
          note: reason,
        });
        escalatedCount += 1;
      }
    }
    return escalatedCount;
  }

  const state = loadDemoState();
  state.complaints.forEach((c) => {
    if (c.status === 'closed' || c.status === 'escalated') return;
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

  if (isSupabaseConfigured && supabase) {
    const payload = {
      code: dept.code.trim().toUpperCase(),
      name: dept.name.trim(),
      description: dept.description?.trim() || '',
      default_categories: dept.default_categories || [],
      acceptance_sla_hours: Number(dept.acceptance_sla_hours) || 12,
      resolution_sla_hours: Number(dept.resolution_sla_hours) || 72,
      is_active: dept.is_active !== false,
    };
    const { error } = dept.id
      ? await supabase.from('departments').update(payload).eq('id', dept.id)
      : await supabase.from('departments').insert(payload);
    if (error) throw new Error(error.message);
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
      acceptance_sla_hours: Number(dept.acceptance_sla_hours) || 12,
      resolution_sla_hours: Number(dept.resolution_sla_hours) || 72,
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

  if (isSupabaseConfigured && supabase) {
    const payload = {
      ward_code: area.ward_code.trim().toUpperCase(),
      name: area.name.trim(),
      zone: area.zone?.trim() || 'Central Zone',
      center_lat: Number(area.center_lat) || 12.9716,
      center_lng: Number(area.center_lng) || 77.5946,
      routing_overrides: area.routing_overrides || {},
      is_active: area.is_active !== false,
    };
    const { error } = area.id
      ? await supabase.from('areas').update(payload).eq('id', area.id)
      : await supabase.from('areas').insert(payload);
    if (error) throw new Error(error.message);
    return;
  }

  const state = loadDemoState();
  if (area.id) {
    const idx = state.areas.findIndex((a) => a.id === area.id);
    if (idx !== -1) {
      state.areas[idx] = { ...state.areas[idx], ...area };
    }
  } else {
    state.areas.push({
      id: createId('area'),
      ward_code: area.ward_code.trim().toUpperCase(),
      name: area.name.trim(),
      zone: area.zone?.trim() || 'Central Zone',
      center_lat: Number(area.center_lat) || 12.9716,
      center_lng: Number(area.center_lng) || 77.5946,
      routing_overrides: area.routing_overrides || {},
      is_active: area.is_active !== false,
    });
  }
  saveDemoState(state);
}

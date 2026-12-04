import {
  ALLOWED_IMAGE_MIME_TYPES,
  ALLOWED_TRANSITIONS,
  DEFAULT_CATEGORY_DEPARTMENT_CODE,
  MAX_IMAGE_BYTES,
  ROLES,
} from './constants.js';

function clampScore(value, fallback = 50) {
  const numeric = Number(value);
  if (!Number.isFinite(numeric)) return fallback;
  return Math.max(0, Math.min(100, Math.round(numeric)));
}

/**
 * Priority = 40% Safety Risk + 30% Severity + 20% Resident Impact + 10% Time Unresolved
 */
export function calculatePriorityScore({
  safetyRisk = 50,
  severity = 50,
  residentImpact = 50,
  createdAt,
  closedAt = null,
  now = Date.now(),
  overrideScore = null,
  overrideReason = null,
}) {
  const safeRisk = clampScore(safetyRisk);
  const safeSeverity = clampScore(severity);
  const safeImpact = clampScore(residentImpact);

  const createdMs = createdAt ? new Date(createdAt).getTime() : now;
  const endMs = closedAt ? new Date(closedAt).getTime() : now;
  const hoursUnresolved = Math.max(0, (endMs - createdMs) / (1000 * 60 * 60));
  const timeUnresolved = clampScore((hoursUnresolved / 72) * 100, 0);

  const weighted = {
    safetyRisk: Number((0.4 * safeRisk).toFixed(1)),
    severity: Number((0.3 * safeSeverity).toFixed(1)),
    residentImpact: Number((0.2 * safeImpact).toFixed(1)),
    timeUnresolved: Number((0.1 * timeUnresolved).toFixed(1)),
  };

  const baseScore = Number(
    (
      weighted.safetyRisk +
      weighted.severity +
      weighted.residentImpact +
      weighted.timeUnresolved
    ).toFixed(1)
  );

  const hasOverride =
    overrideScore !== null &&
    overrideScore !== undefined &&
    overrideScore !== '' &&
    Number.isFinite(Number(overrideScore));

  const total = hasOverride ? clampScore(overrideScore) : baseScore;

  let band = 'Low';
  if (total >= 80) band = 'Critical';
  else if (total >= 65) band = 'High';
  else if (total >= 40) band = 'Medium';

  return {
    total,
    baseScore,
    band,
    isOverridden: hasOverride,
    overrideScore: hasOverride ? total : null,
    overrideReason: hasOverride ? overrideReason || 'Supervisor override' : null,
    hoursUnresolved: Number(hoursUnresolved.toFixed(1)),
    factors: {
      safetyRisk: safeRisk,
      severity: safeSeverity,
      residentImpact: safeImpact,
      timeUnresolved,
    },
    weighted,
  };
}

/**
 * Resolves automatic department routing using area overrides first,
 * then default category -> department mapping. Sends unmapped cases to admin review.
 */
export function resolveDepartmentRoute({ category, area = null, departments = [] }) {
  const activeDepartments = departments.filter((dept) => dept && dept.is_active !== false);

  // 1. Check ward / service-area configurable override (by department ID or code)
  const overrideValue = area?.routing_overrides?.[category];
  if (overrideValue) {
    const matchedOverride = activeDepartments.find(
      (dept) => dept.id === overrideValue || dept.code === overrideValue
    );
    if (matchedOverride) {
      return {
        department: matchedOverride,
        needsAdminRouting: false,
        strategy: 'area_override',
        reason: `Routed via ${area.name} ward rule to ${matchedOverride.name}.`,
      };
    }
  }

  // 2. Check department's configured default_categories array
  const categoryOwner = activeDepartments.find(
    (dept) => Array.isArray(dept.default_categories) && dept.default_categories.includes(category)
  );
  if (categoryOwner) {
    return {
      department: categoryOwner,
      needsAdminRouting: false,
      strategy: 'department_category_rule',
      reason: `Auto-routed "${category}" to ${categoryOwner.name}.`,
    };
  }

  // 3. Fallback to canonical category -> code mapping
  const expectedCode = DEFAULT_CATEGORY_DEPARTMENT_CODE[category];
  if (expectedCode) {
    const matchedDefault = activeDepartments.find((dept) => dept.code === expectedCode);
    if (matchedDefault) {
      return {
        department: matchedDefault,
        needsAdminRouting: false,
        strategy: 'default_mapping',
        reason: `Auto-routed "${category}" to ${matchedDefault.name}.`,
      };
    }
  }

  // 4. Unresolvable -> send to Admin Review so complaint never becomes an orphan case
  return {
    department: null,
    needsAdminRouting: true,
    strategy: 'admin_review',
    reason: `No active department mapping found for "${category}". Queued for Administrator routing.`,
  };
}

/**
 * Validates complaint status transitions and accountability invariants.
 */
export function validateTransition({
  currentStatus,
  nextStatus,
  actorRole,
  hasCompletionEvidence = false,
}) {
  if (!currentStatus || !nextStatus) {
    return { valid: false, reason: 'Both current and target status are required.' };
  }

  if (currentStatus === nextStatus && nextStatus !== 'assigned') {
    return { valid: false, reason: `Complaint is already in "${currentStatus}" state.` };
  }

  const allowed = ALLOWED_TRANSITIONS[currentStatus] || [];
  if (!allowed.includes(nextStatus)) {
    return {
      valid: false,
      reason: `Transition from "${currentStatus}" to "${nextStatus}" is not permitted.`,
    };
  }

  if (nextStatus === 'closed' && actorRole === ROLES.OFFICER) {
    return {
      valid: false,
      reason: 'Officers cannot directly close a complaint. Upload completion evidence for verification.',
    };
  }

  if (nextStatus === 'awaiting_verification' && !hasCompletionEvidence) {
    return {
      valid: false,
      reason: 'Completion evidence is required before marking work as awaiting verification.',
    };
  }

  if (nextStatus === 'disputed' && actorRole !== ROLES.CITIZEN && actorRole !== ROLES.ADMIN) {
    return {
      valid: false,
      reason: 'Only the reporting citizen or an administrator may dispute a resolution.',
    };
  }

  return { valid: true, reason: null };
}

export function isAcceptanceOverdue(complaint, now = Date.now()) {
  if (!complaint || complaint.status !== 'assigned' || !complaint.acceptance_deadline_at) {
    return false;
  }
  return new Date(complaint.acceptance_deadline_at).getTime() < now;
}

export function isResolutionOverdue(complaint, now = Date.now()) {
  if (!complaint || complaint.status === 'closed' || !complaint.resolution_deadline_at) {
    return false;
  }
  return new Date(complaint.resolution_deadline_at).getTime() < now;
}

export function isValidCoordinate(value) {
  return value !== null && value !== undefined && value !== '' && Number.isFinite(Number(value));
}

export function parseCoordinate(value, fallback = null) {
  if (!isValidCoordinate(value)) return fallback;
  return Number(value);
}

/**
 * Haversine distance in meters between two lat/lng pairs.
 */
export function haversineMeters(lat1, lon1, lat2, lon2) {
  if (
    !isValidCoordinate(lat1) ||
    !isValidCoordinate(lon1) ||
    !isValidCoordinate(lat2) ||
    !isValidCoordinate(lon2)
  ) {
    return Infinity;
  }
  const nLat1 = Number(lat1);
  const nLon1 = Number(lon1);
  const nLat2 = Number(lat2);
  const nLon2 = Number(lon2);
  const toRad = (deg) => (deg * Math.PI) / 180;
  const R = 6371000;
  const dLat = toRad(nLat2 - nLat1);
  const dLon = toRad(nLon2 - nLon1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(nLat1)) * Math.cos(toRad(nLat2)) * Math.sin(dLon / 2) * Math.sin(dLon / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return R * c;
}

/**
 * Detects clusters of repeated complaints in nearby locations & matching category.
 * Advisory only: NEVER automatically merges complaints.
 */
export function detectRecurringIssues(
  complaints = [],
  { radiusMeters = 350, windowDays = 45, now = Date.now() } = {}
) {
  const windowMs = windowDays * 24 * 60 * 60 * 1000;
  const eligible = complaints.filter((c) => {
    if (!isValidCoordinate(c.latitude) || !isValidCoordinate(c.longitude)) {
      return false;
    }
    const createdMs = new Date(c.created_at).getTime();
    return Number.isFinite(createdMs) && now - createdMs <= windowMs;
  });

  const visited = new Set();
  const clusters = [];

  for (let i = 0; i < eligible.length; i += 1) {
    const anchor = eligible[i];
    if (visited.has(anchor.id)) continue;

    const group = [anchor];
    for (let j = i + 1; j < eligible.length; j += 1) {
      const candidate = eligible[j];
      if (visited.has(candidate.id)) continue;
      if (candidate.category !== anchor.category) continue;

      const dist = haversineMeters(
        anchor.latitude,
        anchor.longitude,
        candidate.latitude,
        candidate.longitude
      );
      if (dist <= radiusMeters) {
        group.push(candidate);
      }
    }

    if (group.length >= 2) {
      group.forEach((item) => visited.add(item.id));
      const openCount = group.filter((item) => item.status !== 'closed').length;
      const closedCount = group.length - openCount;
      const avgLat = group.reduce((sum, item) => sum + Number(item.latitude), 0) / group.length;
      const avgLng = group.reduce((sum, item) => sum + Number(item.longitude), 0) / group.length;

      clusters.push({
        clusterId: `REC-${anchor.category.slice(0, 3).toUpperCase()}-${anchor.tracking_code}`,
        category: anchor.category,
        areaId: anchor.area_id,
        locationSummary: anchor.location_text,
        centerLat: Number(avgLat.toFixed(5)),
        centerLng: Number(avgLng.toFixed(5)),
        radiusMeters,
        totalCount: group.length,
        openCount,
        closedCount,
        complaints: group.sort((a, b) => new Date(b.created_at) - new Date(a.created_at)),
      });
    }
  }

  return clusters.sort((a, b) => b.totalCount - a.totalCount);
}

export function validateImageFile(file) {
  if (!file) {
    return { valid: false, error: 'No file selected.' };
  }
  if (!ALLOWED_IMAGE_MIME_TYPES.includes(file.type)) {
    return {
      valid: false,
      error: 'Only JPEG, PNG, or WebP images are permitted.',
    };
  }
  if (file.size > MAX_IMAGE_BYTES) {
    return {
      valid: false,
      error: 'Image size must be 5 MB or smaller.',
    };
  }
  return { valid: true, error: null };
}

export function formatDurationHours(hours) {
  if (!Number.isFinite(hours) || hours < 0) return '—';
  if (hours < 1) return `${Math.max(1, Math.round(hours * 60))}m`;
  if (hours < 48) return `${hours.toFixed(1)}h`;
  return `${(hours / 24).toFixed(1)}d`;
}

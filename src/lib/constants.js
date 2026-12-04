export const ROLES = {
  CITIZEN: 'citizen',
  OFFICER: 'officer',
  ADMIN: 'admin',
};

export const CATEGORIES = [
  'Potholes',
  'Garbage',
  'Drainage',
  'Streetlights',
  'Water supply',
];

export const DEFAULT_CATEGORY_DEPARTMENT_CODE = {
  Potholes: 'ROAD',
  Garbage: 'SANI',
  Drainage: 'DRAI',
  Streetlights: 'ELEC',
  'Water supply': 'WATR',
  'Water leakage': 'WATR',
};

export const DEFAULT_CATEGORY_RISK_DEFAULTS = {
  Potholes: { safetyRisk: 72, severity: 65, residentImpact: 70 },
  Garbage: { safetyRisk: 52, severity: 60, residentImpact: 75 },
  Drainage: { safetyRisk: 80, severity: 76, residentImpact: 82 },
  Streetlights: { safetyRisk: 78, severity: 58, residentImpact: 68 },
  'Water supply': { safetyRisk: 68, severity: 74, residentImpact: 85 },
};

export const COMPLAINT_STATUSES = [
  'submitted',
  'assigned',
  'accepted',
  'in_progress',
  'awaiting_verification',
  'closed',
  'disputed',
  'escalated',
];

export const LIFECYCLE_CORE_STEPS = [
  { key: 'submitted', label: 'Submitted' },
  { key: 'assigned', label: 'Assigned' },
  { key: 'accepted', label: 'Accepted' },
  { key: 'in_progress', label: 'In Progress' },
  { key: 'awaiting_verification', label: 'Awaiting Verification' },
  { key: 'closed', label: 'Closed' },
];

export const STATUS_META = {
  submitted: {
    label: 'Submitted',
    badgeClass: 'bg-slate-100 text-slate-700 border-slate-200',
    description: 'Received and awaiting departmental routing.',
  },
  assigned: {
    label: 'Assigned (Awaiting Acceptance)',
    badgeClass: 'bg-amber-50 text-amber-800 border-amber-200',
    description: 'Routed to a department; officer acceptance is required.',
  },
  accepted: {
    label: 'Accepted',
    badgeClass: 'bg-sky-50 text-sky-800 border-sky-200',
    description: 'Department officer accepted formal ownership.',
  },
  in_progress: {
    label: 'In Progress',
    badgeClass: 'bg-indigo-50 text-indigo-800 border-indigo-200',
    description: 'Field resolution work is underway.',
  },
  awaiting_verification: {
    label: 'Awaiting Verification',
    badgeClass: 'bg-teal-50 text-teal-800 border-teal-200',
    description: 'Completion evidence uploaded; awaiting citizen confirmation.',
  },
  closed: {
    label: 'Closed (Verified)',
    badgeClass: 'bg-emerald-50 text-emerald-800 border-emerald-200',
    description: 'Resolution verified with evidence.',
  },
  disputed: {
    label: 'Disputed',
    badgeClass: 'bg-rose-50 text-rose-800 border-rose-200',
    description: 'Citizen disputed completion; escalated for admin review.',
  },
  escalated: {
    label: 'Escalated',
    badgeClass: 'bg-red-100 text-red-900 border-red-300',
    description: 'SLA missed or rejected; requires supervisory intervention.',
  },
};

export const ALLOWED_TRANSITIONS = {
  submitted: ['assigned', 'escalated'],
  assigned: ['accepted', 'assigned', 'escalated'],
  accepted: ['in_progress', 'assigned', 'escalated'],
  in_progress: ['awaiting_verification', 'assigned', 'escalated'],
  awaiting_verification: ['closed', 'disputed', 'escalated'],
  disputed: ['assigned', 'in_progress', 'escalated', 'closed'],
  escalated: ['assigned', 'in_progress', 'closed'],
  closed: [],
};

export const MAX_IMAGE_BYTES = 5 * 1024 * 1024;
export const ALLOWED_IMAGE_MIME_TYPES = ['image/jpeg', 'image/png', 'image/webp'];

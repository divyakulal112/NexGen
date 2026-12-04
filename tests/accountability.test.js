import test from 'node:test';
import assert from 'node:assert/strict';
import {
  calculatePriorityScore,
  detectRecurringIssues,
  isAcceptanceOverdue,
  isResolutionOverdue,
  resolveDepartmentRoute,
  validateImageFile,
  validateTransition,
} from '../src/lib/accountability.js';
import { ROLES } from '../src/lib/constants.js';
import {
  DEMO_AREAS,
  DEMO_DEPARTMENTS,
  DEMO_PROFILES,
  buildInitialDemoState,
} from '../src/data/demoData.js';
import { scopeComplaintsForProfile } from '../src/services/civicService.js';

test('Priority formula weights 40% safety + 30% severity + 20% impact + 10% unresolved age', () => {
  const now = Date.UTC(2026, 11, 4, 12, 0, 0);
  const created36hAgo = new Date(now - 36 * 3600 * 1000).toISOString(); // 50% of 72h -> timeUnresolved=50

  const result = calculatePriorityScore({
    safetyRisk: 80, // 32.0
    severity: 60, // 18.0
    residentImpact: 50, // 10.0
    createdAt: created36hAgo, // 5.0
    now,
  });

  assert.equal(result.baseScore, 65);
  assert.equal(result.total, 65);
  assert.equal(result.band, 'High');
  assert.equal(result.isOverridden, false);

  const overridden = calculatePriorityScore({
    safetyRisk: 80,
    severity: 60,
    residentImpact: 50,
    createdAt: created36hAgo,
    now,
    overrideScore: 92,
    overrideReason: 'Hospital access blocked',
  });
  assert.equal(overridden.total, 92);
  assert.equal(overridden.band, 'Critical');
  assert.equal(overridden.isOverridden, true);
});

test('Auto-routing maps all 5 categories, honors ward overrides, and falls back to admin review', () => {
  const pairs = [
    ['Potholes', 'ROAD'],
    ['Garbage', 'SANI'],
    ['Drainage', 'DRAI'],
    ['Streetlights', 'ELEC'],
    ['Water supply', 'WATR'],
  ];

  for (const [category, expectedCode] of pairs) {
    const route = resolveDepartmentRoute({
      category,
      area: DEMO_AREAS[0],
      departments: DEMO_DEPARTMENTS,
    });
    assert.equal(route.needsAdminRouting, false);
    assert.equal(route.department.code, expectedCode);
  }

  // Ward override check
  const overriddenArea = {
    ...DEMO_AREAS[0],
    routing_overrides: { Drainage: 'dept-watr' },
  };
  const overrideRoute = resolveDepartmentRoute({
    category: 'Drainage',
    area: overriddenArea,
    departments: DEMO_DEPARTMENTS,
  });
  assert.equal(overrideRoute.department.code, 'WATR');
  assert.equal(overrideRoute.strategy, 'area_override');

  // Unknown category fallback -> Admin review (never orphan!)
  const unknownRoute = resolveDepartmentRoute({
    category: 'Unmapped Hazard',
    area: DEMO_AREAS[0],
    departments: DEMO_DEPARTMENTS,
  });
  assert.equal(unknownRoute.department, null);
  assert.equal(unknownRoute.needsAdminRouting, true);
});

test('Transition validator blocks direct officer closure and requires completion evidence', () => {
  // Officer cannot jump directly to closed
  const officerClose = validateTransition({
    currentStatus: 'awaiting_verification',
    nextStatus: 'closed',
    actorRole: ROLES.OFFICER,
  });
  assert.equal(officerClose.valid, false);

  // Officer cannot mark awaiting_verification without completion evidence
  const missingEvidence = validateTransition({
    currentStatus: 'in_progress',
    nextStatus: 'awaiting_verification',
    actorRole: ROLES.OFFICER,
    hasCompletionEvidence: false,
  });
  assert.equal(missingEvidence.valid, false);

  // Full 8-step demo lifecycle sequence is valid
  assert.equal(
    validateTransition({ currentStatus: 'submitted', nextStatus: 'assigned', actorRole: ROLES.ADMIN }).valid,
    true
  );
  assert.equal(
    validateTransition({ currentStatus: 'assigned', nextStatus: 'accepted', actorRole: ROLES.OFFICER }).valid,
    true
  );
  assert.equal(
    validateTransition({ currentStatus: 'accepted', nextStatus: 'in_progress', actorRole: ROLES.OFFICER }).valid,
    true
  );
  assert.equal(
    validateTransition({
      currentStatus: 'in_progress',
      nextStatus: 'awaiting_verification',
      actorRole: ROLES.OFFICER,
      hasCompletionEvidence: true,
    }).valid,
    true
  );
  assert.equal(
    validateTransition({
      currentStatus: 'awaiting_verification',
      nextStatus: 'disputed',
      actorRole: ROLES.CITIZEN,
    }).valid,
    true
  );
  assert.equal(
    validateTransition({
      currentStatus: 'disputed',
      nextStatus: 'in_progress',
      actorRole: ROLES.ADMIN,
    }).valid,
    true
  );
});

test('Recurring issue detector groups nearby same-category complaints without merging them', () => {
  const demo = buildInitialDemoState();
  const clusters = detectRecurringIssues(demo.complaints, { radiusMeters: 350, windowDays: 45 });

  assert.equal(clusters.length >= 1, true);
  const potholeCluster = clusters.find((cl) => cl.category === 'Potholes');
  assert.ok(potholeCluster);
  assert.equal(potholeCluster.totalCount, 3);
  assert.equal(potholeCluster.openCount, 2);
  assert.equal(potholeCluster.closedCount, 1);
});

test('Overdue SLA helpers and role-based complaint scoping enforce access boundaries', () => {
  const demo = buildInitialDemoState();

  const unaccepted = demo.complaints.find((c) => c.id === 'cmp-unaccepted-1');
  assert.equal(isAcceptanceOverdue(unaccepted), true);

  const overdue = demo.complaints.find((c) => c.id === 'cmp-overdue-1');
  assert.equal(isResolutionOverdue(overdue), true);

  const drainageOfficer = DEMO_PROFILES.find((p) => p.id === 'demo-officer-drainage');
  const drainageVisible = scopeComplaintsForProfile(
    demo.complaints,
    demo.assignments,
    drainageOfficer
  );
  assert.equal(
    drainageVisible.every((c) => c.department_id === 'dept-drai'),
    true
  );

  const admin = DEMO_PROFILES.find((p) => p.id === 'demo-admin-1');
  assert.equal(
    scopeComplaintsForProfile(demo.complaints, demo.assignments, admin).length,
    demo.complaints.length
  );
});

test('Image upload validation enforces JPEG/PNG/WebP and 5MB cap', () => {
  assert.equal(validateImageFile({ type: 'image/png', size: 1024 * 500 }).valid, true);
  assert.equal(validateImageFile({ type: 'application/pdf', size: 1024 }).valid, false);
  assert.equal(validateImageFile({ type: 'image/jpeg', size: 6 * 1024 * 1024 }).valid, false);
});

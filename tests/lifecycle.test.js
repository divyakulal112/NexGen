import test from 'node:test';
import assert from 'node:assert/strict';

// Minimal localStorage polyfill for Node.js verification of civicService demo workflows
const store = new Map();
globalThis.localStorage = {
  getItem: (k) => (store.has(k) ? store.get(k) : null),
  setItem: (k, v) => store.set(k, String(v)),
  removeItem: (k) => store.delete(k),
  clear: () => store.clear(),
};

globalThis.FileReader = class {
  readAsDataURL(file) {
    setTimeout(() => {
      this.result = `data:${file.type};base64,TEST_MOCK`;
      if (this.onload) this.onload();
    }, 0);
  }
};

const { DEMO_PROFILES } = await import('../src/data/demoData.js');
const {
  acceptAssignment,
  acceptTransfer,
  adminReassignComplaint,
  adminReviewDispute,
  adminRunEscalationSweep,
  confirmResolution,
  disputeResolution,
  fetchCivicBundle,
  rejectAssignment,
  requestTransfer,
  resetDemoState,
  startWork,
  submitComplaint,
  submitCompletionEvidence,
  updateProgress,
} = await import('../src/services/civicService.js');

const citizen = DEMO_PROFILES.find((p) => p.id === 'demo-citizen-1');
const drainageOfficer = DEMO_PROFILES.find((p) => p.id === 'demo-officer-drainage');
const roadsOfficer = DEMO_PROFILES.find((p) => p.id === 'demo-officer-roads');
const admin = DEMO_PROFILES.find((p) => p.id === 'demo-admin-1');

test('End-to-end 8-step hackathon demo scenario + permission & transfer invariants', async () => {
  resetDemoState();

  // 1 & 2. Citizen reports blocked drainage -> auto-routed to Drainage Department
  const created = await submitComplaint(
    {
      title: 'Blocked storm drain overflowing near 100ft Road',
      description: 'Culvert completely blocked with debris causing waterlogging.',
      category: 'Drainage',
      areaId: 'area-w12',
      locationText: '100ft Road Junction, Indiranagar',
      latitude: 12.9781,
      longitude: 77.6409,
    },
    citizen
  );
  assert.equal(created.status, 'assigned');
  assert.equal(created.department_id, 'dept-drai');

  // Roads officer must NOT be able to accept a Drainage complaint
  await assert.rejects(
    () => acceptAssignment({ complaintId: created.id }, roadsOfficer),
    /Access denied/
  );

  // 3. Drainage officer accepts responsibility
  await acceptAssignment({ complaintId: created.id }, drainageOfficer);
  let bundle = await fetchCivicBundle(drainageOfficer);
  let caseRow = bundle.complaints.find((c) => c.id === created.id);
  assert.equal(caseRow.status, 'accepted');
  assert.equal(caseRow.assigned_officer_id, drainageOfficer.id);

  // 4. Officer starts work and logs progress
  await startWork({ complaintId: created.id, note: 'Jetting truck dispatched' }, drainageOfficer);
  await updateProgress(
    { complaintId: created.id, progressPercent: 75, note: 'Silt suction 75% complete' },
    drainageOfficer
  );

  // 5. Officer uploads completion evidence -> awaiting_verification
  const mockPhoto = { name: 'done.jpg', type: 'image/jpeg', size: 12000 };
  await submitCompletionEvidence(
    { complaintId: created.id, photoFile: mockPhoto, caption: 'Drain cleared & flowing' },
    drainageOfficer
  );

  bundle = await fetchCivicBundle(citizen);
  caseRow = bundle.complaints.find((c) => c.id === created.id);
  assert.equal(caseRow.status, 'awaiting_verification');

  // Officer cannot directly close the complaint
  await assert.rejects(
    () => confirmResolution({ complaintId: created.id }, drainageOfficer),
    /Only the reporting citizen/
  );

  // 6. Citizen disputes the resolution
  await disputeResolution(
    {
      complaintId: created.id,
      disputeReason: 'Downstream manhole still overflowing after test.',
    },
    citizen
  );
  bundle = await fetchCivicBundle(admin);
  caseRow = bundle.complaints.find((c) => c.id === created.id);
  assert.equal(caseRow.status, 'disputed');

  // 7 & 8. Admin reviews dispute and reopens/reassigns
  await adminReviewDispute(
    {
      complaintId: created.id,
      action: 'reopen',
      note: 'Reopened for downstream line desilting.',
    },
    admin
  );
  bundle = await fetchCivicBundle(admin);
  caseRow = bundle.complaints.find((c) => c.id === created.id);
  assert.equal(caseRow.status, 'in_progress');

  // Department transfer does NOT silently change ownership until accepted
  await requestTransfer(
    {
      complaintId: created.id,
      toDepartmentId: 'dept-road',
      reason: 'Road slab reconstruction needed after desilting',
    },
    drainageOfficer
  );
  bundle = await fetchCivicBundle(admin);
  caseRow = bundle.complaints.find((c) => c.id === created.id);
  assert.equal(caseRow.department_id, 'dept-drai'); // Still Drainage!

  const pendingTransfer = bundle.assignments.find(
    (a) => a.complaint_id === created.id && a.assignment_type === 'transfer' && a.status === 'pending'
  );
  assert.ok(pendingTransfer);

  await acceptTransfer({ assignmentId: pendingTransfer.id, complaintId: created.id }, roadsOfficer);
  bundle = await fetchCivicBundle(admin);
  caseRow = bundle.complaints.find((c) => c.id === created.id);
  assert.equal(caseRow.department_id, 'dept-road');
  assert.equal(caseRow.assigned_officer_id, roadsOfficer.id);

  // Overdue SLA sweep escalates unaccepted assignment cmp-unaccepted-1
  const escalatedCount = await adminRunEscalationSweep(admin);
  assert.equal(escalatedCount >= 1, true);

  // Officer rejection with reason escalates cleanly without orphan case
  await adminReassignComplaint(
    { complaintId: created.id, targetDepartmentId: 'dept-drai', reason: 'Final slab inspection' },
    admin
  );
  await rejectAssignment(
    { complaintId: created.id, reason: 'Requires structural engineering team' },
    drainageOfficer
  );
  bundle = await fetchCivicBundle(admin);
  caseRow = bundle.complaints.find((c) => c.id === created.id);
  assert.equal(caseRow.status, 'escalated');
  assert.equal(caseRow.needs_admin_routing, true);
});

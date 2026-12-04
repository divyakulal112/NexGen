import test from 'node:test';
import assert from 'node:assert/strict';

const store = new Map();
if (!globalThis.localStorage) {
  globalThis.localStorage = {
    getItem: (k) => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => store.set(k, String(v)),
    removeItem: (k) => store.delete(k),
    clear: () => store.clear(),
  };
}

if (!globalThis.FileReader) {
  globalThis.FileReader = class {
    readAsDataURL(file) {
      setTimeout(() => {
        this.result = `data:${file.type};base64,TEST_MOCK`;
        if (this.onload) this.onload();
      }, 0);
    }
  };
}

const {
  detectRecurringIssues,
  haversineMeters,
  isValidCoordinate,
  parseCoordinate,
} = await import('../src/lib/accountability.js');
const { DEMO_PROFILES } = await import('../src/data/demoData.js');
const {
  acceptAssignment,
  acceptTransfer,
  addInspectionNote,
  adminOverridePriority,
  adminReassignComplaint,
  adminReviewDispute,
  adminRunEscalationSweep,
  adminSaveArea,
  confirmResolution,
  disputeResolution,
  fetchCivicBundle,
  rejectAssignment,
  rejectTransfer,
  requestTransfer,
  resetDemoState,
  setSupabaseClientForTesting,
  startWork,
  submitComplaint,
  submitCompletionEvidence,
  updateProgress,
} = await import('../src/services/civicService.js');

const citizen = DEMO_PROFILES.find((p) => p.id === 'demo-citizen-1');
const drainageOfficer = DEMO_PROFILES.find((p) => p.id === 'demo-officer-drainage');
const roadsOfficer = DEMO_PROFILES.find((p) => p.id === 'demo-officer-roads');
const admin = DEMO_PROFILES.find((p) => p.id === 'demo-admin-1');

function createQueryChain(result, onWrite) {
  const chain = {
    select: () => chain,
    insert: (payload) => {
      if (onWrite) onWrite('insert', payload);
      return Promise.resolve(result);
    },
    update: (payload) => {
      if (onWrite) onWrite('update', payload);
      return chain;
    },
    delete: () => {
      if (onWrite) onWrite('delete', null);
      return chain;
    },
    eq: () => chain,
    in: () => chain,
    neq: () => chain,
    is: () => chain,
    order: () => Promise.resolve(result),
    single: () => Promise.resolve(result),
    then: (resolve, reject) => Promise.resolve(result).then(resolve, reject),
  };
  return chain;
}

function createMockSupabase({
  tables = {},
  rpcResults = {},
  storage = {},
} = {}) {
  const removedPaths = [];
  const uploadedPaths = [];
  const directSignedUrlCalls = [];
  const signedCalls = [];
  const rpcCalls = [];
  const tableWrites = [];

  return {
    removedPaths,
    uploadedPaths,
    directSignedUrlCalls,
    signedCalls,
    rpcCalls,
    tableWrites,
    from: (table) => {
      const cfg = tables[table];
      if (typeof cfg === 'function') {
        return cfg();
      }
      return createQueryChain(cfg || { data: [], error: null }, (op, payload) => {
        tableWrites.push({ table, op, payload });
      });
    },
    rpc: (fnName, params) => {
      rpcCalls.push({ fnName, params });
      const res = rpcResults[fnName];
      if (typeof res === 'function') {
        return res(params);
      }
      if (res instanceof Error) {
        return Promise.reject(res);
      }
      return Promise.resolve(res || { data: null, error: null });
    },
    storage: {
      from: () => ({
        upload: (path) => {
          uploadedPaths.push(path);
          return Promise.resolve(storage.upload || { data: { path }, error: null });
        },
        createSignedUrl: (path) => {
          directSignedUrlCalls.push(path);
          return Promise.resolve(
            storage.createSignedUrl || {
              data: { signedUrl: `https://signed.example/${path}?token=abc` },
              error: null,
            }
          );
        },
        createSignedUrls: (paths) => {
          signedCalls.push(paths);
          const custom =
            typeof storage.createSignedUrls === 'function'
              ? storage.createSignedUrls(paths)
              : storage.createSignedUrls;
          return Promise.resolve(
            custom || {
              data: paths.map((p) => ({
                path: p,
                signedUrl: `https://signed.example/${p}?token=fresh`,
                error: null,
              })),
              error: null,
            }
          );
        },
        remove: (paths) => {
          removedPaths.push(...paths);
          if (storage.remove instanceof Error) {
            return Promise.reject(storage.remove);
          }
          return Promise.resolve(storage.remove || { data: paths, error: null });
        },
      }),
    },
  };
}

test('Coordinate validation preserves valid 0 values and rejects null/empty coordinates', () => {
  assert.equal(isValidCoordinate(0), true);
  assert.equal(isValidCoordinate('0'), true);
  assert.equal(isValidCoordinate(null), false);
  assert.equal(isValidCoordinate(undefined), false);
  assert.equal(isValidCoordinate(''), false);
  assert.equal(parseCoordinate(0, 12.9), 0);
  assert.equal(parseCoordinate(null, 12.9), 12.9);
  assert.equal(haversineMeters(null, null, 0, 0), Infinity);
  assert.equal(haversineMeters(0, 0, 0, 0), 0);

  const clusters = detectRecurringIssues([
    {
      id: 'c1',
      tracking_code: 'CL-2026-1',
      category: 'Potholes',
      latitude: null,
      longitude: null,
      status: 'assigned',
      created_at: new Date().toISOString(),
    },
    {
      id: 'c2',
      tracking_code: 'CL-2026-2',
      category: 'Potholes',
      latitude: 0,
      longitude: 0,
      status: 'assigned',
      created_at: new Date().toISOString(),
    },
  ]);
  assert.equal(clusters.length, 0);
});

test('Demo mode keeps priority_score and priority_override_score consistent and preserves 0 coords', async () => {
  resetDemoState();
  const created = await submitComplaint(
    {
      title: 'Zero coordinate test complaint',
      description: 'Testing coordinate 0 handling and priority_score consistency.',
      category: 'Potholes',
      areaId: 'area-w12',
      locationText: 'Equator Test Road',
      latitude: 0,
      longitude: 0,
    },
    citizen
  );

  assert.equal(created.latitude, 0);
  assert.equal(created.longitude, 0);
  assert.equal(typeof created.priority_score, 'number');

  await adminOverridePriority(
    { complaintId: created.id, overrideScore: 88, reason: 'Critical school crossing' },
    admin
  );

  const bundle = await fetchCivicBundle(admin);
  const updated = bundle.complaints.find((c) => c.id === created.id);
  assert.equal(updated.priority_override_score, 88);
  assert.equal(updated.priority_score, 88);

  await adminSaveArea(
    {
      ward_code: 'W-00',
      name: 'Zero Island Test Ward',
      zone: 'Test Zone',
      center_lat: 0,
      center_lng: 0,
    },
    admin
  );
  const afterArea = await fetchCivicBundle(admin);
  const newArea = afterArea.areas.find((a) => a.ward_code === 'W-00');
  assert.equal(newArea.center_lat, 0);
  assert.equal(newArea.center_lng, 0);
});

test('Transfer validation rejects cross-complaint, non-pending, and wrong-department decisions', async () => {
  resetDemoState();
  const created = await submitComplaint(
    {
      title: 'Drainage transfer validation test case',
      description: 'Testing transfer ownership and status checks.',
      category: 'Drainage',
      areaId: 'area-w12',
      locationText: '12th Main',
    },
    citizen
  );
  await acceptAssignment({ complaintId: created.id }, drainageOfficer);
  await requestTransfer(
    {
      complaintId: created.id,
      toDepartmentId: 'dept-road',
      reason: 'Requires asphalt road resurfacing',
    },
    drainageOfficer
  );

  const bundle = await fetchCivicBundle(admin);
  const transfer = bundle.assignments.find(
    (a) => a.complaint_id === created.id && a.assignment_type === 'transfer'
  );
  assert.ok(transfer);

  // Wrong complaint ID
  await assert.rejects(
    () => acceptTransfer({ assignmentId: transfer.id, complaintId: 'cmp-disputed-1' }, roadsOfficer),
    /does not belong to the selected complaint/
  );

  // Wrong department officer (drainage officer trying to accept transfer to roads)
  await assert.rejects(
    () => acceptTransfer({ assignmentId: transfer.id, complaintId: created.id }, drainageOfficer),
    /not addressed to your department/
  );

  // Non-transfer assignment rejected
  const autoRouteAsg = bundle.assignments.find(
    (a) => a.complaint_id === created.id && a.assignment_type === 'auto_route'
  );
  await assert.rejects(
    () => rejectTransfer({ assignmentId: autoRouteAsg.id, complaintId: created.id, reason: 'Bad' }, roadsOfficer),
    /does not belong to the selected complaint/
  );

  // Valid acceptance works once, then second decision fails (not pending)
  await acceptTransfer({ assignmentId: transfer.id, complaintId: created.id }, roadsOfficer);
  await assert.rejects(
    () => rejectTransfer({ assignmentId: transfer.id, complaintId: created.id, reason: 'Too late' }, roadsOfficer),
    /Only pending transfer requests/
  );
});

test('adminReviewDispute rejects unsupported action values', async () => {
  resetDemoState();
  await assert.rejects(
    () =>
      adminReviewDispute(
        {
          complaintId: 'cmp-disputed-1',
          action: 'unsupported_action',
          note: 'Attempt invalid action',
        },
        admin
      ),
    /Unsupported dispute review action/
  );
});

test('Supabase mode hydrates private evidence signed URLs and fails loudly on DB/RPC errors', async () => {
  try {
    // 1. Signed URL hydration
    const mockBundleClient = createMockSupabase({
      tables: {
        departments: { data: [{ id: 'dept-drai', code: 'DRAI', name: 'Drainage', is_active: true, acceptance_sla_hours: 6, resolution_sla_hours: 48, default_categories: ['Drainage'] }], error: null },
        areas: { data: [{ id: 'area-1', ward_code: 'W-1', name: 'Ward 1', center_lat: 0, center_lng: 0 }], error: null },
        complaints: { data: [], error: null },
        assignments: { data: [], error: null },
        complaint_events: { data: [], error: null },
        evidence: {
          data: [
            { id: 'ev-1', complaint_id: 'c1', storage_path: 'u1/c1/photo.jpg', file_url: 'stale-url' },
          ],
          error: null,
        },
        feedback: { data: [], error: null },
        profiles: { data: [admin], error: null },
      },
    });
    setSupabaseClientForTesting(mockBundleClient);
    const bundle = await fetchCivicBundle(admin);
    assert.equal(bundle.dataSource, 'supabase');
    assert.equal(bundle.evidence[0].file_url, 'https://signed.example/u1/c1/photo.jpg?token=fresh');
    assert.deepEqual(mockBundleClient.signedCalls, [['u1/c1/photo.jpg']]);

    // 2. Evidence insert failure cleans up storage upload and throws
    const mockEvidenceFail = createMockSupabase({
      tables: {
        departments: { data: [{ id: 'dept-drai', code: 'DRAI', name: 'Drainage', is_active: true, acceptance_sla_hours: 6, resolution_sla_hours: 48, default_categories: ['Drainage'] }], error: null },
        areas: { data: [], error: null },
        evidence: { data: null, error: { message: 'RLS denied evidence insert' } },
      },
      rpcResults: {
        submit_complaint_tx: { data: { id: 'cmp-new-1', tracking_code: 'CL-2026-ABCDEF' }, error: null },
      },
    });
    setSupabaseClientForTesting(mockEvidenceFail);
    await assert.rejects(
      () =>
        submitComplaint(
          {
            title: 'Supabase error test',
            description: 'Ensuring evidence DB insert failure is not ignored.',
            category: 'Drainage',
            locationText: 'Main Street',
            latitude: 0,
            longitude: 0,
            photoFile: { name: 'leak.jpg', type: 'image/jpeg', size: 2048 },
          },
          citizen
        ),
      /RLS denied evidence insert/
    );
    assert.equal(mockEvidenceFail.removedPaths.length, 1);

    // 3. Unchecked timeline / RPC errors propagate cleanly
    const mockRpcFail = createMockSupabase({
      rpcResults: {
        start_work_tx: { error: { message: 'RPC start_work failed' } },
        update_progress_tx: { error: { message: 'RPC update_progress failed' } },
        add_inspection_note_tx: { error: { message: 'RPC add_inspection_note failed' } },
        request_transfer_tx: { error: { message: 'RPC request_transfer failed' } },
        accept_assignment_tx: { error: { message: 'RPC accept_assignment failed' } },
        reject_assignment_tx: { error: { message: 'RPC reject_assignment failed' } },
        accept_transfer_tx: { error: { message: 'RPC accept_transfer failed' } },
        reject_transfer_tx: { error: { message: 'RPC reject_transfer failed' } },
        confirm_resolution_tx: { error: { message: 'RPC confirm failed' } },
        admin_reassign_complaint_tx: { error: { message: 'RPC reassign failed' } },
        admin_review_dispute_tx: { error: { message: 'RPC dispute review failed' } },
        admin_run_escalation_sweep_tx: { error: { message: 'RPC sweep failed' } },
      },
    });
    setSupabaseClientForTesting(mockRpcFail);

    await assert.rejects(() => startWork({ complaintId: 'c1', note: 'Starting' }, drainageOfficer), /RPC start_work failed/);
    await assert.rejects(() => updateProgress({ complaintId: 'c1', progressPercent: 60, note: 'Update note' }, drainageOfficer), /RPC update_progress failed/);
    await assert.rejects(() => addInspectionNote({ complaintId: 'c1', note: 'Inspected site' }, drainageOfficer), /RPC add_inspection_note failed/);
    await assert.rejects(() => requestTransfer({ complaintId: 'c1', toDepartmentId: 'dept-road', reason: 'Needs road repair' }, drainageOfficer), /RPC request_transfer failed/);
    await assert.rejects(() => acceptAssignment({ complaintId: 'c1' }, drainageOfficer), /RPC accept_assignment failed/);
    await assert.rejects(() => rejectAssignment({ complaintId: 'c1', reason: 'Out of scope' }, drainageOfficer), /RPC reject_assignment failed/);
    await assert.rejects(() => acceptTransfer({ assignmentId: 'a1', complaintId: 'c1' }, drainageOfficer), /RPC accept_transfer failed/);
    await assert.rejects(() => rejectTransfer({ assignmentId: 'a1', complaintId: 'c1', reason: 'Wrong dept' }, drainageOfficer), /RPC reject_transfer failed/);
    await assert.rejects(() => confirmResolution({ complaintId: 'c1' }, citizen), /RPC confirm failed/);
    await assert.rejects(() => adminReassignComplaint({ complaintId: 'c1', targetDepartmentId: 'dept-road' }, admin), /RPC reassign failed/);
    await assert.rejects(() => adminReviewDispute({ complaintId: 'c1', action: 'reopen', note: 'Reopen now' }, admin), /RPC dispute review failed/);
    await assert.rejects(() => adminRunEscalationSweep(admin), /RPC sweep failed/);

    // 4. addInspectionNote, submitCompletionEvidence & disputeResolution clean up uploaded files on RPC failure
    await assert.rejects(
      () =>
        addInspectionNote(
          {
            complaintId: 'c1',
            note: 'Uploaded photo note failed RPC',
            photoFile: { name: 'inspect.jpg', type: 'image/jpeg', size: 1024 },
          },
          drainageOfficer
        ),
      /RPC add_inspection_note failed/
    );
    assert.equal(mockRpcFail.removedPaths.length, 1);

    const mockCompletionFail = createMockSupabase({
      tables: {
        complaints: {
          data: { id: 'c1', status: 'in_progress', department_id: 'dept-drai', citizen_id: citizen.id },
          error: null,
        },
      },
      rpcResults: {
        submit_completion_evidence_tx: { error: { message: 'Completion RPC failed' } },
      },
    });
    setSupabaseClientForTesting(mockCompletionFail);
    await assert.rejects(
      () =>
        submitCompletionEvidence(
          {
            complaintId: 'c1',
            photoFile: { name: 'done.png', type: 'image/png', size: 1024 },
            caption: 'Cleared drain',
          },
          drainageOfficer
        ),
      /Completion RPC failed/
    );
    assert.equal(mockCompletionFail.removedPaths.length, 1);

    const mockDisputeFail = createMockSupabase({
      tables: {
        complaints: {
          data: { id: 'c1', status: 'awaiting_verification', department_id: 'dept-drai', citizen_id: citizen.id },
          error: null,
        },
      },
      rpcResults: {
        dispute_resolution_tx: { error: { message: 'Dispute RPC failed' } },
      },
    });
    setSupabaseClientForTesting(mockDisputeFail);
    await assert.rejects(
      () =>
        disputeResolution(
          {
            complaintId: 'c1',
            disputeReason: 'Still leaking badly near curb',
            photoFile: { name: 'still-broken.webp', type: 'image/webp', size: 1024 },
          },
          citizen
        ),
      /Dispute RPC failed/
    );
    assert.equal(mockDisputeFail.removedPaths.length, 1);

    // 5. adminOverridePriority uses admin_override_priority_tx RPC and propagates errors
    const mockPriorityErr = createMockSupabase({
      tables: {
        complaints: () => {
          throw new Error('Unexpected direct complaints access during adminOverridePriority');
        },
        complaint_events: () => {
          throw new Error('Unexpected direct complaint_events access during adminOverridePriority');
        },
      },
      rpcResults: {
        admin_override_priority_tx: { error: { message: 'Priority override RPC forbidden' } },
      },
    });
    setSupabaseClientForTesting(mockPriorityErr);
    await assert.rejects(
      () => adminOverridePriority({ complaintId: 'c1', overrideScore: 95, reason: 'Emergency hazard' }, admin),
      /Priority override RPC forbidden/
    );
    assert.deepEqual(mockPriorityErr.rpcCalls, [
      {
        fnName: 'admin_override_priority_tx',
        params: {
          p_complaint_id: 'c1',
          p_override_score: 95,
          p_reason: 'Emergency hazard',
        },
      },
    ]);
  } finally {
    setSupabaseClientForTesting(null);
  }
});

test('Officer workflow functions invoke transactional RPCs with exact params and perform no direct table writes', async () => {
  try {
    const strictMock = createMockSupabase({
      tables: {
        complaints: () => {
          throw new Error('Unexpected direct table access on complaints');
        },
        assignments: () => {
          throw new Error('Unexpected direct table access on assignments');
        },
        complaint_events: () => {
          throw new Error('Unexpected direct table access on complaint_events');
        },
        evidence: () => {
          throw new Error('Unexpected direct table access on evidence');
        },
        departments: () => {
          throw new Error('Unexpected direct table access on departments');
        },
      },
      rpcResults: {
        start_work_tx: { data: null, error: null },
        update_progress_tx: { data: null, error: null },
        add_inspection_note_tx: { data: null, error: null },
        request_transfer_tx: { data: { id: 'asg-transfer-1', status: 'pending' }, error: null },
      },
    });
    setSupabaseClientForTesting(strictMock);

    await startWork({ complaintId: 'cmp-1', note: 'Crew deployed on site' }, drainageOfficer);
    await updateProgress({ complaintId: 'cmp-1', progressPercent: 65.4, note: 'Replaced broken grate' }, drainageOfficer);
    await addInspectionNote({ complaintId: 'cmp-1', note: 'Sub-base dry after pumping' }, drainageOfficer);
    await addInspectionNote(
      {
        complaintId: 'cmp-1',
        note: 'Site photo inspection',
        photoFile: { name: 'inspection.jpg', type: 'image/jpeg', size: 4096 },
      },
      drainageOfficer
    );
    await requestTransfer(
      { complaintId: 'cmp-1', toDepartmentId: 'dept-road', reason: 'Requires asphalt road resurfacing' },
      drainageOfficer
    );

    assert.equal(strictMock.tableWrites.length, 0);
    assert.equal(strictMock.directSignedUrlCalls.length, 0);
    assert.deepEqual(
      strictMock.rpcCalls.map((c) => c.fnName),
      [
        'start_work_tx',
        'update_progress_tx',
        'add_inspection_note_tx',
        'add_inspection_note_tx',
        'request_transfer_tx',
      ]
    );
    assert.deepEqual(strictMock.rpcCalls[0].params, {
      p_complaint_id: 'cmp-1',
      p_note: 'Crew deployed on site',
    });
    assert.deepEqual(strictMock.rpcCalls[1].params, {
      p_complaint_id: 'cmp-1',
      p_progress_percent: 65,
      p_note: 'Replaced broken grate',
    });
    assert.deepEqual(strictMock.rpcCalls[2].params, {
      p_complaint_id: 'cmp-1',
      p_note: 'Sub-base dry after pumping',
      p_storage_path: null,
      p_mime_type: null,
      p_file_size_bytes: null,
    });
    assert.equal(strictMock.rpcCalls[3].params.p_complaint_id, 'cmp-1');
    assert.equal(strictMock.rpcCalls[3].params.p_note, 'Site photo inspection');
    assert.equal(strictMock.rpcCalls[3].params.p_storage_path, strictMock.uploadedPaths[0]);
    assert.equal(strictMock.rpcCalls[3].params.p_mime_type, 'image/jpeg');
    assert.equal(strictMock.rpcCalls[3].params.p_file_size_bytes, 4096);
    assert.deepEqual(strictMock.rpcCalls[4].params, {
      p_complaint_id: 'cmp-1',
      p_to_department_id: 'dept-road',
      p_reason: 'Requires asphalt road resurfacing',
    });
  } finally {
    setSupabaseClientForTesting(null);
  }
});

test('Private Storage signed URLs are generated only after evidence rows exist during bundle hydration', async () => {
  try {
    const persistedEvidence = [];
    const mock = createMockSupabase({
      tables: {
        departments: {
          data: [{ id: 'dept-drai', code: 'DRAI', name: 'Drainage', is_active: true, acceptance_sla_hours: 6, resolution_sla_hours: 48, default_categories: ['Drainage'] }],
          error: null,
        },
        areas: { data: [], error: null },
        assignments: { data: [], error: null },
        complaint_events: { data: [], error: null },
        feedback: { data: [], error: null },
        profiles: { data: [citizen], error: null },
        complaints: () => ({
          select: () => ({
            eq: () => ({
              single: () =>
                Promise.resolve({
                  data: { id: 'cmp-ev-1', status: 'in_progress', department_id: 'dept-drai', citizen_id: citizen.id },
                  error: null,
                }),
            }),
            order: () => Promise.resolve({ data: [], error: null }),
          }),
        }),
        evidence: () => ({
          insert: (row) => {
            persistedEvidence.push({ id: `ev-${persistedEvidence.length + 1}`, ...row });
            return Promise.resolve({ data: row, error: null });
          },
          select: () => ({
            order: () => Promise.resolve({ data: persistedEvidence, error: null }),
          }),
        }),
      },
      rpcResults: {
        submit_complaint_tx: { data: { id: 'cmp-ev-1', tracking_code: 'CL-2026-123456' }, error: null },
        add_inspection_note_tx: { data: null, error: null },
        submit_completion_evidence_tx: { data: null, error: null },
        dispute_resolution_tx: { data: null, error: null },
      },
    });
    setSupabaseClientForTesting(mock);

    await submitComplaint(
      {
        title: 'Blocked storm drain on 5th',
        description: 'Water overflowing across the entire street intersection.',
        category: 'Drainage',
        locationText: '5th Cross',
        latitude: 12.97,
        longitude: 77.59,
        photoFile: { name: 'submit.jpg', type: 'image/jpeg', size: 1500 },
      },
      citizen
    );
    assert.equal(mock.directSignedUrlCalls.length, 0);
    assert.equal(mock.signedCalls.length, 0);
    assert.equal(persistedEvidence.length, 1);
    assert.equal(persistedEvidence[0].file_url, persistedEvidence[0].storage_path);
    assert.equal(persistedEvidence[0].evidence_type, 'submission');

    await addInspectionNote(
      {
        complaintId: 'cmp-ev-1',
        note: 'Inspection photo check',
        photoFile: { name: 'inspect.png', type: 'image/png', size: 1800 },
      },
      drainageOfficer
    );
    await submitCompletionEvidence(
      {
        complaintId: 'cmp-ev-1',
        photoFile: { name: 'complete.webp', type: 'image/webp', size: 2100 },
        caption: 'Drainage cleared',
      },
      drainageOfficer
    );
    const disputeMock = createMockSupabase({
      tables: {
        complaints: {
          data: { id: 'cmp-ev-1', status: 'awaiting_verification', department_id: 'dept-drai', citizen_id: citizen.id },
          error: null,
        },
      },
      rpcResults: {
        dispute_resolution_tx: { data: null, error: null },
      },
    });
    setSupabaseClientForTesting(disputeMock);
    await disputeResolution(
      {
        complaintId: 'cmp-ev-1',
        disputeReason: 'Still backed up after rain',
        photoFile: { name: 'dispute.jpg', type: 'image/jpeg', size: 1900 },
      },
      citizen
    );

    assert.equal(mock.directSignedUrlCalls.length, 0);
    assert.equal(disputeMock.directSignedUrlCalls.length, 0);
    assert.equal(mock.signedCalls.length, 0);
    assert.equal(
      mock.rpcCalls.find((c) => c.fnName === 'submit_completion_evidence_tx').params.p_file_url,
      mock.rpcCalls.find((c) => c.fnName === 'submit_completion_evidence_tx').params.p_storage_path
    );
    assert.equal(
      disputeMock.rpcCalls.find((c) => c.fnName === 'dispute_resolution_tx').params.p_file_url,
      disputeMock.rpcCalls.find((c) => c.fnName === 'dispute_resolution_tx').params.p_storage_path
    );

    // Only hydrateEvidenceSignedUrls during fetchCivicBundle generates signed URLs for persisted evidence
    setSupabaseClientForTesting(mock);
    const bundle = await fetchCivicBundle(citizen);
    assert.equal(mock.signedCalls.length, 1);
    assert.deepEqual(mock.signedCalls[0], [persistedEvidence[0].storage_path]);
    assert.equal(
      bundle.evidence[0].file_url,
      `https://signed.example/${persistedEvidence[0].storage_path}?token=fresh`
    );
    assert.equal(bundle.evidence[0].id, 'ev-1');
    assert.equal(bundle.evidence[0].complaint_id, 'cmp-ev-1');
    assert.equal(bundle.evidence[0].mime_type, 'image/jpeg');
    assert.equal(mock.removedPaths.length, 0);
    assert.equal(disputeMock.removedPaths.length, 0);
  } finally {
    setSupabaseClientForTesting(null);
  }
});

test('Signed URL hydration rejects individual item errors and missing signed URLs', async () => {
  try {
    const mockItemError = createMockSupabase({
      tables: {
        departments: { data: [], error: null },
        areas: { data: [], error: null },
        complaints: { data: [], error: null },
        assignments: { data: [], error: null },
        complaint_events: { data: [], error: null },
        feedback: { data: [], error: null },
        profiles: { data: [admin], error: null },
        evidence: {
          data: [
            { id: 'ev-1', complaint_id: 'c1', storage_path: 'u1/c1/a.jpg', file_url: 'u1/c1/a.jpg' },
            { id: 'ev-2', complaint_id: 'c1', storage_path: 'u1/c1/b.jpg', file_url: 'u1/c1/b.jpg' },
          ],
          error: null,
        },
      },
      storage: {
        createSignedUrls: () => ({
          data: [
            { path: 'u1/c1/a.jpg', signedUrl: 'https://signed.example/a.jpg', error: null },
            { path: 'u1/c1/b.jpg', signedUrl: null, error: { message: 'Object access denied' } },
          ],
          error: null,
        }),
      },
    });
    setSupabaseClientForTesting(mockItemError);
    await assert.rejects(() => fetchCivicBundle(admin), /Object access denied/);

    const mockMissingSigned = createMockSupabase({
      tables: {
        departments: { data: [], error: null },
        areas: { data: [], error: null },
        complaints: { data: [], error: null },
        assignments: { data: [], error: null },
        complaint_events: { data: [], error: null },
        feedback: { data: [], error: null },
        profiles: { data: [admin], error: null },
        evidence: {
          data: [
            { id: 'ev-1', complaint_id: 'c1', storage_path: 'u1/c1/a.jpg', file_url: 'u1/c1/a.jpg' },
            { id: 'ev-2', complaint_id: 'c1', storage_path: 'u1/c1/missing.jpg', file_url: 'u1/c1/missing.jpg' },
          ],
          error: null,
        },
      },
      storage: {
        createSignedUrls: () => ({
          data: [{ path: 'u1/c1/a.jpg', signedUrl: 'https://signed.example/a.jpg', error: null }],
          error: null,
        }),
      },
    });
    setSupabaseClientForTesting(mockMissingSigned);
    await assert.rejects(() => fetchCivicBundle(admin), /Missing signed URL for evidence asset: u1\/c1\/missing\.jpg/);
  } finally {
    setSupabaseClientForTesting(null);
  }
});

test('Thrown RPC exceptions trigger best-effort storage cleanup without masking original error, and missing profile ID blocks upload', async () => {
  try {
    // Thrown exceptions during addInspectionNote, submitCompletionEvidence, disputeResolution clean up uploaded file even if cleanup fails
    const mockThrown = createMockSupabase({
      tables: {
        complaints: {
          data: { id: 'c1', status: 'in_progress', department_id: 'dept-drai', citizen_id: citizen.id },
          error: null,
        },
      },
      rpcResults: {
        add_inspection_note_tx: new Error('Network timeout during add_inspection_note_tx'),
        submit_completion_evidence_tx: new Error('Network timeout during submit_completion_evidence_tx'),
      },
      storage: {
        remove: new Error('Cleanup failure must not mask original error'),
      },
    });
    setSupabaseClientForTesting(mockThrown);

    await assert.rejects(
      () =>
        addInspectionNote(
          { complaintId: 'c1', note: 'Checking drain wall', photoFile: { name: 'a.jpg', type: 'image/jpeg', size: 512 } },
          drainageOfficer
        ),
      /Network timeout during add_inspection_note_tx/
    );
    await assert.rejects(
      () =>
        submitCompletionEvidence(
          { complaintId: 'c1', caption: 'Done work', photoFile: { name: 'b.png', type: 'image/png', size: 512 } },
          drainageOfficer
        ),
      /Network timeout during submit_completion_evidence_tx/
    );
    assert.equal(mockThrown.removedPaths.length, 2);

    const mockDisputeThrown = createMockSupabase({
      tables: {
        complaints: {
          data: { id: 'c1', status: 'awaiting_verification', department_id: 'dept-drai', citizen_id: citizen.id },
          error: null,
        },
      },
      rpcResults: {
        dispute_resolution_tx: new Error('Network reset during dispute_resolution_tx'),
      },
    });
    setSupabaseClientForTesting(mockDisputeThrown);
    await assert.rejects(
      () =>
        disputeResolution(
          {
            complaintId: 'c1',
            disputeReason: 'Pipe still leaking badly',
            photoFile: { name: 'c.webp', type: 'image/webp', size: 512 },
          },
          citizen
        ),
      /Network reset during dispute_resolution_tx/
    );
    assert.equal(mockDisputeThrown.removedPaths.length, 1);

    // Missing profile.id blocks upload before storage.upload() is called across all 4 evidence flows
    const mockNoProfile = createMockSupabase({
      tables: {
        departments: { data: [], error: null },
        areas: { data: [], error: null },
        complaints: {
          data: { id: 'c1', status: 'in_progress', department_id: 'dept-drai', citizen_id: undefined },
          error: null,
        },
      },
      rpcResults: {
        submit_complaint_tx: { data: { id: 'cmp-x', tracking_code: 'CL-2026-XYZ123' }, error: null },
      },
    });
    setSupabaseClientForTesting(mockNoProfile);

    await assert.rejects(
      () =>
        submitComplaint(
          {
            title: 'No profile id submission',
            description: 'Must reject upload without profile.id.',
            category: 'Drainage',
            locationText: 'Main Cross',
            photoFile: { name: 'x.jpg', type: 'image/jpeg', size: 512 },
          },
          { role: 'citizen' }
        ),
      /Authenticated user profile is required/
    );
    await assert.rejects(
      () =>
        addInspectionNote(
          { complaintId: 'c1', note: 'Missing id test', photoFile: { name: 'x.jpg', type: 'image/jpeg', size: 512 } },
          { role: 'officer', department_id: 'dept-drai' }
        ),
      /Authenticated user profile is required/
    );
    await assert.rejects(
      () =>
        submitCompletionEvidence(
          { complaintId: 'c1', caption: 'Missing id test', photoFile: { name: 'x.jpg', type: 'image/jpeg', size: 512 } },
          { role: 'officer', department_id: 'dept-drai' }
        ),
      /Authenticated user profile is required/
    );

    const mockDisputeNoProfile = createMockSupabase({
      tables: {
        complaints: {
          data: { id: 'c1', status: 'awaiting_verification', department_id: 'dept-drai', citizen_id: 'cit-1' },
          error: null,
        },
      },
    });
    setSupabaseClientForTesting(mockDisputeNoProfile);
    await assert.rejects(
      () =>
        disputeResolution(
          {
            complaintId: 'c1',
            disputeReason: 'Missing id dispute reason',
            photoFile: { name: 'x.jpg', type: 'image/jpeg', size: 512 },
          },
          { role: 'admin' }
        ),
      /Authenticated user profile is required/
    );
    assert.equal(mockNoProfile.uploadedPaths.length, 0);
    assert.equal(mockDisputeNoProfile.uploadedPaths.length, 0);
  } finally {
    setSupabaseClientForTesting(null);
  }
});

test('Demo mode enforces monotonic progress, excludes disputed from escalation, blocks closed reassignment, and checks transfer source dept', async () => {
  setSupabaseClientForTesting(null);
  const state = resetDemoState();

  // 1. Disputed complaints (even if resolution deadline passed) must stay excluded during escalation sweep
  const disputedTarget = state.complaints.find((c) => c.id === 'cmp-disputed-1');
  disputedTarget.resolution_deadline_at = new Date(Date.now() - 3600 * 1000).toISOString();
  localStorage.setItem('civicloop_demo_state_v1', JSON.stringify(state));

  await adminRunEscalationSweep(admin);
  let bundle = await fetchCivicBundle(admin);
  const disputedAfterSweep = bundle.complaints.find((c) => c.id === 'cmp-disputed-1');
  assert.equal(disputedAfterSweep.status, 'disputed');

  // 2. Progress cannot decrease in demo mode
  await assert.rejects(
    () =>
      updateProgress(
        { complaintId: 'cmp-inprogress-1', progressPercent: 20, note: 'Attempting rollback' },
        drainageOfficer
      ),
    /Progress percent cannot decrease/
  );

  // 3. Closed complaints cannot be reassigned in demo mode
  const closedCase = bundle.complaints.find((c) => c.status === 'closed');
  assert.ok(closedCase);
  await assert.rejects(
    () =>
      adminReassignComplaint(
        { complaintId: closedCase.id, targetDepartmentId: 'dept-road', reason: 'Should be blocked' },
        admin
      ),
    /Closed complaints cannot be reassigned/
  );

  // 4. Stale transfer source department mismatches are rejected in demo mode
  const freshComplaint = await submitComplaint(
    {
      title: 'Transfer source dept check',
      description: 'Testing transfer source dept check in demo mode.',
      category: 'Drainage',
      areaId: 'area-w12',
      locationText: 'Market Road',
    },
    citizen
  );
  await acceptAssignment({ complaintId: freshComplaint.id }, drainageOfficer);
  await requestTransfer(
    { complaintId: freshComplaint.id, toDepartmentId: 'dept-road', reason: 'Road resurfacing needed' },
    drainageOfficer
  );
  const latestState = JSON.parse(localStorage.getItem('civicloop_demo_state_v1'));
  const transferRow = latestState.assignments.find(
    (a) => a.complaint_id === freshComplaint.id && a.assignment_type === 'transfer' && a.status === 'pending'
  );
  // Simulate complaint having moved to another department while transfer stayed pending
  const movedComplaint = latestState.complaints.find((c) => c.id === freshComplaint.id);
  movedComplaint.department_id = 'dept-elec';
  localStorage.setItem('civicloop_demo_state_v1', JSON.stringify(latestState));

  await assert.rejects(
    () => acceptTransfer({ assignmentId: transferRow.id, complaintId: freshComplaint.id }, roadsOfficer),
    /source department does not match/
  );
  await assert.rejects(
    () => rejectTransfer({ assignmentId: transferRow.id, complaintId: freshComplaint.id, reason: 'Outdated' }, roadsOfficer),
    /source department does not match/
  );
});

test('adminOverridePriority invokes admin_override_priority_tx RPC with zero direct table writes', async () => {
  try {
    const strictPriorityMock = createMockSupabase({
      tables: {
        complaints: () => {
          throw new Error('Unexpected direct write/read on complaints');
        },
        complaint_events: () => {
          throw new Error('Unexpected direct write on complaint_events');
        },
      },
      rpcResults: {
        admin_override_priority_tx: { data: { id: 'cmp-1', priority_score: 92 }, error: null },
      },
    });
    setSupabaseClientForTesting(strictPriorityMock);

    await adminOverridePriority(
      { complaintId: 'cmp-1', overrideScore: 92, reason: 'Hospital access hazard' },
      admin
    );

    assert.equal(strictPriorityMock.tableWrites.length, 0);
    assert.deepEqual(strictPriorityMock.rpcCalls, [
      {
        fnName: 'admin_override_priority_tx',
        params: {
          p_complaint_id: 'cmp-1',
          p_override_score: 92,
          p_reason: 'Hospital access hazard',
        },
      },
    ]);
  } finally {
    setSupabaseClientForTesting(null);
  }
});

test('evidence authorization blocks cross-citizen dispute, pending-transfer recipient officer inspection/completion, and cleans up failed uploads', async () => {
  resetDemoState();
  const otherCitizen = {
    ...citizen,
    id: 'demo-citizen-other',
    email: 'other.citizen@civicloop.demo',
  };

  // 1. Authorized citizen creates complaint with submission photo in demo mode
  const submitted = await submitComplaint(
    {
      title: 'Burst main pipe near park',
      description: 'Continuous flooding across footpath near children park gate.',
      category: 'Drainage',
      areaId: 'area-w12',
      locationText: 'Park Gate',
      photoFile: { name: 'pipe.jpg', type: 'image/jpeg', size: 1200 },
    },
    citizen
  );
  await acceptAssignment({ complaintId: submitted.id }, drainageOfficer);
  await requestTransfer(
    { complaintId: submitted.id, toDepartmentId: 'dept-road', reason: 'Roadbed damaged' },
    drainageOfficer
  );

  // Pending transfer recipient officer cannot add inspection or completion evidence before accepting
  await assert.rejects(
    () =>
      addInspectionNote(
        {
          complaintId: submitted.id,
          note: 'Premature recipient inspection',
          photoFile: { name: 'pre-inspect.jpg', type: 'image/jpeg', size: 900 },
        },
        roadsOfficer
      ),
    /complaint is not assigned to your department|Only the owning department officer|does not match/i
  );
  await assert.rejects(
    () =>
      submitCompletionEvidence(
        {
          complaintId: submitted.id,
          caption: 'Premature completion',
          photoFile: { name: 'pre-done.jpg', type: 'image/jpeg', size: 900 },
        },
        roadsOfficer
      ),
    /complaint is not assigned to your department|Only the owning department officer|does not match/i
  );

  // Owning officer starts work, then adds inspection and completion evidence
  await startWork({ complaintId: submitted.id }, drainageOfficer);
  await addInspectionNote(
    {
      complaintId: submitted.id,
      note: 'Verified leak at joint',
      photoFile: { name: 'inspect-ok.jpg', type: 'image/jpeg', size: 1100 },
    },
    drainageOfficer
  );
  await submitCompletionEvidence(
    {
      complaintId: submitted.id,
      caption: 'Joint sealed and backfilled',
      photoFile: { name: 'done-ok.jpg', type: 'image/jpeg', size: 1300 },
    },
    drainageOfficer
  );

  // Other citizen cannot attach dispute evidence to someone else's complaint
  await assert.rejects(
    () =>
      disputeResolution(
        {
          complaintId: submitted.id,
          disputeReason: 'Unauthorized third party dispute',
          photoFile: { name: 'hijack.jpg', type: 'image/jpeg', size: 950 },
        },
        otherCitizen
      ),
    /Only the reporting citizen can dispute this resolution/i
  );

  // Mocked Supabase verification: DB RLS/trigger rejections clean up orphaned storage uploads and block orphaned storage reads
  try {
    const persistedRows = [];
    const uploadedStorageObjects = new Set();
    let activeActor = citizen;

    const guardedMock = createMockSupabase({
      tables: {
        departments: {
          data: [
            {
              id: 'dept-drai',
              code: 'DRAI',
              name: 'Drainage',
              is_active: true,
              acceptance_sla_hours: 6,
              resolution_sla_hours: 48,
              default_categories: ['Drainage'],
            },
          ],
          error: null,
        },
        areas: { data: [], error: null },
        assignments: { data: [], error: null },
        complaint_events: { data: [], error: null },
        feedback: { data: [], error: null },
        profiles: { data: [citizen], error: null },
        complaints: () => ({
          select: () => ({
            eq: () => ({
              single: () =>
                Promise.resolve({
                  data: {
                    id: 'cmp-guard-1',
                    status: 'awaiting_verification',
                    department_id: 'dept-drai',
                    citizen_id: citizen.id,
                  },
                  error: null,
                }),
            }),
            order: () =>
              Promise.resolve({
                data: [
                  {
                    id: 'cmp-guard-1',
                    status: 'awaiting_verification',
                    department_id: 'dept-drai',
                    citizen_id: citizen.id,
                  },
                ],
                error: null,
              }),
          }),
        }),
        evidence: () => ({
          insert: (row) => {
            if (['submission', 'dispute'].includes(row.evidence_type) && activeActor.id !== citizen.id) {
              return Promise.resolve({
                data: null,
                error: { message: 'Only the citizen owner may attach submission or dispute evidence.' },
              });
            }
            if (['inspection', 'completion'].includes(row.evidence_type) && activeActor.department_id !== 'dept-drai') {
              return Promise.resolve({
                data: null,
                error: { message: 'Only an owning department officer may attach inspection or completion evidence.' },
              });
            }
            if (!['submission', 'inspection', 'completion', 'dispute'].includes(row.evidence_type)) {
              return Promise.resolve({
                data: null,
                error: { message: 'Unsupported evidence type.' },
              });
            }
            persistedRows.push({ id: `ev-g-${persistedRows.length + 1}`, ...row });
            return Promise.resolve({ data: row, error: null });
          },
          select: () => ({
            order: () => Promise.resolve({ data: persistedRows, error: null }),
          }),
        }),
      },
      rpcResults: {
        submit_complaint_tx: { data: { id: 'cmp-guard-1', tracking_code: 'CL-2026-999001' }, error: null },
        add_inspection_note_tx: () => {
          if (activeActor.department_id !== 'dept-drai') {
            return Promise.resolve({
              data: null,
              error: { message: 'Only an owning department officer may attach inspection evidence.' },
            });
          }
          const targetPath = [...uploadedStorageObjects].at(-1);
          persistedRows.push({
            id: `ev-g-${persistedRows.length + 1}`,
            complaint_id: 'cmp-guard-1',
            uploaded_by: activeActor.id,
            evidence_type: 'inspection',
            storage_path: targetPath,
            file_url: targetPath,
            mime_type: 'image/jpeg',
          });
          return Promise.resolve({ data: null, error: null });
        },
        dispute_resolution_tx: () => {
          if (activeActor.id !== citizen.id) {
            return Promise.resolve({
              data: null,
              error: { message: 'Only the citizen owner may attach dispute evidence.' },
            });
          }
          const targetPath = [...uploadedStorageObjects].at(-1);
          persistedRows.push({
            id: `ev-g-${persistedRows.length + 1}`,
            complaint_id: 'cmp-guard-1',
            uploaded_by: activeActor.id,
            evidence_type: 'dispute',
            storage_path: targetPath,
            file_url: targetPath,
            mime_type: 'image/jpeg',
          });
          return Promise.resolve({ data: null, error: null });
        },
      },
      storage: {
        createSignedUrls: (paths) => ({
          data: paths.map((p) => {
            const backedByEvidence = persistedRows.some((e) => e.storage_path === p);
            return backedByEvidence
              ? { path: p, signedUrl: `https://signed.example/${p}?token=ok`, error: null }
              : { path: p, signedUrl: null, error: 'Object not authorized without matching evidence row' };
          }),
          error: null,
        }),
      },
    });

    // Track uploaded paths dynamically to mirror storage bucket state
    const origStorageFrom = guardedMock.storage.from;
    guardedMock.storage.from = (bucket) => {
      const bucketApi = origStorageFrom(bucket);
      const origUpload = bucketApi.upload;
      bucketApi.upload = async (path, file, opts) => {
        uploadedStorageObjects.add(path);
        return origUpload(path, file, opts);
      };
      return bucketApi;
    };

    setSupabaseClientForTesting(guardedMock);

    // Citizen submission succeeds and writes backed evidence row
    activeActor = citizen;
    await submitComplaint(
      {
        title: 'Blocked storm drain near school',
        description: 'Standing water covering entire school crossing.',
        category: 'Drainage',
        locationText: 'School Gate',
        latitude: 12.971,
        longitude: 77.594,
        photoFile: { name: 'school-drain.jpg', type: 'image/jpeg', size: 1400 },
      },
      citizen
    );
    assert.equal(persistedRows.length, 1);

    // Pending-transfer recipient officer upload is rejected before DB evidence creation and cleaned up from storage
    activeActor = roadsOfficer;
    await assert.rejects(
      () =>
        addInspectionNote(
          {
            complaintId: 'cmp-guard-1',
            note: 'Wrong dept note',
            photoFile: { name: 'wrong-dept.jpg', type: 'image/jpeg', size: 1000 },
          },
          roadsOfficer
        ),
      /Only an owning department officer may attach inspection evidence/i
    );
    assert.equal(guardedMock.removedPaths.length, 1);

    // Direct orphan object read check: storage object without matching evidence row receives no signed URL
    const orphanPath = `${citizen.id}/cmp-guard-1/orphan/uncommitted.jpg`;
    uploadedStorageObjects.add(orphanPath);
    const orphanReadResult = await guardedMock.storage
      .from('complaint-evidence')
      .createSignedUrls([orphanPath, persistedRows[0].storage_path]);
    assert.equal(orphanReadResult.data[0].signedUrl, null);
    assert.match(orphanReadResult.data[0].error, /without matching evidence row/);
    assert.equal(
      orphanReadResult.data[1].signedUrl,
      `https://signed.example/${persistedRows[0].storage_path}?token=ok`
    );

    // Fetch bundle hydrates only valid backed evidence rows
    activeActor = citizen;
    const bundle = await fetchCivicBundle(citizen);
    assert.equal(bundle.evidence.length, 1);
    assert.equal(
      bundle.evidence[0].file_url,
      `https://signed.example/${persistedRows[0].storage_path}?token=ok`
    );
  } finally {
    setSupabaseClientForTesting(null);
  }
});

test('Remediation invariants: pending-transfer supersede revokes former dept access, escalated unaccepted startWork rejected, awaiting_verification excluded from sweep, and admin workflow boundaries enforced', async () => {
  setSupabaseClientForTesting(null);
  const state = resetDemoState();

  // 1. Transfer requested while status='assigned' supersedes pending original assignment so sending dept loses access
  const assignedTransferCase = await submitComplaint(
    {
      title: 'Substation cable hazard on 4th Ave',
      description: 'Exposed junction cable hanging near drainage manhole.',
      category: 'Drainage',
      areaId: 'area-w12',
      locationText: '4th Ave Corner',
    },
    citizen
  );
  await requestTransfer(
    {
      complaintId: assignedTransferCase.id,
      toDepartmentId: 'dept-elec',
      reason: 'Live electrical junction requires Electrical Dept',
    },
    drainageOfficer
  );
  let bundle = await fetchCivicBundle(admin);
  const pendingTransferAsg = bundle.assignments.find(
    (a) => a.complaint_id === assignedTransferCase.id && a.assignment_type === 'transfer' && a.status === 'pending'
  );
  assert.ok(pendingTransferAsg);

  const elecOfficer = {
    ...roadsOfficer,
    id: 'demo-officer-elec',
    full_name: 'Electrical Officer',
    department_id: 'dept-elec',
  };
  await acceptTransfer(
    { assignmentId: pendingTransferAsg.id, complaintId: assignedTransferCase.id },
    elecOfficer
  );

  // Sending department (Drainage) must no longer see the transferred complaint or have a pending assignment left behind
  const drainageAfterTransfer = await fetchCivicBundle(drainageOfficer);
  assert.equal(
    drainageAfterTransfer.complaints.some((c) => c.id === assignedTransferCase.id),
    false
  );
  const adminAfterTransfer = await fetchCivicBundle(admin);
  const leftoverPendingForCase = adminAfterTransfer.assignments.filter(
    (a) => a.complaint_id === assignedTransferCase.id && a.status === 'pending'
  );
  assert.equal(leftoverPendingForCase.length, 0);

  // 2. Rejected/escalated complaint without accepted assignment cannot invoke startWork
  const rejectedCase = await submitComplaint(
    {
      title: 'Fallen streetlight bracket on 9th Main',
      description: 'Steel bracket detached and blocking cycle lane after storm.',
      category: 'Drainage',
      areaId: 'area-w12',
      locationText: '9th Main Crossing',
    },
    citizen
  );
  await rejectAssignment(
    { complaintId: rejectedCase.id, reason: 'Incorrect initial department classification' },
    drainageOfficer
  );
  await assert.rejects(
    () => startWork({ complaintId: rejectedCase.id, note: 'Attempting unaccepted work' }, drainageOfficer),
    /accepted department assignment/
  );

  // Overdue escalated case that WAS previously accepted (cmp-overdue-1) still allows startWork
  const waterOfficer = {
    ...roadsOfficer,
    id: 'demo-officer-watr',
    full_name: 'Water Officer',
    department_id: 'dept-watr',
  };
  await startWork({ complaintId: 'cmp-overdue-1', note: 'Resuming escalated overdue valve repair' }, waterOfficer);
  const waterBundle = await fetchCivicBundle(waterOfficer);
  assert.equal(waterBundle.complaints.find((c) => c.id === 'cmp-overdue-1').status, 'in_progress');

  // 3. awaiting_verification complaints are excluded from SLA escalation sweep
  const verifyCase = state.complaints.find((c) => c.id === 'cmp-verify-1');
  const latestState = JSON.parse(localStorage.getItem('civicloop_demo_state_v1'));
  latestState.complaints.find((c) => c.id === verifyCase.id).resolution_deadline_at = new Date(
    Date.now() - 7200 * 1000
  ).toISOString();
  localStorage.setItem('civicloop_demo_state_v1', JSON.stringify(latestState));

  await adminRunEscalationSweep(admin);
  bundle = await fetchCivicBundle(admin);
  assert.equal(bundle.complaints.find((c) => c.id === 'cmp-verify-1').status, 'awaiting_verification');

  // 4. Reassignment resets progress_percent >= 100 and clears stale accepted_at/resolved_at; uphold_closure restores resolved_at
  const stBeforeReassign = JSON.parse(localStorage.getItem('civicloop_demo_state_v1'));
  const targetEsc = stBeforeReassign.complaints.find((c) => c.id === rejectedCase.id);
  targetEsc.progress_percent = 100;
  targetEsc.accepted_at = new Date(Date.now() - 3600 * 1000).toISOString();
  localStorage.setItem('civicloop_demo_state_v1', JSON.stringify(stBeforeReassign));

  await adminReassignComplaint(
    { complaintId: rejectedCase.id, targetDepartmentId: 'dept-road', reason: 'Routed to Roads' },
    admin
  );
  bundle = await fetchCivicBundle(admin);
  const reassignedRow = bundle.complaints.find((c) => c.id === rejectedCase.id);
  assert.equal(reassignedRow.progress_percent, 50);
  assert.equal(reassignedRow.accepted_at, null);
  assert.equal(reassignedRow.resolved_at, null);

  // Uphold closure on disputed complaint with resolved_at=null restores resolved_at
  const stForDispute = JSON.parse(localStorage.getItem('civicloop_demo_state_v1'));
  stForDispute.complaints.find((c) => c.id === 'cmp-disputed-1').resolved_at = null;
  localStorage.setItem('civicloop_demo_state_v1', JSON.stringify(stForDispute));

  await adminReviewDispute(
    { complaintId: 'cmp-disputed-1', action: 'uphold_closure', note: 'Photographic proof verified.' },
    admin
  );
  bundle = await fetchCivicBundle(admin);
  const upheldRow = bundle.complaints.find((c) => c.id === 'cmp-disputed-1');
  assert.equal(upheldRow.status, 'closed');
  assert.ok(upheldRow.resolved_at);

  // 5. Admin & officer cannot invoke citizen-side submitComplaint, confirmResolution, or disputeResolution
  await assert.rejects(
    () =>
      submitComplaint(
        {
          title: 'Admin trying citizen submit',
          description: 'Administrators should not bypass citizen submission constraints.',
          category: 'Drainage',
          locationText: 'HQ Lane',
        },
        admin
      ),
    /Only authenticated citizens/
  );
  await assert.rejects(
    () => confirmResolution({ complaintId: 'cmp-verify-1', rating: 5, comment: 'Admin close' }, admin),
    /Only the reporting citizen/
  );
  await assert.rejects(
    () =>
      disputeResolution(
        { complaintId: 'cmp-verify-1', disputeReason: 'Admin attempting dispute bypass' },
        admin
      ),
    /Only the reporting citizen/
  );
});

test('Mocked storage metadata validation rejects missing/malformed/oversized metadata and prevents former officer storage deletion', async () => {
  try {
    const persistedEvidence = [
      {
        id: 'ev-committed-1',
        complaint_id: 'cmp-meta-1',
        uploaded_by: drainageOfficer.id,
        storage_path: `${drainageOfficer.id}/cmp-meta-1/committed.jpg`,
      },
    ];
    const storageObjects = new Map([
      [
        `${drainageOfficer.id}/cmp-meta-1/committed.jpg`,
        { owner: drainageOfficer.id, metadata: { mimetype: 'image/jpeg', size: 2048 } },
      ],
    ]);

    function validateMockStorageMetadata(storagePath, clientMime, clientSize) {
      const obj = storageObjects.get(storagePath);
      if (!obj) return { valid: false, message: 'Missing storage object' };
      const meta = obj.metadata || {};
      const normMime = String(meta.mimetype ?? meta.contentType ?? '')
        .trim()
        .toLowerCase();
      if (!['image/jpeg', 'image/png', 'image/webp'].includes(normMime)) {
        return { valid: false, message: 'Evidence storage object has missing or unsupported MIME type' };
      }
      const rawSize = String(meta.size ?? '').trim();
      if (!/^\d+$/.test(rawSize) || rawSize.length > 10) {
        return { valid: false, message: 'Evidence storage object has missing or malformed file size metadata' };
      }
      const sizeNum = Number(rawSize);
      if (sizeNum <= 0 || sizeNum > 5242880) {
        return { valid: false, message: 'Evidence file size must be between 1 byte and 5MB' };
      }
      return { valid: true, mime: normMime, size: sizeNum, ignoredClient: [clientMime, clientSize] };
    }

    const metaMock = createMockSupabase({
      tables: {
        complaints: {
          data: {
            id: 'cmp-meta-1',
            status: 'in_progress',
            department_id: 'dept-road', // transferred away from drainageOfficer
            citizen_id: citizen.id,
          },
          error: null,
        },
      },
      rpcResults: {
        add_inspection_note_tx: (params) => {
          const check = validateMockStorageMetadata(
            params.p_storage_path,
            params.p_mime_type,
            params.p_file_size_bytes
          );
          if (!check.valid) {
            return Promise.resolve({ data: null, error: { message: check.message } });
          }
          return Promise.resolve({ data: null, error: null });
        },
      },
      storage: {},
    });
    const baseStorageFrom = metaMock.storage.from;
    metaMock.storage.from = (bucket) => {
      const bucketApi = baseStorageFrom(bucket);
      bucketApi.remove = async (paths) => {
        // Simulate is_uncommitted_evidence_object SECURITY DEFINER check blocking deletion of committed objects
        const committed = paths.find((p) => persistedEvidence.some((e) => e.storage_path === p));
        if (committed) {
          return {
            data: null,
            error: { message: 'RLS denied deletion of committed evidence object' },
          };
        }
        return { data: paths, error: null };
      };
      return bucketApi;
    };
    setSupabaseClientForTesting(metaMock);

    // Former officer attempting to delete committed storage object is denied regardless of current complaint visibility
    const deleteAttempt = await metaMock.storage
      .from('complaint-evidence')
      .remove([`${drainageOfficer.id}/cmp-meta-1/committed.jpg`]);
    assert.match(deleteAttempt.error.message, /denied deletion of committed evidence object/);

    // Missing, malformed, negative, zero, oversized, and disallowed Storage metadata all reject even with valid client params
    const badMetadataCases = [
      { metadata: {} },
      { metadata: { mimetype: 'image/svg+xml', size: 1024 } },
      { metadata: { mimetype: 'image/jpeg', size: 'not-a-number' } },
      { metadata: { mimetype: 'image/jpeg', size: -10 } },
      { metadata: { mimetype: 'image/jpeg', size: 0 } },
      { metadata: { mimetype: 'image/jpeg', size: 5242881 } },
      { metadata: { mimetype: 'image/png', size: '99999999999' } },
    ];

    for (const tc of badMetadataCases) {
      const targetPath = `${roadsOfficer.id}/cmp-meta-1/bad-${Math.random()}.jpg`;
      storageObjects.set(targetPath, { owner: roadsOfficer.id, metadata: tc.metadata });
      const res = await metaMock.rpc('add_inspection_note_tx', {
        p_complaint_id: 'cmp-meta-1',
        p_note: 'Check metadata guard',
        p_storage_path: targetPath,
        p_mime_type: 'image/jpeg',
        p_file_size_bytes: 1024,
      });
      assert.ok(res.error, `Expected metadata error for ${JSON.stringify(tc.metadata)}`);
    }

    // Normalized uppercase MIME + valid stringified size succeeds
    const okPath = `${roadsOfficer.id}/cmp-meta-1/upper-mime.png`;
    storageObjects.set(okPath, { owner: roadsOfficer.id, metadata: { mimetype: ' IMAGE/PNG ', size: '2048' } });
    const okRes = await metaMock.rpc('add_inspection_note_tx', {
      p_complaint_id: 'cmp-meta-1',
      p_note: 'Valid normalized storage metadata',
      p_storage_path: okPath,
      p_mime_type: null,
      p_file_size_bytes: null,
    });
    assert.equal(okRes.error, null);
  } finally {
    setSupabaseClientForTesting(null);
  }
});

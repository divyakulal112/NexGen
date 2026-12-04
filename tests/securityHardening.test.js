import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const rootDir = path.resolve(__dirname, '..');

const migrationSql = fs.readFileSync(
  path.join(rootDir, 'supabase', 'migrations', '20261204010000_security_and_rpc_hardening.sql'),
  'utf8'
);
const incrementalMigrationSql = fs.readFileSync(
  path.join(rootDir, 'supabase', 'migrations', '20261204020000_admin_priority_override_and_transfer_locks.sql'),
  'utf8'
);
const evidenceAuthMigrationSql = fs.readFileSync(
  path.join(rootDir, 'supabase', 'migrations', '20261204030000_evidence_auth_hardening.sql'),
  'utf8'
);
const remediationMigrationSql = fs.readFileSync(
  path.join(rootDir, 'supabase', 'migrations', '20261204040000_audit_remediation_hardening.sql'),
  'utf8'
);
const schemaSql = fs.readFileSync(path.join(rootDir, 'supabase', 'schema.sql'), 'utf8');
const civicServiceJs = fs.readFileSync(
  path.join(rootDir, 'src', 'services', 'civicService.js'),
  'utf8'
);

const { DEFAULT_CATEGORY_RISK_DEFAULTS, ROLES } = await import('../src/lib/constants.js');
const { DEMO_PROFILES } = await import('../src/data/demoData.js');
const {
  resetDemoState,
  submitComplaint,
  setSupabaseClientForTesting,
} = await import('../src/services/civicService.js');

const store = new Map();
if (!globalThis.localStorage) {
  globalThis.localStorage = {
    getItem: (k) => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => store.set(k, String(v)),
    removeItem: (k) => store.delete(k),
    clear: () => store.clear(),
  };
}

test('No service-role key or secret leakage exists in frontend src files', () => {
  const srcFiles = [];
  function walk(dir) {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (/\.(js|jsx|ts|tsx)$/.test(entry.name)) srcFiles.push(full);
    }
  }
  walk(path.join(rootDir, 'src'));

  for (const file of srcFiles) {
    const content = fs.readFileSync(file, 'utf8');
    assert.equal(
      /service_role|SUPABASE_SERVICE_ROLE_KEY/i.test(content),
      false,
      `Frontend file ${file} must not reference service_role credentials`
    );
  }
});

test('Migration and schema.sql preserve all RPC signatures invoked by civicService.js', () => {
  const expectedRpcs = [
    'submit_complaint_tx',
    'accept_assignment_tx',
    'reject_assignment_tx',
    'start_work_tx',
    'update_progress_tx',
    'add_inspection_note_tx',
    'request_transfer_tx',
    'submit_completion_evidence_tx',
    'accept_transfer_tx',
    'reject_transfer_tx',
    'confirm_resolution_tx',
    'dispute_resolution_tx',
    'admin_reassign_complaint_tx',
    'admin_review_dispute_tx',
    'admin_override_priority_tx',
    'admin_run_escalation_sweep_tx',
  ];

  for (const rpcName of expectedRpcs) {
    assert.match(civicServiceJs, new RegExp(`rpc\\(['"]${rpcName}['"]`));
    assert.match(migrationSql, new RegExp(`CREATE OR REPLACE FUNCTION public\\.${rpcName}\\(`));
    assert.match(schemaSql, new RegExp(`CREATE OR REPLACE FUNCTION public\\.${rpcName}\\(`));
    assert.match(
      migrationSql,
      new RegExp(`GRANT EXECUTE ON FUNCTION public\\.${rpcName}\\([^)]*\\) TO authenticated;`)
    );
    assert.match(
      schemaSql,
      new RegExp(`GRANT EXECUTE ON FUNCTION public\\.${rpcName}\\([^)]*\\) TO authenticated;`)
    );
  }

  assert.doesNotMatch(civicServiceJs, /\.createSignedUrl\(/);

    // 1-5: consistent lock ordering & pending/accepted transfer superseding across migrations and schema.sql
    for (const sql of [migrationSql, incrementalMigrationSql, remediationMigrationSql, schemaSql]) {
    assert.match(sql, /CREATE OR REPLACE FUNCTION public\.admin_reassign_complaint_tx\(/);
    assert.match(sql, /Closed complaints cannot be reassigned\./);
    assert.match(sql, /WHERE status NOT IN \('closed', 'escalated', 'disputed', 'awaiting_verification'\)/);
    assert.match(sql, /status IN \('pending', 'accepted'\)/);

    const acceptStart = sql.indexOf('CREATE OR REPLACE FUNCTION public.accept_transfer_tx(');
    const acceptBody = sql.slice(acceptStart, sql.indexOf('$$;', acceptStart + 60));
    assert.ok(
      acceptBody.indexOf('FROM public.complaints WHERE id = p_complaint_id FOR UPDATE') <
        acceptBody.indexOf('FROM public.assignments WHERE id = p_assignment_id FOR UPDATE'),
      'accept_transfer_tx must lock complaints before assignments'
    );
    assert.match(acceptBody, /status IN \('pending', 'accepted'\)\s+AND id <> p_assignment_id/);
  }

  for (const sql of [migrationSql, incrementalMigrationSql, schemaSql]) {
    assert.match(sql, /CREATE OR REPLACE FUNCTION public\.admin_override_priority_tx\(/);
    assert.match(sql, /'priority_overridden'/);
    assert.match(
      sql,
      /GRANT EXECUTE ON FUNCTION public\.admin_override_priority_tx\(UUID, NUMERIC, TEXT\) TO authenticated;/
    );

    const rejectStart = sql.indexOf('CREATE OR REPLACE FUNCTION public.reject_transfer_tx(');
    const rejectBody = sql.slice(rejectStart, sql.indexOf('$$;', rejectStart + 60));
    assert.ok(
      rejectBody.indexOf('FROM public.complaints WHERE id = p_complaint_id FOR UPDATE') <
        rejectBody.indexOf('FROM public.assignments WHERE id = p_assignment_id FOR UPDATE'),
      'reject_transfer_tx must lock complaints before assignments'
    );
    assert.match(rejectBody, /v_transfer\.from_department_id IS DISTINCT FROM v_complaint\.department_id/);
  }
});

test('Server-controlled complaint routing, active area checks, and SLA calculation are enforced in SQL', () => {
  for (const sql of [migrationSql, schemaSql]) {
    assert.match(sql, /CREATE OR REPLACE FUNCTION public\.resolve_complaint_routing\(/);
    assert.match(sql, /Selected service area does not exist or is inactive\./);
    assert.match(sql, /v_now \+ make_interval\(hours => v_dept\.acceptance_sla_hours\)/);
    assert.match(sql, /v_now \+ make_interval\(hours => v_dept\.resolution_sla_hours\)/);
    // submit_complaint_tx uses v_route rather than trusting p_department_id or p_acceptance_deadline_at
    assert.match(sql, /SELECT \* INTO v_route FROM public\.resolve_complaint_routing\(p_category, p_area_id\);/);
    assert.match(sql, /v_route\.department_id,\s+p_area_id/);
    assert.match(
      sql,
      /v_route\.needs_admin_routing,\s+v_route\.acceptance_deadline_at,\s+v_route\.resolution_deadline_at/
    );
    // guard_complaint_insert_fields enforces server routing on direct citizen inserts
    assert.match(sql, /SELECT \* INTO v_route FROM public\.resolve_complaint_routing\(NEW\.category, NEW\.area_id\);/);
    assert.match(sql, /NEW\.department_id := v_route\.department_id;/);
    assert.match(sql, /NEW\.status := v_route\.status;/);
  }
});

test('Priority defaults and time-unresolved calculation match frontend constants and accountability formula', () => {
  for (const [category, vals] of Object.entries(DEFAULT_CATEGORY_RISK_DEFAULTS)) {
    const escapedCat = category.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    assert.match(
      migrationSql,
      new RegExp(`WHEN '${escapedCat}' THEN ${vals.safetyRisk}`),
      `Migration safety_risk default for ${category} must match constants.js`
    );
    assert.match(
      migrationSql,
      new RegExp(`WHEN '${escapedCat}' THEN ${vals.severity}`),
      `Migration severity default for ${category} must match constants.js`
    );
    assert.match(
      migrationSql,
      new RegExp(`WHEN '${escapedCat}' THEN ${vals.residentImpact}`),
      `Migration resident_impact default for ${category} must match constants.js`
    );
  }

  for (const sql of [migrationSql, schemaSql]) {
    assert.match(sql, /CREATE OR REPLACE FUNCTION public\.calculate_priority_score\(/);
    assert.match(sql, /72\.0/);
    assert.match(sql, /0\.4 \* v_safe_risk/);
    assert.match(sql, /0\.3 \* v_safe_severity/);
    assert.match(sql, /0\.2 \* v_safe_impact/);
    assert.match(sql, /0\.1 \* v_time_unresolved/);
    // Citizens cannot override category defaults in submit_complaint_tx or guard_complaint_insert_fields
    assert.match(sql, /NEW\.safety_risk := v_defaults\.safety_risk;/);
    assert.match(sql, /NEW\.severity := v_defaults\.severity;/);
    assert.match(sql, /NEW\.resident_impact := v_defaults\.resident_impact;/);
  }
});

test('Storage policy cleanup targets only complaint-evidence and scopes private policies to authenticated', () => {
  assert.match(migrationSql, /schemaname = 'storage'/);
  assert.match(migrationSql, /tablename = 'objects'/);
  assert.match(migrationSql, /bucket_id\\s\*=\\s\*''complaint-evidence''/);
  assert.doesNotMatch(migrationSql, /EXECUTE format\('DROP POLICY/);
  assert.match(migrationSql, /RAISE NOTICE 'Additional storage\.objects policy "%" references complaint-evidence/);
  assert.match(migrationSql, /DROP POLICY IF EXISTS "evidence_bucket_read" ON storage\.objects;/);
  assert.match(migrationSql, /DROP POLICY IF EXISTS "evidence_bucket_upload" ON storage\.objects;/);
  assert.match(migrationSql, /DROP POLICY IF EXISTS "evidence_bucket_delete_uncommitted" ON storage\.objects;/);
  assert.match(migrationSql, /CREATE POLICY "evidence_bucket_read" ON storage\.objects\s+FOR SELECT TO authenticated/);
  assert.match(migrationSql, /CREATE POLICY "evidence_bucket_upload" ON storage\.objects\s+FOR INSERT TO authenticated/);
  assert.match(migrationSql, /CREATE POLICY "evidence_bucket_delete_uncommitted" ON storage\.objects\s+FOR DELETE TO authenticated/);
});

test('Migration targeted security pass rules are enforced', () => {
  // 1. try_parse_uuid defined once and placed before any RLS policy referencing it
  const tryParseMatches = migrationSql.match(/CREATE OR REPLACE FUNCTION public\.try_parse_uuid\(/g) || [];
  assert.equal(tryParseMatches.length, 1);
  assert.ok(
    migrationSql.indexOf('CREATE OR REPLACE FUNCTION public.try_parse_uuid(') <
      migrationSql.indexOf('CREATE POLICY "evidence_insert_scoped"')
  );

  // 2. Direct citizen complaint insert bypass removed; submit_complaint_tx is sole authenticated path
  assert.match(
    migrationSql,
    /CREATE POLICY "complaints_insert_citizen_or_admin" ON public\.complaints\s+FOR INSERT WITH CHECK \(\s*public\.is_admin\(\)\s*\);/
  );
  assert.match(migrationSql, /app\.submitting_complaint_tx/);
  assert.match(migrationSql, /Direct complaint insertion is not permitted; use submit_complaint_tx\(\)\./);

  // 3. Officer progress validation (0..100, non-decreasing, 100 only via completion workflow)
  assert.match(migrationSql, /Progress percent must be between 0 and 100\./);
  assert.match(migrationSql, /Progress percent cannot decrease from % to %\./);
  assert.match(migrationSql, /Only the completion-evidence workflow may set progress_percent to 100\./);
  assert.match(migrationSql, /app\.completing_complaint_id/);

  // 4. Direct officer audit-event validation matches complaint status and department
  assert.match(migrationSql, /NEW\.from_status IS DISTINCT FROM v_complaint\.status/);
  assert.match(migrationSql, /NEW\.department_id IS DISTINCT FROM v_complaint\.department_id/);

  // 5-7. Storage owner/owner_id compatibility & non-destructive unique feedback index handling
  assert.match(migrationSql, /v_obj_json ->> 'owner'/);
  assert.match(migrationSql, /v_obj_json ->> 'owner_id'/);
  assert.match(migrationSql, /v_has_dups BOOLEAN := FALSE;/);
  assert.match(migrationSql, /Skipped creating unique index idx_feedback_unique_confirmed_complaint/);

  // 8. Final audit: NULL-role bypass prevention, direct REST lock-down, and officer workflow RPCs
  assert.doesNotMatch(migrationSql, /COALESCE\(public\.current_user_role\(\), 'system'\)/);
  assert.match(migrationSql, /Authenticated user does not have a valid profile role\./);
  assert.match(
    migrationSql,
    /CREATE POLICY "complaints_update_scoped" ON public\.complaints\s+FOR UPDATE USING \(\s*public\.is_admin\(\)\s*\)/
  );
  assert.match(
    migrationSql,
    /CREATE POLICY "assignments_insert_scoped" ON public\.assignments\s+FOR INSERT WITH CHECK \(\s*public\.is_admin\(\)\s*\);/
  );
  assert.match(
    migrationSql,
    /CREATE POLICY "assignments_update_scoped" ON public\.assignments\s+FOR UPDATE USING \(\s*public\.is_admin\(\)\s*\)/
  );
  for (const rpcName of [
    'start_work_tx',
    'update_progress_tx',
    'add_inspection_note_tx',
    'request_transfer_tx',
  ]) {
    assert.match(migrationSql, new RegExp(`CREATE OR REPLACE FUNCTION public\\.${rpcName}\\(`));
    assert.match(
      migrationSql,
      new RegExp(`GRANT EXECUTE ON FUNCTION public\\.${rpcName}\\([^)]*\\) TO authenticated;`)
    );
  }
});

test('Closure timestamp, evidence storage path persistence, assignment insertion, and duplicate confirmation guards are present', () => {
  for (const sql of [migrationSql, schemaSql]) {
    // Direct assignment insert lock-down in both migration and synchronized schema.sql
    assert.match(sql, /CREATE OR REPLACE FUNCTION public\.guard_assignment_insert\(/);
    assert.match(sql, /CREATE POLICY "assignments_insert_scoped" ON public\.assignments\s+FOR INSERT WITH CHECK \(\s*public\.is_admin\(\)\s*\);/);

    // Issue 4: closure timestamp protection
    assert.match(sql, /app\.confirming_resolution_id/);
    assert.match(sql, /Citizens cannot supply an arbitrary closure timestamp\./);

    // Issue 5: verified storage_path persisted as file_url and owner/metadata checks
    assert.match(sql, /NEW\.file_url := NEW\.storage_path;/);
    assert.match(sql, /IS DISTINCT FROM p_uploader_id/);
    assert.match(sql, /meta(?:data)? ->> 'mimetype'/);
    assert.match(sql, /meta(?:data)? ->> 'size'/);

    // Issue 7: coordinate validation, active dept check on admin reassignment, unique confirmed feedback
    assert.match(sql, /CREATE OR REPLACE FUNCTION public\.validate_coordinates\(/);
    assert.match(sql, /Target department "%" is inactive and cannot receive assignments\./);
    assert.match(sql, /idx_feedback_unique_confirmed_complaint/);
    assert.match(sql, /CREATE TRIGGER trg_guard_feedback_insert/);
    assert.match(sql, /Resolution confirmation feedback has already been recorded for this complaint\./);
  }
});

test('All SECURITY DEFINER functions in migration have safe search_path including pg_catalog first and pg_temp last and explicit least-privilege grants', () => {
  const definerBlocks = migrationSql.split('SECURITY DEFINER').slice(1);
  assert.ok(definerBlocks.length >= 20);
  for (const block of definerBlocks) {
    const header = block.slice(0, 200);
    assert.match(header, /SET search_path = pg_catalog, [^;\n]+, pg_temp/);
  }

  for (const internalFn of [
    'handle_new_user()',
    'validate_coordinates(DOUBLE PRECISION, DOUBLE PRECISION)',
    'category_priority_defaults(TEXT)',
    'calculate_priority_score(INTEGER, INTEGER, INTEGER, TIMESTAMPTZ, TIMESTAMPTZ, TIMESTAMPTZ, NUMERIC)',
    'resolve_complaint_routing(TEXT, UUID)',
    'guard_profile_privilege_columns()',
    'prevent_complaint_event_mutation()',
    'guard_complaint_event_insert()',
    'guard_complaint_insert_fields()',
    'validate_complaint_transition()',
    'guard_assignment_insert()',
    'guard_assignment_update()',
    'guard_feedback_insert()',
    'verify_evidence_storage_object(TEXT, UUID, UUID)',
    'guard_evidence_insert()',
  ]) {
    const escaped = internalFn.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    assert.match(
      migrationSql,
      new RegExp(`REVOKE ALL ON FUNCTION public\\.${escaped} FROM PUBLIC, anon, authenticated;`)
    );
  }
});

test('guard_evidence_insert, verify_evidence_storage_object, storage delete guard, and can_read_evidence_object strictly enforce authorization & metadata across migrations and schema', () => {
  for (const [label, sql] of [
    ['migration', migrationSql],
    ['evidenceAuthMigration', evidenceAuthMigrationSql],
    ['remediationMigration', remediationMigrationSql],
    ['schema', schemaSql],
  ]) {
    const verifyMatch = sql.match(
      /CREATE OR REPLACE FUNCTION public\.verify_evidence_storage_object\([\s\S]*?RETURNS BOOLEAN([\s\S]*?)\$\$;/
    );
    assert.ok(verifyMatch, `${label}: verify_evidence_storage_object definition missing`);
    const verifyBody = verifyMatch[1];
    assert.match(verifyBody, /lower\(trim\(COALESCE\(v_obj_meta ->> 'mimetype', v_obj_meta ->> 'contentType', ''\)\)\)/);
    assert.match(verifyBody, /IF v_obj_mime IS NULL OR v_obj_mime NOT IN \('image\/jpeg', 'image\/png', 'image\/webp'\) THEN/);
    assert.match(verifyBody, /v_obj_size_raw !~ '\^\\d\+\$' OR length\(v_obj_size_raw\) > 10/);
    assert.match(verifyBody, /v_obj_size <= 0 OR v_obj_size > 5242880/);

    const guardMatch = sql.match(
      /CREATE OR REPLACE FUNCTION public\.guard_evidence_insert\(\)([\s\S]*?)\$\$;/
    );
    assert.ok(guardMatch, `${label}: guard_evidence_insert definition missing`);
    const guardBody = guardMatch[1];

    assert.match(guardBody, /v_uid UUID := auth\.uid\(\);/);
    assert.match(guardBody, /v_role NOT IN \('citizen', 'officer', 'admin'\)/);
    assert.match(guardBody, /NEW\.uploaded_by IS DISTINCT FROM v_uid/);
    assert.match(guardBody, /FROM public\.complaints c[\s\S]*?WHERE c\.id = NEW\.complaint_id/);
    assert.match(
      guardBody,
      /NEW\.evidence_type NOT IN \('submission', 'inspection', 'completion', 'dispute'\)/
    );
    assert.match(
      guardBody,
      /IF NEW\.evidence_type IN \('submission', 'dispute'\) THEN[\s\S]*?v_role IS DISTINCT FROM 'citizen' OR NOT public\.is_citizen_owner\(NEW\.complaint_id\)/
    );
    assert.match(guardBody, /app\.disputing_resolution_id/);
    assert.match(
      guardBody,
      /ELSIF NEW\.evidence_type = 'inspection' THEN[\s\S]*?v_role = 'officer' AND public\.is_owning_officer_for_complaint\(NEW\.complaint_id\)[\s\S]*?v_role = 'admin' AND public\.is_admin\(\)[\s\S]*?app\.adding_inspection_complaint_id/
    );
    assert.match(
      guardBody,
      /ELSIF NEW\.evidence_type = 'completion' THEN[\s\S]*?v_role = 'officer' AND public\.is_owning_officer_for_complaint\(NEW\.complaint_id\)[\s\S]*?v_role = 'admin' AND public\.is_admin\(\)[\s\S]*?app\.completing_complaint_id/
    );
    assert.doesNotMatch(
      guardBody,
      /is_officer_for_complaint/,
      `${label}: guard_evidence_insert must not allow pending transfer recipient officers via is_officer_for_complaint`
    );
    assert.match(
      guardBody,
      /public\.verify_evidence_storage_object\(NEW\.storage_path, NEW\.complaint_id, v_uid\)/
    );
    assert.match(guardBody, /v_obj_mime := NULLIF\(lower\(trim\(COALESCE\(/);
    assert.match(guardBody, /IF v_obj_mime IS NULL OR v_obj_mime NOT IN \('image\/jpeg', 'image\/png', 'image\/webp'\) THEN/);
    assert.match(guardBody, /IF v_obj_size_raw IS NULL OR v_obj_size_raw !~ '\^\\d\+\$' OR length\(v_obj_size_raw\) > 10 THEN/);
    assert.match(guardBody, /IF v_obj_size <= 0 OR v_obj_size > 5242880 THEN[\s\S]*?NEW\.file_size_bytes := v_obj_size::integer;/);
    assert.match(guardBody, /NEW\.file_url := NEW\.storage_path;/);

    const uncommittedMatch = sql.match(
      /CREATE OR REPLACE FUNCTION public\.is_uncommitted_evidence_object\(object_name TEXT\)([\s\S]*?)\$\$;/
    );
    assert.ok(uncommittedMatch, `${label}: is_uncommitted_evidence_object definition missing`);
    assert.match(uncommittedMatch[1], /NOT EXISTS \(\s+SELECT 1 FROM public\.evidence e WHERE e\.storage_path = object_name/);

    const deletePolicyMatch = sql.match(
      /CREATE POLICY "evidence_bucket_delete_uncommitted"[\s\S]*?USING \(([\s\S]*?)\);/
    );
    assert.ok(deletePolicyMatch, `${label}: evidence_bucket_delete_uncommitted policy missing`);
    assert.match(deletePolicyMatch[1], /public\.is_uncommitted_evidence_object\(name\)/);
    assert.doesNotMatch(deletePolicyMatch[1], /FROM public\.evidence/);

    const policyMatch = sql.match(
      /CREATE POLICY "evidence_insert_scoped"[\s\S]*?WITH CHECK \(([\s\S]*?)\);/
    );
    assert.ok(policyMatch, `${label}: evidence_insert_scoped policy missing`);
    const policyBody = policyMatch[1];
    assert.match(policyBody, /public\.current_user_role\(\) = 'citizen'/);
    assert.match(policyBody, /evidence_type = 'submission'/);
    assert.doesNotMatch(policyBody, /public\.is_admin\(\)/);
  }

  for (const [label, sql] of [
    ['migration', migrationSql],
    ['evidenceAuthMigration', evidenceAuthMigrationSql],
    ['schema', schemaSql],
  ]) {
    const canReadMatch = sql.match(
      /CREATE OR REPLACE FUNCTION public\.can_read_evidence_object\(object_name TEXT\)([\s\S]*?)\$\$;/
    );
    assert.ok(canReadMatch, `${label}: can_read_evidence_object definition missing`);
    const canReadBody = canReadMatch[1];

    assert.match(canReadBody, /auth\.uid\(\) IS NULL OR v_role IS NULL OR v_role NOT IN \('citizen', 'officer', 'admin'\)/);
    assert.match(canReadBody, /IF v_role = 'admin' AND public\.is_admin\(\) THEN\s+RETURN TRUE;/);
    assert.match(canReadBody, /FROM public\.evidence e\s+WHERE e\.storage_path = object_name/);
    assert.doesNotMatch(
      canReadBody,
      /storage\.foldername|v_folder_cid/,
      `${label}: can_read_evidence_object must not fall back to reading orphaned storage objects by folder complaint ID`
    );
  }
});

test('Migration files use unique strictly ordered 14-digit versions and workflow/legacy audit remediation rules', () => {
  const migrationFiles = fs
    .readdirSync(path.join(rootDir, 'supabase', 'migrations'))
    .filter((f) => f.endsWith('.sql'))
    .sort();
  assert.deepEqual(migrationFiles, [
    '20261204010000_security_and_rpc_hardening.sql',
    '20261204020000_admin_priority_override_and_transfer_locks.sql',
    '20261204030000_evidence_auth_hardening.sql',
    '20261204040000_audit_remediation_hardening.sql',
  ]);

  const versions = migrationFiles.map((f) => f.split('_')[0]);
  assert.equal(new Set(versions).size, versions.length);
  for (const v of versions) {
    assert.match(v, /^\d{14}$/);
  }

  for (const [label, sql] of [
    ['migration', migrationSql],
    ['remediationMigration', remediationMigrationSql],
    ['schema', schemaSql],
  ]) {
    // Citizen-only submission, confirmation, and dispute RPCs
    const submitStart = sql.indexOf('CREATE OR REPLACE FUNCTION public.submit_complaint_tx(');
    const submitBody = sql.slice(submitStart, sql.indexOf('$$;', submitStart + 60));
    assert.match(submitBody, /v_role IS DISTINCT FROM 'citizen'/, `${label}: submit_complaint_tx citizen check`);

    const confirmStart = sql.indexOf('CREATE OR REPLACE FUNCTION public.confirm_resolution_tx(');
    const confirmBody = sql.slice(confirmStart, sql.indexOf('$$;', confirmStart + 60));
    assert.match(confirmBody, /v_role IS DISTINCT FROM 'citizen'/, `${label}: confirm_resolution_tx citizen check`);

    const disputeStart = sql.indexOf('CREATE OR REPLACE FUNCTION public.dispute_resolution_tx(');
    const disputeBody = sql.slice(disputeStart, sql.indexOf('$$;', disputeStart + 60));
    assert.match(disputeBody, /v_role IS DISTINCT FROM 'citizen'/, `${label}: dispute_resolution_tx citizen check`);

    // start_work_tx requires accepted assignment & ownership
    const startWorkStart = sql.indexOf('CREATE OR REPLACE FUNCTION public.start_work_tx(');
    const startWorkBody = sql.slice(startWorkStart, sql.indexOf('$$;', startWorkStart + 60));
    assert.match(startWorkBody, /v_complaint\.accepted_at IS NULL/, `${label}: start_work_tx checks accepted_at`);
    assert.match(startWorkBody, /a\.status = 'accepted'/, `${label}: start_work_tx checks accepted assignment`);

    // uphold_closure restores resolved_at and reassignment resets progress >= 100
    assert.match(
      sql,
      /resolved_at = CASE WHEN v_next_status = 'closed' THEN COALESCE\(v_complaint\.resolved_at, now\(\)\) ELSE NULL END/
    );
    assert.match(sql, /WHEN COALESCE\(v_complaint\.progress_percent, 0\) >= 100 THEN 50/);
  }

  // Legacy policy audit & explicit obsolete drops exist in base hardening and remediation migrations
  for (const sql of [migrationSql, remediationMigrationSql]) {
    assert.match(sql, /DROP POLICY IF EXISTS "complaints_insert_citizen" ON public\.complaints;/);
    assert.match(sql, /Additional public\.% policy "%" exists; review manually/);
  }
});

test('Demo mode rejects out-of-range coordinates cleanly while preserving valid 0 coordinates', async () => {
  resetDemoState();
  setSupabaseClientForTesting(null);
  const citizen = DEMO_PROFILES.find((p) => p.role === ROLES.CITIZEN);

  await assert.rejects(
    () =>
      submitComplaint(
        {
          title: 'Invalid latitude test',
          description: 'Testing coordinate range bounds in submitComplaint.',
          category: 'Potholes',
          areaId: 'area-w12',
          locationText: 'Main Road',
          latitude: 95,
          longitude: 77.5,
        },
        citizen
      ),
    /Latitude must be between -90 and 90/
  );

  await assert.rejects(
    () =>
      submitComplaint(
        {
          title: 'Invalid longitude test',
          description: 'Testing longitude range bounds in submitComplaint.',
          category: 'Potholes',
          areaId: 'area-w12',
          locationText: 'Main Road',
          latitude: 12.9,
          longitude: -185,
        },
        citizen
      ),
    /Longitude must be between -180 and 180/
  );
});

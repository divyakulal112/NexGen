-- CivicLoop Incremental Migration (Version 20261204020000): Atomic Admin Priority Override & Transfer Lock/Status Hardening
-- Prerequisites: Run supabase/schema.sql and 20261204010000_security_and_rpc_hardening.sql first.
-- Safe and idempotent without dropping tables or deleting existing data.

CREATE OR REPLACE FUNCTION public.guard_complaint_event_insert()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  v_uid UUID := auth.uid();
  v_role TEXT := public.current_user_role();
  v_dept UUID := public.current_user_department();
  v_rpc_ctx TEXT := NULLIF(current_setting('app.rpc_event_context', true), '');
  v_complaint public.complaints;
BEGIN
  IF v_uid IS NULL THEN
    RETURN NEW;
  END IF;

  IF v_role IS NULL OR v_role NOT IN ('citizen', 'officer', 'admin') THEN
    RAISE EXCEPTION 'Authenticated user does not have a valid profile role.';
  END IF;

  IF NEW.actor_id IS DISTINCT FROM v_uid THEN
    RAISE EXCEPTION 'Audit events must record the authenticated actor.';
  END IF;

  IF v_rpc_ctx = '1' THEN
    IF NEW.actor_role = 'system' THEN
      IF NULLIF(current_setting('app.submitting_complaint_tx', true), '') IS DISTINCT FROM '1'
         OR v_role IS DISTINCT FROM 'citizen' THEN
        RAISE EXCEPTION 'System audit events are only permitted during authorized complaint submission.';
      END IF;
      IF NEW.event_type IS NULL OR NEW.event_type NOT IN ('auto_routed', 'queued_for_admin_routing') THEN
        RAISE EXCEPTION 'Unsupported system event type: %.', COALESCE(NEW.event_type, '<null>');
      END IF;
    ELSIF NEW.actor_role IS DISTINCT FROM v_role THEN
      RAISE EXCEPTION 'Audit event actor_role (%) must match authenticated role (%).', COALESCE(NEW.actor_role, '<null>'), COALESCE(v_role, '<null>');
    ELSIF NEW.actor_role = 'citizen' THEN
      IF NEW.event_type IS NULL OR NEW.event_type NOT IN ('complaint_submitted', 'resolution_confirmed', 'resolution_disputed') THEN
        RAISE EXCEPTION 'Unsupported citizen event type: %.', COALESCE(NEW.event_type, '<null>');
      END IF;
    ELSIF NEW.actor_role = 'officer' THEN
      IF NEW.event_type IS NULL OR NEW.event_type NOT IN (
        'assignment_accepted',
        'assignment_rejected',
        'work_started',
        'progress_updated',
        'inspection_note',
        'transfer_requested',
        'completion_evidence_submitted',
        'transfer_accepted',
        'transfer_rejected'
      ) THEN
        RAISE EXCEPTION 'Unsupported officer RPC event type: %.', COALESCE(NEW.event_type, '<null>');
      END IF;

      IF NEW.event_type IN ('work_started', 'progress_updated', 'inspection_note', 'transfer_requested') THEN
        SELECT * INTO v_complaint FROM public.complaints WHERE id = NEW.complaint_id;
        IF NOT FOUND OR v_dept IS NULL OR v_complaint.department_id IS DISTINCT FROM v_dept THEN
          RAISE EXCEPTION 'Officers may only log workflow events for complaints owned by their department.';
        END IF;

        IF NEW.event_type = 'work_started' THEN
          IF v_complaint.status IS DISTINCT FROM 'in_progress'
             OR (NEW.from_status IS DISTINCT FROM 'accepted' AND NEW.from_status IS DISTINCT FROM 'escalated')
             OR NEW.to_status IS DISTINCT FROM 'in_progress'
             OR NEW.department_id IS DISTINCT FROM v_complaint.department_id THEN
            RAISE EXCEPTION 'work_started events require the complaint to be in_progress with valid transition metadata.';
          END IF;
        ELSIF NEW.event_type = 'progress_updated' THEN
          IF (v_complaint.status IS DISTINCT FROM 'accepted' AND v_complaint.status IS DISTINCT FROM 'in_progress')
             OR NEW.from_status IS DISTINCT FROM v_complaint.status
             OR NEW.to_status IS DISTINCT FROM v_complaint.status
             OR NEW.department_id IS DISTINCT FROM v_complaint.department_id THEN
            RAISE EXCEPTION 'progress_updated events require matching accepted or in_progress complaint status.';
          END IF;
        ELSIF NEW.event_type = 'inspection_note' THEN
          IF (
               v_complaint.status IS DISTINCT FROM 'assigned'
               AND v_complaint.status IS DISTINCT FROM 'accepted'
               AND v_complaint.status IS DISTINCT FROM 'in_progress'
               AND v_complaint.status IS DISTINCT FROM 'escalated'
             )
             OR NEW.from_status IS DISTINCT FROM v_complaint.status
             OR NEW.to_status IS DISTINCT FROM v_complaint.status
             OR NEW.department_id IS DISTINCT FROM v_complaint.department_id THEN
            RAISE EXCEPTION 'inspection_note events require matching complaint status in "%" state.', COALESCE(v_complaint.status, '<null>');
          END IF;
        ELSIF NEW.event_type = 'transfer_requested' THEN
          IF (
               v_complaint.status IS DISTINCT FROM 'assigned'
               AND v_complaint.status IS DISTINCT FROM 'accepted'
               AND v_complaint.status IS DISTINCT FROM 'in_progress'
             )
             OR NEW.from_status IS DISTINCT FROM v_complaint.status
             OR NEW.to_status IS DISTINCT FROM v_complaint.status
             OR NEW.department_id IS DISTINCT FROM v_complaint.department_id
             OR NOT EXISTS (
               SELECT 1
               FROM public.assignments a
               WHERE a.complaint_id = NEW.complaint_id
                 AND a.from_department_id = v_dept
                 AND a.assignment_type = 'transfer'
                 AND a.status = 'pending'
             ) THEN
            RAISE EXCEPTION 'transfer_requested events require an active pending transfer from your department and matching complaint status.';
          END IF;
        END IF;
      END IF;
    ELSIF NEW.actor_role = 'admin' THEN
      IF NEW.event_type IS NULL OR NEW.event_type NOT IN (
        'complaint_submitted',
        'assignment_accepted',
        'assignment_rejected',
        'work_started',
        'progress_updated',
        'inspection_note',
        'transfer_requested',
        'completion_evidence_submitted',
        'transfer_accepted',
        'transfer_rejected',
        'resolution_confirmed',
        'resolution_disputed',
        'priority_overridden',
        'admin_reassigned',
        'dispute_closed_by_admin',
        'dispute_reopened',
        'sla_escalated'
      ) THEN
        RAISE EXCEPTION 'Unsupported admin RPC event type: %.', COALESCE(NEW.event_type, '<null>');
      END IF;
    ELSE
      RAISE EXCEPTION 'Invalid event actor_role: %.', COALESCE(NEW.actor_role, '<null>');
    END IF;

    RETURN NEW;
  END IF;

  IF public.is_admin() THEN
    IF NEW.actor_role IS DISTINCT FROM 'admin' THEN
      RAISE EXCEPTION 'Admin audit events must have actor_role = admin.';
    END IF;
    IF NEW.event_type IS NULL OR NEW.event_type NOT IN (
      'priority_overridden',
      'admin_reassigned',
      'dispute_closed_by_admin',
      'dispute_reopened',
      'sla_escalated'
    ) THEN
      RAISE EXCEPTION 'Unsupported direct admin event type: %.', COALESCE(NEW.event_type, '<null>');
    END IF;
    RETURN NEW;
  END IF;

  RAISE EXCEPTION 'Direct insertion of complaint audit events is not permitted for role %; use transactional RPCs.', COALESCE(v_role, 'unknown');
END;
$$;

CREATE OR REPLACE FUNCTION public.accept_transfer_tx(p_assignment_id UUID, p_complaint_id UUID)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  v_uid UUID := auth.uid();
  v_role TEXT := public.current_user_role();
  v_dept UUID := public.current_user_department();
  v_name TEXT;
  v_complaint public.complaints;
  v_transfer public.assignments;
  v_target_dept public.departments;
  v_updated_rows INTEGER := 0;
BEGIN
  IF v_uid IS NULL OR v_role IS NULL OR v_role NOT IN ('officer', 'admin') THEN
    RAISE EXCEPTION 'Only department officers or administrators can accept transfers.';
  END IF;

  -- Consistent lock ordering: lock complaint first, then assignment, and revalidate after locking.
  SELECT * INTO v_complaint FROM public.complaints WHERE id = p_complaint_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Complaint not found.';
  END IF;

  IF v_complaint.status IS NULL OR v_complaint.status NOT IN ('assigned', 'accepted', 'in_progress') THEN
    RAISE EXCEPTION 'Transfers cannot be accepted while complaint is in "%" status.', COALESCE(v_complaint.status, '<null>');
  END IF;

  SELECT * INTO v_transfer FROM public.assignments WHERE id = p_assignment_id FOR UPDATE;
  IF NOT FOUND OR v_transfer.complaint_id IS DISTINCT FROM p_complaint_id OR v_transfer.assignment_type IS DISTINCT FROM 'transfer' THEN
    RAISE EXCEPTION 'Transfer request not found for this complaint.';
  END IF;

  IF v_transfer.status IS DISTINCT FROM 'pending' THEN
    RAISE EXCEPTION 'Only pending transfer requests can be accepted.';
  END IF;

  IF v_complaint.department_id IS NULL OR v_transfer.from_department_id IS DISTINCT FROM v_complaint.department_id THEN
    RAISE EXCEPTION 'Transfer source department does not match the complaint''s current department.';
  END IF;

  IF v_role IS DISTINCT FROM 'admin' AND (v_dept IS NULL OR v_transfer.to_department_id IS DISTINCT FROM v_dept) THEN
    RAISE EXCEPTION 'Access denied: transfer is not addressed to your department.';
  END IF;

  SELECT * INTO v_target_dept FROM public.departments WHERE id = v_transfer.to_department_id;
  IF NOT FOUND OR v_target_dept.is_active IS NOT TRUE THEN
    RAISE EXCEPTION 'Target department does not exist or is inactive.';
  END IF;

  SELECT full_name INTO v_name FROM public.profiles WHERE id = v_uid;

  PERFORM set_config('app.accepting_transfer_id', p_assignment_id::text, true);

  UPDATE public.complaints
  SET department_id = v_transfer.to_department_id,
      assigned_officer_id = v_uid,
      status = 'accepted',
      accepted_at = now()
  WHERE id = p_complaint_id;

  UPDATE public.assignments
  SET status = 'superseded',
      responded_at = COALESCE(responded_at, now())
  WHERE complaint_id = p_complaint_id
    AND status IN ('pending', 'accepted')
    AND id <> p_assignment_id;

  UPDATE public.assignments
  SET status = 'accepted',
      assigned_officer_id = v_uid,
      accepted_at = now(),
      responded_at = now()
  WHERE id = p_assignment_id
    AND status = 'pending';

  GET DIAGNOSTICS v_updated_rows = ROW_COUNT;
  IF v_updated_rows <> 1 THEN
    PERFORM set_config('app.accepting_transfer_id', '', true);
    RAISE EXCEPTION 'Transfer request could not be accepted because it is no longer pending.';
  END IF;

  PERFORM set_config('app.accepting_transfer_id', '', true);

  PERFORM set_config('app.rpc_event_context', '1', true);
  INSERT INTO public.complaint_events (
    complaint_id, actor_id, actor_role, event_type, from_status, to_status, department_id, note
  )
  VALUES (
    p_complaint_id, v_uid, v_role, 'transfer_accepted', v_complaint.status, 'accepted', v_transfer.to_department_id,
    format('Transfer accepted by %s. Reason: %s.', COALESCE(v_name, 'Officer'), COALESCE(v_transfer.reason, 'Inter-departmental handoff'))
  );
  PERFORM set_config('app.rpc_event_context', '', true);
END;
$$;

CREATE OR REPLACE FUNCTION public.reject_transfer_tx(p_assignment_id UUID, p_complaint_id UUID, p_reason TEXT DEFAULT 'Not within department scope')
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  v_uid UUID := auth.uid();
  v_role TEXT := public.current_user_role();
  v_dept UUID := public.current_user_department();
  v_clean_reason TEXT := COALESCE(NULLIF(trim(p_reason), ''), 'Not within department scope');
  v_name TEXT;
  v_complaint public.complaints;
  v_transfer public.assignments;
  v_updated_rows INTEGER := 0;
BEGIN
  IF v_uid IS NULL OR v_role IS NULL OR v_role NOT IN ('officer', 'admin') THEN
    RAISE EXCEPTION 'Only department officers or administrators can decline transfers.';
  END IF;

  -- Consistent lock ordering: lock complaint first, then assignment, and revalidate after locking.
  SELECT * INTO v_complaint FROM public.complaints WHERE id = p_complaint_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Complaint not found.';
  END IF;

  IF v_complaint.status IS NULL OR v_complaint.status NOT IN ('assigned', 'accepted', 'in_progress') THEN
    RAISE EXCEPTION 'Transfers cannot be declined while complaint is in "%" status.', COALESCE(v_complaint.status, '<null>');
  END IF;

  SELECT * INTO v_transfer FROM public.assignments WHERE id = p_assignment_id FOR UPDATE;
  IF NOT FOUND OR v_transfer.complaint_id IS DISTINCT FROM p_complaint_id OR v_transfer.assignment_type IS DISTINCT FROM 'transfer' THEN
    RAISE EXCEPTION 'Transfer request not found for this complaint.';
  END IF;

  IF v_transfer.status IS DISTINCT FROM 'pending' THEN
    RAISE EXCEPTION 'Only pending transfer requests can be declined.';
  END IF;

  IF v_complaint.department_id IS NULL OR v_transfer.from_department_id IS DISTINCT FROM v_complaint.department_id THEN
    RAISE EXCEPTION 'Transfer source department does not match the complaint''s current department.';
  END IF;

  IF v_role IS DISTINCT FROM 'admin' AND (v_dept IS NULL OR v_transfer.to_department_id IS DISTINCT FROM v_dept) THEN
    RAISE EXCEPTION 'Access denied: transfer is not addressed to your department.';
  END IF;

  SELECT full_name INTO v_name FROM public.profiles WHERE id = v_uid;

  PERFORM set_config('app.rejecting_transfer_id', p_assignment_id::text, true);
  UPDATE public.assignments
  SET status = 'rejected',
      rejection_reason = v_clean_reason,
      responded_at = now()
  WHERE id = p_assignment_id
    AND status = 'pending';

  GET DIAGNOSTICS v_updated_rows = ROW_COUNT;
  IF v_updated_rows <> 1 THEN
    PERFORM set_config('app.rejecting_transfer_id', '', true);
    RAISE EXCEPTION 'Transfer request could not be declined because it is no longer pending.';
  END IF;
  PERFORM set_config('app.rejecting_transfer_id', '', true);

  PERFORM set_config('app.rpc_event_context', '1', true);
  INSERT INTO public.complaint_events (
    complaint_id, actor_id, actor_role, event_type, from_status, to_status, department_id, note
  )
  VALUES (
    p_complaint_id, v_uid, v_role, 'transfer_rejected', v_complaint.status, v_complaint.status, v_transfer.to_department_id,
    format('Transfer declined by %s: %s. Ownership remains with current department.', COALESCE(v_name, 'Officer'), v_clean_reason)
  );
  PERFORM set_config('app.rpc_event_context', '', true);
END;
$$;

CREATE OR REPLACE FUNCTION public.admin_reassign_complaint_tx(
  p_complaint_id UUID,
  p_target_department_id UUID,
  p_reason TEXT DEFAULT 'Administrative reassignment'
)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  v_uid UUID := auth.uid();
  v_complaint public.complaints;
  v_dept public.departments;
  v_clean_reason TEXT := COALESCE(NULLIF(trim(p_reason), ''), 'Administrative reassignment');
  v_accept_deadline TIMESTAMPTZ;
  v_resolve_deadline TIMESTAMPTZ;
BEGIN
  IF v_uid IS NULL OR public.current_user_role() IS DISTINCT FROM 'admin' OR NOT public.is_admin() THEN
    RAISE EXCEPTION 'Administrator privileges are required for this action.';
  END IF;

  SELECT * INTO v_complaint FROM public.complaints WHERE id = p_complaint_id FOR UPDATE;
  SELECT * INTO v_dept FROM public.departments WHERE id = p_target_department_id;
  IF v_complaint.id IS NULL OR v_dept.id IS NULL THEN
    RAISE EXCEPTION 'Complaint or department not found.';
  END IF;
  IF v_complaint.status = 'closed' THEN
    RAISE EXCEPTION 'Closed complaints cannot be reassigned.';
  END IF;
  IF v_complaint.status IS NULL OR v_complaint.status NOT IN ('submitted', 'assigned', 'accepted', 'in_progress', 'disputed', 'escalated') THEN
    RAISE EXCEPTION 'Complaint in "%" status cannot be reassigned.', COALESCE(v_complaint.status, '<null>');
  END IF;
  IF v_dept.is_active IS NOT TRUE THEN
    RAISE EXCEPTION 'Target department "%" is inactive and cannot receive assignments.', v_dept.name;
  END IF;

  v_accept_deadline := now() + make_interval(hours => v_dept.acceptance_sla_hours);
  v_resolve_deadline := now() + make_interval(hours => v_dept.resolution_sla_hours);

  UPDATE public.assignments
  SET status = 'superseded',
      responded_at = now()
  WHERE complaint_id = p_complaint_id
    AND status IN ('pending', 'accepted');

  INSERT INTO public.assignments (
    complaint_id, from_department_id, to_department_id, assigned_by, assignment_type, status, reason, acceptance_deadline_at
  )
  VALUES (
    p_complaint_id, v_complaint.department_id, p_target_department_id, v_uid,
    CASE WHEN v_complaint.status = 'escalated' THEN 'escalation_reassign' ELSE 'manual_assign' END,
    'pending', v_clean_reason, v_accept_deadline
  );

  UPDATE public.complaints
  SET status = 'assigned',
      department_id = p_target_department_id,
      assigned_officer_id = NULL,
      needs_admin_routing = FALSE,
      accepted_at = NULL,
      resolved_at = NULL,
      progress_percent = CASE
        WHEN v_complaint.status = 'disputed' THEN 30
        WHEN COALESCE(v_complaint.progress_percent, 0) >= 100 THEN 50
        ELSE COALESCE(v_complaint.progress_percent, 0)
      END,
      acceptance_deadline_at = v_accept_deadline,
      resolution_deadline_at = v_resolve_deadline
  WHERE id = p_complaint_id;

  PERFORM set_config('app.rpc_event_context', '1', true);
  INSERT INTO public.complaint_events (
    complaint_id, actor_id, actor_role, event_type, from_status, to_status, department_id, note
  )
  VALUES (
    p_complaint_id, v_uid, 'admin', 'admin_reassigned', v_complaint.status, 'assigned', p_target_department_id,
    format('Admin reassigned to %s: %s', v_dept.name, v_clean_reason)
  );
  PERFORM set_config('app.rpc_event_context', '', true);
END;
$$;

CREATE OR REPLACE FUNCTION public.admin_override_priority_tx(
  p_complaint_id UUID,
  p_override_score NUMERIC,
  p_reason TEXT
)
RETURNS public.complaints
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  v_uid UUID := auth.uid();
  v_clean_reason TEXT := trim(COALESCE(p_reason, ''));
  v_score NUMERIC(5,2);
  v_complaint public.complaints;
  v_updated public.complaints;
BEGIN
  IF v_uid IS NULL OR public.current_user_role() IS DISTINCT FROM 'admin' OR NOT public.is_admin() THEN
    RAISE EXCEPTION 'Administrator privileges are required for this action.';
  END IF;

  IF p_override_score IS NULL OR p_override_score < 0 OR p_override_score > 100 THEN
    RAISE EXCEPTION 'Priority override score must be between 0 and 100.';
  END IF;

  IF char_length(v_clean_reason) < 5 THEN
    RAISE EXCEPTION 'A recorded justification reason is required to override priority.';
  END IF;

  SELECT * INTO v_complaint FROM public.complaints WHERE id = p_complaint_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Complaint not found.';
  END IF;

  v_score := LEAST(100, GREATEST(0, ROUND(p_override_score)))::NUMERIC(5,2);

  UPDATE public.complaints
  SET priority_override_score = v_score,
      priority_override_reason = v_clean_reason,
      priority_overridden_by = v_uid,
      priority_score = v_score
  WHERE id = p_complaint_id
  RETURNING * INTO v_updated;

  PERFORM set_config('app.rpc_event_context', '1', true);
  INSERT INTO public.complaint_events (
    complaint_id, actor_id, actor_role, event_type, from_status, to_status, department_id, note
  )
  VALUES (
    p_complaint_id,
    v_uid,
    'admin',
    'priority_overridden',
    v_complaint.status,
    v_complaint.status,
    v_complaint.department_id,
    format('Priority overridden to %s/100: %s', ROUND(v_score)::integer, v_clean_reason)
  );
  PERFORM set_config('app.rpc_event_context', '', true);

  RETURN v_updated;
END;
$$;

CREATE OR REPLACE FUNCTION public.admin_run_escalation_sweep_tx()
RETURNS INTEGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  v_uid UUID := auth.uid();
  v_row public.complaints;
  v_reason TEXT;
  v_count INTEGER := 0;
BEGIN
  IF v_uid IS NULL OR public.current_user_role() IS DISTINCT FROM 'admin' OR NOT public.is_admin() THEN
    RAISE EXCEPTION 'Administrator privileges are required for this action.';
  END IF;

  FOR v_row IN
    SELECT *
    FROM public.complaints
    WHERE status NOT IN ('closed', 'escalated', 'disputed', 'awaiting_verification')
      AND (
        (status = 'assigned' AND acceptance_deadline_at IS NOT NULL AND acceptance_deadline_at < now())
        OR (resolution_deadline_at IS NOT NULL AND resolution_deadline_at < now())
      )
    FOR UPDATE
  LOOP
    v_reason := CASE
      WHEN v_row.status = 'assigned' AND v_row.acceptance_deadline_at IS NOT NULL AND v_row.acceptance_deadline_at < now()
        THEN 'Acceptance SLA deadline exceeded without officer acceptance.'
      ELSE 'Resolution SLA deadline exceeded.'
    END;

    UPDATE public.complaints
    SET status = 'escalated'
    WHERE id = v_row.id;

    PERFORM set_config('app.rpc_event_context', '1', true);
    INSERT INTO public.complaint_events (
      complaint_id, actor_id, actor_role, event_type, from_status, to_status, department_id, note
    )
    VALUES (
      v_row.id, v_uid, 'admin', 'sla_escalated', v_row.status, 'escalated', v_row.department_id, v_reason
    );
    PERFORM set_config('app.rpc_event_context', '', true);

    v_count := v_count + 1;
  END LOOP;

  RETURN v_count;
END;
$$;

REVOKE ALL ON FUNCTION public.guard_complaint_event_insert() FROM PUBLIC, anon, authenticated;

REVOKE ALL ON FUNCTION public.accept_transfer_tx(UUID, UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.accept_transfer_tx(UUID, UUID) TO authenticated;

REVOKE ALL ON FUNCTION public.reject_transfer_tx(UUID, UUID, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.reject_transfer_tx(UUID, UUID, TEXT) TO authenticated;

REVOKE ALL ON FUNCTION public.admin_reassign_complaint_tx(UUID, UUID, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_reassign_complaint_tx(UUID, UUID, TEXT) TO authenticated;

REVOKE ALL ON FUNCTION public.admin_override_priority_tx(UUID, NUMERIC, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_override_priority_tx(UUID, NUMERIC, TEXT) TO authenticated;

REVOKE ALL ON FUNCTION public.admin_run_escalation_sweep_tx() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_run_escalation_sweep_tx() TO authenticated;

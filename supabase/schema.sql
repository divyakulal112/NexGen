-- CivicLoop Database Schema, Triggers, and Row Level Security Policies
-- Run this script in your Supabase SQL Editor (Dashboard -> SQL Editor -> New Query).

CREATE EXTENSION IF NOT EXISTS "pgcrypto";

-- ============================================================================
-- 1. DEPARTMENTS
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.departments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  code TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL UNIQUE,
  description TEXT,
  default_categories TEXT[] NOT NULL DEFAULT '{}',
  acceptance_sla_hours INTEGER NOT NULL DEFAULT 12 CHECK (acceptance_sla_hours > 0),
  resolution_sla_hours INTEGER NOT NULL DEFAULT 72 CHECK (resolution_sla_hours > 0),
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- ============================================================================
-- 2. AREAS (Wards / Service Areas + configurable category->department overrides)
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.areas (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  ward_code TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  zone TEXT NOT NULL,
  center_lat DOUBLE PRECISION NOT NULL,
  center_lng DOUBLE PRECISION NOT NULL,
  routing_overrides JSONB NOT NULL DEFAULT '{}'::jsonb,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- ============================================================================
-- 3. PROFILES (Linked to Supabase Auth; NEVER stores passwords)
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.profiles (
  id UUID PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  full_name TEXT NOT NULL,
  email TEXT NOT NULL UNIQUE,
  phone TEXT,
  role TEXT NOT NULL DEFAULT 'citizen' CHECK (role IN ('citizen', 'officer', 'admin')),
  department_id UUID REFERENCES public.departments(id) ON DELETE SET NULL,
  ward_id UUID REFERENCES public.areas(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_profiles_role ON public.profiles(role);
CREATE INDEX IF NOT EXISTS idx_profiles_department_id ON public.profiles(department_id);

-- ============================================================================
-- 4. COMPLAINTS
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.complaints (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tracking_code TEXT NOT NULL UNIQUE,
  citizen_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
  title TEXT NOT NULL CHECK (char_length(trim(title)) >= 5),
  description TEXT NOT NULL CHECK (char_length(trim(description)) >= 10),
  category TEXT NOT NULL CHECK (category IN ('Potholes', 'Garbage', 'Drainage', 'Streetlights', 'Water supply')),
  status TEXT NOT NULL DEFAULT 'submitted' CHECK (
    status IN (
      'submitted',
      'assigned',
      'accepted',
      'in_progress',
      'awaiting_verification',
      'closed',
      'disputed',
      'escalated'
    )
  ),
  department_id UUID REFERENCES public.departments(id) ON DELETE SET NULL,
  assigned_officer_id UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  area_id UUID REFERENCES public.areas(id) ON DELETE SET NULL,
  location_text TEXT NOT NULL,
  latitude DOUBLE PRECISION,
  longitude DOUBLE PRECISION,
  safety_risk INTEGER NOT NULL DEFAULT 50 CHECK (safety_risk BETWEEN 0 AND 100),
  severity INTEGER NOT NULL DEFAULT 50 CHECK (severity BETWEEN 0 AND 100),
  resident_impact INTEGER NOT NULL DEFAULT 50 CHECK (resident_impact BETWEEN 0 AND 100),
  priority_score NUMERIC(5,2) NOT NULL DEFAULT 50.00,
  priority_override_score NUMERIC(5,2) CHECK (priority_override_score IS NULL OR (priority_override_score BETWEEN 0 AND 100)),
  priority_override_reason TEXT,
  priority_overridden_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  needs_admin_routing BOOLEAN NOT NULL DEFAULT FALSE,
  progress_percent INTEGER NOT NULL DEFAULT 0 CHECK (progress_percent BETWEEN 0 AND 100),
  acceptance_deadline_at TIMESTAMPTZ,
  resolution_deadline_at TIMESTAMPTZ,
  accepted_at TIMESTAMPTZ,
  resolved_at TIMESTAMPTZ,
  closed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_complaints_citizen_id ON public.complaints(citizen_id);
CREATE INDEX IF NOT EXISTS idx_complaints_department_id ON public.complaints(department_id);
CREATE INDEX IF NOT EXISTS idx_complaints_area_id ON public.complaints(area_id);
CREATE INDEX IF NOT EXISTS idx_complaints_status ON public.complaints(status);
CREATE INDEX IF NOT EXISTS idx_complaints_category ON public.complaints(category);
CREATE INDEX IF NOT EXISTS idx_complaints_created_at ON public.complaints(created_at DESC);

-- ============================================================================
-- 5. ASSIGNMENTS (Ownership, acceptance SLA, rejections, and department handoffs)
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.assignments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  complaint_id UUID NOT NULL REFERENCES public.complaints(id) ON DELETE CASCADE,
  from_department_id UUID REFERENCES public.departments(id) ON DELETE SET NULL,
  to_department_id UUID NOT NULL REFERENCES public.departments(id) ON DELETE RESTRICT,
  assigned_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  assigned_officer_id UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  assignment_type TEXT NOT NULL CHECK (assignment_type IN ('auto_route', 'manual_assign', 'transfer', 'escalation_reassign')),
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'accepted', 'rejected', 'superseded', 'expired')),
  reason TEXT,
  rejection_reason TEXT,
  acceptance_deadline_at TIMESTAMPTZ,
  accepted_at TIMESTAMPTZ,
  responded_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_assignments_complaint_id ON public.assignments(complaint_id);
CREATE INDEX IF NOT EXISTS idx_assignments_to_dept ON public.assignments(to_department_id, status);

-- ============================================================================
-- 6. COMPLAINT EVENTS (Append-only accountability timeline)
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.complaint_events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  complaint_id UUID NOT NULL REFERENCES public.complaints(id) ON DELETE CASCADE,
  actor_id UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  actor_role TEXT NOT NULL CHECK (actor_role IN ('citizen', 'officer', 'admin', 'system')),
  event_type TEXT NOT NULL,
  from_status TEXT,
  to_status TEXT,
  department_id UUID REFERENCES public.departments(id) ON DELETE SET NULL,
  note TEXT,
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_complaint_events_complaint_id ON public.complaint_events(complaint_id, created_at ASC);

-- ============================================================================
-- 7. EVIDENCE (Submission photos, inspection photos, completion proof, dispute proof)
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.evidence (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  complaint_id UUID NOT NULL REFERENCES public.complaints(id) ON DELETE CASCADE,
  uploaded_by UUID NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
  evidence_type TEXT NOT NULL CHECK (evidence_type IN ('submission', 'inspection', 'completion', 'dispute')),
  file_url TEXT NOT NULL,
  storage_path TEXT,
  caption TEXT,
  mime_type TEXT,
  file_size_bytes INTEGER CHECK (file_size_bytes IS NULL OR (file_size_bytes > 0 AND file_size_bytes <= 5242880)),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_evidence_complaint_id ON public.evidence(complaint_id);

-- ============================================================================
-- 8. FEEDBACK (Citizen confirmation or dispute + Admin review)
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.feedback (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  complaint_id UUID NOT NULL REFERENCES public.complaints(id) ON DELETE CASCADE,
  citizen_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
  decision TEXT NOT NULL CHECK (decision IN ('confirmed', 'disputed')),
  rating INTEGER CHECK (rating IS NULL OR (rating BETWEEN 1 AND 5)),
  comment TEXT,
  dispute_reason TEXT,
  admin_reviewed_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  admin_resolution_note TEXT,
  reviewed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_feedback_complaint_id ON public.feedback(complaint_id);
CREATE UNIQUE INDEX IF NOT EXISTS idx_feedback_unique_confirmed_complaint
  ON public.feedback (complaint_id)
  WHERE decision = 'confirmed';

-- ============================================================================
-- HELPER FUNCTIONS & TRIGGERS
-- ============================================================================
CREATE OR REPLACE FUNCTION public.touch_updated_at()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  NEW.updated_at = now();
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_departments_updated_at ON public.departments;
CREATE TRIGGER trg_departments_updated_at
  BEFORE UPDATE ON public.departments
  FOR EACH ROW EXECUTE FUNCTION public.touch_updated_at();

DROP TRIGGER IF EXISTS trg_areas_updated_at ON public.areas;
CREATE TRIGGER trg_areas_updated_at
  BEFORE UPDATE ON public.areas
  FOR EACH ROW EXECUTE FUNCTION public.touch_updated_at();

DROP TRIGGER IF EXISTS trg_profiles_updated_at ON public.profiles;
CREATE TRIGGER trg_profiles_updated_at
  BEFORE UPDATE ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.touch_updated_at();

DROP TRIGGER IF EXISTS trg_complaints_updated_at ON public.complaints;
CREATE TRIGGER trg_complaints_updated_at
  BEFORE UPDATE ON public.complaints
  FOR EACH ROW EXECUTE FUNCTION public.touch_updated_at();

-- Automatically create a citizen profile when a new Supabase Auth user registers.
-- Role always defaults to 'citizen' on self-registration to prevent privilege escalation.
CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
BEGIN
  INSERT INTO public.profiles (id, full_name, email, phone, role)
  VALUES (
    NEW.id,
    COALESCE(NEW.raw_user_meta_data ->> 'full_name', split_part(NEW.email, '@', 1)),
    NEW.email,
    NEW.raw_user_meta_data ->> 'phone',
    'citizen'
  )
  ON CONFLICT (id) DO NOTHING;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS on_auth_user_created ON auth.users;
CREATE TRIGGER on_auth_user_created
  AFTER INSERT ON auth.users
  FOR EACH ROW EXECUTE FUNCTION public.handle_new_user();

-- Helper lookup functions for RLS
CREATE OR REPLACE FUNCTION public.current_user_role()
RETURNS TEXT
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
  SELECT role FROM public.profiles WHERE id = auth.uid();
$$;

CREATE OR REPLACE FUNCTION public.current_user_department()
RETURNS UUID
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
  SELECT department_id FROM public.profiles WHERE id = auth.uid();
$$;

CREATE OR REPLACE FUNCTION public.is_admin()
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
  SELECT COALESCE(public.current_user_role() = 'admin', FALSE);
$$;

CREATE OR REPLACE FUNCTION public.is_citizen_owner(cid UUID)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.complaints c
    WHERE c.id = cid AND c.citizen_id = auth.uid()
  );
$$;

CREATE OR REPLACE FUNCTION public.is_owning_officer_for_complaint(cid UUID)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.complaints c
    WHERE c.id = cid
      AND public.current_user_role() = 'officer'
      AND public.current_user_department() IS NOT NULL
      AND c.department_id = public.current_user_department()
  );
$$;

CREATE OR REPLACE FUNCTION public.is_officer_for_complaint(cid UUID)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.complaints c
    WHERE c.id = cid
      AND public.current_user_role() = 'officer'
      AND public.current_user_department() IS NOT NULL
      AND (
        c.department_id = public.current_user_department()
        OR EXISTS (
          SELECT 1 FROM public.assignments a
          WHERE a.complaint_id = c.id
            AND a.to_department_id = public.current_user_department()
            AND a.status = 'pending'
        )
      )
  );
$$;

CREATE OR REPLACE FUNCTION public.try_parse_uuid(val TEXT)
RETURNS UUID
LANGUAGE plpgsql
IMMUTABLE
SET search_path = pg_catalog, public, pg_temp
AS $$
BEGIN
  RETURN val::uuid;
EXCEPTION WHEN invalid_text_representation THEN
  RETURN NULL;
END;
$$;

CREATE OR REPLACE FUNCTION public.validate_coordinates(
  p_latitude DOUBLE PRECISION,
  p_longitude DOUBLE PRECISION
)
RETURNS VOID
LANGUAGE plpgsql
IMMUTABLE
SET search_path = pg_catalog, public, pg_temp
AS $$
BEGIN
  IF (p_latitude IS NULL) <> (p_longitude IS NULL) THEN
    RAISE EXCEPTION 'Latitude and longitude must both be provided together or both omitted.';
  END IF;

  IF p_latitude IS NOT NULL AND NOT (p_latitude >= -90 AND p_latitude <= 90) THEN
    RAISE EXCEPTION 'Latitude must be between -90 and 90.';
  END IF;

  IF p_longitude IS NOT NULL AND NOT (p_longitude >= -180 AND p_longitude <= 180) THEN
    RAISE EXCEPTION 'Longitude must be between -180 and 180.';
  END IF;
END;
$$;

CREATE OR REPLACE FUNCTION public.category_priority_defaults(p_category TEXT)
RETURNS TABLE(safety_risk INTEGER, severity INTEGER, resident_impact INTEGER)
LANGUAGE sql
IMMUTABLE
SET search_path = pg_catalog, public, pg_temp
AS $$
  SELECT
    CASE p_category
      WHEN 'Potholes' THEN 72
      WHEN 'Garbage' THEN 52
      WHEN 'Drainage' THEN 80
      WHEN 'Streetlights' THEN 78
      WHEN 'Water supply' THEN 68
      ELSE 60
    END AS safety_risk,
    CASE p_category
      WHEN 'Potholes' THEN 65
      WHEN 'Garbage' THEN 60
      WHEN 'Drainage' THEN 76
      WHEN 'Streetlights' THEN 58
      WHEN 'Water supply' THEN 74
      ELSE 60
    END AS severity,
    CASE p_category
      WHEN 'Potholes' THEN 70
      WHEN 'Garbage' THEN 75
      WHEN 'Drainage' THEN 82
      WHEN 'Streetlights' THEN 68
      WHEN 'Water supply' THEN 85
      ELSE 65
    END AS resident_impact;
$$;

CREATE OR REPLACE FUNCTION public.calculate_priority_score(
  p_safety_risk INTEGER,
  p_severity INTEGER,
  p_resident_impact INTEGER,
  p_created_at TIMESTAMPTZ DEFAULT now(),
  p_closed_at TIMESTAMPTZ DEFAULT NULL,
  p_now TIMESTAMPTZ DEFAULT now(),
  p_override_score NUMERIC DEFAULT NULL
)
RETURNS NUMERIC(5,2)
LANGUAGE plpgsql
STABLE
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  v_safe_risk INTEGER := LEAST(100, GREATEST(0, COALESCE(p_safety_risk, 50)));
  v_safe_severity INTEGER := LEAST(100, GREATEST(0, COALESCE(p_severity, 50)));
  v_safe_impact INTEGER := LEAST(100, GREATEST(0, COALESCE(p_resident_impact, 50)));
  v_end_ts TIMESTAMPTZ;
  v_start_ts TIMESTAMPTZ;
  v_hours_unresolved DOUBLE PRECISION;
  v_time_unresolved INTEGER;
  v_w_risk NUMERIC(6,2);
  v_w_severity NUMERIC(6,2);
  v_w_impact NUMERIC(6,2);
  v_w_age NUMERIC(6,2);
BEGIN
  IF p_override_score IS NOT NULL THEN
    RETURN LEAST(100, GREATEST(0, ROUND(p_override_score)))::NUMERIC(5,2);
  END IF;

  v_end_ts := COALESCE(p_closed_at, p_now, now());
  v_start_ts := COALESCE(p_created_at, v_end_ts);
  v_hours_unresolved := GREATEST(0::double precision, EXTRACT(EPOCH FROM (v_end_ts - v_start_ts)) / 3600.0);
  v_time_unresolved := LEAST(100, GREATEST(0, ROUND((v_hours_unresolved / 72.0) * 100.0)::integer));

  v_w_risk := ROUND((0.4 * v_safe_risk)::numeric, 1);
  v_w_severity := ROUND((0.3 * v_safe_severity)::numeric, 1);
  v_w_impact := ROUND((0.2 * v_safe_impact)::numeric, 1);
  v_w_age := ROUND((0.1 * v_time_unresolved)::numeric, 1);

  RETURN ROUND((v_w_risk + v_w_severity + v_w_impact + v_w_age)::numeric, 1)::NUMERIC(5,2);
END;
$$;

CREATE OR REPLACE FUNCTION public.resolve_complaint_routing(
  p_category TEXT,
  p_area_id UUID DEFAULT NULL
)
RETURNS TABLE(
  department_id UUID,
  status TEXT,
  needs_admin_routing BOOLEAN,
  route_reason TEXT,
  acceptance_deadline_at TIMESTAMPTZ,
  resolution_deadline_at TIMESTAMPTZ
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  v_area public.areas;
  v_dept public.departments;
  v_override_val TEXT;
  v_fallback_code TEXT;
  v_reason TEXT;
  v_now TIMESTAMPTZ := now();
BEGIN
  IF p_area_id IS NOT NULL THEN
    SELECT * INTO v_area
    FROM public.areas a
    WHERE a.id = p_area_id
      AND a.is_active = TRUE;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'Selected service area does not exist or is inactive.';
    END IF;

    v_override_val := NULLIF(trim(COALESCE(v_area.routing_overrides ->> p_category, '')), '');
    IF v_override_val IS NOT NULL THEN
      SELECT * INTO v_dept
      FROM public.departments d
      WHERE d.is_active = TRUE
        AND (d.id::text = v_override_val OR d.code = v_override_val)
      ORDER BY d.created_at ASC, d.code ASC
      LIMIT 1;

      IF FOUND THEN
        v_reason := format('Routed via %s ward rule to %s.', v_area.name, v_dept.name);
      END IF;
    END IF;
  END IF;

  IF v_dept.id IS NULL THEN
    SELECT * INTO v_dept
    FROM public.departments d
    WHERE d.is_active = TRUE
      AND p_category = ANY(d.default_categories)
    ORDER BY d.created_at ASC, d.code ASC
    LIMIT 1;

    IF FOUND THEN
      v_reason := format('Auto-routed "%s" to %s.', p_category, v_dept.name);
    END IF;
  END IF;

  IF v_dept.id IS NULL THEN
    v_fallback_code := CASE p_category
      WHEN 'Potholes' THEN 'ROAD'
      WHEN 'Garbage' THEN 'SANI'
      WHEN 'Drainage' THEN 'DRAI'
      WHEN 'Streetlights' THEN 'ELEC'
      WHEN 'Water supply' THEN 'WATR'
      WHEN 'Water leakage' THEN 'WATR'
      ELSE NULL
    END;

    IF v_fallback_code IS NOT NULL THEN
      SELECT * INTO v_dept
      FROM public.departments d
      WHERE d.is_active = TRUE
        AND d.code = v_fallback_code
      LIMIT 1;

      IF FOUND THEN
        v_reason := format('Auto-routed "%s" to %s.', p_category, v_dept.name);
      END IF;
    END IF;
  END IF;

  IF v_dept.id IS NOT NULL THEN
    RETURN QUERY SELECT
      v_dept.id,
      'assigned'::TEXT,
      FALSE,
      v_reason,
      v_now + make_interval(hours => v_dept.acceptance_sla_hours),
      v_now + make_interval(hours => v_dept.resolution_sla_hours);
  ELSE
    RETURN QUERY SELECT
      NULL::UUID,
      'submitted'::TEXT,
      TRUE,
      format('No active department mapping found for "%s". Queued for Administrator routing.', COALESCE(p_category, '<unknown>')),
      NULL::TIMESTAMPTZ,
      NULL::TIMESTAMPTZ;
  END IF;
END;
$$;

-- Prevent non-admin users from altering their identity, role, or department_id
CREATE OR REPLACE FUNCTION public.guard_profile_privilege_columns()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  v_role TEXT := public.current_user_role();
BEGIN
  IF auth.uid() IS NOT NULL THEN
    IF v_role IS NULL OR v_role NOT IN ('citizen', 'officer', 'admin') THEN
      RAISE EXCEPTION 'Authenticated user does not have a valid profile role.';
    END IF;
    IF NOT public.is_admin() THEN
      IF NEW.id IS DISTINCT FROM OLD.id
         OR NEW.role IS DISTINCT FROM OLD.role
         OR NEW.department_id IS DISTINCT FROM OLD.department_id THEN
        RAISE EXCEPTION 'Only administrators may change role or department assignment.';
      END IF;
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_guard_profile_privileges ON public.profiles;
CREATE TRIGGER trg_guard_profile_privileges
  BEFORE UPDATE ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.guard_profile_privilege_columns();

-- Append-only protection on complaint_events
CREATE OR REPLACE FUNCTION public.prevent_complaint_event_mutation()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = pg_catalog, public, pg_temp
AS $$
BEGIN
  RAISE EXCEPTION 'complaint_events is append-only and cannot be updated or deleted.';
END;
$$;

DROP TRIGGER IF EXISTS trg_complaint_events_immutable ON public.complaint_events;
CREATE TRIGGER trg_complaint_events_immutable
  BEFORE UPDATE OR DELETE ON public.complaint_events
  FOR EACH ROW EXECUTE FUNCTION public.prevent_complaint_event_mutation();

REVOKE UPDATE, DELETE, TRUNCATE ON public.complaint_events FROM PUBLIC, anon, authenticated;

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

DROP TRIGGER IF EXISTS trg_guard_complaint_event_insert ON public.complaint_events;
CREATE TRIGGER trg_guard_complaint_event_insert
  BEFORE INSERT ON public.complaint_events
  FOR EACH ROW EXECUTE FUNCTION public.guard_complaint_event_insert();

-- Guard initial complaint columns on insert for non-admin callers
CREATE OR REPLACE FUNCTION public.guard_complaint_insert_fields()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  v_defaults RECORD;
  v_route RECORD;
  v_now TIMESTAMPTZ := now();
  v_role TEXT := public.current_user_role();
  v_safety_risk INTEGER;
  v_severity INTEGER;
  v_resident_impact INTEGER;
BEGIN
  PERFORM public.validate_coordinates(NEW.latitude, NEW.longitude);

  SELECT * INTO v_defaults FROM public.category_priority_defaults(NEW.category);

  IF auth.uid() IS NOT NULL AND NOT public.is_admin() THEN
    IF NULLIF(current_setting('app.submitting_complaint_tx', true), '') IS DISTINCT FROM '1' THEN
      RAISE EXCEPTION 'Direct complaint insertion is not permitted; use submit_complaint_tx().';
    END IF;
    IF v_role IS NULL OR v_role IS DISTINCT FROM 'citizen' OR NEW.citizen_id IS DISTINCT FROM auth.uid() THEN
      RAISE EXCEPTION 'Only citizens may submit complaints for their own account.';
    END IF;
    IF NEW.status IS NULL OR NEW.status NOT IN ('submitted', 'assigned') THEN
      RAISE EXCEPTION 'Initial complaint status must be submitted or assigned.';
    END IF;
    IF NEW.assigned_officer_id IS NOT NULL
       OR NEW.priority_override_score IS NOT NULL
       OR NEW.priority_override_reason IS NOT NULL
       OR NEW.priority_overridden_by IS NOT NULL
       OR COALESCE(NEW.progress_percent, 0) <> 0
       OR NEW.accepted_at IS NOT NULL
       OR NEW.resolved_at IS NOT NULL
       OR NEW.closed_at IS NOT NULL THEN
      RAISE EXCEPTION 'Protected administrative or workflow fields cannot be set during submission.';
    END IF;

    SELECT * INTO v_route FROM public.resolve_complaint_routing(NEW.category, NEW.area_id);

    NEW.department_id := v_route.department_id;
    NEW.status := v_route.status;
    NEW.needs_admin_routing := v_route.needs_admin_routing;
    NEW.acceptance_deadline_at := v_route.acceptance_deadline_at;
    NEW.resolution_deadline_at := v_route.resolution_deadline_at;

    NEW.safety_risk := v_defaults.safety_risk;
    NEW.severity := v_defaults.severity;
    NEW.resident_impact := v_defaults.resident_impact;
    NEW.created_at := v_now;
    NEW.updated_at := v_now;
    NEW.priority_score := public.calculate_priority_score(
      NEW.safety_risk,
      NEW.severity,
      NEW.resident_impact,
      NEW.created_at,
      NULL,
      NEW.created_at,
      NULL
    );
  ELSE
    IF NEW.area_id IS NOT NULL AND NOT EXISTS (
      SELECT 1 FROM public.areas a WHERE a.id = NEW.area_id AND a.is_active = TRUE
    ) THEN
      RAISE EXCEPTION 'Selected service area does not exist or is inactive.';
    END IF;

    v_safety_risk := COALESCE(NEW.safety_risk, v_defaults.safety_risk);
    v_severity := COALESCE(NEW.severity, v_defaults.severity);
    v_resident_impact := COALESCE(NEW.resident_impact, v_defaults.resident_impact);

    IF v_safety_risk NOT BETWEEN 0 AND 100
       OR v_severity NOT BETWEEN 0 AND 100
       OR v_resident_impact NOT BETWEEN 0 AND 100 THEN
      RAISE EXCEPTION 'Priority factors (safety_risk, severity, resident_impact) must be between 0 and 100.';
    END IF;

    NEW.safety_risk := v_safety_risk;
    NEW.severity := v_severity;
    NEW.resident_impact := v_resident_impact;
    NEW.priority_score := public.calculate_priority_score(
      NEW.safety_risk,
      NEW.severity,
      NEW.resident_impact,
      COALESCE(NEW.created_at, v_now),
      NEW.closed_at,
      v_now,
      NEW.priority_override_score
    );
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_guard_complaint_insert ON public.complaints;
CREATE TRIGGER trg_guard_complaint_insert
  BEFORE INSERT ON public.complaints
  FOR EACH ROW EXECUTE FUNCTION public.guard_complaint_insert_fields();

-- Backend enforcement of complaint lifecycle transitions, role authorization, and protected columns
CREATE OR REPLACE FUNCTION public.validate_complaint_transition()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  has_uid BOOLEAN := auth.uid() IS NOT NULL;
  actor_role TEXT := public.current_user_role();
  actor_dept UUID := public.current_user_department();
  has_completion BOOLEAN := FALSE;
  has_pending_transfer BOOLEAN := FALSE;
  v_transfer_ctx_id UUID;
BEGIN
  IF has_uid AND (actor_role IS NULL OR actor_role NOT IN ('citizen', 'officer', 'admin')) THEN
    RAISE EXCEPTION 'Authenticated user does not have a valid profile role.';
  END IF;

  IF has_uid AND actor_role = 'citizen' THEN
    IF OLD.citizen_id IS DISTINCT FROM auth.uid() THEN
      RAISE EXCEPTION 'Citizens can only update their own complaints.';
    END IF;

    IF NEW.tracking_code IS DISTINCT FROM OLD.tracking_code
       OR NEW.citizen_id IS DISTINCT FROM OLD.citizen_id
       OR NEW.title IS DISTINCT FROM OLD.title
       OR NEW.description IS DISTINCT FROM OLD.description
       OR NEW.category IS DISTINCT FROM OLD.category
       OR NEW.department_id IS DISTINCT FROM OLD.department_id
       OR NEW.assigned_officer_id IS DISTINCT FROM OLD.assigned_officer_id
       OR NEW.area_id IS DISTINCT FROM OLD.area_id
       OR NEW.location_text IS DISTINCT FROM OLD.location_text
       OR NEW.latitude IS DISTINCT FROM OLD.latitude
       OR NEW.longitude IS DISTINCT FROM OLD.longitude
       OR NEW.safety_risk IS DISTINCT FROM OLD.safety_risk
       OR NEW.severity IS DISTINCT FROM OLD.severity
       OR NEW.resident_impact IS DISTINCT FROM OLD.resident_impact
       OR NEW.priority_score IS DISTINCT FROM OLD.priority_score
       OR NEW.priority_override_score IS DISTINCT FROM OLD.priority_override_score
       OR NEW.priority_override_reason IS DISTINCT FROM OLD.priority_override_reason
       OR NEW.priority_overridden_by IS DISTINCT FROM OLD.priority_overridden_by
       OR NEW.needs_admin_routing IS DISTINCT FROM OLD.needs_admin_routing
       OR NEW.progress_percent IS DISTINCT FROM OLD.progress_percent
       OR NEW.acceptance_deadline_at IS DISTINCT FROM OLD.acceptance_deadline_at
       OR NEW.resolution_deadline_at IS DISTINCT FROM OLD.resolution_deadline_at
       OR NEW.accepted_at IS DISTINCT FROM OLD.accepted_at
       OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
      RAISE EXCEPTION 'Citizens cannot modify protected routing, ownership, progress, or priority fields.';
    END IF;

    IF NEW.status IS NULL OR OLD.status IS DISTINCT FROM 'awaiting_verification' OR NEW.status NOT IN ('closed', 'disputed') THEN
      RAISE EXCEPTION 'Citizens may only confirm or dispute complaints awaiting verification.';
    END IF;

    IF NEW.status = 'closed' THEN
      IF NEW.resolved_at IS DISTINCT FROM OLD.resolved_at THEN
        RAISE EXCEPTION 'Citizens cannot alter resolved_at when confirming closure.';
      END IF;
      IF NEW.closed_at IS DISTINCT FROM OLD.closed_at
         AND NULLIF(current_setting('app.confirming_resolution_id', true), '') IS DISTINCT FROM NEW.id::text THEN
        RAISE EXCEPTION 'Citizens cannot supply an arbitrary closure timestamp.';
      END IF;
      IF NULLIF(current_setting('app.confirming_resolution_id', true), '') IS DISTINCT FROM NEW.id::text THEN
        RAISE EXCEPTION 'Citizens must confirm resolution through confirm_resolution_tx().';
      END IF;
    END IF;
    IF NEW.status = 'disputed' THEN
      IF NEW.closed_at IS DISTINCT FROM OLD.closed_at OR NEW.resolved_at IS NOT NULL THEN
        RAISE EXCEPTION 'Invalid timestamp update while disputing resolution.';
      END IF;
      IF NULLIF(current_setting('app.disputing_resolution_id', true), '') IS DISTINCT FROM NEW.id::text THEN
        RAISE EXCEPTION 'Citizens must dispute resolution through dispute_resolution_tx().';
      END IF;
    END IF;
  ELSIF has_uid AND actor_role = 'officer' THEN
    IF NEW.department_id IS DISTINCT FROM OLD.department_id THEN
      v_transfer_ctx_id := public.try_parse_uuid(NULLIF(current_setting('app.accepting_transfer_id', true), ''));

      SELECT EXISTS (
        SELECT 1 FROM public.assignments a
        WHERE a.id = v_transfer_ctx_id
          AND a.complaint_id = NEW.id
          AND a.to_department_id = actor_dept
          AND a.from_department_id IS NOT DISTINCT FROM OLD.department_id
          AND a.assignment_type = 'transfer'
          AND a.status = 'pending'
      ) INTO has_pending_transfer;

      IF NOT (
        actor_dept IS NOT NULL
        AND v_transfer_ctx_id IS NOT NULL
        AND NEW.department_id = actor_dept
        AND has_pending_transfer
        AND OLD.status IN ('assigned', 'accepted', 'in_progress')
        AND NEW.status = 'accepted'
      ) THEN
        RAISE EXCEPTION 'Officers can only transfer department ownership via accept_transfer_tx() with an active pending transfer.';
      END IF;
    ELSE
      IF actor_dept IS NULL OR OLD.department_id IS DISTINCT FROM actor_dept THEN
        RAISE EXCEPTION 'Officers may only modify complaints assigned to their department.';
      END IF;

      IF NEW.status IS DISTINCT FROM OLD.status THEN
        IF NEW.status IS NULL OR NOT (
          (
            OLD.status = 'assigned'
            AND NEW.status = 'accepted'
            AND NULLIF(current_setting('app.accepting_assignment_id', true), '') = NEW.id::text
          )
          OR (
            OLD.status = 'assigned'
            AND NEW.status = 'escalated'
            AND NULLIF(current_setting('app.rejecting_assignment_id', true), '') = NEW.id::text
          )
          OR (
            OLD.status IN ('accepted', 'escalated')
            AND NEW.status = 'in_progress'
            AND OLD.needs_admin_routing IS NOT TRUE
            AND OLD.accepted_at IS NOT NULL
            AND EXISTS (
              SELECT 1
              FROM public.assignments a
              WHERE a.complaint_id = NEW.id
                AND a.to_department_id = OLD.department_id
                AND a.status = 'accepted'
            )
            AND NULLIF(current_setting('app.starting_work_id', true), '') = NEW.id::text
          )
          OR (
            OLD.status = 'in_progress'
            AND NEW.status = 'awaiting_verification'
            AND NULLIF(current_setting('app.completing_complaint_id', true), '') = NEW.id::text
          )
        ) THEN
          RAISE EXCEPTION 'Officers cannot directly perform transition from "%" to "%" outside authorized transactional RPCs.', OLD.status, COALESCE(NEW.status, '<null>');
        END IF;
      ELSIF OLD.status NOT IN ('accepted', 'in_progress')
            OR NULLIF(current_setting('app.updating_progress_id', true), '') IS DISTINCT FROM NEW.id::text THEN
        RAISE EXCEPTION 'Direct complaint updates by officers are not permitted; use update_progress_tx() or another authorized workflow RPC.';
      END IF;
    END IF;

    IF NEW.tracking_code IS DISTINCT FROM OLD.tracking_code
       OR NEW.citizen_id IS DISTINCT FROM OLD.citizen_id
       OR NEW.title IS DISTINCT FROM OLD.title
       OR NEW.description IS DISTINCT FROM OLD.description
       OR NEW.category IS DISTINCT FROM OLD.category
       OR NEW.area_id IS DISTINCT FROM OLD.area_id
       OR NEW.location_text IS DISTINCT FROM OLD.location_text
       OR NEW.latitude IS DISTINCT FROM OLD.latitude
       OR NEW.longitude IS DISTINCT FROM OLD.longitude
       OR NEW.safety_risk IS DISTINCT FROM OLD.safety_risk
       OR NEW.severity IS DISTINCT FROM OLD.severity
       OR NEW.resident_impact IS DISTINCT FROM OLD.resident_impact
       OR NEW.priority_score IS DISTINCT FROM OLD.priority_score
       OR NEW.priority_override_score IS DISTINCT FROM OLD.priority_override_score
       OR NEW.priority_override_reason IS DISTINCT FROM OLD.priority_override_reason
       OR NEW.priority_overridden_by IS DISTINCT FROM OLD.priority_overridden_by
       OR NEW.acceptance_deadline_at IS DISTINCT FROM OLD.acceptance_deadline_at
       OR NEW.resolution_deadline_at IS DISTINCT FROM OLD.resolution_deadline_at
       OR NEW.closed_at IS DISTINCT FROM OLD.closed_at
       OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
      RAISE EXCEPTION 'Officers cannot modify citizen details or administrative priority/SLA fields.';
    END IF;

    IF NEW.assigned_officer_id IS DISTINCT FROM OLD.assigned_officer_id THEN
      IF NOT (
        (
          NEW.status = 'accepted'
          AND NEW.assigned_officer_id = auth.uid()
          AND (OLD.status = 'assigned' OR NEW.department_id IS DISTINCT FROM OLD.department_id)
        )
        OR (
          OLD.status IN ('accepted', 'escalated')
          AND NEW.status = 'in_progress'
          AND OLD.assigned_officer_id IS NULL
          AND NEW.assigned_officer_id = auth.uid()
        )
        OR (
          OLD.status = 'assigned'
          AND NEW.status = 'escalated'
          AND NEW.assigned_officer_id IS NULL
        )
      ) THEN
        RAISE EXCEPTION 'Officers cannot assign complaints to arbitrary officers or alter officer ownership outside workflow transitions.';
      END IF;
    END IF;

    IF NEW.accepted_at IS DISTINCT FROM OLD.accepted_at THEN
      IF NOT (
        NEW.status = 'accepted'
        AND NEW.accepted_at IS NOT NULL
        AND (OLD.status = 'assigned' OR NEW.department_id IS DISTINCT FROM OLD.department_id)
      ) THEN
        RAISE EXCEPTION 'Officers can only set accepted_at when accepting an assignment or transfer.';
      END IF;
    END IF;

    IF NEW.resolved_at IS DISTINCT FROM OLD.resolved_at THEN
      IF NOT (
        OLD.status = 'in_progress'
        AND NEW.status = 'awaiting_verification'
        AND NEW.resolved_at IS NOT NULL
      ) THEN
        RAISE EXCEPTION 'Officers can only set resolved_at when submitting completion evidence.';
      END IF;
    END IF;

    IF NEW.progress_percent IS DISTINCT FROM OLD.progress_percent THEN
      IF NEW.progress_percent IS NULL OR NEW.progress_percent NOT BETWEEN 0 AND 100 THEN
        RAISE EXCEPTION 'Progress percent must be between 0 and 100.';
      END IF;

      IF NOT (
        OLD.status IN ('accepted', 'in_progress', 'escalated')
        AND NEW.status IN ('accepted', 'in_progress', 'awaiting_verification')
      ) THEN
        RAISE EXCEPTION 'Officers cannot modify progress_percent in "%" status.', OLD.status;
      END IF;

      IF NEW.progress_percent = 100 THEN
        IF NOT (
          OLD.status = 'in_progress'
          AND NEW.status = 'awaiting_verification'
          AND NULLIF(current_setting('app.completing_complaint_id', true), '') = NEW.id::text
        ) THEN
          RAISE EXCEPTION 'Only the completion-evidence workflow may set progress_percent to 100.';
        END IF;
      ELSIF NULLIF(current_setting('app.updating_progress_id', true), '') IS DISTINCT FROM NEW.id::text
            AND NULLIF(current_setting('app.starting_work_id', true), '') IS DISTINCT FROM NEW.id::text THEN
        RAISE EXCEPTION 'Officers must update complaint progress via update_progress_tx() or start_work_tx().';
      ELSIF NEW.progress_percent < COALESCE(OLD.progress_percent, 0) THEN
        RAISE EXCEPTION 'Progress percent cannot decrease from % to %.', COALESCE(OLD.progress_percent, 0), NEW.progress_percent;
      END IF;
    END IF;

    IF NEW.needs_admin_routing IS DISTINCT FROM OLD.needs_admin_routing THEN
      IF NOT (OLD.status = 'assigned' AND NEW.status = 'escalated' AND NEW.needs_admin_routing = TRUE) THEN
        RAISE EXCEPTION 'Only administrators may alter administrative routing flags.';
      END IF;
    END IF;

    IF NEW.status = 'closed' THEN
      RAISE EXCEPTION 'Officers cannot directly close complaints. Submit completion evidence for verification.';
    END IF;

    IF NEW.status = 'disputed' OR OLD.status IN ('submitted', 'awaiting_verification', 'closed', 'disputed') THEN
      RAISE EXCEPTION 'Officers cannot modify complaints in % status or mark them disputed.', OLD.status;
    END IF;
  END IF;

  IF NEW.latitude IS DISTINCT FROM OLD.latitude OR NEW.longitude IS DISTINCT FROM OLD.longitude THEN
    PERFORM public.validate_coordinates(NEW.latitude, NEW.longitude);
  END IF;

  IF NEW.status IS NOT DISTINCT FROM OLD.status THEN
    NEW.priority_score := public.calculate_priority_score(
      NEW.safety_risk,
      NEW.severity,
      NEW.resident_impact,
      OLD.created_at,
      NEW.closed_at,
      now(),
      NEW.priority_override_score
    );
    RETURN NEW;
  END IF;

  -- Allowed state transitions
  IF NOT (
    (OLD.status = 'submitted' AND NEW.status IN ('assigned', 'escalated')) OR
    (OLD.status = 'assigned' AND NEW.status IN ('accepted', 'assigned', 'escalated')) OR
    (OLD.status = 'accepted' AND NEW.status IN ('in_progress', 'assigned', 'escalated')) OR
    (OLD.status = 'in_progress' AND NEW.status IN ('awaiting_verification', 'assigned', 'escalated')) OR
    (OLD.status = 'in_progress' AND NEW.status = 'accepted' AND NEW.department_id IS DISTINCT FROM OLD.department_id) OR
    (OLD.status = 'awaiting_verification' AND NEW.status IN ('closed', 'disputed', 'escalated')) OR
    (OLD.status = 'disputed' AND NEW.status IN ('assigned', 'in_progress', 'escalated', 'closed')) OR
    (OLD.status = 'escalated' AND NEW.status IN ('assigned', 'in_progress', 'closed'))
  ) THEN
    RAISE EXCEPTION 'Invalid complaint status transition from % to %.', OLD.status, NEW.status;
  END IF;

  -- Require completion evidence before entering awaiting_verification
  IF NEW.status = 'awaiting_verification' THEN
    SELECT EXISTS (
      SELECT 1 FROM public.evidence e
      WHERE e.complaint_id = NEW.id AND e.evidence_type = 'completion'
    ) INTO has_completion;

    IF NOT has_completion THEN
      RAISE EXCEPTION 'Completion evidence is required before moving to awaiting_verification.';
    END IF;
  END IF;

  NEW.priority_score := public.calculate_priority_score(
    NEW.safety_risk,
    NEW.severity,
    NEW.resident_impact,
    OLD.created_at,
    NEW.closed_at,
    now(),
    NEW.priority_override_score
  );

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_validate_complaint_transition ON public.complaints;
CREATE TRIGGER trg_validate_complaint_transition
  BEFORE UPDATE ON public.complaints
  FOR EACH ROW EXECUTE FUNCTION public.validate_complaint_transition();

CREATE OR REPLACE FUNCTION public.guard_assignment_insert()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  v_role TEXT := public.current_user_role();
  v_dept UUID := public.current_user_department();
BEGIN
  IF auth.uid() IS NOT NULL AND NOT public.is_admin() THEN
    IF v_role IS NULL OR v_role NOT IN ('citizen', 'officer') THEN
      RAISE EXCEPTION 'Authenticated user does not have a valid role to create assignments.';
    END IF;

    IF NEW.assignment_type = 'auto_route' THEN
      IF v_role IS DISTINCT FROM 'citizen'
         OR NULLIF(current_setting('app.submitting_complaint_tx', true), '') IS DISTINCT FROM '1' THEN
        RAISE EXCEPTION 'Auto-route assignments can only be created via submit_complaint_tx().';
      END IF;
    ELSIF NEW.assignment_type = 'transfer' THEN
      IF v_role IS DISTINCT FROM 'officer'
         OR v_dept IS NULL
         OR NEW.from_department_id IS DISTINCT FROM v_dept
         OR NULLIF(current_setting('app.requesting_transfer_id', true), '') IS DISTINCT FROM NEW.complaint_id::text THEN
        RAISE EXCEPTION 'Transfer requests can only be created via request_transfer_tx().';
      END IF;
    ELSE
      RAISE EXCEPTION 'Direct assignment creation is restricted to administrators and authorized RPCs.';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_guard_assignment_insert ON public.assignments;
CREATE TRIGGER trg_guard_assignment_insert
  BEFORE INSERT ON public.assignments
  FOR EACH ROW EXECUTE FUNCTION public.guard_assignment_insert();

-- Guard assignments against unauthorized field tampering on update
CREATE OR REPLACE FUNCTION public.guard_assignment_update()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  v_role TEXT := public.current_user_role();
  v_dept UUID := public.current_user_department();
  v_transfer_ctx_id UUID;
  v_valid_transfer_supersede BOOLEAN := FALSE;
BEGIN
  IF auth.uid() IS NOT NULL AND NOT public.is_admin() THEN
    IF v_role IS NULL OR v_role IS DISTINCT FROM 'officer' THEN
      RAISE EXCEPTION 'Only department officers or administrators may update assignments.';
    END IF;

    v_transfer_ctx_id := public.try_parse_uuid(NULLIF(current_setting('app.accepting_transfer_id', true), ''));

    IF v_transfer_ctx_id IS NOT NULL
       AND OLD.status IN ('pending', 'accepted')
       AND NEW.status = 'superseded'
       AND OLD.id IS DISTINCT FROM v_transfer_ctx_id THEN
      IF NEW.id IS DISTINCT FROM OLD.id
         OR NEW.complaint_id IS DISTINCT FROM OLD.complaint_id
         OR NEW.from_department_id IS DISTINCT FROM OLD.from_department_id
         OR NEW.to_department_id IS DISTINCT FROM OLD.to_department_id
         OR NEW.assigned_by IS DISTINCT FROM OLD.assigned_by
         OR NEW.assigned_officer_id IS DISTINCT FROM OLD.assigned_officer_id
         OR NEW.assignment_type IS DISTINCT FROM OLD.assignment_type
         OR NEW.reason IS DISTINCT FROM OLD.reason
         OR NEW.rejection_reason IS DISTINCT FROM OLD.rejection_reason
         OR NEW.acceptance_deadline_at IS DISTINCT FROM OLD.acceptance_deadline_at
         OR NEW.accepted_at IS DISTINCT FROM OLD.accepted_at
         OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
        RAISE EXCEPTION 'Cannot alter assignment metadata while superseding prior acceptance.';
      END IF;

      SELECT EXISTS (
        SELECT 1
        FROM public.assignments a
        JOIN public.complaints c ON c.id = a.complaint_id
        WHERE a.id = v_transfer_ctx_id
          AND a.complaint_id = OLD.complaint_id
          AND a.assignment_type = 'transfer'
          AND a.status = 'pending'
          AND v_dept IS NOT NULL
          AND a.to_department_id = v_dept
          AND c.department_id = a.to_department_id
      ) INTO v_valid_transfer_supersede;

      IF NOT v_valid_transfer_supersede THEN
        RAISE EXCEPTION 'Superseding an accepted assignment is only permitted during a valid transfer acceptance.';
      END IF;

      RETURN NEW;
    END IF;

    IF OLD.status IS DISTINCT FROM 'pending' THEN
      RAISE EXCEPTION 'Only pending assignments may be accepted or rejected.';
    END IF;
    IF v_dept IS NULL OR v_dept IS DISTINCT FROM OLD.to_department_id THEN
      RAISE EXCEPTION 'Only officers in the receiving department may respond to this assignment.';
    END IF;
    IF NEW.id IS DISTINCT FROM OLD.id
       OR NEW.complaint_id IS DISTINCT FROM OLD.complaint_id
       OR NEW.from_department_id IS DISTINCT FROM OLD.from_department_id
       OR NEW.to_department_id IS DISTINCT FROM OLD.to_department_id
       OR NEW.assigned_by IS DISTINCT FROM OLD.assigned_by
       OR NEW.assignment_type IS DISTINCT FROM OLD.assignment_type
       OR NEW.reason IS DISTINCT FROM OLD.reason
       OR NEW.acceptance_deadline_at IS DISTINCT FROM OLD.acceptance_deadline_at
       OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
      RAISE EXCEPTION 'Officers cannot alter immutable assignment metadata.';
    END IF;
    IF NEW.status IS NULL OR NEW.status NOT IN ('accepted', 'rejected') THEN
      RAISE EXCEPTION 'Officers may only set assignment status to accepted or rejected.';
    END IF;
    IF NEW.status = 'accepted' THEN
      IF (
        OLD.assignment_type = 'transfer'
        AND v_transfer_ctx_id IS DISTINCT FROM OLD.id
      ) OR (
        OLD.assignment_type IS DISTINCT FROM 'transfer'
        AND NULLIF(current_setting('app.accepting_assignment_id', true), '') IS DISTINCT FROM OLD.complaint_id::text
      ) THEN
        RAISE EXCEPTION 'Assignments can only be accepted through accept_assignment_tx() or accept_transfer_tx().';
      END IF;
      IF NEW.assigned_officer_id IS DISTINCT FROM auth.uid() OR NEW.accepted_at IS NULL THEN
        RAISE EXCEPTION 'Accepted assignments must record the accepting officer and timestamp.';
      END IF;
    END IF;
    IF NEW.status = 'rejected' THEN
      IF (
        OLD.assignment_type = 'transfer'
        AND public.try_parse_uuid(NULLIF(current_setting('app.rejecting_transfer_id', true), '')) IS DISTINCT FROM OLD.id
      ) OR (
        OLD.assignment_type IS DISTINCT FROM 'transfer'
        AND NULLIF(current_setting('app.rejecting_assignment_id', true), '') IS DISTINCT FROM OLD.complaint_id::text
      ) THEN
        RAISE EXCEPTION 'Assignments can only be rejected through reject_assignment_tx() or reject_transfer_tx().';
      END IF;
      IF NEW.assigned_officer_id IS NOT NULL OR char_length(trim(COALESCE(NEW.rejection_reason, ''))) < 5 THEN
        RAISE EXCEPTION 'Rejected assignments cannot assign an officer and require a rejection reason.';
      END IF;
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_guard_assignment_update ON public.assignments;
CREATE TRIGGER trg_guard_assignment_update
  BEFORE UPDATE ON public.assignments
  FOR EACH ROW EXECUTE FUNCTION public.guard_assignment_update();

CREATE OR REPLACE FUNCTION public.guard_feedback_insert()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  v_role TEXT := public.current_user_role();
  v_status TEXT;
BEGIN
  IF auth.uid() IS NOT NULL AND NOT public.is_admin() THEN
    IF v_role IS NULL OR v_role IS DISTINCT FROM 'citizen' THEN
      RAISE EXCEPTION 'Only citizens or administrators can submit feedback.';
    END IF;

    SELECT c.status INTO v_status
    FROM public.complaints c
    WHERE c.id = NEW.complaint_id;

    IF NEW.decision IS NULL OR NEW.decision NOT IN ('confirmed', 'disputed') THEN
      RAISE EXCEPTION 'Unsupported feedback decision: %.', COALESCE(NEW.decision, '<null>');
    END IF;

    IF NEW.decision = 'confirmed' THEN
      IF v_status IS NULL OR v_status NOT IN ('awaiting_verification', 'closed')
         OR NULLIF(current_setting('app.confirming_resolution_id', true), '') IS DISTINCT FROM NEW.complaint_id::text THEN
        RAISE EXCEPTION 'Confirmation feedback is only permitted through confirm_resolution_tx().';
      END IF;
    END IF;
    IF NEW.decision = 'disputed' THEN
      IF v_status IS NULL OR v_status NOT IN ('awaiting_verification', 'disputed')
         OR NULLIF(current_setting('app.disputing_resolution_id', true), '') IS DISTINCT FROM NEW.complaint_id::text THEN
        RAISE EXCEPTION 'Dispute feedback is only permitted through dispute_resolution_tx().';
      END IF;
    END IF;
  END IF;

  IF NEW.decision = 'confirmed' THEN
    IF EXISTS (
      SELECT 1
      FROM public.feedback f
      WHERE f.complaint_id = NEW.complaint_id
        AND f.decision = 'confirmed'
    ) THEN
      RAISE EXCEPTION 'Resolution confirmation feedback has already been recorded for this complaint.';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_guard_feedback_insert ON public.feedback;
CREATE TRIGGER trg_guard_feedback_insert
  BEFORE INSERT ON public.feedback
  FOR EACH ROW EXECUTE FUNCTION public.guard_feedback_insert();

-- ============================================================================
-- ROW LEVEL SECURITY (RLS)
-- ============================================================================
ALTER TABLE public.departments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.areas ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.complaints ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.assignments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.complaint_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.evidence ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.feedback ENABLE ROW LEVEL SECURITY;

-- Departments & Areas: readable by authenticated users (and public landing lookup if desired); writable only by admin
DROP POLICY IF EXISTS "departments_select_all" ON public.departments;
CREATE POLICY "departments_select_all" ON public.departments
  FOR SELECT TO authenticated USING (TRUE);

DROP POLICY IF EXISTS "departments_admin_write" ON public.departments;
CREATE POLICY "departments_admin_write" ON public.departments
  FOR ALL USING (public.is_admin()) WITH CHECK (public.is_admin());

DROP POLICY IF EXISTS "areas_select_all" ON public.areas;
CREATE POLICY "areas_select_all" ON public.areas
  FOR SELECT TO authenticated USING (TRUE);

DROP POLICY IF EXISTS "areas_admin_write" ON public.areas;
CREATE POLICY "areas_admin_write" ON public.areas
  FOR ALL USING (public.is_admin()) WITH CHECK (public.is_admin());

-- Profiles: users read/update own profile; admins read/update all
DROP POLICY IF EXISTS "profiles_select_own_or_admin" ON public.profiles;
CREATE POLICY "profiles_select_own_or_admin" ON public.profiles
  FOR SELECT USING (id = auth.uid() OR public.is_admin());

DROP POLICY IF EXISTS "profiles_update_own_or_admin" ON public.profiles;
CREATE POLICY "profiles_update_own_or_admin" ON public.profiles
  FOR UPDATE USING (id = auth.uid() OR public.is_admin())
  WITH CHECK (id = auth.uid() OR public.is_admin());

-- Complaints:
-- Citizens: only own complaints
-- Officers: only complaints assigned to their department (or incoming pending transfer)
-- Admins: full access
DROP POLICY IF EXISTS "complaints_select_scoped" ON public.complaints;
CREATE POLICY "complaints_select_scoped" ON public.complaints
  FOR SELECT USING (
    (public.current_user_role() = 'citizen' AND citizen_id = auth.uid())
    OR public.is_officer_for_complaint(id)
    OR public.is_admin()
  );

DROP POLICY IF EXISTS "complaints_insert_citizen_or_admin" ON public.complaints;
CREATE POLICY "complaints_insert_citizen_or_admin" ON public.complaints
  FOR INSERT WITH CHECK (
    public.is_admin()
  );

DROP POLICY IF EXISTS "complaints_update_scoped" ON public.complaints;
CREATE POLICY "complaints_update_scoped" ON public.complaints
  FOR UPDATE USING (
    public.is_admin()
  )
  WITH CHECK (
    public.is_admin()
  );

-- Assignments:
DROP POLICY IF EXISTS "assignments_select_scoped" ON public.assignments;
CREATE POLICY "assignments_select_scoped" ON public.assignments
  FOR SELECT USING (
    (public.current_user_role() = 'citizen' AND public.is_citizen_owner(complaint_id))
    OR public.is_officer_for_complaint(complaint_id)
    OR public.is_admin()
  );

DROP POLICY IF EXISTS "assignments_insert_scoped" ON public.assignments;
CREATE POLICY "assignments_insert_scoped" ON public.assignments
  FOR INSERT WITH CHECK (
    public.is_admin()
  );

DROP POLICY IF EXISTS "assignments_update_scoped" ON public.assignments;
CREATE POLICY "assignments_update_scoped" ON public.assignments
  FOR UPDATE USING (
    public.is_admin()
  )
  WITH CHECK (
    public.is_admin()
  );

-- Complaint Events (append-only: SELECT + INSERT only, no UPDATE or DELETE)
DROP POLICY IF EXISTS "events_select_scoped" ON public.complaint_events;
CREATE POLICY "events_select_scoped" ON public.complaint_events
  FOR SELECT USING (
    (public.current_user_role() = 'citizen' AND public.is_citizen_owner(complaint_id))
    OR public.is_officer_for_complaint(complaint_id)
    OR public.is_admin()
  );

DROP POLICY IF EXISTS "events_insert_scoped" ON public.complaint_events;
CREATE POLICY "events_insert_scoped" ON public.complaint_events
  FOR INSERT WITH CHECK (
    actor_id = auth.uid()
    AND public.is_admin()
    AND actor_role = 'admin'
    AND event_type IN (
      'priority_overridden',
      'admin_reassigned',
      'dispute_closed_by_admin',
      'dispute_reopened',
      'sla_escalated'
    )
  );

-- Evidence
DROP POLICY IF EXISTS "evidence_select_scoped" ON public.evidence;
CREATE POLICY "evidence_select_scoped" ON public.evidence
  FOR SELECT USING (
    (public.current_user_role() = 'citizen' AND public.is_citizen_owner(complaint_id))
    OR public.is_officer_for_complaint(complaint_id)
    OR public.is_admin()
  );

DROP POLICY IF EXISTS "evidence_insert_scoped" ON public.evidence;
CREATE POLICY "evidence_insert_scoped" ON public.evidence
  FOR INSERT WITH CHECK (
    uploaded_by = auth.uid()
    AND storage_path IS NOT NULL
    AND length(trim(storage_path)) > 0
    AND storage_path NOT LIKE '%..%'
    AND array_length(storage.foldername(storage_path), 1) = 2
    AND (storage.foldername(storage_path))[1] = auth.uid()::text
    AND public.try_parse_uuid((storage.foldername(storage_path))[2]) = complaint_id
    AND public.current_user_role() = 'citizen'
    AND public.is_citizen_owner(complaint_id)
    AND evidence_type = 'submission'
  );

-- Feedback
DROP POLICY IF EXISTS "feedback_select_scoped" ON public.feedback;
CREATE POLICY "feedback_select_scoped" ON public.feedback
  FOR SELECT USING (
    (public.current_user_role() = 'citizen' AND public.is_citizen_owner(complaint_id))
    OR public.is_officer_for_complaint(complaint_id)
    OR public.is_admin()
  );

DROP POLICY IF EXISTS "feedback_insert_citizen" ON public.feedback;
CREATE POLICY "feedback_insert_citizen" ON public.feedback
  FOR INSERT WITH CHECK (
    public.is_admin()
  );

DROP POLICY IF EXISTS "feedback_update_admin" ON public.feedback;
CREATE POLICY "feedback_update_admin" ON public.feedback
  FOR UPDATE USING (public.is_admin())
  WITH CHECK (public.is_admin());

-- ============================================================================
-- STORAGE BUCKET & PRIVATE POLICIES (complaint-evidence)
-- ============================================================================
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
  'complaint-evidence',
  'complaint-evidence',
  FALSE,
  5242880,
  ARRAY['image/jpeg', 'image/png', 'image/webp']
)
ON CONFLICT (id) DO UPDATE SET
  public = FALSE,
  file_size_limit = EXCLUDED.file_size_limit,
  allowed_mime_types = EXCLUDED.allowed_mime_types;

CREATE OR REPLACE FUNCTION public.verify_evidence_storage_object(
  p_storage_path TEXT,
  p_complaint_id UUID,
  p_uploader_id UUID DEFAULT auth.uid()
)
RETURNS BOOLEAN
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public, storage, pg_temp
AS $$
DECLARE
  v_folders TEXT[];
  v_folder_cid UUID;
  v_obj storage.objects;
  v_obj_json JSONB;
  v_obj_owner UUID;
  v_obj_meta JSONB;
  v_obj_mime TEXT;
  v_obj_size_raw TEXT;
  v_obj_size BIGINT;
BEGIN
  IF p_uploader_id IS NULL OR p_complaint_id IS NULL THEN
    RETURN FALSE;
  END IF;

  IF p_storage_path IS NULL OR trim(p_storage_path) = '' OR p_storage_path LIKE '%..%' THEN
    RETURN FALSE;
  END IF;

  v_folders := storage.foldername(p_storage_path);
  IF array_length(v_folders, 1) IS DISTINCT FROM 2 THEN
    RETURN FALSE;
  END IF;

  IF v_folders[1] IS DISTINCT FROM p_uploader_id::text THEN
    RETURN FALSE;
  END IF;

  v_folder_cid := public.try_parse_uuid(v_folders[2]);
  IF v_folder_cid IS DISTINCT FROM p_complaint_id THEN
    RETURN FALSE;
  END IF;

  SELECT * INTO v_obj
  FROM storage.objects o
  WHERE o.bucket_id = 'complaint-evidence'
    AND o.name = p_storage_path;

  IF NOT FOUND THEN
    RETURN FALSE;
  END IF;

  v_obj_json := to_jsonb(v_obj);
  v_obj_owner := COALESCE(
    public.try_parse_uuid(v_obj_json ->> 'owner'),
    public.try_parse_uuid(v_obj_json ->> 'owner_id')
  );

  IF v_obj_owner IS DISTINCT FROM p_uploader_id THEN
    RETURN FALSE;
  END IF;

  v_obj_meta := COALESCE(v_obj_json -> 'metadata', '{}'::jsonb);
  v_obj_mime := NULLIF(lower(trim(COALESCE(v_obj_meta ->> 'mimetype', v_obj_meta ->> 'contentType', ''))), '');
  IF v_obj_mime IS NULL OR v_obj_mime NOT IN ('image/jpeg', 'image/png', 'image/webp') THEN
    RETURN FALSE;
  END IF;

  v_obj_size_raw := NULLIF(trim(COALESCE(v_obj_meta ->> 'size', '')), '');
  IF v_obj_size_raw IS NULL OR v_obj_size_raw !~ '^\d+$' OR length(v_obj_size_raw) > 10 THEN
    RETURN FALSE;
  END IF;

  v_obj_size := v_obj_size_raw::bigint;
  IF v_obj_size <= 0 OR v_obj_size > 5242880 THEN
    RETURN FALSE;
  END IF;

  RETURN TRUE;
END;
$$;

CREATE OR REPLACE FUNCTION public.guard_evidence_insert()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, storage, pg_temp
AS $$
DECLARE
  v_uid UUID := auth.uid();
  v_role TEXT := public.current_user_role();
  v_complaint public.complaints;
  v_obj storage.objects;
  v_obj_meta JSONB;
  v_obj_mime TEXT;
  v_obj_size_raw TEXT;
  v_obj_size BIGINT;
BEGIN
  IF v_uid IS NOT NULL THEN
    IF v_role IS NULL OR v_role NOT IN ('citizen', 'officer', 'admin') THEN
      RAISE EXCEPTION 'Authenticated user does not have a valid profile role.';
    END IF;
    IF NEW.uploaded_by IS DISTINCT FROM v_uid THEN
      RAISE EXCEPTION 'Evidence uploader must match the authenticated user.';
    END IF;

    SELECT * INTO v_complaint
    FROM public.complaints c
    WHERE c.id = NEW.complaint_id;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'Referenced complaint does not exist.';
    END IF;

    IF NEW.evidence_type IS NULL OR NEW.evidence_type NOT IN ('submission', 'inspection', 'completion', 'dispute') THEN
      RAISE EXCEPTION 'Unsupported evidence type: %.', COALESCE(NEW.evidence_type, '<null>');
    END IF;

    IF NEW.evidence_type IN ('submission', 'dispute') THEN
      IF v_role IS DISTINCT FROM 'citizen' OR NOT public.is_citizen_owner(NEW.complaint_id) THEN
        RAISE EXCEPTION 'Only the reporting citizen who owns the complaint may attach % evidence.', NEW.evidence_type;
      END IF;
      IF NEW.evidence_type = 'dispute'
         AND NULLIF(current_setting('app.disputing_resolution_id', true), '') IS DISTINCT FROM NEW.complaint_id::text THEN
        RAISE EXCEPTION 'Dispute evidence must be attached through dispute_resolution_tx().';
      END IF;
    ELSIF NEW.evidence_type = 'inspection' THEN
      IF NOT (
        (v_role = 'officer' AND public.is_owning_officer_for_complaint(NEW.complaint_id))
        OR (v_role = 'admin' AND public.is_admin())
      ) THEN
        RAISE EXCEPTION 'Only an authorized owning department officer or administrator may attach inspection evidence.';
      END IF;
      IF NULLIF(current_setting('app.adding_inspection_complaint_id', true), '') IS DISTINCT FROM NEW.complaint_id::text THEN
        RAISE EXCEPTION 'Inspection evidence must be attached through add_inspection_note_tx().';
      END IF;
    ELSIF NEW.evidence_type = 'completion' THEN
      IF NOT (
        (v_role = 'officer' AND public.is_owning_officer_for_complaint(NEW.complaint_id))
        OR (v_role = 'admin' AND public.is_admin())
      ) THEN
        RAISE EXCEPTION 'Only an authorized owning department officer or administrator may attach completion evidence.';
      END IF;
      IF NULLIF(current_setting('app.completing_complaint_id', true), '') IS DISTINCT FROM NEW.complaint_id::text THEN
        RAISE EXCEPTION 'Completion evidence must be attached through submit_completion_evidence_tx().';
      END IF;
    END IF;

    IF NOT public.verify_evidence_storage_object(NEW.storage_path, NEW.complaint_id, v_uid) THEN
      RAISE EXCEPTION 'Evidence must reference an existing object uploaded by the current user for this complaint in complaint-evidence storage.';
    END IF;

    SELECT * INTO v_obj
    FROM storage.objects o
    WHERE o.bucket_id = 'complaint-evidence'
      AND o.name = NEW.storage_path;

    v_obj_meta := COALESCE(to_jsonb(v_obj) -> 'metadata', '{}'::jsonb);
    v_obj_mime := NULLIF(lower(trim(COALESCE(v_obj_meta ->> 'mimetype', v_obj_meta ->> 'contentType', ''))), '');
    IF v_obj_mime IS NULL OR v_obj_mime NOT IN ('image/jpeg', 'image/png', 'image/webp') THEN
      RAISE EXCEPTION 'Evidence storage object has missing or unsupported MIME type: %.', COALESCE(v_obj_mime, '<missing>');
    END IF;
    NEW.mime_type := v_obj_mime;

    v_obj_size_raw := NULLIF(trim(COALESCE(v_obj_meta ->> 'size', '')), '');
    IF v_obj_size_raw IS NULL OR v_obj_size_raw !~ '^\d+$' OR length(v_obj_size_raw) > 10 THEN
      RAISE EXCEPTION 'Evidence storage object has missing or malformed file size metadata.';
    END IF;

    v_obj_size := v_obj_size_raw::bigint;
    IF v_obj_size <= 0 OR v_obj_size > 5242880 THEN
      RAISE EXCEPTION 'Evidence file size must be between 1 byte and 5MB.';
    END IF;
    NEW.file_size_bytes := v_obj_size::integer;

    NEW.file_url := NEW.storage_path;
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_guard_evidence_insert ON public.evidence;
CREATE TRIGGER trg_guard_evidence_insert
  BEFORE INSERT ON public.evidence
  FOR EACH ROW EXECUTE FUNCTION public.guard_evidence_insert();

CREATE OR REPLACE FUNCTION public.can_read_evidence_object(object_name TEXT)
RETURNS BOOLEAN
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public, storage, pg_temp
AS $$
DECLARE
  v_role TEXT := public.current_user_role();
BEGIN
  IF auth.uid() IS NULL OR v_role IS NULL OR v_role NOT IN ('citizen', 'officer', 'admin') THEN
    RETURN FALSE;
  END IF;

  IF object_name IS NULL OR trim(object_name) = '' THEN
    RETURN FALSE;
  END IF;

  IF v_role = 'admin' AND public.is_admin() THEN
    RETURN TRUE;
  END IF;

  RETURN EXISTS (
    SELECT 1
    FROM public.evidence e
    WHERE e.storage_path = object_name
      AND (
        (v_role = 'citizen' AND public.is_citizen_owner(e.complaint_id))
        OR (v_role = 'officer' AND public.is_officer_for_complaint(e.complaint_id))
      )
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.can_upload_evidence_object(object_name TEXT)
RETURNS BOOLEAN
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public, storage, pg_temp
AS $$
DECLARE
  v_folders TEXT[];
  v_folder_uid TEXT;
  v_folder_cid UUID;
  v_role TEXT := public.current_user_role();
BEGIN
  IF auth.uid() IS NULL OR v_role IS NULL OR v_role NOT IN ('citizen', 'officer', 'admin') THEN
    RETURN FALSE;
  END IF;

  IF object_name IS NULL OR trim(object_name) = '' OR object_name LIKE '%..%' THEN
    RETURN FALSE;
  END IF;

  v_folders := storage.foldername(object_name);
  IF array_length(v_folders, 1) IS DISTINCT FROM 2 THEN
    RETURN FALSE;
  END IF;

  v_folder_uid := v_folders[1];
  IF v_folder_uid IS DISTINCT FROM auth.uid()::text THEN
    RETURN FALSE;
  END IF;

  v_folder_cid := public.try_parse_uuid(v_folders[2]);
  IF v_folder_cid IS NULL THEN
    RETURN FALSE;
  END IF;

  IF v_role = 'admin' THEN
    RETURN TRUE;
  ELSIF v_role = 'citizen' THEN
    RETURN public.is_citizen_owner(v_folder_cid);
  ELSIF v_role = 'officer' THEN
    RETURN public.is_owning_officer_for_complaint(v_folder_cid);
  END IF;

  RETURN FALSE;
END;
$$;

CREATE OR REPLACE FUNCTION public.is_uncommitted_evidence_object(object_name TEXT)
RETURNS BOOLEAN
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public, storage, pg_temp
AS $$
DECLARE
  v_uid UUID := auth.uid();
  v_role TEXT := public.current_user_role();
BEGIN
  IF v_uid IS NULL OR v_role IS NULL OR v_role NOT IN ('citizen', 'officer', 'admin') THEN
    RETURN FALSE;
  END IF;

  IF object_name IS NULL OR trim(object_name) = '' OR object_name LIKE '%..%' THEN
    RETURN FALSE;
  END IF;

  RETURN NOT EXISTS (
    SELECT 1 FROM public.evidence e WHERE e.storage_path = object_name
  );
END;
$$;

DROP POLICY IF EXISTS "evidence_bucket_read" ON storage.objects;
CREATE POLICY "evidence_bucket_read" ON storage.objects
  FOR SELECT TO authenticated USING (
    bucket_id = 'complaint-evidence'
    AND public.can_read_evidence_object(name)
  );

DROP POLICY IF EXISTS "evidence_bucket_upload" ON storage.objects;
CREATE POLICY "evidence_bucket_upload" ON storage.objects
  FOR INSERT TO authenticated WITH CHECK (
    bucket_id = 'complaint-evidence'
    AND auth.role() = 'authenticated'
    AND public.can_upload_evidence_object(name)
  );

DROP POLICY IF EXISTS "evidence_bucket_delete_uncommitted" ON storage.objects;
CREATE POLICY "evidence_bucket_delete_uncommitted" ON storage.objects
  FOR DELETE TO authenticated USING (
    bucket_id = 'complaint-evidence'
    AND auth.role() = 'authenticated'
    AND array_length(storage.foldername(name), 1) = 2
    AND (storage.foldername(name))[1] = auth.uid()::text
    AND public.is_uncommitted_evidence_object(name)
  );

-- ============================================================================
-- TRANSACTIONAL WORKFLOW RPC FUNCTIONS
-- ============================================================================
CREATE OR REPLACE FUNCTION public.submit_complaint_tx(
  p_title TEXT,
  p_description TEXT,
  p_category TEXT,
  p_area_id UUID DEFAULT NULL,
  p_department_id UUID DEFAULT NULL,
  p_location_text TEXT DEFAULT '',
  p_latitude DOUBLE PRECISION DEFAULT NULL,
  p_longitude DOUBLE PRECISION DEFAULT NULL,
  p_safety_risk INTEGER DEFAULT 50,
  p_severity INTEGER DEFAULT 50,
  p_resident_impact INTEGER DEFAULT 50,
  p_priority_score NUMERIC(5,2) DEFAULT 50.00,
  p_needs_admin_routing BOOLEAN DEFAULT FALSE,
  p_route_reason TEXT DEFAULT 'Auto-routed',
  p_acceptance_deadline_at TIMESTAMPTZ DEFAULT NULL,
  p_resolution_deadline_at TIMESTAMPTZ DEFAULT NULL
)
RETURNS public.complaints
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  v_uid UUID := auth.uid();
  v_role TEXT := public.current_user_role();
  v_route RECORD;
  v_defaults RECORD;
  v_tracking_code TEXT;
  v_complaint public.complaints;
  v_attempt INTEGER := 1;
  v_constraint TEXT;
  v_now TIMESTAMPTZ := now();
  v_safety_risk INTEGER;
  v_severity INTEGER;
  v_resident_impact INTEGER;
  v_priority_score NUMERIC(5,2);
BEGIN
  IF v_uid IS NULL OR v_role IS DISTINCT FROM 'citizen' THEN
    RAISE EXCEPTION 'Only authenticated citizens may submit complaints.';
  END IF;

  IF p_category IS NULL OR p_category NOT IN ('Potholes', 'Garbage', 'Drainage', 'Streetlights', 'Water supply') THEN
    RAISE EXCEPTION 'Unsupported complaint category: %.', COALESCE(p_category, '<null>');
  END IF;

  IF char_length(trim(COALESCE(p_title, ''))) < 5 THEN
    RAISE EXCEPTION 'Complaint title must be at least 5 characters.';
  END IF;
  IF char_length(trim(COALESCE(p_description, ''))) < 10 THEN
    RAISE EXCEPTION 'Description must be at least 10 characters.';
  END IF;
  IF char_length(trim(COALESCE(p_location_text, ''))) < 3 THEN
    RAISE EXCEPTION 'Please provide a location or landmark.';
  END IF;

  PERFORM public.validate_coordinates(p_latitude, p_longitude);

  SELECT * INTO v_defaults FROM public.category_priority_defaults(p_category);

  IF v_role = 'admin' THEN
    v_safety_risk := COALESCE(p_safety_risk, v_defaults.safety_risk);
    v_severity := COALESCE(p_severity, v_defaults.severity);
    v_resident_impact := COALESCE(p_resident_impact, v_defaults.resident_impact);

    IF v_safety_risk NOT BETWEEN 0 AND 100
       OR v_severity NOT BETWEEN 0 AND 100
       OR v_resident_impact NOT BETWEEN 0 AND 100 THEN
      RAISE EXCEPTION 'Priority factors (safety_risk, severity, resident_impact) must be between 0 and 100.';
    END IF;
  ELSE
    v_safety_risk := v_defaults.safety_risk;
    v_severity := v_defaults.severity;
    v_resident_impact := v_defaults.resident_impact;
  END IF;

  v_priority_score := public.calculate_priority_score(
    v_safety_risk,
    v_severity,
    v_resident_impact,
    v_now,
    NULL,
    v_now,
    NULL
  );

  SELECT * INTO v_route FROM public.resolve_complaint_routing(p_category, p_area_id);

  PERFORM set_config('app.submitting_complaint_tx', '1', true);
  LOOP
    v_tracking_code := format(
      'CL-%s-%s',
      to_char(v_now AT TIME ZONE 'UTC', 'YYYY'),
      upper(substring(replace(gen_random_uuid()::text, '-', '') FROM 1 FOR 6))
    );

    BEGIN
      INSERT INTO public.complaints (
        tracking_code, citizen_id, title, description, category, status,
        department_id, area_id, location_text, latitude, longitude,
        safety_risk, severity, resident_impact, priority_score,
        needs_admin_routing, acceptance_deadline_at, resolution_deadline_at,
        created_at, updated_at
      )
      VALUES (
        v_tracking_code, v_uid, trim(p_title), trim(p_description), p_category, v_route.status,
        v_route.department_id, p_area_id, trim(p_location_text), p_latitude, p_longitude,
        v_safety_risk, v_severity, v_resident_impact, v_priority_score,
        v_route.needs_admin_routing, v_route.acceptance_deadline_at, v_route.resolution_deadline_at,
        v_now, v_now
      )
      RETURNING * INTO v_complaint;

      EXIT;
    EXCEPTION WHEN unique_violation THEN
      GET STACKED DIAGNOSTICS v_constraint = CONSTRAINT_NAME;
      IF v_constraint LIKE '%tracking_code%' AND v_attempt < 8 THEN
        v_attempt := v_attempt + 1;
      ELSE
        PERFORM set_config('app.submitting_complaint_tx', '', true);
        RAISE;
      END IF;
    END;
  END LOOP;

  IF v_complaint.department_id IS NOT NULL THEN
    INSERT INTO public.assignments (
      complaint_id, to_department_id, assigned_by, assignment_type, status, reason, acceptance_deadline_at
    )
    VALUES (
      v_complaint.id, v_complaint.department_id, v_uid, 'auto_route', 'pending', v_route.route_reason, v_complaint.acceptance_deadline_at
    );
  END IF;

  PERFORM set_config('app.rpc_event_context', '1', true);
  INSERT INTO public.complaint_events (
    complaint_id, actor_id, actor_role, event_type, from_status, to_status, department_id, note
  )
  VALUES
    (
      v_complaint.id, v_uid, v_role, 'complaint_submitted', NULL, 'submitted', NULL,
      format('Citizen submitted "%s" in %s.', trim(p_title), p_category)
    ),
    (
      v_complaint.id, v_uid, 'system',
      CASE WHEN v_complaint.department_id IS NOT NULL THEN 'auto_routed' ELSE 'queued_for_admin_routing' END,
      'submitted', v_complaint.status, v_complaint.department_id,
      v_route.route_reason
    );
  PERFORM set_config('app.rpc_event_context', '', true);
  PERFORM set_config('app.submitting_complaint_tx', '', true);

  RETURN v_complaint;
END;
$$;

CREATE OR REPLACE FUNCTION public.accept_assignment_tx(p_complaint_id UUID)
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
  v_assignment public.assignments;
  v_updated_rows INTEGER := 0;
BEGIN
  IF v_uid IS NULL OR v_role IS NULL OR v_role NOT IN ('officer', 'admin') THEN
    RAISE EXCEPTION 'Only department officers or administrators can perform this action.';
  END IF;

  SELECT * INTO v_complaint FROM public.complaints WHERE id = p_complaint_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Complaint not found.';
  END IF;

  IF v_role IS DISTINCT FROM 'admin' AND (v_dept IS NULL OR v_complaint.department_id IS DISTINCT FROM v_dept) THEN
    RAISE EXCEPTION 'Access denied: complaint is not assigned to your department.';
  END IF;

  IF v_complaint.department_id IS NULL THEN
    RAISE EXCEPTION 'Complaint has no assigned department.';
  END IF;

  IF v_complaint.status IS DISTINCT FROM 'assigned' THEN
    RAISE EXCEPTION 'Transition from "%" to "accepted" is not permitted.', v_complaint.status;
  END IF;

  SELECT * INTO v_assignment
  FROM public.assignments
  WHERE complaint_id = p_complaint_id
    AND to_department_id = v_complaint.department_id
    AND status = 'pending'
    AND assignment_type IN ('auto_route', 'manual_assign', 'escalation_reassign')
  ORDER BY created_at DESC
  LIMIT 1
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'No pending assignment exists for this complaint and department.';
  END IF;

  SELECT full_name INTO v_name FROM public.profiles WHERE id = v_uid;

  PERFORM set_config('app.accepting_assignment_id', p_complaint_id::text, true);
  UPDATE public.assignments
  SET status = 'accepted',
      assigned_officer_id = v_uid,
      accepted_at = now(),
      responded_at = now()
  WHERE id = v_assignment.id
    AND status = 'pending';

  GET DIAGNOSTICS v_updated_rows = ROW_COUNT;
  IF v_updated_rows <> 1 THEN
    PERFORM set_config('app.accepting_assignment_id', '', true);
    RAISE EXCEPTION 'Assignment could not be accepted because it is no longer pending.';
  END IF;

  UPDATE public.complaints
  SET status = 'accepted',
      assigned_officer_id = v_uid,
      accepted_at = now()
  WHERE id = p_complaint_id;
  PERFORM set_config('app.accepting_assignment_id', '', true);

  PERFORM set_config('app.rpc_event_context', '1', true);
  INSERT INTO public.complaint_events (
    complaint_id, actor_id, actor_role, event_type, from_status, to_status, department_id, note
  )
  VALUES (
    p_complaint_id, v_uid, v_role, 'assignment_accepted', v_complaint.status, 'accepted', v_complaint.department_id,
    format('Officer %s accepted responsibility.', COALESCE(v_name, 'Officer'))
  );
  PERFORM set_config('app.rpc_event_context', '', true);
END;
$$;

CREATE OR REPLACE FUNCTION public.reject_assignment_tx(p_complaint_id UUID, p_reason TEXT)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  v_uid UUID := auth.uid();
  v_role TEXT := public.current_user_role();
  v_dept UUID := public.current_user_department();
  v_clean_reason TEXT := trim(COALESCE(p_reason, ''));
  v_name TEXT;
  v_complaint public.complaints;
  v_assignment public.assignments;
  v_updated_rows INTEGER := 0;
BEGIN
  IF char_length(v_clean_reason) < 5 THEN
    RAISE EXCEPTION 'Please provide a clear rejection reason (at least 5 characters).';
  END IF;

  IF v_uid IS NULL OR v_role IS NULL OR v_role NOT IN ('officer', 'admin') THEN
    RAISE EXCEPTION 'Only department officers or administrators can perform this action.';
  END IF;

  SELECT * INTO v_complaint FROM public.complaints WHERE id = p_complaint_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Complaint not found.';
  END IF;

  IF v_role IS DISTINCT FROM 'admin' AND (v_dept IS NULL OR v_complaint.department_id IS DISTINCT FROM v_dept) THEN
    RAISE EXCEPTION 'Access denied: complaint is not assigned to your department.';
  END IF;

  IF v_complaint.department_id IS NULL THEN
    RAISE EXCEPTION 'Complaint has no assigned department.';
  END IF;

  IF v_complaint.status IS DISTINCT FROM 'assigned' THEN
    RAISE EXCEPTION 'Transition from "%" to "escalated" is not permitted.', v_complaint.status;
  END IF;

  SELECT * INTO v_assignment
  FROM public.assignments
  WHERE complaint_id = p_complaint_id
    AND to_department_id = v_complaint.department_id
    AND status = 'pending'
    AND assignment_type IN ('auto_route', 'manual_assign', 'escalation_reassign')
  ORDER BY created_at DESC
  LIMIT 1
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'No pending assignment exists for this complaint and department.';
  END IF;

  SELECT full_name INTO v_name FROM public.profiles WHERE id = v_uid;

  PERFORM set_config('app.rejecting_assignment_id', p_complaint_id::text, true);
  UPDATE public.assignments
  SET status = 'rejected',
      rejection_reason = v_clean_reason,
      responded_at = now()
  WHERE id = v_assignment.id
    AND status = 'pending';

  GET DIAGNOSTICS v_updated_rows = ROW_COUNT;
  IF v_updated_rows <> 1 THEN
    PERFORM set_config('app.rejecting_assignment_id', '', true);
    RAISE EXCEPTION 'Assignment could not be rejected because it is no longer pending.';
  END IF;

  UPDATE public.complaints
  SET status = 'escalated',
      assigned_officer_id = NULL,
      needs_admin_routing = TRUE
  WHERE id = p_complaint_id;
  PERFORM set_config('app.rejecting_assignment_id', '', true);

  PERFORM set_config('app.rpc_event_context', '1', true);
  INSERT INTO public.complaint_events (
    complaint_id, actor_id, actor_role, event_type, from_status, to_status, department_id, note
  )
  VALUES (
    p_complaint_id, v_uid, v_role, 'assignment_rejected', v_complaint.status, 'escalated', v_complaint.department_id,
    format('Assignment rejected by %s: %s. Escalated to Admin to prevent orphan case.', COALESCE(v_name, 'Officer'), v_clean_reason)
  );
  PERFORM set_config('app.rpc_event_context', '', true);
END;
$$;

CREATE OR REPLACE FUNCTION public.start_work_tx(
  p_complaint_id UUID,
  p_note TEXT DEFAULT 'Field inspection & repair work started.'
)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  v_uid UUID := auth.uid();
  v_role TEXT := public.current_user_role();
  v_dept UUID := public.current_user_department();
  v_clean_note TEXT := COALESCE(NULLIF(trim(p_note), ''), 'Field inspection & repair work started.');
  v_complaint public.complaints;
BEGIN
  IF v_uid IS NULL OR v_role IS NULL OR v_role NOT IN ('officer', 'admin') THEN
    RAISE EXCEPTION 'Only department officers or administrators can start work.';
  END IF;

  SELECT * INTO v_complaint FROM public.complaints WHERE id = p_complaint_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Complaint not found.';
  END IF;

  IF v_role IS DISTINCT FROM 'admin' AND (v_dept IS NULL OR v_complaint.department_id IS DISTINCT FROM v_dept) THEN
    RAISE EXCEPTION 'Access denied: complaint is not assigned to your department.';
  END IF;

  IF v_complaint.status IS NULL OR v_complaint.status NOT IN ('accepted', 'escalated') THEN
    RAISE EXCEPTION 'Transition from "%" to "in_progress" is not permitted.', COALESCE(v_complaint.status, '<null>');
  END IF;

  IF v_complaint.department_id IS NULL
     OR v_complaint.needs_admin_routing IS TRUE
     OR v_complaint.accepted_at IS NULL
     OR NOT EXISTS (
       SELECT 1
       FROM public.assignments a
       WHERE a.complaint_id = p_complaint_id
         AND a.to_department_id = v_complaint.department_id
         AND a.status = 'accepted'
     ) THEN
    RAISE EXCEPTION 'Complaint must have an accepted department assignment before work can start.';
  END IF;

  PERFORM set_config('app.starting_work_id', p_complaint_id::text, true);
  UPDATE public.complaints
  SET status = 'in_progress',
      assigned_officer_id = COALESCE(v_complaint.assigned_officer_id, v_uid),
      progress_percent = GREATEST(COALESCE(v_complaint.progress_percent, 0), 25)
  WHERE id = p_complaint_id;
  PERFORM set_config('app.starting_work_id', '', true);

  PERFORM set_config('app.rpc_event_context', '1', true);
  INSERT INTO public.complaint_events (
    complaint_id, actor_id, actor_role, event_type, from_status, to_status, department_id, note
  )
  VALUES (
    p_complaint_id, v_uid, v_role, 'work_started', v_complaint.status, 'in_progress', v_complaint.department_id,
    v_clean_note
  );
  PERFORM set_config('app.rpc_event_context', '', true);
END;
$$;

CREATE OR REPLACE FUNCTION public.update_progress_tx(
  p_complaint_id UUID,
  p_progress_percent INTEGER,
  p_note TEXT
)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  v_uid UUID := auth.uid();
  v_role TEXT := public.current_user_role();
  v_dept UUID := public.current_user_department();
  v_clean_note TEXT := trim(COALESCE(p_note, ''));
  v_complaint public.complaints;
BEGIN
  IF char_length(v_clean_note) < 4 THEN
    RAISE EXCEPTION 'Please add a progress or inspection note.';
  END IF;

  IF p_progress_percent IS NULL OR p_progress_percent NOT BETWEEN 5 AND 95 THEN
    RAISE EXCEPTION 'Progress percent must be between 5 and 95; use completion evidence for 100.';
  END IF;

  IF v_uid IS NULL OR v_role IS NULL OR v_role NOT IN ('officer', 'admin') THEN
    RAISE EXCEPTION 'Only department officers or administrators can update progress.';
  END IF;

  SELECT * INTO v_complaint FROM public.complaints WHERE id = p_complaint_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Complaint not found.';
  END IF;

  IF v_role IS DISTINCT FROM 'admin' AND (v_dept IS NULL OR v_complaint.department_id IS DISTINCT FROM v_dept) THEN
    RAISE EXCEPTION 'Access denied: complaint is not assigned to your department.';
  END IF;

  IF v_complaint.status IS NULL OR v_complaint.status NOT IN ('accepted', 'in_progress') THEN
    RAISE EXCEPTION 'Cannot update progress while complaint is in "%" status.', COALESCE(v_complaint.status, '<null>');
  END IF;

  PERFORM set_config('app.updating_progress_id', p_complaint_id::text, true);
  UPDATE public.complaints
  SET progress_percent = p_progress_percent
  WHERE id = p_complaint_id;
  PERFORM set_config('app.updating_progress_id', '', true);

  PERFORM set_config('app.rpc_event_context', '1', true);
  INSERT INTO public.complaint_events (
    complaint_id, actor_id, actor_role, event_type, from_status, to_status, department_id, note
  )
  VALUES (
    p_complaint_id, v_uid, v_role, 'progress_updated', v_complaint.status, v_complaint.status, v_complaint.department_id,
    format('[%s%%] %s', p_progress_percent, v_clean_note)
  );
  PERFORM set_config('app.rpc_event_context', '', true);
END;
$$;

CREATE OR REPLACE FUNCTION public.add_inspection_note_tx(
  p_complaint_id UUID,
  p_note TEXT,
  p_storage_path TEXT DEFAULT NULL,
  p_mime_type TEXT DEFAULT NULL,
  p_file_size_bytes INTEGER DEFAULT NULL
)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, storage, pg_temp
AS $$
DECLARE
  v_uid UUID := auth.uid();
  v_role TEXT := public.current_user_role();
  v_dept UUID := public.current_user_department();
  v_clean_note TEXT := trim(COALESCE(p_note, ''));
  v_has_storage_path BOOLEAN := NULLIF(trim(COALESCE(p_storage_path, '')), '') IS NOT NULL;
  v_complaint public.complaints;
BEGIN
  IF char_length(v_clean_note) < 4 THEN
    RAISE EXCEPTION 'Inspection note must be at least 4 characters.';
  END IF;

  IF v_uid IS NULL OR v_role IS NULL OR v_role NOT IN ('officer', 'admin') THEN
    RAISE EXCEPTION 'Only department officers or administrators can record inspection notes.';
  END IF;

  SELECT * INTO v_complaint FROM public.complaints WHERE id = p_complaint_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Complaint not found.';
  END IF;

  IF v_role IS DISTINCT FROM 'admin' AND (v_dept IS NULL OR v_complaint.department_id IS DISTINCT FROM v_dept) THEN
    RAISE EXCEPTION 'Access denied: complaint is not assigned to your department.';
  END IF;

  IF v_complaint.status IS NULL OR v_complaint.status NOT IN ('assigned', 'accepted', 'in_progress', 'escalated') THEN
    RAISE EXCEPTION 'Inspection notes cannot be recorded while complaint is in "%" status.', COALESCE(v_complaint.status, '<null>');
  END IF;

  IF v_has_storage_path THEN
    IF NOT public.verify_evidence_storage_object(p_storage_path, p_complaint_id, v_uid) THEN
      RAISE EXCEPTION 'Inspection evidence must reference an existing object uploaded by you for this complaint in complaint-evidence storage.';
    END IF;

    PERFORM set_config('app.adding_inspection_complaint_id', p_complaint_id::text, true);
    INSERT INTO public.evidence (
      complaint_id, uploaded_by, evidence_type, file_url, storage_path, caption, mime_type, file_size_bytes
    )
    VALUES (
      p_complaint_id,
      v_uid,
      'inspection',
      p_storage_path,
      p_storage_path,
      v_clean_note,
      p_mime_type,
      p_file_size_bytes
    );
    PERFORM set_config('app.adding_inspection_complaint_id', '', true);
  END IF;

  PERFORM set_config('app.rpc_event_context', '1', true);
  INSERT INTO public.complaint_events (
    complaint_id, actor_id, actor_role, event_type, from_status, to_status, department_id, note
  )
  VALUES (
    p_complaint_id, v_uid, v_role, 'inspection_note', v_complaint.status, v_complaint.status, v_complaint.department_id,
    v_clean_note
  );
  PERFORM set_config('app.rpc_event_context', '', true);
END;
$$;

CREATE OR REPLACE FUNCTION public.request_transfer_tx(
  p_complaint_id UUID,
  p_to_department_id UUID,
  p_reason TEXT
)
RETURNS public.assignments
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  v_uid UUID := auth.uid();
  v_role TEXT := public.current_user_role();
  v_dept UUID := public.current_user_department();
  v_clean_reason TEXT := trim(COALESCE(p_reason, ''));
  v_complaint public.complaints;
  v_target_dept public.departments;
  v_assignment public.assignments;
  v_deadline TIMESTAMPTZ;
BEGIN
  IF char_length(v_clean_reason) < 5 THEN
    RAISE EXCEPTION 'Please explain why this complaint must be transferred.';
  END IF;

  IF p_to_department_id IS NULL THEN
    RAISE EXCEPTION 'Select a receiving department.';
  END IF;

  IF v_uid IS NULL OR v_role IS NULL OR v_role NOT IN ('officer', 'admin') THEN
    RAISE EXCEPTION 'Only department officers or administrators can request transfers.';
  END IF;

  SELECT * INTO v_complaint FROM public.complaints WHERE id = p_complaint_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Complaint not found.';
  END IF;

  IF v_role IS DISTINCT FROM 'admin' AND (v_dept IS NULL OR v_complaint.department_id IS DISTINCT FROM v_dept) THEN
    RAISE EXCEPTION 'Access denied: complaint is not assigned to your department.';
  END IF;

  IF v_complaint.status IS NULL OR v_complaint.status NOT IN ('assigned', 'accepted', 'in_progress') THEN
    RAISE EXCEPTION 'Cannot request a transfer while complaint is in "%" status.', COALESCE(v_complaint.status, '<null>');
  END IF;

  IF v_complaint.department_id IS NOT DISTINCT FROM p_to_department_id THEN
    RAISE EXCEPTION 'Complaint is already owned by the selected department.';
  END IF;

  SELECT * INTO v_target_dept FROM public.departments WHERE id = p_to_department_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Selected receiving department was not found.';
  END IF;
  IF v_target_dept.is_active IS NOT TRUE THEN
    RAISE EXCEPTION 'Selected receiving department is inactive.';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM public.assignments a
    WHERE a.complaint_id = p_complaint_id
      AND a.assignment_type = 'transfer'
      AND a.status = 'pending'
  ) THEN
    RAISE EXCEPTION 'A pending transfer request already exists for this complaint.';
  END IF;

  v_deadline := now() + make_interval(hours => v_target_dept.acceptance_sla_hours);

  PERFORM set_config('app.requesting_transfer_id', p_complaint_id::text, true);
  INSERT INTO public.assignments (
    complaint_id, from_department_id, to_department_id, assigned_by, assignment_type, status, reason, acceptance_deadline_at
  )
  VALUES (
    p_complaint_id, v_complaint.department_id, p_to_department_id, v_uid, 'transfer', 'pending', v_clean_reason, v_deadline
  )
  RETURNING * INTO v_assignment;
  PERFORM set_config('app.requesting_transfer_id', '', true);

  PERFORM set_config('app.rpc_event_context', '1', true);
  INSERT INTO public.complaint_events (
    complaint_id, actor_id, actor_role, event_type, from_status, to_status, department_id, note
  )
  VALUES (
    p_complaint_id, v_uid, v_role, 'transfer_requested', v_complaint.status, v_complaint.status, v_complaint.department_id,
    format('Transfer requested to %s: %s. Ownership remains with current department until accepted.', v_target_dept.name, v_clean_reason)
  );
  PERFORM set_config('app.rpc_event_context', '', true);

  RETURN v_assignment;
END;
$$;

CREATE OR REPLACE FUNCTION public.submit_completion_evidence_tx(
  p_complaint_id UUID,
  p_file_url TEXT,
  p_storage_path TEXT,
  p_caption TEXT,
  p_mime_type TEXT,
  p_file_size_bytes INTEGER
)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, storage, pg_temp
AS $$
DECLARE
  v_uid UUID := auth.uid();
  v_role TEXT := public.current_user_role();
  v_dept UUID := public.current_user_department();
  v_clean_caption TEXT := COALESCE(NULLIF(trim(p_caption), ''), 'Completion work verified on-site.');
  v_complaint public.complaints;
BEGIN
  IF v_uid IS NULL OR v_role IS NULL OR v_role NOT IN ('officer', 'admin') THEN
    RAISE EXCEPTION 'Only department officers or administrators can submit completion evidence.';
  END IF;

  SELECT * INTO v_complaint FROM public.complaints WHERE id = p_complaint_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Complaint not found.';
  END IF;

  IF v_role IS DISTINCT FROM 'admin' AND (v_dept IS NULL OR v_complaint.department_id IS DISTINCT FROM v_dept) THEN
    RAISE EXCEPTION 'Access denied: complaint is not assigned to your department.';
  END IF;

  IF v_complaint.status IS DISTINCT FROM 'in_progress' THEN
    RAISE EXCEPTION 'Transition from "%" to "awaiting_verification" is not permitted.', v_complaint.status;
  END IF;

  IF NOT public.verify_evidence_storage_object(p_storage_path, p_complaint_id, v_uid) THEN
    RAISE EXCEPTION 'Completion evidence must reference a valid object uploaded by you for this complaint in complaint-evidence storage.';
  END IF;

  PERFORM set_config('app.completing_complaint_id', p_complaint_id::text, true);
  INSERT INTO public.evidence (
    complaint_id, uploaded_by, evidence_type, file_url, storage_path, caption, mime_type, file_size_bytes
  )
  VALUES (
    p_complaint_id,
    v_uid,
    'completion',
    p_storage_path,
    p_storage_path,
    v_clean_caption,
    p_mime_type,
    p_file_size_bytes
  );

  UPDATE public.complaints
  SET status = 'awaiting_verification',
      progress_percent = 100,
      resolved_at = now()
  WHERE id = p_complaint_id;
  PERFORM set_config('app.completing_complaint_id', '', true);

  PERFORM set_config('app.rpc_event_context', '1', true);
  INSERT INTO public.complaint_events (
    complaint_id, actor_id, actor_role, event_type, from_status, to_status, department_id, note
  )
  VALUES (
    p_complaint_id, v_uid, v_role, 'completion_evidence_submitted', v_complaint.status, 'awaiting_verification', v_complaint.department_id,
    format('Completion evidence submitted: %s. Awaiting citizen confirmation.', v_clean_caption)
  );
  PERFORM set_config('app.rpc_event_context', '', true);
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

CREATE OR REPLACE FUNCTION public.confirm_resolution_tx(
  p_complaint_id UUID,
  p_rating INTEGER DEFAULT 5,
  p_comment TEXT DEFAULT ''
)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  v_uid UUID := auth.uid();
  v_role TEXT := public.current_user_role();
  v_rating INTEGER := GREATEST(1, LEAST(5, COALESCE(p_rating, 5)));
  v_clean_comment TEXT := COALESCE(NULLIF(trim(p_comment), ''), 'Resolution verified by citizen.');
  v_complaint public.complaints;
BEGIN
  IF v_uid IS NULL OR v_role IS DISTINCT FROM 'citizen' THEN
    RAISE EXCEPTION 'Only the reporting citizen can verify and close this complaint.';
  END IF;

  SELECT * INTO v_complaint FROM public.complaints WHERE id = p_complaint_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Complaint not found.';
  END IF;

  IF v_complaint.citizen_id IS DISTINCT FROM v_uid THEN
    RAISE EXCEPTION 'Only the reporting citizen can verify and close this complaint.';
  END IF;

  IF v_complaint.status IS DISTINCT FROM 'awaiting_verification' THEN
    RAISE EXCEPTION 'Transition from "%" to "closed" is not permitted.', COALESCE(v_complaint.status, '<null>');
  END IF;

  IF EXISTS (
    SELECT 1
    FROM public.feedback f
    WHERE f.complaint_id = p_complaint_id
      AND f.decision = 'confirmed'
  ) THEN
    RAISE EXCEPTION 'Resolution confirmation feedback has already been recorded for this complaint.';
  END IF;

  PERFORM set_config('app.confirming_resolution_id', p_complaint_id::text, true);
  UPDATE public.complaints
  SET status = 'closed',
      closed_at = now()
  WHERE id = p_complaint_id;

  INSERT INTO public.feedback (complaint_id, citizen_id, decision, rating, comment)
  VALUES (p_complaint_id, v_complaint.citizen_id, 'confirmed', v_rating, v_clean_comment);
  PERFORM set_config('app.confirming_resolution_id', '', true);

  PERFORM set_config('app.rpc_event_context', '1', true);
  INSERT INTO public.complaint_events (
    complaint_id, actor_id, actor_role, event_type, from_status, to_status, department_id, note
  )
  VALUES (
    p_complaint_id, v_uid, v_role, 'resolution_confirmed', v_complaint.status, 'closed', v_complaint.department_id,
    format('Citizen confirmed evidence-backed resolution (rating %s/5).', v_rating)
  );
  PERFORM set_config('app.rpc_event_context', '', true);
END;
$$;

CREATE OR REPLACE FUNCTION public.dispute_resolution_tx(
  p_complaint_id UUID,
  p_dispute_reason TEXT,
  p_file_url TEXT DEFAULT NULL,
  p_storage_path TEXT DEFAULT NULL,
  p_mime_type TEXT DEFAULT NULL,
  p_file_size_bytes INTEGER DEFAULT NULL
)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, storage, pg_temp
AS $$
DECLARE
  v_uid UUID := auth.uid();
  v_role TEXT := public.current_user_role();
  v_clean_reason TEXT := trim(COALESCE(p_dispute_reason, ''));
  v_has_storage_path BOOLEAN := NULLIF(trim(COALESCE(p_storage_path, '')), '') IS NOT NULL;
  v_has_file_url BOOLEAN := NULLIF(trim(COALESCE(p_file_url, '')), '') IS NOT NULL;
  v_complaint public.complaints;
BEGIN
  IF char_length(v_clean_reason) < 8 THEN
    RAISE EXCEPTION 'Please explain why the resolution is disputed (at least 8 characters).';
  END IF;

  IF v_uid IS NULL OR v_role IS DISTINCT FROM 'citizen' THEN
    RAISE EXCEPTION 'Only the reporting citizen can dispute this resolution.';
  END IF;

  SELECT * INTO v_complaint FROM public.complaints WHERE id = p_complaint_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Complaint not found.';
  END IF;

  IF v_complaint.citizen_id IS DISTINCT FROM v_uid THEN
    RAISE EXCEPTION 'Only the reporting citizen can dispute this resolution.';
  END IF;

  IF v_complaint.status IS DISTINCT FROM 'awaiting_verification' THEN
    RAISE EXCEPTION 'Transition from "%" to "disputed" is not permitted.', COALESCE(v_complaint.status, '<null>');
  END IF;

  IF v_has_file_url AND NOT v_has_storage_path THEN
    RAISE EXCEPTION 'Dispute evidence URL cannot be recorded without a verified storage_path in complaint-evidence.';
  END IF;

  PERFORM set_config('app.disputing_resolution_id', p_complaint_id::text, true);
  IF v_has_storage_path THEN
    IF NOT public.verify_evidence_storage_object(p_storage_path, p_complaint_id, v_uid) THEN
      PERFORM set_config('app.disputing_resolution_id', '', true);
      RAISE EXCEPTION 'Dispute evidence must reference an existing object uploaded by you for this complaint in complaint-evidence storage.';
    END IF;

    INSERT INTO public.evidence (
      complaint_id, uploaded_by, evidence_type, file_url, storage_path, caption, mime_type, file_size_bytes
    )
    VALUES (
      p_complaint_id,
      v_uid,
      'dispute',
      p_storage_path,
      p_storage_path,
      v_clean_reason,
      p_mime_type,
      p_file_size_bytes
    );
  END IF;

  UPDATE public.complaints
  SET status = 'disputed',
      resolved_at = NULL
  WHERE id = p_complaint_id;

  INSERT INTO public.feedback (complaint_id, citizen_id, decision, rating, dispute_reason, comment)
  VALUES (p_complaint_id, v_complaint.citizen_id, 'disputed', 1, v_clean_reason, v_clean_reason);
  PERFORM set_config('app.disputing_resolution_id', '', true);

  PERFORM set_config('app.rpc_event_context', '1', true);
  INSERT INTO public.complaint_events (
    complaint_id, actor_id, actor_role, event_type, from_status, to_status, department_id, note
  )
  VALUES (
    p_complaint_id, v_uid, v_role, 'resolution_disputed', v_complaint.status, 'disputed', v_complaint.department_id,
    format('Citizen disputed resolution: %s. Routed to Administrator.', v_clean_reason)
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

CREATE OR REPLACE FUNCTION public.admin_review_dispute_tx(
  p_complaint_id UUID,
  p_action TEXT,
  p_target_department_id UUID DEFAULT NULL,
  p_note TEXT DEFAULT ''
)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  v_uid UUID := auth.uid();
  v_clean_note TEXT := trim(COALESCE(p_note, ''));
  v_complaint public.complaints;
  v_next_status TEXT;
BEGIN
  IF v_uid IS NULL OR public.current_user_role() IS DISTINCT FROM 'admin' OR NOT public.is_admin() THEN
    RAISE EXCEPTION 'Administrator privileges are required for this action.';
  END IF;

  IF p_action IS NULL OR p_action NOT IN ('reopen', 'reassign', 'uphold_closure') THEN
    RAISE EXCEPTION 'Unsupported dispute review action: %.', COALESCE(p_action, '<empty>');
  END IF;

  IF char_length(v_clean_note) < 5 THEN
    RAISE EXCEPTION 'Please enter an administrative review note.';
  END IF;

  SELECT * INTO v_complaint FROM public.complaints WHERE id = p_complaint_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Complaint not found.';
  END IF;

  IF v_complaint.status IS DISTINCT FROM 'disputed' THEN
    RAISE EXCEPTION 'Only disputed complaints can undergo dispute review.';
  END IF;

  IF p_action = 'reassign' THEN
    IF p_target_department_id IS NULL THEN
      RAISE EXCEPTION 'Select a target department.';
    END IF;
    PERFORM public.admin_reassign_complaint_tx(
      p_complaint_id,
      p_target_department_id,
      format('Dispute review reassignment: %s', v_clean_note)
    );
  ELSE
    v_next_status := CASE WHEN p_action = 'uphold_closure' THEN 'closed' ELSE 'in_progress' END;

    UPDATE public.complaints
    SET status = v_next_status,
        progress_percent = CASE WHEN v_next_status = 'closed' THEN 100 ELSE 50 END,
        resolved_at = CASE WHEN v_next_status = 'closed' THEN COALESCE(v_complaint.resolved_at, now()) ELSE NULL END,
        closed_at = CASE WHEN v_next_status = 'closed' THEN now() ELSE NULL END
    WHERE id = p_complaint_id;

    PERFORM set_config('app.rpc_event_context', '1', true);
    INSERT INTO public.complaint_events (
      complaint_id, actor_id, actor_role, event_type, from_status, to_status, department_id, note
    )
    VALUES (
      p_complaint_id, v_uid, 'admin',
      CASE WHEN p_action = 'uphold_closure' THEN 'dispute_closed_by_admin' ELSE 'dispute_reopened' END,
      v_complaint.status, v_next_status, v_complaint.department_id,
      format('Admin dispute review (%s): %s', p_action, v_clean_note)
    );
    PERFORM set_config('app.rpc_event_context', '', true);
  END IF;

  UPDATE public.feedback
  SET admin_reviewed_by = v_uid,
      admin_resolution_note = v_clean_note,
      reviewed_at = now()
  WHERE complaint_id = p_complaint_id
    AND decision = 'disputed'
    AND reviewed_at IS NULL;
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

REVOKE ALL ON FUNCTION public.handle_new_user() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.validate_coordinates(DOUBLE PRECISION, DOUBLE PRECISION) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.category_priority_defaults(TEXT) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.calculate_priority_score(INTEGER, INTEGER, INTEGER, TIMESTAMPTZ, TIMESTAMPTZ, TIMESTAMPTZ, NUMERIC) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.resolve_complaint_routing(TEXT, UUID) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.guard_profile_privilege_columns() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.prevent_complaint_event_mutation() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.guard_complaint_event_insert() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.guard_complaint_insert_fields() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.validate_complaint_transition() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.guard_assignment_insert() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.guard_assignment_update() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.guard_feedback_insert() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.verify_evidence_storage_object(TEXT, UUID, UUID) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.guard_evidence_insert() FROM PUBLIC, anon, authenticated;

REVOKE ALL ON FUNCTION public.current_user_role() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.current_user_role() TO authenticated;

REVOKE ALL ON FUNCTION public.current_user_department() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.current_user_department() TO authenticated;

REVOKE ALL ON FUNCTION public.is_citizen_owner(UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.is_citizen_owner(UUID) TO authenticated;

REVOKE ALL ON FUNCTION public.is_owning_officer_for_complaint(UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.is_owning_officer_for_complaint(UUID) TO authenticated;

REVOKE ALL ON FUNCTION public.is_officer_for_complaint(UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.is_officer_for_complaint(UUID) TO authenticated;

REVOKE ALL ON FUNCTION public.try_parse_uuid(TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.try_parse_uuid(TEXT) TO authenticated;

REVOKE ALL ON FUNCTION public.can_read_evidence_object(TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.can_read_evidence_object(TEXT) TO authenticated;

REVOKE ALL ON FUNCTION public.can_upload_evidence_object(TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.can_upload_evidence_object(TEXT) TO authenticated;

REVOKE ALL ON FUNCTION public.is_uncommitted_evidence_object(TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.is_uncommitted_evidence_object(TEXT) TO authenticated;

REVOKE ALL ON FUNCTION public.is_admin() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.is_admin() TO authenticated, anon;

REVOKE ALL ON FUNCTION public.submit_complaint_tx(TEXT, TEXT, TEXT, UUID, UUID, TEXT, DOUBLE PRECISION, DOUBLE PRECISION, INTEGER, INTEGER, INTEGER, NUMERIC, BOOLEAN, TEXT, TIMESTAMPTZ, TIMESTAMPTZ) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.submit_complaint_tx(TEXT, TEXT, TEXT, UUID, UUID, TEXT, DOUBLE PRECISION, DOUBLE PRECISION, INTEGER, INTEGER, INTEGER, NUMERIC, BOOLEAN, TEXT, TIMESTAMPTZ, TIMESTAMPTZ) TO authenticated;

REVOKE ALL ON FUNCTION public.accept_assignment_tx(UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.accept_assignment_tx(UUID) TO authenticated;

REVOKE ALL ON FUNCTION public.reject_assignment_tx(UUID, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.reject_assignment_tx(UUID, TEXT) TO authenticated;

REVOKE ALL ON FUNCTION public.start_work_tx(UUID, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.start_work_tx(UUID, TEXT) TO authenticated;

REVOKE ALL ON FUNCTION public.update_progress_tx(UUID, INTEGER, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.update_progress_tx(UUID, INTEGER, TEXT) TO authenticated;

REVOKE ALL ON FUNCTION public.add_inspection_note_tx(UUID, TEXT, TEXT, TEXT, INTEGER) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.add_inspection_note_tx(UUID, TEXT, TEXT, TEXT, INTEGER) TO authenticated;

REVOKE ALL ON FUNCTION public.request_transfer_tx(UUID, UUID, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.request_transfer_tx(UUID, UUID, TEXT) TO authenticated;

REVOKE ALL ON FUNCTION public.submit_completion_evidence_tx(UUID, TEXT, TEXT, TEXT, TEXT, INTEGER) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.submit_completion_evidence_tx(UUID, TEXT, TEXT, TEXT, TEXT, INTEGER) TO authenticated;

REVOKE ALL ON FUNCTION public.accept_transfer_tx(UUID, UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.accept_transfer_tx(UUID, UUID) TO authenticated;

REVOKE ALL ON FUNCTION public.reject_transfer_tx(UUID, UUID, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.reject_transfer_tx(UUID, UUID, TEXT) TO authenticated;

REVOKE ALL ON FUNCTION public.confirm_resolution_tx(UUID, INTEGER, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.confirm_resolution_tx(UUID, INTEGER, TEXT) TO authenticated;

REVOKE ALL ON FUNCTION public.dispute_resolution_tx(UUID, TEXT, TEXT, TEXT, TEXT, INTEGER) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.dispute_resolution_tx(UUID, TEXT, TEXT, TEXT, TEXT, INTEGER) TO authenticated;

REVOKE ALL ON FUNCTION public.admin_reassign_complaint_tx(UUID, UUID, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_reassign_complaint_tx(UUID, UUID, TEXT) TO authenticated;

REVOKE ALL ON FUNCTION public.admin_review_dispute_tx(UUID, TEXT, UUID, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_review_dispute_tx(UUID, TEXT, UUID, TEXT) TO authenticated;

REVOKE ALL ON FUNCTION public.admin_override_priority_tx(UUID, NUMERIC, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_override_priority_tx(UUID, NUMERIC, TEXT) TO authenticated;

REVOKE ALL ON FUNCTION public.admin_run_escalation_sweep_tx() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_run_escalation_sweep_tx() TO authenticated;

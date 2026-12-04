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
SET search_path = public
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
SET search_path = public
AS $$
  SELECT role FROM public.profiles WHERE id = auth.uid();
$$;

CREATE OR REPLACE FUNCTION public.current_user_department()
RETURNS UUID
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT department_id FROM public.profiles WHERE id = auth.uid();
$$;

CREATE OR REPLACE FUNCTION public.is_admin()
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT COALESCE(public.current_user_role() = 'admin', FALSE);
$$;

CREATE OR REPLACE FUNCTION public.is_citizen_owner(cid UUID)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.complaints c
    WHERE c.id = cid AND c.citizen_id = auth.uid()
  );
$$;

CREATE OR REPLACE FUNCTION public.is_officer_for_complaint(cid UUID)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.complaints c
    WHERE c.id = cid
      AND public.current_user_role() = 'officer'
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

-- Prevent non-admin users from altering their role or department_id
CREATE OR REPLACE FUNCTION public.guard_profile_privilege_columns()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF auth.uid() IS NOT NULL AND NOT public.is_admin() THEN
    IF NEW.role IS DISTINCT FROM OLD.role OR NEW.department_id IS DISTINCT FROM OLD.department_id THEN
      RAISE EXCEPTION 'Only administrators may change role or department assignment.';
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
AS $$
BEGIN
  RAISE EXCEPTION 'complaint_events is append-only and cannot be updated or deleted.';
END;
$$;

DROP TRIGGER IF EXISTS trg_complaint_events_immutable ON public.complaint_events;
CREATE TRIGGER trg_complaint_events_immutable
  BEFORE UPDATE OR DELETE ON public.complaint_events
  FOR EACH ROW EXECUTE FUNCTION public.prevent_complaint_event_mutation();

-- Backend enforcement of complaint lifecycle transitions & evidence-backed closure
CREATE OR REPLACE FUNCTION public.validate_complaint_transition()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  actor_role TEXT := COALESCE(public.current_user_role(), 'system');
  has_completion BOOLEAN := FALSE;
BEGIN
  IF NEW.status IS NOT DISTINCT FROM OLD.status THEN
    RETURN NEW;
  END IF;

  -- Allowed state transitions
  IF NOT (
    (OLD.status = 'submitted' AND NEW.status IN ('assigned', 'escalated')) OR
    (OLD.status = 'assigned' AND NEW.status IN ('accepted', 'assigned', 'escalated')) OR
    (OLD.status = 'accepted' AND NEW.status IN ('in_progress', 'assigned', 'escalated')) OR
    (OLD.status = 'in_progress' AND NEW.status IN ('awaiting_verification', 'assigned', 'escalated')) OR
    (OLD.status = 'awaiting_verification' AND NEW.status IN ('closed', 'disputed', 'escalated')) OR
    (OLD.status = 'disputed' AND NEW.status IN ('assigned', 'in_progress', 'escalated', 'closed')) OR
    (OLD.status = 'escalated' AND NEW.status IN ('assigned', 'in_progress', 'closed'))
  ) THEN
    RAISE EXCEPTION 'Invalid complaint status transition from % to %.', OLD.status, NEW.status;
  END IF;

  -- Officers cannot directly close a complaint
  IF NEW.status = 'closed' AND actor_role = 'officer' THEN
    RAISE EXCEPTION 'Officers cannot directly close complaints. Submit completion evidence for verification.';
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

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_validate_complaint_transition ON public.complaints;
CREATE TRIGGER trg_validate_complaint_transition
  BEFORE UPDATE ON public.complaints
  FOR EACH ROW EXECUTE FUNCTION public.validate_complaint_transition();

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
  FOR SELECT USING (TRUE);

DROP POLICY IF EXISTS "departments_admin_write" ON public.departments;
CREATE POLICY "departments_admin_write" ON public.departments
  FOR ALL USING (public.is_admin()) WITH CHECK (public.is_admin());

DROP POLICY IF EXISTS "areas_select_all" ON public.areas;
CREATE POLICY "areas_select_all" ON public.areas
  FOR SELECT USING (TRUE);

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
    citizen_id = auth.uid()
    OR public.is_officer_for_complaint(id)
    OR public.is_admin()
  );

DROP POLICY IF EXISTS "complaints_insert_citizen_or_admin" ON public.complaints;
CREATE POLICY "complaints_insert_citizen_or_admin" ON public.complaints
  FOR INSERT WITH CHECK (
    (citizen_id = auth.uid() AND public.current_user_role() = 'citizen')
    OR public.is_admin()
  );

DROP POLICY IF EXISTS "complaints_update_scoped" ON public.complaints;
CREATE POLICY "complaints_update_scoped" ON public.complaints
  FOR UPDATE USING (
    citizen_id = auth.uid()
    OR public.is_officer_for_complaint(id)
    OR public.is_admin()
  )
  WITH CHECK (
    citizen_id = auth.uid()
    OR public.is_officer_for_complaint(id)
    OR public.is_admin()
  );

-- Assignments:
DROP POLICY IF EXISTS "assignments_select_scoped" ON public.assignments;
CREATE POLICY "assignments_select_scoped" ON public.assignments
  FOR SELECT USING (
    public.is_citizen_owner(complaint_id)
    OR public.is_officer_for_complaint(complaint_id)
    OR public.is_admin()
  );

DROP POLICY IF EXISTS "assignments_insert_scoped" ON public.assignments;
CREATE POLICY "assignments_insert_scoped" ON public.assignments
  FOR INSERT WITH CHECK (
    public.is_citizen_owner(complaint_id)
    OR public.is_officer_for_complaint(complaint_id)
    OR public.is_admin()
  );

DROP POLICY IF EXISTS "assignments_update_scoped" ON public.assignments;
CREATE POLICY "assignments_update_scoped" ON public.assignments
  FOR UPDATE USING (
    public.is_officer_for_complaint(complaint_id)
    OR public.is_admin()
  )
  WITH CHECK (
    public.is_officer_for_complaint(complaint_id)
    OR public.is_admin()
  );

-- Complaint Events (append-only: SELECT + INSERT only, no UPDATE or DELETE)
DROP POLICY IF EXISTS "events_select_scoped" ON public.complaint_events;
CREATE POLICY "events_select_scoped" ON public.complaint_events
  FOR SELECT USING (
    public.is_citizen_owner(complaint_id)
    OR public.is_officer_for_complaint(complaint_id)
    OR public.is_admin()
  );

DROP POLICY IF EXISTS "events_insert_scoped" ON public.complaint_events;
CREATE POLICY "events_insert_scoped" ON public.complaint_events
  FOR INSERT WITH CHECK (
    actor_id = auth.uid()
    AND (
      public.is_citizen_owner(complaint_id)
      OR public.is_officer_for_complaint(complaint_id)
      OR public.is_admin()
    )
  );

-- Evidence
DROP POLICY IF EXISTS "evidence_select_scoped" ON public.evidence;
CREATE POLICY "evidence_select_scoped" ON public.evidence
  FOR SELECT USING (
    public.is_citizen_owner(complaint_id)
    OR public.is_officer_for_complaint(complaint_id)
    OR public.is_admin()
  );

DROP POLICY IF EXISTS "evidence_insert_scoped" ON public.evidence;
CREATE POLICY "evidence_insert_scoped" ON public.evidence
  FOR INSERT WITH CHECK (
    uploaded_by = auth.uid()
    AND (
      (public.is_citizen_owner(complaint_id) AND evidence_type IN ('submission', 'dispute'))
      OR (public.is_officer_for_complaint(complaint_id) AND evidence_type IN ('inspection', 'completion'))
      OR public.is_admin()
    )
  );

-- Feedback
DROP POLICY IF EXISTS "feedback_select_scoped" ON public.feedback;
CREATE POLICY "feedback_select_scoped" ON public.feedback
  FOR SELECT USING (
    public.is_citizen_owner(complaint_id)
    OR public.is_officer_for_complaint(complaint_id)
    OR public.is_admin()
  );

DROP POLICY IF EXISTS "feedback_insert_citizen" ON public.feedback;
CREATE POLICY "feedback_insert_citizen" ON public.feedback
  FOR INSERT WITH CHECK (
    citizen_id = auth.uid()
    AND public.is_citizen_owner(complaint_id)
  );

DROP POLICY IF EXISTS "feedback_update_admin" ON public.feedback;
CREATE POLICY "feedback_update_admin" ON public.feedback
  FOR UPDATE USING (public.is_admin())
  WITH CHECK (public.is_admin());

-- ============================================================================
-- STORAGE BUCKET & POLICIES (complaint-evidence)
-- ============================================================================
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
  'complaint-evidence',
  'complaint-evidence',
  TRUE,
  5242880,
  ARRAY['image/jpeg', 'image/png', 'image/webp']
)
ON CONFLICT (id) DO NOTHING;

DROP POLICY IF EXISTS "evidence_bucket_read" ON storage.objects;
CREATE POLICY "evidence_bucket_read" ON storage.objects
  FOR SELECT USING (bucket_id = 'complaint-evidence');

DROP POLICY IF EXISTS "evidence_bucket_upload" ON storage.objects;
CREATE POLICY "evidence_bucket_upload" ON storage.objects
  FOR INSERT WITH CHECK (
    bucket_id = 'complaint-evidence'
    AND auth.role() = 'authenticated'
    AND (storage.foldername(name))[1] = auth.uid()::text
  );

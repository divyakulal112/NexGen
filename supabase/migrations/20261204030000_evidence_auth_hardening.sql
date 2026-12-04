-- CivicLoop Incremental Migration (Version 20261204030000): Evidence Insert Authorization & Orphan-Read Hardening
-- Prerequisites: Run supabase/schema.sql, 20261204010000_security_and_rpc_hardening.sql,
-- and 20261204020000_admin_priority_override_and_transfer_locks.sql first.
-- Safe and idempotent without dropping tables or deleting existing data.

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

DROP POLICY IF EXISTS "evidence_bucket_delete_uncommitted" ON storage.objects;
CREATE POLICY "evidence_bucket_delete_uncommitted" ON storage.objects
  FOR DELETE TO authenticated USING (
    bucket_id = 'complaint-evidence'
    AND auth.role() = 'authenticated'
    AND array_length(storage.foldername(name), 1) = 2
    AND (storage.foldername(name))[1] = auth.uid()::text
    AND public.is_uncommitted_evidence_object(name)
  );

REVOKE ALL ON FUNCTION public.verify_evidence_storage_object(TEXT, UUID, UUID) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.guard_evidence_insert() FROM PUBLIC, anon, authenticated;

REVOKE ALL ON FUNCTION public.can_read_evidence_object(TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.can_read_evidence_object(TEXT) TO authenticated;

REVOKE ALL ON FUNCTION public.is_uncommitted_evidence_object(TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.is_uncommitted_evidence_object(TEXT) TO authenticated;

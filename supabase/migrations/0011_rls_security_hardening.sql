-- 0011_rls_security_hardening.sql
-- US-006: Endurecimiento de seguridad RLS, privilegios mínimos de esquema/columnas
-- y protección anti-suplantación en audit_events para service_role (BYPASSRLS).
--
-- Hallazgos atendidos de la auditoría US-006 sobre el catálogo PostgreSQL 17:
--   SEC-01 (Alta):  Impedir que service_role (BYPASSRLS) falsifique eventos de auditoría con actor_type = 'admin'.
--   SEC-02 (Alta):  Reemplazar las 17 políticas genéricas FOR ALL del Anillo 1 por políticas RLS explícitas
--                   por comando (SELECT/INSERT/UPDATE/DELETE) alineadas 1:1 con Capa A (GRANT/REVOKE).
--   SEC-03 (Media): Revocar USAGE en el esquema public a PUBLIC y anon (cierre perimetral completo de anon).
--   SEC-04 (Media): Restringir privilegios UPDATE por columna en capsules y production_jobs para separar
--                   responsabilidades de administrador vs. worker y proteger columnas inmutables.
--   SEC-05 (Alta):  Endurecer is_active_admin() y current_admin_profile_id() para rechazar explícitamente
--                   sesiones con rol activo/sesión service_role aunque se inyecten GUCs request.jwt.claim.*.

-- =============================================================================
-- SEC-05: Protección anti-spoofing de claims JWT en is_active_admin() y current_admin_profile_id()
-- =============================================================================

CREATE OR REPLACE FUNCTION public.is_active_admin()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
  SELECT
    session_user <> 'service_role'
    AND coalesce(current_setting('role', true), '') <> 'service_role'
    AND public.current_jwt_role() = 'authenticated'
    AND auth.uid() IS NOT NULL
    AND EXISTS (
      SELECT 1
      FROM public.admin_profiles ap
      WHERE ap.auth_user_id = auth.uid()
        AND ap.role = 'admin'
        AND ap.is_active = true
    );
$$;

CREATE OR REPLACE FUNCTION public.current_admin_profile_id()
RETURNS uuid
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_admin_id uuid;
BEGIN
  IF session_user = 'service_role'
     OR coalesce(current_setting('role', true), '') = 'service_role'
     OR public.current_jwt_role() <> 'authenticated'
     OR auth.uid() IS NULL THEN
    RETURN NULL;
  END IF;

  SELECT ap.id
    INTO v_admin_id
  FROM public.admin_profiles ap
  WHERE ap.auth_user_id = auth.uid()
    AND ap.role = 'admin'
    AND ap.is_active = true;

  RETURN v_admin_id;
END;
$$;

REVOKE ALL ON FUNCTION
  public.is_active_admin(),
  public.current_admin_profile_id()
FROM PUBLIC, anon, authenticated, service_role;

GRANT EXECUTE ON FUNCTION
  public.is_active_admin(),
  public.current_admin_profile_id()
TO authenticated, service_role;

-- =============================================================================
-- SEC-03: Cierre perimetral del esquema public para PUBLIC y anon
-- =============================================================================

REVOKE ALL ON SCHEMA public FROM PUBLIC, anon;
GRANT USAGE ON SCHEMA public TO authenticated, service_role;

-- =============================================================================
-- SEC-01: Protección anti-suplantación en public.audit_events (incluye service_role con BYPASSRLS)
-- =============================================================================

CREATE OR REPLACE FUNCTION public.guard_audit_events_insert()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public
AS $$
BEGIN
  IF current_user = 'service_role' THEN
    IF NEW.actor_type = 'admin' OR NEW.actor_id IS NOT NULL THEN
      RAISE EXCEPTION 'service_role no puede registrar eventos de auditoría suplantando a un administrador (actor_type=%, actor_id=%).',
        NEW.actor_type, NEW.actor_id
        USING ERRCODE = '42501';
    END IF;
  ELSIF current_user = 'authenticated' THEN
    IF NOT public.is_active_admin()
       OR NEW.actor_type <> 'admin'
       OR NEW.actor_id IS DISTINCT FROM public.current_admin_profile_id() THEN
      RAISE EXCEPTION 'Solo el administrador activo puede registrar eventos de auditoría propios.'
        USING ERRCODE = '42501';
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.guard_audit_events_insert()
  FROM PUBLIC, anon, authenticated, service_role;

DROP TRIGGER IF EXISTS trg_audit_events_actor_integrity ON public.audit_events;
CREATE TRIGGER trg_audit_events_actor_integrity
  BEFORE INSERT ON public.audit_events
  FOR EACH ROW
  EXECUTE FUNCTION public.guard_audit_events_insert();

-- =============================================================================
-- SEC-02: Reemplazo de políticas FOR ALL por políticas RLS explícitas por comando
-- =============================================================================

DO $$
DECLARE
  v_tbl text;
BEGIN
  -- 1) Tablas de solo lectura + inserción para authenticated (sin UPDATE ni DELETE en RLS).
  FOREACH v_tbl IN ARRAY ARRAY[
    'character_versions',
    'news_verifications',
    'capsule_versions',
    'deliverable_versions'
  ]
  LOOP
    EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', v_tbl || '_admin_all', v_tbl);
    EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', v_tbl || '_admin_select', v_tbl);
    EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', v_tbl || '_admin_insert', v_tbl);

    EXECUTE format(
      'CREATE POLICY %I ON public.%I FOR SELECT TO authenticated USING (public.is_active_admin())',
      v_tbl || '_admin_select',
      v_tbl
    );
    EXECUTE format(
      'CREATE POLICY %I ON public.%I FOR INSERT TO authenticated WITH CHECK (public.is_active_admin())',
      v_tbl || '_admin_insert',
      v_tbl
    );
  END LOOP;

  -- 2) Tablas operativas con SELECT + INSERT + UPDATE para authenticated (sin DELETE en RLS).
  FOREACH v_tbl IN ARRAY ARRAY[
    'provider_configs',
    'media_assets',
    'characters',
    'editorial_sources',
    'news_items',
    'editions',
    'script_versions',
    'production_jobs',
    'capsules',
    'publication_targets',
    'publications',
    'editorial_corrections'
  ]
  LOOP
    EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', v_tbl || '_admin_all', v_tbl);
    EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', v_tbl || '_admin_select', v_tbl);
    EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', v_tbl || '_admin_insert', v_tbl);
    EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', v_tbl || '_admin_update', v_tbl);

    EXECUTE format(
      'CREATE POLICY %I ON public.%I FOR SELECT TO authenticated USING (public.is_active_admin())',
      v_tbl || '_admin_select',
      v_tbl
    );
    EXECUTE format(
      'CREATE POLICY %I ON public.%I FOR INSERT TO authenticated WITH CHECK (public.is_active_admin())',
      v_tbl || '_admin_insert',
      v_tbl
    );
    EXECUTE format(
      'CREATE POLICY %I ON public.%I FOR UPDATE TO authenticated USING (public.is_active_admin()) WITH CHECK (public.is_active_admin())',
      v_tbl || '_admin_update',
      v_tbl
    );
  END LOOP;

  -- 3) Única tabla con DELETE permitido para authenticated (antes de bloqueo por trg_rundown_segments_lock).
  DROP POLICY IF EXISTS rundown_segments_admin_all ON public.rundown_segments;
  DROP POLICY IF EXISTS rundown_segments_admin_select ON public.rundown_segments;
  DROP POLICY IF EXISTS rundown_segments_admin_insert ON public.rundown_segments;
  DROP POLICY IF EXISTS rundown_segments_admin_update ON public.rundown_segments;
  DROP POLICY IF EXISTS rundown_segments_admin_delete ON public.rundown_segments;

  CREATE POLICY rundown_segments_admin_select ON public.rundown_segments
    FOR SELECT TO authenticated USING (public.is_active_admin());
  CREATE POLICY rundown_segments_admin_insert ON public.rundown_segments
    FOR INSERT TO authenticated WITH CHECK (public.is_active_admin());
  CREATE POLICY rundown_segments_admin_update ON public.rundown_segments
    FOR UPDATE TO authenticated
    USING (public.is_active_admin())
    WITH CHECK (public.is_active_admin());
  CREATE POLICY rundown_segments_admin_delete ON public.rundown_segments
    FOR DELETE TO authenticated USING (public.is_active_admin());
END;
$$;

-- =============================================================================
-- SEC-04: Privilegios UPDATE mínimos por columna en capsules y production_jobs
-- =============================================================================

-- capsules: proteger columnas inmutables de identidad y linaje (id, edition_id, rundown_segment_id, created_at).
REVOKE UPDATE ON public.capsules FROM authenticated, service_role;
GRANT UPDATE (status, active_version_id) ON public.capsules TO authenticated, service_role;

-- production_jobs: separar control editorial (admin) de telemetría de ejecución (worker).
REVOKE UPDATE ON public.production_jobs FROM authenticated, service_role;
GRANT UPDATE (status, priority, provider_config_id, next_retry_at)
  ON public.production_jobs TO authenticated;
GRANT UPDATE (
  status,
  attempt_count,
  next_retry_at,
  locked_at,
  worker_id,
  output_payload,
  checkpoint_payload,
  error_code,
  error_message,
  started_at,
  finished_at
) ON public.production_jobs TO service_role;

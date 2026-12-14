-- 0016_source_verification_reports.sql
-- US-012: Verificación de fuentes independientes, detección de inconsistencias,
-- políticas configurables de umbral de disparo y reportes ReporteVerificacion versionados
-- e inmutables en el expediente editorial (FR-09, FR-21, FR-22).

-- =============================================================================
-- 1. public.editorial_verification_policies (umbral configurable versionado)
-- =============================================================================

CREATE TABLE public.editorial_verification_policies (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  version_number int NOT NULL UNIQUE CHECK (version_number >= 1),
  is_active boolean NOT NULL DEFAULT false,
  min_composite_priority numeric(5, 2) NOT NULL DEFAULT 65.00
    CHECK (min_composite_priority >= 0 AND min_composite_priority <= 100),
  min_social_impact int NOT NULL DEFAULT 70
    CHECK (min_social_impact >= 0 AND min_social_impact <= 100),
  min_independent_sources int NOT NULL DEFAULT 2
    CHECK (min_independent_sources >= 2 AND min_independent_sources <= 10),
  require_url_resolution boolean NOT NULL DEFAULT true,
  change_reason text NOT NULL CHECK (length(trim(change_reason)) > 0),
  -- Nullable únicamente para la semilla inicial v1.
  created_by uuid REFERENCES public.admin_profiles(id) ON DELETE RESTRICT,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX uq_verification_policies_single_active
  ON public.editorial_verification_policies (is_active)
  WHERE is_active = true;

-- Semilla inicial v1: dispara verificación con prioridad >= 65 o impacto social >= 70, mínimo 2 fuentes independientes.
INSERT INTO public.editorial_verification_policies (
  version_number,
  is_active,
  min_composite_priority,
  min_social_impact,
  min_independent_sources,
  require_url_resolution,
  change_reason,
  created_by
) VALUES (
  1,
  true,
  65.00,
  70,
  2,
  true,
  'Política inicial US-012: prioridad >= 65 o impacto social >= 70 y mínimo 2 fuentes independientes.',
  NULL
) ON CONFLICT (version_number) DO NOTHING;

CREATE OR REPLACE FUNCTION public.guard_verification_policies()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_admin_id uuid;
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'No se permite eliminar editorial_verification_policies; el historial de umbrales es inmutable.'
      USING ERRCODE = '42501';
  END IF;

  IF current_user = 'service_role' THEN
    RAISE EXCEPTION 'service_role no puede crear ni modificar políticas de umbral de verificación.'
      USING ERRCODE = '42501';
  END IF;

  IF current_user = 'authenticated' THEN
    v_admin_id := public.current_admin_profile_id();
    IF v_admin_id IS NULL THEN
      RAISE EXCEPTION 'Solo el administrador humano activo puede configurar umbrales de verificación.'
        USING ERRCODE = '42501';
    END IF;

    IF TG_OP = 'INSERT' AND NEW.created_by IS DISTINCT FROM v_admin_id THEN
      RAISE EXCEPTION 'created_by debe corresponder al administrador humano autenticado activo.'
        USING ERRCODE = '42501';
    END IF;
  END IF;

  IF TG_OP = 'UPDATE' THEN
    IF NEW.version_number IS DISTINCT FROM OLD.version_number
       OR NEW.min_composite_priority IS DISTINCT FROM OLD.min_composite_priority
       OR NEW.min_social_impact IS DISTINCT FROM OLD.min_social_impact
       OR NEW.min_independent_sources IS DISTINCT FROM OLD.min_independent_sources
       OR NEW.require_url_resolution IS DISTINCT FROM OLD.require_url_resolution
       OR NEW.change_reason IS DISTINCT FROM OLD.change_reason
       OR NEW.created_by IS DISTINCT FROM OLD.created_by
       OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
      RAISE EXCEPTION 'Las versiones de editorial_verification_policies son inmutables; crea una nueva versión.'
        USING ERRCODE = '42501';
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

CREATE TRIGGER trg_verification_policies_guard
  BEFORE INSERT OR UPDATE OR DELETE ON public.editorial_verification_policies
  FOR EACH ROW
  EXECUTE FUNCTION public.guard_verification_policies();

-- =============================================================================
-- 2. public.dossier_verification_reports (ReporteVerificacion versionado append-only)
-- =============================================================================

CREATE TABLE public.dossier_verification_reports (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  dossier_id uuid NOT NULL REFERENCES public.editorial_dossiers(id) ON DELETE RESTRICT,
  news_item_id uuid NOT NULL REFERENCES public.news_items(id) ON DELETE RESTRICT,
  report_version int NOT NULL CHECK (report_version >= 1),
  parent_report_id uuid REFERENCES public.dossier_verification_reports(id) ON DELETE RESTRICT,
  trigger_mode text NOT NULL CHECK (trigger_mode IN ('threshold', 'manual')),
  policy_id uuid NOT NULL REFERENCES public.editorial_verification_policies(id) ON DELETE RESTRICT,
  policy_version int NOT NULL CHECK (policy_version >= 1),
  news_content_sha256 text NOT NULL CHECK (public.is_valid_sha256(news_content_sha256)),
  verification_status text NOT NULL CHECK (
    verification_status IN ('verificado', 'con_inconsistencias', 'verificacion_insuficiente')
  ),
  independent_sources_count int NOT NULL DEFAULT 0 CHECK (independent_sources_count >= 0),
  minimum_sources_required int NOT NULL DEFAULT 2 CHECK (minimum_sources_required >= 2),
  sources_consulted jsonb NOT NULL DEFAULT '[]'::jsonb
    CHECK (jsonb_typeof(sources_consulted) = 'array'),
  claims_report jsonb NOT NULL DEFAULT '[]'::jsonb
    CHECK (jsonb_typeof(claims_report) = 'array'),
  inconsistencies jsonb NOT NULL DEFAULT '[]'::jsonb
    CHECK (jsonb_typeof(inconsistencies) = 'array'),
  summary text NOT NULL CHECK (length(trim(summary)) > 0),
  insufficient_reason text,
  report_payload jsonb NOT NULL DEFAULT '{}'::jsonb
    CHECK (jsonb_typeof(report_payload) = 'object'),
  provider_config_id uuid REFERENCES public.provider_configs(id) ON DELETE RESTRICT,
  provider_code text NOT NULL DEFAULT 'deterministic-verifier' CHECK (length(trim(provider_code)) > 0),
  model_name text NOT NULL DEFAULT 'verifier-v1.0.0' CHECK (length(trim(model_name)) > 0),
  cost_usd numeric(12, 6) NOT NULL DEFAULT 0 CHECK (cost_usd >= 0),
  generated_by_actor_type text NOT NULL CHECK (generated_by_actor_type IN ('admin', 'worker', 'ai')),
  generated_by_admin_id uuid REFERENCES public.admin_profiles(id) ON DELETE RESTRICT,
  generated_by_job_id uuid REFERENCES public.production_jobs(id) ON DELETE RESTRICT,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (dossier_id, report_version),
  CHECK (parent_report_id IS NULL OR parent_report_id <> id),
  -- Guardrail duro en BD: sin >= minimum_sources_required fuentes independientes, jamás inferir veracidad.
  CHECK (
    independent_sources_count >= minimum_sources_required
    OR (
      verification_status = 'verificacion_insuficiente'
      AND insufficient_reason IS NOT NULL
      AND length(trim(insufficient_reason)) > 0
    )
  ),
  -- Si hay inconsistencias detectadas y fuentes suficientes, no puede marcarse como 'verificado'.
  CHECK (
    jsonb_array_length(inconsistencies) = 0
    OR verification_status <> 'verificado'
  )
);

CREATE INDEX idx_dossier_verification_reports_dossier_ver
  ON public.dossier_verification_reports (dossier_id, report_version DESC);

CREATE INDEX idx_dossier_verification_reports_news_status
  ON public.dossier_verification_reports (news_item_id, verification_status, created_at DESC);

CREATE TRIGGER trg_dossier_verification_reports_append_only
  BEFORE UPDATE OR DELETE ON public.dossier_verification_reports
  FOR EACH ROW
  EXECUTE FUNCTION public.enforce_append_only();

CREATE OR REPLACE FUNCTION public.guard_dossier_verification_reports_insert()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_dossier_news_id uuid;
  v_parent_dossier uuid;
  v_parent_ver int;
  v_admin_id uuid;
BEGIN
  SELECT news_item_id INTO v_dossier_news_id
  FROM public.editorial_dossiers
  WHERE id = NEW.dossier_id;

  IF v_dossier_news_id IS DISTINCT FROM NEW.news_item_id THEN
    RAISE EXCEPTION 'dossier_id y news_item_id deben corresponder al mismo expediente editorial.'
      USING ERRCODE = '23514';
  END IF;

  IF NEW.parent_report_id IS NOT NULL THEN
    SELECT dossier_id, report_version
      INTO v_parent_dossier, v_parent_ver
    FROM public.dossier_verification_reports
    WHERE id = NEW.parent_report_id;

    IF v_parent_dossier IS DISTINCT FROM NEW.dossier_id OR v_parent_ver >= NEW.report_version THEN
      RAISE EXCEPTION 'parent_report_id inválido en dossier_verification_reports.'
        USING ERRCODE = '23514';
    END IF;
  END IF;

  IF current_user = 'service_role' THEN
    IF NEW.generated_by_admin_id IS NOT NULL OR NEW.generated_by_actor_type = 'admin' THEN
      RAISE EXCEPTION 'service_role no puede atribuir un reporte de verificación a un administrador humano.'
        USING ERRCODE = '42501';
    END IF;
  ELSIF current_user = 'authenticated' THEN
    v_admin_id := public.current_admin_profile_id();
    IF v_admin_id IS NULL THEN
      RAISE EXCEPTION 'Solo el administrador humano activo puede registrar reportes de verificación desde la app.'
        USING ERRCODE = '42501';
    END IF;
    IF NEW.generated_by_admin_id IS NOT NULL AND NEW.generated_by_admin_id IS DISTINCT FROM v_admin_id THEN
      RAISE EXCEPTION 'generated_by_admin_id debe coincidir con el administrador autenticado activo.'
        USING ERRCODE = '42501';
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

CREATE TRIGGER trg_dossier_verification_reports_insert
  BEFORE INSERT ON public.dossier_verification_reports
  FOR EACH ROW
  EXECUTE FUNCTION public.guard_dossier_verification_reports_insert();

-- =============================================================================
-- 3. Columnas aditivas en public.news_items (sin tocar selection_gate ni contenido original)
-- =============================================================================

ALTER TABLE public.news_items
  ADD COLUMN IF NOT EXISTS verification_status text CHECK (
    verification_status IS NULL OR verification_status IN (
      'pendiente',
      'verificado',
      'con_inconsistencias',
      'verificacion_insuficiente'
    )
  ),
  ADD COLUMN IF NOT EXISTS latest_verification_report_id uuid
    REFERENCES public.dossier_verification_reports(id) ON DELETE RESTRICT;

CREATE INDEX IF NOT EXISTS idx_news_items_verification_status
  ON public.news_items (verification_status, ai_priority DESC NULLS LAST)
  WHERE duplicate_of_news_item_id IS NULL;

-- =============================================================================
-- 4. CAPA A: Privilegios mínimos SQL (cero permisos a PUBLIC y anon)
-- =============================================================================

REVOKE ALL ON
  public.editorial_verification_policies,
  public.dossier_verification_reports
FROM PUBLIC, anon, authenticated, service_role;

REVOKE ALL ON FUNCTION
  public.guard_verification_policies(),
  public.guard_dossier_verification_reports_insert()
FROM PUBLIC, anon, authenticated, service_role;

-- editorial_verification_policies: solo admin crea versiones y desactiva la previa; worker solo lee.
GRANT SELECT, INSERT ON public.editorial_verification_policies TO authenticated;
GRANT UPDATE (is_active) ON public.editorial_verification_policies TO authenticated;
GRANT SELECT ON public.editorial_verification_policies TO service_role;

-- dossier_verification_reports: append-only (SELECT + INSERT para admin y worker; sin UPDATE ni DELETE).
GRANT SELECT, INSERT ON public.dossier_verification_reports TO authenticated, service_role;

-- Columnas de estado de verificación en news_items (NUNCA selection_gate, title ni summary).
GRANT UPDATE (verification_status, latest_verification_report_id)
  ON public.news_items TO authenticated, service_role;

-- =============================================================================
-- 5. CAPA B: Políticas RLS explícitas por comando (SEC-02: cero FOR ALL, cero DELETE)
-- =============================================================================

ALTER TABLE public.editorial_verification_policies ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.dossier_verification_reports ENABLE ROW LEVEL SECURITY;

CREATE POLICY verification_policies_admin_select ON public.editorial_verification_policies
  FOR SELECT TO authenticated USING (public.is_active_admin());
CREATE POLICY verification_policies_admin_insert ON public.editorial_verification_policies
  FOR INSERT TO authenticated WITH CHECK (public.is_active_admin());
CREATE POLICY verification_policies_admin_update ON public.editorial_verification_policies
  FOR UPDATE TO authenticated
  USING (public.is_active_admin())
  WITH CHECK (public.is_active_admin());

CREATE POLICY dossier_verification_reports_admin_select ON public.dossier_verification_reports
  FOR SELECT TO authenticated USING (public.is_active_admin());
CREATE POLICY dossier_verification_reports_admin_insert ON public.dossier_verification_reports
  FOR INSERT TO authenticated WITH CHECK (public.is_active_admin());

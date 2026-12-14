-- 0017_no_filler_rundown_control.sql
-- US-013: Control de contenido y ausencia de relleno en la escaleta (FR-10, FR-11).
-- Umbrales configurables versionados por sección y registro inmutable de propuestas
-- editoriales (contexto, seguimiento, servicio público y reducción/redistribución de tiempo).

-- =============================================================================
-- 1. public.editorial_section_coverage_policies (umbrales configurables versionados)
-- =============================================================================

CREATE TABLE public.editorial_section_coverage_policies (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  version_number int NOT NULL UNIQUE CHECK (version_number >= 1),
  is_active boolean NOT NULL DEFAULT false,
  min_qualified_news_per_section int NOT NULL DEFAULT 2
    CHECK (min_qualified_news_per_section >= 1 AND min_qualified_news_per_section <= 20),
  min_composite_priority numeric(5, 2) NOT NULL DEFAULT 55.00
    CHECK (min_composite_priority >= 0 AND min_composite_priority <= 100),
  min_reliability_score int NOT NULL DEFAULT 50
    CHECK (min_reliability_score >= 0 AND min_reliability_score <= 100),
  exclude_low_reliability boolean NOT NULL DEFAULT true,
  default_section_duration_sec int NOT NULL DEFAULT 120
    CHECK (default_section_duration_sec >= 30 AND default_section_duration_sec <= 900),
  min_reduced_duration_sec int NOT NULL DEFAULT 45
    CHECK (min_reduced_duration_sec >= 15 AND min_reduced_duration_sec < default_section_duration_sec),
  reduction_ratio numeric(4, 2) NOT NULL DEFAULT 0.50
    CHECK (reduction_ratio > 0.10 AND reduction_ratio < 0.95),
  section_keys text[] NOT NULL DEFAULT ARRAY[
    'nacional',
    'queretaro',
    'cdmx_edomex',
    'economia',
    'internacional',
    'sociedad_servicios'
  ]::text[] CHECK (cardinality(section_keys) >= 1),
  change_reason text NOT NULL CHECK (length(trim(change_reason)) > 0),
  -- Nullable únicamente para la semilla inicial v1.
  created_by uuid REFERENCES public.admin_profiles(id) ON DELETE RESTRICT,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX uq_section_coverage_policies_single_active
  ON public.editorial_section_coverage_policies (is_active)
  WHERE is_active = true;

INSERT INTO public.editorial_section_coverage_policies (
  version_number,
  is_active,
  min_qualified_news_per_section,
  min_composite_priority,
  min_reliability_score,
  exclude_low_reliability,
  default_section_duration_sec,
  min_reduced_duration_sec,
  reduction_ratio,
  change_reason,
  created_by
) VALUES (
  1,
  true,
  2,
  55.00,
  50,
  true,
  120,
  45,
  0.50,
  'Política inicial US-013: mínimo 2 noticias calificadas (>= 55 prioridad, >= 50 confiabilidad) por sección para evitar relleno.',
  NULL
) ON CONFLICT (version_number) DO NOTHING;

CREATE OR REPLACE FUNCTION public.guard_section_coverage_policies()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_admin_id uuid;
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'No se permite eliminar editorial_section_coverage_policies; el historial de umbrales es inmutable.'
      USING ERRCODE = '42501';
  END IF;

  IF current_user = 'service_role' THEN
    RAISE EXCEPTION 'service_role no puede crear ni modificar políticas de cobertura de escaleta.'
      USING ERRCODE = '42501';
  END IF;

  IF current_user = 'authenticated' THEN
    v_admin_id := public.current_admin_profile_id();
    IF v_admin_id IS NULL THEN
      RAISE EXCEPTION 'Solo el administrador humano activo puede configurar umbrales de cobertura.'
        USING ERRCODE = '42501';
    END IF;

    IF TG_OP = 'INSERT' AND NEW.created_by IS DISTINCT FROM v_admin_id THEN
      RAISE EXCEPTION 'created_by debe corresponder al administrador humano autenticado activo.'
        USING ERRCODE = '42501';
    END IF;
  END IF;

  IF TG_OP = 'UPDATE' THEN
    IF NEW.version_number IS DISTINCT FROM OLD.version_number
       OR NEW.min_qualified_news_per_section IS DISTINCT FROM OLD.min_qualified_news_per_section
       OR NEW.min_composite_priority IS DISTINCT FROM OLD.min_composite_priority
       OR NEW.min_reliability_score IS DISTINCT FROM OLD.min_reliability_score
       OR NEW.exclude_low_reliability IS DISTINCT FROM OLD.exclude_low_reliability
       OR NEW.default_section_duration_sec IS DISTINCT FROM OLD.default_section_duration_sec
       OR NEW.min_reduced_duration_sec IS DISTINCT FROM OLD.min_reduced_duration_sec
       OR NEW.reduction_ratio IS DISTINCT FROM OLD.reduction_ratio
       OR NEW.section_keys IS DISTINCT FROM OLD.section_keys
       OR NEW.change_reason IS DISTINCT FROM OLD.change_reason
       OR NEW.created_by IS DISTINCT FROM OLD.created_by
       OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
      RAISE EXCEPTION 'Las versiones de editorial_section_coverage_policies son inmutables; crea una nueva versión.'
        USING ERRCODE = '42501';
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

CREATE TRIGGER trg_section_coverage_policies_guard
  BEFORE INSERT OR UPDATE OR DELETE ON public.editorial_section_coverage_policies
  FOR EACH ROW
  EXECUTE FUNCTION public.guard_section_coverage_policies();

-- =============================================================================
-- 2. public.rundown_coverage_proposals (propuestas sin relleno, append-only)
-- =============================================================================

CREATE TABLE public.rundown_coverage_proposals (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  edition_id uuid REFERENCES public.editions(id) ON DELETE RESTRICT,
  dossier_id uuid REFERENCES public.editorial_dossiers(id) ON DELETE RESTRICT,
  news_item_id uuid REFERENCES public.news_items(id) ON DELETE RESTRICT,
  section_key text NOT NULL CHECK (length(trim(section_key)) > 0),
  policy_id uuid NOT NULL REFERENCES public.editorial_section_coverage_policies(id) ON DELETE RESTRICT,
  policy_version int NOT NULL CHECK (policy_version >= 1),
  coverage_status text NOT NULL CHECK (
    coverage_status IN ('suficiente', 'cobertura_insuficiente')
  ),
  qualified_news_count int NOT NULL DEFAULT 0 CHECK (qualified_news_count >= 0),
  weak_news_count int NOT NULL DEFAULT 0 CHECK (weak_news_count >= 0),
  total_candidates_count int NOT NULL DEFAULT 0 CHECK (total_candidates_count >= 0),
  coverage_reason text NOT NULL CHECK (length(trim(coverage_reason)) > 0),
  alternatives jsonb NOT NULL DEFAULT '[]'::jsonb
    CHECK (jsonb_typeof(alternatives) = 'array'),
  duration_reduction_proposal jsonb
    CHECK (duration_reduction_proposal IS NULL OR jsonb_typeof(duration_reduction_proposal) = 'object'),
  approval_gate text NOT NULL DEFAULT 'awaiting_approval' CHECK (
    approval_gate IN ('awaiting_approval', 'approved', 'rejected')
  ),
  provider_config_id uuid REFERENCES public.provider_configs(id) ON DELETE RESTRICT,
  provider_code text NOT NULL DEFAULT 'deterministic-coverage-guard' CHECK (length(trim(provider_code)) > 0),
  model_name text NOT NULL DEFAULT 'no-filler-v1.0.0' CHECK (length(trim(model_name)) > 0),
  cost_usd numeric(12, 6) NOT NULL DEFAULT 0 CHECK (cost_usd >= 0),
  generated_by_actor_type text NOT NULL CHECK (generated_by_actor_type IN ('admin', 'worker', 'ai')),
  generated_by_admin_id uuid REFERENCES public.admin_profiles(id) ON DELETE RESTRICT,
  generated_by_job_id uuid REFERENCES public.production_jobs(id) ON DELETE RESTRICT,
  created_at timestamptz NOT NULL DEFAULT now(),
  -- Regla dura: si cobertura es insuficiente debe incluir alternativas y propuesta de reducción; si es suficiente no se activa.
  CHECK (
    (coverage_status = 'cobertura_insuficiente' AND jsonb_array_length(alternatives) >= 1 AND duration_reduction_proposal IS NOT NULL)
    OR
    (coverage_status = 'suficiente' AND jsonb_array_length(alternatives) = 0 AND duration_reduction_proposal IS NULL)
  )
);

CREATE INDEX idx_rundown_coverage_proposals_section_time
  ON public.rundown_coverage_proposals (section_key, created_at DESC);

CREATE INDEX idx_rundown_coverage_proposals_dossier
  ON public.rundown_coverage_proposals (dossier_id, created_at DESC)
  WHERE dossier_id IS NOT NULL;

CREATE TRIGGER trg_rundown_coverage_proposals_append_only
  BEFORE UPDATE OR DELETE ON public.rundown_coverage_proposals
  FOR EACH ROW
  EXECUTE FUNCTION public.enforce_append_only();

CREATE OR REPLACE FUNCTION public.guard_rundown_coverage_proposals_insert()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_dossier_news_id uuid;
  v_admin_id uuid;
BEGIN
  -- Las propuestas de cobertura/reducción nacen siempre pendientes de aprobación humana (FR-11 / US-008).
  IF NEW.approval_gate <> 'awaiting_approval' THEN
    RAISE EXCEPTION 'Las propuestas de cobertura de escaleta deben registrarse con approval_gate = awaiting_approval.'
      USING ERRCODE = '42501';
  END IF;

  IF NEW.dossier_id IS NOT NULL AND NEW.news_item_id IS NOT NULL THEN
    SELECT news_item_id INTO v_dossier_news_id
    FROM public.editorial_dossiers
    WHERE id = NEW.dossier_id;

    IF v_dossier_news_id IS DISTINCT FROM NEW.news_item_id THEN
      RAISE EXCEPTION 'dossier_id y news_item_id deben corresponder al mismo expediente editorial.'
        USING ERRCODE = '23514';
    END IF;
  END IF;

  IF current_user = 'service_role' THEN
    IF NEW.generated_by_admin_id IS NOT NULL OR NEW.generated_by_actor_type = 'admin' THEN
      RAISE EXCEPTION 'service_role no puede atribuir una propuesta de cobertura a un administrador humano.'
        USING ERRCODE = '42501';
    END IF;
  ELSIF current_user = 'authenticated' THEN
    v_admin_id := public.current_admin_profile_id();
    IF v_admin_id IS NULL THEN
      RAISE EXCEPTION 'Solo el administrador humano activo puede registrar propuestas de cobertura desde la app.'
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

CREATE TRIGGER trg_rundown_coverage_proposals_insert
  BEFORE INSERT ON public.rundown_coverage_proposals
  FOR EACH ROW
  EXECUTE FUNCTION public.guard_rundown_coverage_proposals_insert();

-- =============================================================================
-- 3. CAPA A: Privilegios mínimos SQL (cero permisos a PUBLIC y anon)
-- =============================================================================

REVOKE ALL ON
  public.editorial_section_coverage_policies,
  public.rundown_coverage_proposals
FROM PUBLIC, anon, authenticated, service_role;

REVOKE ALL ON FUNCTION
  public.guard_section_coverage_policies(),
  public.guard_rundown_coverage_proposals_insert()
FROM PUBLIC, anon, authenticated, service_role;

-- editorial_section_coverage_policies: solo admin crea nuevas versiones y desactiva la anterior; worker solo lee.
GRANT SELECT, INSERT ON public.editorial_section_coverage_policies TO authenticated;
GRANT UPDATE (is_active) ON public.editorial_section_coverage_policies TO authenticated;
GRANT SELECT ON public.editorial_section_coverage_policies TO service_role;

-- rundown_coverage_proposals: append-only (SELECT + INSERT para admin y worker; sin UPDATE ni DELETE).
GRANT SELECT, INSERT ON public.rundown_coverage_proposals TO authenticated, service_role;

-- =============================================================================
-- 4. CAPA B: Políticas RLS explícitas por comando (SEC-02: cero FOR ALL, cero DELETE)
-- =============================================================================

ALTER TABLE public.editorial_section_coverage_policies ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.rundown_coverage_proposals ENABLE ROW LEVEL SECURITY;

CREATE POLICY section_coverage_policies_admin_select ON public.editorial_section_coverage_policies
  FOR SELECT TO authenticated USING (public.is_active_admin());
CREATE POLICY section_coverage_policies_admin_insert ON public.editorial_section_coverage_policies
  FOR INSERT TO authenticated WITH CHECK (public.is_active_admin());
CREATE POLICY section_coverage_policies_admin_update ON public.editorial_section_coverage_policies
  FOR UPDATE TO authenticated
  USING (public.is_active_admin())
  WITH CHECK (public.is_active_admin());

CREATE POLICY rundown_coverage_proposals_admin_select ON public.rundown_coverage_proposals
  FOR SELECT TO authenticated USING (public.is_active_admin());
CREATE POLICY rundown_coverage_proposals_admin_insert ON public.rundown_coverage_proposals
  FOR INSERT TO authenticated WITH CHECK (public.is_active_admin());

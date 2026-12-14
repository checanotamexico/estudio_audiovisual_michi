-- 0019_editorial_updates_and_corrections.sql
-- US-014: Monitoreo de actualizaciones posteriores, propuestas estructuradas PropuestaCorreccion,
-- identificación de publicaciones/versiones afectadas y aplicación exclusiva tras aprobación humana
-- generando una nueva versión trazable del expediente (FR-22, FR-15, FR-21).

-- =============================================================================
-- 1. public.editorial_update_monitor_policies (umbral configurable versionado)
-- =============================================================================

CREATE TABLE public.editorial_update_monitor_policies (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  version_number int NOT NULL UNIQUE CHECK (version_number >= 1),
  is_active boolean NOT NULL DEFAULT false,
  min_relevance_score int NOT NULL DEFAULT 45
    CHECK (min_relevance_score >= 0 AND min_relevance_score <= 100),
  monitored_lifecycle_statuses text[] NOT NULL DEFAULT ARRAY[
    'selected_approved',
    'scripted',
    'produced',
    'published'
  ]::text[] CHECK (cardinality(monitored_lifecycle_statuses) >= 1),
  auto_flag_source_corrections boolean NOT NULL DEFAULT true,
  change_reason text NOT NULL CHECK (length(trim(change_reason)) > 0),
  -- Nullable únicamente para la semilla inicial v1.
  created_by uuid REFERENCES public.admin_profiles(id) ON DELETE RESTRICT,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX uq_update_monitor_policies_single_active
  ON public.editorial_update_monitor_policies (is_active)
  WHERE is_active = true;

INSERT INTO public.editorial_update_monitor_policies (
  version_number,
  is_active,
  min_relevance_score,
  auto_flag_source_corrections,
  change_reason,
  created_by
) VALUES (
  1,
  true,
  45,
  true,
  'Política inicial US-014: umbral de relevancia >= 45/100 y prioridad automática a correcciones de la fuente original.',
  NULL
) ON CONFLICT (version_number) DO NOTHING;

CREATE OR REPLACE FUNCTION public.guard_update_monitor_policies()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_admin_id uuid;
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'No se permite eliminar editorial_update_monitor_policies; el historial de umbrales es inmutable.'
      USING ERRCODE = '42501';
  END IF;

  IF current_user = 'service_role' THEN
    RAISE EXCEPTION 'service_role no puede crear ni modificar políticas de monitoreo de actualizaciones.'
      USING ERRCODE = '42501';
  END IF;

  IF current_user = 'authenticated' THEN
    v_admin_id := public.current_admin_profile_id();
    IF v_admin_id IS NULL THEN
      RAISE EXCEPTION 'Solo el administrador humano activo puede configurar políticas de monitoreo de actualizaciones.'
        USING ERRCODE = '42501';
    END IF;

    IF TG_OP = 'INSERT' AND NEW.created_by IS DISTINCT FROM v_admin_id THEN
      RAISE EXCEPTION 'created_by debe corresponder al administrador humano autenticado activo.'
        USING ERRCODE = '42501';
    END IF;
  END IF;

  IF TG_OP = 'UPDATE' THEN
    IF NEW.version_number IS DISTINCT FROM OLD.version_number
       OR NEW.min_relevance_score IS DISTINCT FROM OLD.min_relevance_score
       OR NEW.monitored_lifecycle_statuses IS DISTINCT FROM OLD.monitored_lifecycle_statuses
       OR NEW.auto_flag_source_corrections IS DISTINCT FROM OLD.auto_flag_source_corrections
       OR NEW.change_reason IS DISTINCT FROM OLD.change_reason
       OR NEW.created_by IS DISTINCT FROM OLD.created_by
       OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
      RAISE EXCEPTION 'Las versiones de editorial_update_monitor_policies son inmutables; crea una nueva versión.'
        USING ERRCODE = '42501';
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

CREATE TRIGGER trg_update_monitor_policies_guard
  BEFORE INSERT OR UPDATE OR DELETE ON public.editorial_update_monitor_policies
  FOR EACH ROW
  EXECUTE FUNCTION public.guard_update_monitor_policies();

-- =============================================================================
-- 2. public.editorial_update_proposals (PropuestaCorreccion trazable y gobernada)
-- =============================================================================

CREATE TABLE public.editorial_update_proposals (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  dossier_id uuid NOT NULL REFERENCES public.editorial_dossiers(id) ON DELETE RESTRICT,
  news_item_id uuid NOT NULL REFERENCES public.news_items(id) ON DELETE RESTRICT,
  policy_id uuid NOT NULL REFERENCES public.editorial_update_monitor_policies(id) ON DELETE RESTRICT,
  policy_version int NOT NULL CHECK (policy_version >= 1),
  monitored_lifecycle_status text NOT NULL CHECK (length(trim(monitored_lifecycle_status)) > 0),
  update_kind text NOT NULL CHECK (
    update_kind IN (
      'nuevos_datos',
      'correccion_fuente',
      'declaracion_posterior',
      'sin_cambio_relevante'
    )
  ),
  impact_level text NOT NULL CHECK (
    impact_level IN ('critico', 'alto', 'medio', 'bajo', 'irrelevante')
  ),
  relevance_score int NOT NULL CHECK (relevance_score >= 0 AND relevance_score <= 100),
  proposal_status text NOT NULL DEFAULT 'propuesta' CHECK (
    proposal_status IN (
      'propuesta',
      'aprobada_y_aplicada',
      'rechazada',
      'descartada_irrelevante'
    )
  ),
  dismissal_reason text,
  source_name text NOT NULL CHECK (length(trim(source_name)) > 0),
  source_url text NOT NULL CHECK (length(trim(source_url)) > 0),
  consulted_at timestamptz NOT NULL DEFAULT now(),
  is_original_source_correction boolean NOT NULL DEFAULT false,
  before_snapshot jsonb NOT NULL CHECK (jsonb_typeof(before_snapshot) = 'object'),
  proposed_after_snapshot jsonb NOT NULL CHECK (jsonb_typeof(proposed_after_snapshot) = 'object'),
  diff_entries jsonb NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(diff_entries) = 'array'),
  affected_publications jsonb NOT NULL DEFAULT '[]'::jsonb
    CHECK (jsonb_typeof(affected_publications) = 'array'),
  affected_versions_summary jsonb NOT NULL DEFAULT '{}'::jsonb
    CHECK (jsonb_typeof(affected_versions_summary) = 'object'),
  proposal_payload jsonb NOT NULL DEFAULT '{}'::jsonb
    CHECK (jsonb_typeof(proposal_payload) = 'object'),
  provider_config_id uuid REFERENCES public.provider_configs(id) ON DELETE RESTRICT,
  provider_code text NOT NULL DEFAULT 'deterministic-update-monitor'
    CHECK (length(trim(provider_code)) > 0),
  model_name text NOT NULL DEFAULT 'update-monitor-v1.0.0'
    CHECK (length(trim(model_name)) > 0),
  cost_usd numeric(12, 6) NOT NULL DEFAULT 0 CHECK (cost_usd >= 0),
  detected_by_actor_type text NOT NULL CHECK (detected_by_actor_type IN ('admin', 'worker', 'ai')),
  detected_by_admin_id uuid REFERENCES public.admin_profiles(id) ON DELETE RESTRICT,
  detected_by_job_id uuid REFERENCES public.production_jobs(id) ON DELETE RESTRICT,
  decision_notes text,
  decided_by_admin_id uuid REFERENCES public.admin_profiles(id) ON DELETE RESTRICT,
  decided_at timestamptz,
  applied_version_id uuid REFERENCES public.editorial_dossier_versions(id) ON DELETE RESTRICT,
  editorial_correction_id uuid REFERENCES public.editorial_corrections(id) ON DELETE RESTRICT,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  -- Reglas duras de integridad editorial:
  CHECK (
    proposal_status <> 'descartada_irrelevante'
    OR (dismissal_reason IS NOT NULL AND length(trim(dismissal_reason)) > 0)
  ),
  CHECK (
    proposal_status <> 'aprobada_y_aplicada'
    OR (decided_by_admin_id IS NOT NULL AND decided_at IS NOT NULL AND applied_version_id IS NOT NULL)
  ),
  CHECK (
    proposal_status <> 'rechazada'
    OR (decided_by_admin_id IS NOT NULL AND decided_at IS NOT NULL)
  )
);

CREATE INDEX idx_editorial_update_proposals_dossier_time
  ON public.editorial_update_proposals (dossier_id, created_at DESC);

CREATE INDEX idx_editorial_update_proposals_news_status
  ON public.editorial_update_proposals (news_item_id, proposal_status, created_at DESC);

CREATE TRIGGER trg_editorial_update_proposals_updated_at
  BEFORE UPDATE ON public.editorial_update_proposals
  FOR EACH ROW
  EXECUTE FUNCTION public.set_updated_at();

CREATE OR REPLACE FUNCTION public.guard_editorial_update_proposals()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_dossier_news_id uuid;
  v_admin_id uuid;
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'No se permite eliminar editorial_update_proposals; el historial de actualizaciones y correcciones es inmutable.'
      USING ERRCODE = '42501';
  END IF;

  SELECT news_item_id INTO v_dossier_news_id
  FROM public.editorial_dossiers
  WHERE id = NEW.dossier_id;

  IF v_dossier_news_id IS DISTINCT FROM NEW.news_item_id THEN
    RAISE EXCEPTION 'dossier_id y news_item_id deben corresponder al mismo expediente editorial.'
      USING ERRCODE = '23514';
  END IF;

  IF TG_OP = 'INSERT' THEN
    -- Ninguna propuesta puede nacer aprobada/aplicada ni rechazada: requiere flujo humano explícito.
    IF NEW.proposal_status NOT IN ('propuesta', 'descartada_irrelevante')
       OR NEW.decided_by_admin_id IS NOT NULL
       OR NEW.decided_at IS NOT NULL
       OR NEW.applied_version_id IS NOT NULL
       OR NEW.editorial_correction_id IS NOT NULL THEN
      RAISE EXCEPTION 'Ninguna corrección puede aplicarse o decidirse en la inserción; requiere aprobación humana explícita.'
        USING ERRCODE = '42501';
    END IF;

    IF current_user = 'service_role' THEN
      IF NEW.detected_by_admin_id IS NOT NULL OR NEW.detected_by_actor_type = 'admin' THEN
        RAISE EXCEPTION 'service_role no puede atribuir una detección de actualización a un administrador humano.'
          USING ERRCODE = '42501';
      END IF;
    ELSIF current_user = 'authenticated' THEN
      v_admin_id := public.current_admin_profile_id();
      IF v_admin_id IS NULL THEN
        RAISE EXCEPTION 'Solo el administrador humano activo puede registrar propuestas desde la app.'
          USING ERRCODE = '42501';
      END IF;
      IF NEW.detected_by_admin_id IS NOT NULL AND NEW.detected_by_admin_id IS DISTINCT FROM v_admin_id THEN
        RAISE EXCEPTION 'detected_by_admin_id debe coincidir con el administrador autenticado activo.'
          USING ERRCODE = '42501';
      END IF;
    END IF;

    RETURN NEW;
  END IF;

  -- TG_OP = 'UPDATE': solo transición única de decisión por administrador humano activo.
  IF current_user = 'service_role' THEN
    RAISE EXCEPTION 'service_role no puede aprobar, rechazar ni aplicar propuestas de corrección editorial.'
      USING ERRCODE = '42501';
  END IF;

  IF current_user = 'authenticated' THEN
    v_admin_id := public.current_admin_profile_id();
    IF v_admin_id IS NULL THEN
      RAISE EXCEPTION 'Solo el administrador humano activo puede aprobar o rechazar correcciones.'
        USING ERRCODE = '42501';
    END IF;
    IF NEW.decided_by_admin_id IS DISTINCT FROM v_admin_id THEN
      RAISE EXCEPTION 'decided_by_admin_id debe corresponder al administrador humano autenticado activo.'
        USING ERRCODE = '42501';
    END IF;
  END IF;

  IF OLD.proposal_status <> 'propuesta' THEN
    RAISE EXCEPTION 'La propuesta ya fue cerrada (%) y su historial no puede alterarse.', OLD.proposal_status
      USING ERRCODE = '42501';
  END IF;

  IF NEW.proposal_status NOT IN ('aprobada_y_aplicada', 'rechazada') THEN
    RAISE EXCEPTION 'Una propuesta pendiente solo puede transicionar a aprobada_y_aplicada o rechazada.'
      USING ERRCODE = '23514';
  END IF;

  -- Evidencia, diff y snapshot original son estrictamente inmutables.
  IF NEW.dossier_id IS DISTINCT FROM OLD.dossier_id
     OR NEW.news_item_id IS DISTINCT FROM OLD.news_item_id
     OR NEW.policy_id IS DISTINCT FROM OLD.policy_id
     OR NEW.policy_version IS DISTINCT FROM OLD.policy_version
     OR NEW.monitored_lifecycle_status IS DISTINCT FROM OLD.monitored_lifecycle_status
     OR NEW.update_kind IS DISTINCT FROM OLD.update_kind
     OR NEW.impact_level IS DISTINCT FROM OLD.impact_level
     OR NEW.relevance_score IS DISTINCT FROM OLD.relevance_score
     OR NEW.dismissal_reason IS DISTINCT FROM OLD.dismissal_reason
     OR NEW.source_name IS DISTINCT FROM OLD.source_name
     OR NEW.source_url IS DISTINCT FROM OLD.source_url
     OR NEW.consulted_at IS DISTINCT FROM OLD.consulted_at
     OR NEW.is_original_source_correction IS DISTINCT FROM OLD.is_original_source_correction
     OR NEW.before_snapshot IS DISTINCT FROM OLD.before_snapshot
     OR NEW.proposed_after_snapshot IS DISTINCT FROM OLD.proposed_after_snapshot
     OR NEW.diff_entries IS DISTINCT FROM OLD.diff_entries
     OR NEW.affected_publications IS DISTINCT FROM OLD.affected_publications
     OR NEW.affected_versions_summary IS DISTINCT FROM OLD.affected_versions_summary
     OR NEW.proposal_payload IS DISTINCT FROM OLD.proposal_payload
     OR NEW.detected_by_actor_type IS DISTINCT FROM OLD.detected_by_actor_type
     OR NEW.detected_by_admin_id IS DISTINCT FROM OLD.detected_by_admin_id
     OR NEW.detected_by_job_id IS DISTINCT FROM OLD.detected_by_job_id
     OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
    RAISE EXCEPTION 'Los datos originales, evidencias y diff de editorial_update_proposals son inmutables.'
      USING ERRCODE = '42501';
  END IF;

  RETURN NEW;
END;
$$;

CREATE TRIGGER trg_editorial_update_proposals_guard
  BEFORE INSERT OR UPDATE OR DELETE ON public.editorial_update_proposals
  FOR EACH ROW
  EXECUTE FUNCTION public.guard_editorial_update_proposals();

-- =============================================================================
-- 3. CAPA A: Privilegios mínimos SQL (cero permisos a PUBLIC y anon)
-- =============================================================================

REVOKE ALL ON
  public.editorial_update_monitor_policies,
  public.editorial_update_proposals
FROM PUBLIC, anon, authenticated, service_role;

REVOKE ALL ON FUNCTION
  public.guard_update_monitor_policies(),
  public.guard_editorial_update_proposals()
FROM PUBLIC, anon, authenticated, service_role;

-- editorial_update_monitor_policies: solo admin crea nuevas versiones y desactiva la previa; worker solo lee.
GRANT SELECT, INSERT ON public.editorial_update_monitor_policies TO authenticated;
GRANT UPDATE (is_active) ON public.editorial_update_monitor_policies TO authenticated;
GRANT SELECT ON public.editorial_update_monitor_policies TO service_role;

-- editorial_update_proposals: worker solo lee e inserta propuestas; solo admin humano decide/aplica.
GRANT SELECT, INSERT ON public.editorial_update_proposals TO authenticated, service_role;
GRANT UPDATE (
  proposal_status,
  decision_notes,
  decided_by_admin_id,
  decided_at,
  applied_version_id,
  editorial_correction_id
) ON public.editorial_update_proposals TO authenticated;

-- =============================================================================
-- 4. CAPA B: Políticas RLS explícitas por comando (SEC-02: cero FOR ALL, cero DELETE)
-- =============================================================================

ALTER TABLE public.editorial_update_monitor_policies ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.editorial_update_proposals ENABLE ROW LEVEL SECURITY;

CREATE POLICY update_monitor_policies_admin_select ON public.editorial_update_monitor_policies
  FOR SELECT TO authenticated USING (public.is_active_admin());
CREATE POLICY update_monitor_policies_admin_insert ON public.editorial_update_monitor_policies
  FOR INSERT TO authenticated WITH CHECK (public.is_active_admin());
CREATE POLICY update_monitor_policies_admin_update ON public.editorial_update_monitor_policies
  FOR UPDATE TO authenticated
  USING (public.is_active_admin())
  WITH CHECK (public.is_active_admin());

CREATE POLICY editorial_update_proposals_admin_select ON public.editorial_update_proposals
  FOR SELECT TO authenticated USING (public.is_active_admin());
CREATE POLICY editorial_update_proposals_admin_insert ON public.editorial_update_proposals
  FOR INSERT TO authenticated WITH CHECK (public.is_active_admin());
CREATE POLICY editorial_update_proposals_admin_update ON public.editorial_update_proposals
  FOR UPDATE TO authenticated
  USING (public.is_active_admin())
  WITH CHECK (public.is_active_admin());

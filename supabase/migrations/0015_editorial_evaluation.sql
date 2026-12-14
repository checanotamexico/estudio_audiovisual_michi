-- 0015_editorial_evaluation.sql
-- US-011: Evaluación editorial en 7 dimensiones, pesos configurables versionados,
-- historial inmutable de evaluaciones por noticia y protección estricta contra auto-aprobación.

-- =============================================================================
-- 1. public.editorial_evaluation_weight_configs (pesos configurables versionados)
-- =============================================================================

CREATE TABLE public.editorial_evaluation_weight_configs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  version_number int NOT NULL UNIQUE CHECK (version_number >= 1),
  is_active boolean NOT NULL DEFAULT false,
  weights jsonb NOT NULL,
  rubric_version text NOT NULL DEFAULT 'rubric-7d-v1.0.0' CHECK (length(trim(rubric_version)) > 0),
  change_reason text NOT NULL CHECK (length(trim(change_reason)) > 0),
  -- Nullable únicamente para la semilla inicial v1.
  created_by uuid REFERENCES public.admin_profiles(id) ON DELETE RESTRICT,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT chk_eval_weights_keys_and_sum CHECK (
    jsonb_typeof(weights) = 'object'
    AND weights ?& ARRAY[
      'impacto_social',
      'relevancia_institucional',
      'urgencia',
      'actualidad',
      'consecuencias_mexico',
      'interes_publico',
      'confiabilidad'
    ]
    AND (weights ->> 'impacto_social')::numeric BETWEEN 0 AND 1
    AND (weights ->> 'relevancia_institucional')::numeric BETWEEN 0 AND 1
    AND (weights ->> 'urgencia')::numeric BETWEEN 0 AND 1
    AND (weights ->> 'actualidad')::numeric BETWEEN 0 AND 1
    AND (weights ->> 'consecuencias_mexico')::numeric BETWEEN 0 AND 1
    AND (weights ->> 'interes_publico')::numeric BETWEEN 0 AND 1
    AND (weights ->> 'confiabilidad')::numeric BETWEEN 0 AND 1
    AND abs(
      (weights ->> 'impacto_social')::numeric
      + (weights ->> 'relevancia_institucional')::numeric
      + (weights ->> 'urgencia')::numeric
      + (weights ->> 'actualidad')::numeric
      + (weights ->> 'consecuencias_mexico')::numeric
      + (weights ->> 'interes_publico')::numeric
      + (weights ->> 'confiabilidad')::numeric
      - 1.0
    ) <= 0.005
  )
);

CREATE UNIQUE INDEX uq_eval_weight_configs_single_active
  ON public.editorial_evaluation_weight_configs (is_active)
  WHERE is_active = true;

-- Semilla inicial v1 de pesos editoriales (suma exacta = 1.00).
INSERT INTO public.editorial_evaluation_weight_configs (
  version_number,
  is_active,
  weights,
  rubric_version,
  change_reason,
  created_by
) VALUES (
  1,
  true,
  jsonb_build_object(
    'impacto_social', 0.18,
    'relevancia_institucional', 0.16,
    'urgencia', 0.14,
    'actualidad', 0.12,
    'consecuencias_mexico', 0.14,
    'interes_publico', 0.14,
    'confiabilidad', 0.12
  ),
  'rubric-7d-v1.0.0',
  'Configuración inicial de pesos editoriales de 7 dimensiones (US-011).',
  NULL
) ON CONFLICT (version_number) DO NOTHING;

CREATE OR REPLACE FUNCTION public.guard_eval_weight_configs()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_admin_id uuid;
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'No se permite eliminar editorial_evaluation_weight_configs; el historial de pesos es inmutable.'
      USING ERRCODE = '42501';
  END IF;

  IF current_user = 'service_role' THEN
    RAISE EXCEPTION 'service_role no puede crear ni modificar pesos de evaluación editorial.'
      USING ERRCODE = '42501';
  END IF;

  IF current_user = 'authenticated' THEN
    v_admin_id := public.current_admin_profile_id();
    IF v_admin_id IS NULL THEN
      RAISE EXCEPTION 'Solo el administrador humano activo puede configurar pesos de evaluación editorial.'
        USING ERRCODE = '42501';
    END IF;

    IF TG_OP = 'INSERT' AND NEW.created_by IS DISTINCT FROM v_admin_id THEN
      RAISE EXCEPTION 'created_by debe corresponder al administrador humano autenticado activo.'
        USING ERRCODE = '42501';
    END IF;
  END IF;

  IF TG_OP = 'UPDATE' THEN
    IF NEW.version_number IS DISTINCT FROM OLD.version_number
       OR NEW.weights IS DISTINCT FROM OLD.weights
       OR NEW.rubric_version IS DISTINCT FROM OLD.rubric_version
       OR NEW.change_reason IS DISTINCT FROM OLD.change_reason
       OR NEW.created_by IS DISTINCT FROM OLD.created_by
       OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
      RAISE EXCEPTION 'Las versiones de pesos son inmutables; crea una nueva versión para cambiar los pesos.'
        USING ERRCODE = '42501';
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

CREATE TRIGGER trg_eval_weight_configs_guard
  BEFORE INSERT OR UPDATE OR DELETE ON public.editorial_evaluation_weight_configs
  FOR EACH ROW
  EXECUTE FUNCTION public.guard_eval_weight_configs();

-- =============================================================================
-- 2. public.news_editorial_evaluations (evaluaciones versionadas append-only)
-- =============================================================================

CREATE TABLE public.news_editorial_evaluations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  news_item_id uuid NOT NULL REFERENCES public.news_items(id) ON DELETE RESTRICT,
  evaluation_version int NOT NULL CHECK (evaluation_version >= 1),
  parent_evaluation_id uuid REFERENCES public.news_editorial_evaluations(id) ON DELETE RESTRICT,
  news_content_sha256 text NOT NULL CHECK (public.is_valid_sha256(news_content_sha256)),
  weight_config_id uuid NOT NULL REFERENCES public.editorial_evaluation_weight_configs(id) ON DELETE RESTRICT,
  weight_config_version int NOT NULL CHECK (weight_config_version >= 1),
  prompt_version text NOT NULL CHECK (length(trim(prompt_version)) > 0),
  rubric_version text NOT NULL CHECK (length(trim(rubric_version)) > 0),
  scores jsonb NOT NULL,
  composite_priority numeric(5, 2) NOT NULL CHECK (composite_priority >= 0 AND composite_priority <= 100),
  priority_band text NOT NULL CHECK (priority_band IN ('critica', 'alta', 'media', 'baja')),
  reliability_flag text NOT NULL DEFAULT 'normal' CHECK (
    reliability_flag IN ('normal', 'baja_confiabilidad')
  ),
  claim_nature text NOT NULL CHECK (
    claim_nature IN ('hecho', 'declaracion', 'version', 'opinion')
  ),
  classified_elements jsonb NOT NULL DEFAULT '[]'::jsonb,
  rationale text NOT NULL CHECK (length(trim(rationale)) > 0),
  cited_source_evidence jsonb NOT NULL DEFAULT '[]'::jsonb,
  missing_data_notes text[] NOT NULL DEFAULT '{}'::text[],
  provider_config_id uuid REFERENCES public.provider_configs(id) ON DELETE RESTRICT,
  provider_code text NOT NULL DEFAULT 'deterministic-rubric' CHECK (length(trim(provider_code)) > 0),
  model_name text NOT NULL DEFAULT 'rubric-7d-v1.0.0' CHECK (length(trim(model_name)) > 0),
  cost_usd numeric(12, 6) NOT NULL DEFAULT 0 CHECK (cost_usd >= 0),
  evaluated_by_admin_id uuid REFERENCES public.admin_profiles(id) ON DELETE RESTRICT,
  evaluated_by_job_id uuid REFERENCES public.production_jobs(id) ON DELETE RESTRICT,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (news_item_id, evaluation_version),
  CHECK (parent_evaluation_id IS NULL OR parent_evaluation_id <> id),
  CONSTRAINT chk_news_eval_scores_7d CHECK (
    jsonb_typeof(scores) = 'object'
    AND scores ?& ARRAY[
      'impacto_social',
      'relevancia_institucional',
      'urgencia',
      'actualidad',
      'consecuencias_mexico',
      'interes_publico',
      'confiabilidad'
    ]
    AND (scores ->> 'impacto_social')::numeric BETWEEN 0 AND 100
    AND (scores ->> 'relevancia_institucional')::numeric BETWEEN 0 AND 100
    AND (scores ->> 'urgencia')::numeric BETWEEN 0 AND 100
    AND (scores ->> 'actualidad')::numeric BETWEEN 0 AND 100
    AND (scores ->> 'consecuencias_mexico')::numeric BETWEEN 0 AND 100
    AND (scores ->> 'interes_publico')::numeric BETWEEN 0 AND 100
    AND (scores ->> 'confiabilidad')::numeric BETWEEN 0 AND 100
  )
);

CREATE INDEX idx_news_editorial_evaluations_item_ver
  ON public.news_editorial_evaluations (news_item_id, evaluation_version DESC);

CREATE INDEX idx_news_editorial_evaluations_priority
  ON public.news_editorial_evaluations (composite_priority DESC, reliability_flag, claim_nature);

CREATE TRIGGER trg_news_editorial_evaluations_append_only
  BEFORE UPDATE OR DELETE ON public.news_editorial_evaluations
  FOR EACH ROW
  EXECUTE FUNCTION public.enforce_append_only();

CREATE OR REPLACE FUNCTION public.guard_news_editorial_evaluations_insert()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_parent_news uuid;
  v_parent_ver int;
  v_admin_id uuid;
BEGIN
  IF NEW.parent_evaluation_id IS NOT NULL THEN
    SELECT news_item_id, evaluation_version
      INTO v_parent_news, v_parent_ver
    FROM public.news_editorial_evaluations
    WHERE id = NEW.parent_evaluation_id;

    IF v_parent_news IS DISTINCT FROM NEW.news_item_id OR v_parent_ver >= NEW.evaluation_version THEN
      RAISE EXCEPTION 'parent_evaluation_id inválido en news_editorial_evaluations.'
        USING ERRCODE = '23514';
    END IF;
  END IF;

  IF current_user = 'service_role' THEN
    IF NEW.evaluated_by_admin_id IS NOT NULL THEN
      RAISE EXCEPTION 'service_role no puede atribuir una evaluación a un administrador humano.'
        USING ERRCODE = '42501';
    END IF;
  ELSIF current_user = 'authenticated' THEN
    v_admin_id := public.current_admin_profile_id();
    IF v_admin_id IS NULL THEN
      RAISE EXCEPTION 'Solo el administrador humano activo puede registrar evaluaciones editoriales desde la app.'
        USING ERRCODE = '42501';
    END IF;
    IF NEW.evaluated_by_admin_id IS NOT NULL AND NEW.evaluated_by_admin_id IS DISTINCT FROM v_admin_id THEN
      RAISE EXCEPTION 'evaluated_by_admin_id debe coincidir con el administrador autenticado activo.'
        USING ERRCODE = '42501';
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

CREATE TRIGGER trg_news_editorial_evaluations_insert
  BEFORE INSERT ON public.news_editorial_evaluations
  FOR EACH ROW
  EXECUTE FUNCTION public.guard_news_editorial_evaluations_insert();

-- =============================================================================
-- 3. Columnas aditivas en public.news_items (reutilizando evaluation_scores, ai_priority y ai_rationale)
-- =============================================================================

ALTER TABLE public.news_items
  ADD COLUMN IF NOT EXISTS latest_evaluation_id uuid REFERENCES public.news_editorial_evaluations(id) ON DELETE RESTRICT,
  ADD COLUMN IF NOT EXISTS reliability_flag text CHECK (
    reliability_flag IS NULL OR reliability_flag IN ('normal', 'baja_confiabilidad')
  ),
  ADD COLUMN IF NOT EXISTS claim_nature text CHECK (
    claim_nature IS NULL OR claim_nature IN ('hecho', 'declaracion', 'version', 'opinion')
  );

CREATE INDEX IF NOT EXISTS idx_news_items_priority_sort
  ON public.news_items (ai_priority DESC NULLS LAST, reliability_flag, claim_nature)
  WHERE duplicate_of_news_item_id IS NULL;

-- =============================================================================
-- 4. CAPA A: Privilegios mínimos SQL (cero permisos a PUBLIC y anon)
-- =============================================================================

REVOKE ALL ON
  public.editorial_evaluation_weight_configs,
  public.news_editorial_evaluations
FROM PUBLIC, anon, authenticated, service_role;

REVOKE ALL ON FUNCTION
  public.guard_eval_weight_configs(),
  public.guard_news_editorial_evaluations_insert()
FROM PUBLIC, anon, authenticated, service_role;

-- editorial_evaluation_weight_configs: solo admin crea nuevas versiones y desactiva la anterior; worker solo lee.
GRANT SELECT, INSERT ON public.editorial_evaluation_weight_configs TO authenticated;
GRANT UPDATE (is_active) ON public.editorial_evaluation_weight_configs TO authenticated;
GRANT SELECT ON public.editorial_evaluation_weight_configs TO service_role;

-- news_editorial_evaluations: append-only (SELECT + INSERT para admin y worker; sin UPDATE ni DELETE).
GRANT SELECT, INSERT ON public.news_editorial_evaluations TO authenticated, service_role;

-- Nuevas columnas de enlace en news_items (nunca selection_gate ni selection_approval_id).
GRANT UPDATE (latest_evaluation_id, reliability_flag, claim_nature)
  ON public.news_items TO authenticated, service_role;

-- =============================================================================
-- 5. CAPA B: Políticas RLS explícitas por comando (SEC-02: cero FOR ALL, cero DELETE)
-- =============================================================================

ALTER TABLE public.editorial_evaluation_weight_configs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.news_editorial_evaluations ENABLE ROW LEVEL SECURITY;

CREATE POLICY eval_weight_configs_admin_select ON public.editorial_evaluation_weight_configs
  FOR SELECT TO authenticated USING (public.is_active_admin());
CREATE POLICY eval_weight_configs_admin_insert ON public.editorial_evaluation_weight_configs
  FOR INSERT TO authenticated WITH CHECK (public.is_active_admin());
CREATE POLICY eval_weight_configs_admin_update ON public.editorial_evaluation_weight_configs
  FOR UPDATE TO authenticated
  USING (public.is_active_admin())
  WITH CHECK (public.is_active_admin());

CREATE POLICY news_editorial_evaluations_admin_select ON public.news_editorial_evaluations
  FOR SELECT TO authenticated USING (public.is_active_admin());
CREATE POLICY news_editorial_evaluations_admin_insert ON public.news_editorial_evaluations
  FOR INSERT TO authenticated WITH CHECK (public.is_active_admin());

-- 0006_editions_rundown_jobs_and_scripts.sql
-- US-005 Anillo 1: Ediciones, escaleta gobernada, jobs desacoplados y guiones versionados (4 tablas).

CREATE TABLE public.editions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  code text NOT NULL UNIQUE CHECK (length(trim(code)) > 0),
  title text NOT NULL CHECK (length(trim(title)) > 0),
  edition_type text NOT NULL DEFAULT 'daily_regular' CHECK (
    edition_type IN ('daily_regular', 'festive_special', 'extraordinary_special')
  ),
  broadcast_date date NOT NULL,
  target_publish_at timestamptz NOT NULL,
  target_duration_sec int NOT NULL DEFAULT 900 CHECK (target_duration_sec > 0),
  special_proposal_payload jsonb,
  approved_character_codes text[],
  proposal_gate text NOT NULL DEFAULT 'not_required' CHECK (
    proposal_gate IN ('not_required', 'awaiting_approval', 'approved', 'rejected')
  ),
  -- FKs diferibles hacia editorial_approvals (0008) y deliverable_versions (0007).
  proposal_approval_id uuid,
  rundown_gate text NOT NULL DEFAULT 'awaiting_approval' CHECK (
    rundown_gate IN ('awaiting_approval', 'approved', 'rejected')
  ),
  rundown_approval_id uuid,
  status text NOT NULL DEFAULT 'in_preparation' CHECK (
    status IN (
      'proposal_pending', 'in_preparation', 'assembled', 'qa',
      'awaiting_final_approval', 'approved', 'published',
      'partial_publication', 'failed', 'cancelled'
    )
  ),
  approved_final_version_id uuid,
  created_by uuid NOT NULL REFERENCES public.admin_profiles(id) ON DELETE RESTRICT,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (edition_type = 'daily_regular' OR proposal_gate <> 'not_required'),
  CHECK (edition_type <> 'daily_regular' OR proposal_gate = 'not_required'),
  CHECK (proposal_gate <> 'approved' OR proposal_approval_id IS NOT NULL),
  CHECK (rundown_gate <> 'approved' OR rundown_approval_id IS NOT NULL),
  CHECK (
    edition_type = 'daily_regular'
    OR proposal_gate <> 'approved'
    OR (approved_character_codes IS NOT NULL AND 'CAT-01' = ANY(approved_character_codes))
  ),
  CHECK (
    status NOT IN ('approved', 'published', 'partial_publication')
    OR approved_final_version_id IS NOT NULL
  )
);

CREATE INDEX idx_editions_date_status
  ON public.editions (broadcast_date DESC, status);

CREATE TRIGGER trg_editions_updated_at
  BEFORE UPDATE ON public.editions
  FOR EACH ROW
  EXECUTE FUNCTION public.set_updated_at();

CREATE TABLE public.rundown_segments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  edition_id uuid NOT NULL REFERENCES public.editions(id) ON DELETE RESTRICT,
  position int NOT NULL CHECK (position >= 1),
  slot_role text NOT NULL DEFAULT 'section' CHECK (slot_role IN ('opening', 'section', 'closing')),
  section_key text NOT NULL CHECK (length(trim(section_key)) > 0),
  coverage_mode text NOT NULL DEFAULT 'news' CHECK (
    coverage_mode IN ('news', 'context', 'follow_up', 'public_service', 'institutional')
  ),
  news_item_id uuid REFERENCES public.news_items(id) ON DELETE RESTRICT,
  character_version_id uuid NOT NULL REFERENCES public.character_versions(id) ON DELETE RESTRICT,
  cameo_character_version_id uuid REFERENCES public.character_versions(id) ON DELETE RESTRICT,
  target_duration_sec int NOT NULL CHECK (target_duration_sec > 0),
  editorial_notes text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (edition_id, position),
  CHECK (cameo_character_version_id IS NULL OR cameo_character_version_id <> character_version_id)
);

CREATE UNIQUE INDEX uq_rundown_one_opening
  ON public.rundown_segments (edition_id)
  WHERE slot_role = 'opening';

CREATE UNIQUE INDEX uq_rundown_one_closing
  ON public.rundown_segments (edition_id)
  WHERE slot_role = 'closing';

CREATE INDEX idx_rundown_segments_edition_pos
  ON public.rundown_segments (edition_id, position);

CREATE TRIGGER trg_rundown_segments_updated_at
  BEFORE UPDATE ON public.rundown_segments
  FOR EACH ROW
  EXECUTE FUNCTION public.set_updated_at();

CREATE TABLE public.production_jobs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  edition_id uuid REFERENCES public.editions(id) ON DELETE RESTRICT,
  -- FK hacia capsules agregada en 0007 (C-05).
  capsule_id uuid,
  provider_config_id uuid REFERENCES public.provider_configs(id) ON DELETE RESTRICT,
  job_type text NOT NULL CHECK (
    job_type IN (
      'news_research', 'news_verify', 'script_generate', 'scene_generate',
      'voice_synthesize', 'capsule_render', 'newscast_assemble',
      'adaptation_render', 'qa_evaluate', 'publication_dispatch', 'daily_report'
    )
  ),
  idempotency_key text NOT NULL UNIQUE CHECK (length(trim(idempotency_key)) > 0),
  status text NOT NULL DEFAULT 'queued' CHECK (
    status IN ('queued', 'running', 'paused', 'succeeded', 'failed', 'cancelled', 'dead_letter')
  ),
  priority int NOT NULL DEFAULT 100,
  attempt_count int NOT NULL DEFAULT 0 CHECK (attempt_count >= 0),
  max_attempts int NOT NULL DEFAULT 3 CHECK (max_attempts >= 1),
  next_retry_at timestamptz,
  worker_id text,
  locked_at timestamptz,
  checkpoint_payload jsonb NOT NULL DEFAULT '{}'::jsonb,
  input_payload jsonb NOT NULL DEFAULT '{}'::jsonb,
  output_payload jsonb NOT NULL DEFAULT '{}'::jsonb,
  error_code text,
  error_message text,
  started_at timestamptz,
  finished_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (attempt_count <= max_attempts)
);

CREATE INDEX idx_production_jobs_queue
  ON public.production_jobs (priority ASC, next_retry_at ASC, created_at ASC)
  WHERE status = 'queued';

CREATE INDEX idx_production_jobs_edition_status
  ON public.production_jobs (edition_id, status);

CREATE TRIGGER trg_production_jobs_updated_at
  BEFORE UPDATE ON public.production_jobs
  FOR EACH ROW
  EXECUTE FUNCTION public.set_updated_at();

CREATE TABLE public.script_versions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  edition_id uuid NOT NULL REFERENCES public.editions(id) ON DELETE RESTRICT,
  version_number int NOT NULL CHECK (version_number >= 1),
  parent_version_id uuid REFERENCES public.script_versions(id) ON DELETE RESTRICT,
  script_body jsonb NOT NULL,
  content_sha256 text NOT NULL CHECK (public.is_valid_sha256(content_sha256)),
  lifecycle_status text NOT NULL DEFAULT 'draft' CHECK (
    lifecycle_status IN ('draft', 'awaiting_approval', 'approved', 'correction_requested', 'superseded')
  ),
  approval_gate text NOT NULL DEFAULT 'awaiting_approval' CHECK (
    approval_gate IN ('awaiting_approval', 'approved', 'rejected')
  ),
  -- FK diferible hacia editorial_approvals agregada en 0008 (C-06).
  approval_id uuid,
  produced_by_job_id uuid REFERENCES public.production_jobs(id) ON DELETE RESTRICT,
  created_by uuid REFERENCES public.admin_profiles(id) ON DELETE RESTRICT,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (edition_id, version_number),
  CHECK (parent_version_id IS NULL OR parent_version_id <> id),
  CHECK (approval_gate <> 'approved' OR approval_id IS NOT NULL)
);

CREATE INDEX idx_script_versions_edition_ver
  ON public.script_versions (edition_id, version_number DESC);

-- FKs diferidas hacia media_assets y news_verifications (C-04, C-05).
ALTER TABLE public.media_assets
  ADD CONSTRAINT fk_media_assets_edition
  FOREIGN KEY (edition_id)
  REFERENCES public.editions(id)
  ON DELETE RESTRICT;

ALTER TABLE public.media_assets
  ADD CONSTRAINT fk_media_assets_produced_by_job
  FOREIGN KEY (produced_by_job_id)
  REFERENCES public.production_jobs(id)
  ON DELETE RESTRICT;

ALTER TABLE public.news_verifications
  ADD CONSTRAINT fk_news_verifications_job
  FOREIGN KEY (verified_by_job_id)
  REFERENCES public.production_jobs(id)
  ON DELETE RESTRICT;

-- Helper: verifica si una character_version está habilitada para producción (DOC-06 vigente / CR-05).
CREATE OR REPLACE FUNCTION public.is_character_version_production_ready(p_character_version_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.character_versions cv
    JOIN public.characters c ON c.id = cv.character_id
    WHERE cv.id = p_character_version_id
      AND c.is_active = true
      AND c.initial_governance_complete = true
      AND (
        public.has_complete_doc06_governance(cv.id)
        OR cv.approval_gate = 'approved'
      )
  );
$$;

-- Helper: valida elenco completo de una edición al aprobar escaleta o ensamblar (CR-05).
CREATE OR REPLACE FUNCTION public.validate_edition_rundown_roster(p_edition_id uuid)
RETURNS void
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_edition public.editions%ROWTYPE;
  v_opening_code text;
  v_closing_code text;
  v_present_codes text[];
  v_required_official text[] := ARRAY['CAT-01','CAT-02','CAT-03','CAT-04','CAT-05','CAT-06','CAT-07','CAT-08'];
  v_missing text[];
  v_unauthorized text[];
BEGIN
  SELECT * INTO v_edition FROM public.editions WHERE id = p_edition_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Edición no encontrada: %.', p_edition_id USING ERRCODE = '23503';
  END IF;

  SELECT c.code INTO v_opening_code
  FROM public.rundown_segments rs
  JOIN public.character_versions cv ON cv.id = rs.character_version_id
  JOIN public.characters c ON c.id = cv.character_id
  WHERE rs.edition_id = p_edition_id AND rs.slot_role = 'opening';

  SELECT c.code INTO v_closing_code
  FROM public.rundown_segments rs
  JOIN public.character_versions cv ON cv.id = rs.character_version_id
  JOIN public.characters c ON c.id = cv.character_id
  WHERE rs.edition_id = p_edition_id AND rs.slot_role = 'closing';

  IF v_opening_code IS DISTINCT FROM 'CAT-01' OR v_closing_code IS DISTINCT FROM 'CAT-01' THEN
    RAISE EXCEPTION 'Gatalina Ríos (CAT-01) debe estar asignada a apertura (opening) y cierre (closing) en toda edición.'
      USING ERRCODE = '23514';
  END IF;

  SELECT COALESCE(array_agg(DISTINCT c.code), '{}'::text[])
    INTO v_present_codes
  FROM public.rundown_segments rs
  JOIN public.character_versions cv ON cv.id = rs.character_version_id
  JOIN public.characters c ON c.id = cv.character_id
  WHERE rs.edition_id = p_edition_id;

  IF v_edition.edition_type = 'daily_regular' THEN
    SELECT COALESCE(array_agg(req), '{}'::text[])
      INTO v_missing
    FROM unnest(v_required_official) AS req
    WHERE NOT (req = ANY(v_present_codes));

    IF cardinality(v_missing) > 0 THEN
      RAISE EXCEPTION 'Una edición daily_regular requiere los 8 personajes oficiales (faltan: %).',
        array_to_string(v_missing, ', ')
        USING ERRCODE = '23514';
    END IF;
  ELSE
    IF v_edition.proposal_gate <> 'approved' OR v_edition.approved_character_codes IS NULL THEN
      RAISE EXCEPTION 'Las ediciones especiales requieren propuesta aprobada con subconjunto de personajes.'
        USING ERRCODE = '23514';
    END IF;

    SELECT COALESCE(array_agg(p), '{}'::text[])
      INTO v_unauthorized
    FROM unnest(v_present_codes) AS p
    WHERE NOT (p = ANY(v_edition.approved_character_codes));

    IF cardinality(v_unauthorized) > 0 THEN
      RAISE EXCEPTION 'La escaleta incluye personajes fuera del subconjunto aprobado: %.',
        array_to_string(v_unauthorized, ', ')
        USING ERRCODE = '23514';
    END IF;

    SELECT COALESCE(array_agg(req), '{}'::text[])
      INTO v_missing
    FROM unnest(v_edition.approved_character_codes) AS req
    WHERE NOT (req = ANY(v_present_codes));

    IF cardinality(v_missing) > 0 THEN
      RAISE EXCEPTION 'Faltan personajes del subconjunto aprobado en la edición especial: %.',
        array_to_string(v_missing, ', ')
        USING ERRCODE = '23514';
    END IF;
  END IF;
END;
$$;

-- Trigger en rundown_segments: valida CAT-01 apertura/cierre, notas trágicas, DOC-06 y subconjunto especial.
CREATE OR REPLACE FUNCTION public.guard_rundown_segments_rules()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_char public.characters%ROWTYPE;
  v_edition public.editions%ROWTYPE;
  v_news_tragic boolean;
BEGIN
  SELECT * INTO v_edition FROM public.editions WHERE id = NEW.edition_id;

  SELECT c.* INTO v_char
  FROM public.character_versions cv
  JOIN public.characters c ON c.id = cv.character_id
  WHERE cv.id = NEW.character_version_id;

  IF NOT public.is_character_version_production_ready(NEW.character_version_id) THEN
    RAISE EXCEPTION 'El personaje % (versión %) no cuenta con gobernanza DOC-06 completa y versión habilitada.',
      v_char.code, NEW.character_version_id
      USING ERRCODE = '23514';
  END IF;

  IF NEW.cameo_character_version_id IS NOT NULL
     AND NOT public.is_character_version_production_ready(NEW.cameo_character_version_id) THEN
    RAISE EXCEPTION 'La versión de personaje cameo % no está habilitada por DOC-06.',
      NEW.cameo_character_version_id
      USING ERRCODE = '23514';
  END IF;

  IF NEW.slot_role IN ('opening', 'closing') AND NOT v_char.is_opener_closer THEN
    RAISE EXCEPTION 'Solo Gatalina Ríos (CAT-01) puede abrir o cerrar un noticiero (slot_role=%).', NEW.slot_role
      USING ERRCODE = '23514';
  END IF;

  IF NEW.news_item_id IS NOT NULL THEN
    SELECT is_tragic INTO v_news_tragic FROM public.news_items WHERE id = NEW.news_item_id;
    IF v_news_tragic AND NOT v_char.can_present_tragic_news THEN
      RAISE EXCEPTION 'Las notas trágicas solo pueden ser presentadas por Gatalina Ríos (CAT-01).'
        USING ERRCODE = '23514';
    END IF;
  END IF;

  IF v_edition.edition_type <> 'daily_regular'
     AND v_edition.approved_character_codes IS NOT NULL
     AND NOT (v_char.code = ANY(v_edition.approved_character_codes)) THEN
    RAISE EXCEPTION 'El personaje % no pertenece al subconjunto aprobado de esta edición especial.', v_char.code
      USING ERRCODE = '23514';
  END IF;

  RETURN NEW;
END;
$$;

CREATE TRIGGER trg_rundown_segments_rules
  BEFORE INSERT OR UPDATE ON public.rundown_segments
  FOR EACH ROW
  EXECUTE FUNCTION public.guard_rundown_segments_rules();

-- CR-03: Impide mutar o eliminar segmentos de escaleta una vez aprobada o fuera de borrador/preparación.
CREATE OR REPLACE FUNCTION public.guard_rundown_segments_lock()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_edition_id uuid;
  v_edition public.editions%ROWTYPE;
BEGIN
  v_edition_id := CASE WHEN TG_OP = 'DELETE' THEN OLD.edition_id ELSE NEW.edition_id END;
  SELECT * INTO v_edition FROM public.editions WHERE id = v_edition_id;

  IF v_edition.rundown_gate = 'approved'
     OR v_edition.status IN ('assembled', 'qa', 'awaiting_final_approval', 'approved', 'published', 'partial_publication') THEN
    RAISE EXCEPTION 'No se permite modificar ni eliminar rundown_segments tras aprobar la escaleta o iniciar ensamblaje (%).',
      v_edition.code
      USING ERRCODE = '42501';
  END IF;

  RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
END;
$$;

CREATE TRIGGER trg_rundown_segments_lock
  BEFORE INSERT OR UPDATE OR DELETE ON public.rundown_segments
  FOR EACH ROW
  EXECUTE FUNCTION public.guard_rundown_segments_lock();

-- Trigger en production_jobs: bloquea producción de ediciones especiales sin proposal_gate = 'approved'.
CREATE OR REPLACE FUNCTION public.guard_production_jobs_special_proposal()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_edition public.editions%ROWTYPE;
BEGIN
  IF NEW.edition_id IS NOT NULL AND NEW.job_type IN (
    'script_generate', 'scene_generate', 'voice_synthesize',
    'capsule_render', 'newscast_assemble', 'adaptation_render', 'publication_dispatch'
  ) THEN
    SELECT * INTO v_edition FROM public.editions WHERE id = NEW.edition_id;
    IF v_edition.edition_type <> 'daily_regular' AND v_edition.proposal_gate <> 'approved' THEN
      RAISE EXCEPTION 'No se puede iniciar producción (%) de una edición especial sin propuesta aprobada.', NEW.job_type
        USING ERRCODE = '23514';
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

CREATE TRIGGER trg_production_jobs_special_proposal
  BEFORE INSERT OR UPDATE ON public.production_jobs
  FOR EACH ROW
  EXECUTE FUNCTION public.guard_production_jobs_special_proposal();

-- Triggers de no-herencia e inmutabilidad en script_versions.
CREATE OR REPLACE FUNCTION public.guard_script_versions_insert()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_parent_edition uuid;
  v_parent_ver int;
BEGIN
  IF NEW.approval_gate <> 'awaiting_approval' OR NEW.approval_id IS NOT NULL THEN
    RAISE EXCEPTION 'Una nueva script_version debe iniciar en awaiting_approval y sin approval_id.'
      USING ERRCODE = '42501';
  END IF;

  IF NEW.parent_version_id IS NOT NULL THEN
    SELECT edition_id, version_number INTO v_parent_edition, v_parent_ver
    FROM public.script_versions WHERE id = NEW.parent_version_id;
    IF v_parent_edition IS DISTINCT FROM NEW.edition_id OR v_parent_ver >= NEW.version_number THEN
      RAISE EXCEPTION 'parent_version_id inválido en script_versions.' USING ERRCODE = '23514';
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

CREATE TRIGGER trg_script_versions_insert
  BEFORE INSERT ON public.script_versions
  FOR EACH ROW
  EXECUTE FUNCTION public.guard_script_versions_insert();

CREATE OR REPLACE FUNCTION public.guard_script_versions_immutability()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public
AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'No se permite eliminar script_versions.' USING ERRCODE = '42501';
  END IF;

  IF NEW.edition_id IS DISTINCT FROM OLD.edition_id
     OR NEW.version_number IS DISTINCT FROM OLD.version_number
     OR NEW.parent_version_id IS DISTINCT FROM OLD.parent_version_id
     OR NEW.script_body IS DISTINCT FROM OLD.script_body
     OR NEW.content_sha256 IS DISTINCT FROM OLD.content_sha256
     OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
    RAISE EXCEPTION 'El contenido de script_versions es inmutable.' USING ERRCODE = '42501';
  END IF;

  RETURN NEW;
END;
$$;

CREATE TRIGGER trg_script_versions_immutability
  BEFORE UPDATE OR DELETE ON public.script_versions
  FOR EACH ROW
  EXECUTE FUNCTION public.guard_script_versions_immutability();

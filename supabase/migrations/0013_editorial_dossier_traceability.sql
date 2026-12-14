-- 0013_editorial_dossier_traceability.sql
-- US-007: Expediente editorial digital, registro de fuentes, afirmaciones clasificadas,
-- evidencias trazables, historial de versiones append-only y extensiones aditivas sobre
-- news_verifications y editorial_corrections (sin alterar migraciones históricas ni políticas US-006).

-- =============================================================================
-- 1. public.editorial_dossiers (1:1 con public.news_items, evita duplicados)
-- =============================================================================

CREATE TABLE public.editorial_dossiers (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  news_item_id uuid NOT NULL UNIQUE REFERENCES public.news_items(id) ON DELETE RESTRICT,
  dossier_code text NOT NULL UNIQUE CHECK (length(trim(dossier_code)) > 0),
  title text NOT NULL CHECK (length(trim(title)) > 0),
  summary text NOT NULL CHECK (length(trim(summary)) > 0),
  category text NOT NULL CHECK (length(trim(category)) > 0),
  region_scope text NOT NULL CHECK (
    region_scope IN ('mexico', 'queretaro', 'cdmx', 'edomex', 'internacional')
  ),
  editorial_status text NOT NULL DEFAULT 'open' CHECK (
    editorial_status IN (
      'open', 'in_verification', 'verified_for_desk',
      'in_production', 'corrected', 'archived'
    )
  ),
  context_notes text,
  current_version_number int NOT NULL DEFAULT 1 CHECK (current_version_number >= 1),
  current_version_sha256 text NOT NULL CHECK (public.is_valid_sha256(current_version_sha256)),
  owner_admin_id uuid NOT NULL REFERENCES public.admin_profiles(id) ON DELETE RESTRICT,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX idx_editorial_dossiers_status_updated
  ON public.editorial_dossiers (editorial_status, region_scope, updated_at DESC);

CREATE TRIGGER trg_editorial_dossiers_updated_at
  BEFORE UPDATE ON public.editorial_dossiers
  FOR EACH ROW
  EXECUTE FUNCTION public.set_updated_at();

CREATE OR REPLACE FUNCTION public.guard_editorial_dossiers()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_admin_id uuid;
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'No se permite eliminar editorial_dossiers; conserva el historial documental.'
      USING ERRCODE = '42501';
  END IF;

  IF current_user = 'service_role' THEN
    RAISE EXCEPTION 'service_role no puede crear ni modificar expedientes editoriales en nombre del administrador.'
      USING ERRCODE = '42501';
  END IF;

  IF current_user = 'authenticated' THEN
    v_admin_id := public.current_admin_profile_id();
    IF v_admin_id IS NULL THEN
      RAISE EXCEPTION 'Solo un administrador humano autenticado activo puede gestionar editorial_dossiers.'
        USING ERRCODE = '42501';
    END IF;

    IF TG_OP = 'INSERT' AND NEW.owner_admin_id IS DISTINCT FROM v_admin_id THEN
      RAISE EXCEPTION 'owner_admin_id debe corresponder al administrador humano autenticado activo.'
        USING ERRCODE = '42501';
    END IF;
  END IF;

  IF TG_OP = 'UPDATE' THEN
    IF NEW.news_item_id IS DISTINCT FROM OLD.news_item_id
       OR NEW.dossier_code IS DISTINCT FROM OLD.dossier_code
       OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
      RAISE EXCEPTION 'news_item_id, dossier_code y created_at de editorial_dossiers son inmutables.'
        USING ERRCODE = '42501';
    END IF;

    IF NEW.current_version_number < OLD.current_version_number THEN
      RAISE EXCEPTION 'current_version_number de editorial_dossiers es monotónico y no puede retroceder.'
        USING ERRCODE = '23514';
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

CREATE TRIGGER trg_editorial_dossiers_guard
  BEFORE INSERT OR UPDATE OR DELETE ON public.editorial_dossiers
  FOR EACH ROW
  EXECUTE FUNCTION public.guard_editorial_dossiers();

-- =============================================================================
-- 2. public.editorial_dossier_versions (historial inmutable append-only)
-- =============================================================================

CREATE TABLE public.editorial_dossier_versions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  dossier_id uuid NOT NULL REFERENCES public.editorial_dossiers(id) ON DELETE RESTRICT,
  version_number int NOT NULL CHECK (version_number >= 1),
  parent_version_id uuid REFERENCES public.editorial_dossier_versions(id) ON DELETE RESTRICT,
  title text NOT NULL CHECK (length(trim(title)) > 0),
  summary text NOT NULL CHECK (length(trim(summary)) > 0),
  context_notes text,
  editorial_status text NOT NULL CHECK (
    editorial_status IN (
      'open', 'in_verification', 'verified_for_desk',
      'in_production', 'corrected', 'archived'
    )
  ),
  snapshot_payload jsonb NOT NULL DEFAULT '{}'::jsonb,
  content_sha256 text NOT NULL CHECK (public.is_valid_sha256(content_sha256)),
  change_reason text NOT NULL CHECK (length(trim(change_reason)) > 0),
  created_by uuid NOT NULL REFERENCES public.admin_profiles(id) ON DELETE RESTRICT,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (dossier_id, version_number),
  CHECK (parent_version_id IS NULL OR parent_version_id <> id)
);

CREATE INDEX idx_editorial_dossier_versions_dossier_ver
  ON public.editorial_dossier_versions (dossier_id, version_number DESC);

CREATE TRIGGER trg_editorial_dossier_versions_append_only
  BEFORE UPDATE OR DELETE ON public.editorial_dossier_versions
  FOR EACH ROW
  EXECUTE FUNCTION public.enforce_append_only();

CREATE OR REPLACE FUNCTION public.guard_editorial_dossier_versions_insert()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_admin_id uuid;
  v_parent_dossier uuid;
  v_parent_ver int;
BEGIN
  IF current_user = 'service_role' THEN
    RAISE EXCEPTION 'service_role no puede registrar versiones humanas de editorial_dossier_versions.'
      USING ERRCODE = '42501';
  END IF;

  IF current_user = 'authenticated' THEN
    v_admin_id := public.current_admin_profile_id();
    IF v_admin_id IS NULL OR NEW.created_by IS DISTINCT FROM v_admin_id THEN
      RAISE EXCEPTION 'Solo el administrador humano autenticado activo puede registrar versiones del expediente.'
        USING ERRCODE = '42501';
    END IF;
  END IF;

  IF NEW.parent_version_id IS NOT NULL THEN
    SELECT dossier_id, version_number
      INTO v_parent_dossier, v_parent_ver
    FROM public.editorial_dossier_versions
    WHERE id = NEW.parent_version_id;

    IF v_parent_dossier IS DISTINCT FROM NEW.dossier_id OR v_parent_ver >= NEW.version_number THEN
      RAISE EXCEPTION 'parent_version_id inválido en editorial_dossier_versions.'
        USING ERRCODE = '23514';
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

CREATE TRIGGER trg_editorial_dossier_versions_insert
  BEFORE INSERT ON public.editorial_dossier_versions
  FOR EACH ROW
  EXECUTE FUNCTION public.guard_editorial_dossier_versions_insert();

-- =============================================================================
-- 3. public.editorial_dossier_sources (fuentes consultadas con URL y fecha inmutables)
-- =============================================================================

CREATE TABLE public.editorial_dossier_sources (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  dossier_id uuid NOT NULL REFERENCES public.editorial_dossiers(id) ON DELETE RESTRICT,
  news_item_id uuid NOT NULL REFERENCES public.news_items(id) ON DELETE RESTRICT,
  editorial_source_id uuid REFERENCES public.editorial_sources(id) ON DELETE RESTRICT,
  source_name text NOT NULL CHECK (length(trim(source_name)) > 0),
  source_url text CHECK (source_url IS NULL OR length(trim(source_url)) > 0),
  source_type text NOT NULL CHECK (
    source_type IN ('official', 'agency', 'press', 'rss', 'web', 'document', 'testimony', 'manual')
  ),
  author_or_entity text,
  published_at timestamptz,
  consulted_at timestamptz NOT NULL DEFAULT now(),
  excerpt text NOT NULL CHECK (length(trim(excerpt)) > 0),
  reliability_tier text NOT NULL DEFAULT 'standard' CHECK (
    reliability_tier IN ('high', 'standard', 'requires_corroboration')
  ),
  availability_status text NOT NULL DEFAULT 'available' CHECK (
    availability_status IN ('available', 'changed', 'unavailable', 'archived')
  ),
  editor_notes text,
  recorded_by_admin_id uuid REFERENCES public.admin_profiles(id) ON DELETE RESTRICT,
  recorded_by_job_id uuid REFERENCES public.production_jobs(id) ON DELETE RESTRICT,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (source_url IS NULL OR consulted_at IS NOT NULL)
);

CREATE INDEX idx_editorial_dossier_sources_dossier_time
  ON public.editorial_dossier_sources (dossier_id, consulted_at DESC);

CREATE INDEX idx_editorial_dossier_sources_news
  ON public.editorial_dossier_sources (news_item_id, consulted_at DESC);

CREATE TRIGGER trg_editorial_dossier_sources_updated_at
  BEFORE UPDATE ON public.editorial_dossier_sources
  FOR EACH ROW
  EXECUTE FUNCTION public.set_updated_at();

CREATE OR REPLACE FUNCTION public.guard_editorial_dossier_sources()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_dossier_news_id uuid;
  v_admin_id uuid;
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'No se permite eliminar editorial_dossier_sources; conserva la trazabilidad de fuentes.'
      USING ERRCODE = '42501';
  END IF;

  SELECT news_item_id INTO v_dossier_news_id
  FROM public.editorial_dossiers
  WHERE id = NEW.dossier_id;

  IF v_dossier_news_id IS NULL OR v_dossier_news_id IS DISTINCT FROM NEW.news_item_id THEN
    RAISE EXCEPTION 'editorial_dossier_sources.news_item_id debe coincidir con el expediente asociado.'
      USING ERRCODE = '23514';
  END IF;

  IF current_user = 'service_role' THEN
    IF NEW.recorded_by_admin_id IS NOT NULL THEN
      RAISE EXCEPTION 'service_role no puede atribuir fuentes a un administrador humano.'
        USING ERRCODE = '42501';
    END IF;
  ELSIF current_user = 'authenticated' THEN
    v_admin_id := public.current_admin_profile_id();
    IF v_admin_id IS NULL THEN
      RAISE EXCEPTION 'Solo un administrador humano activo puede registrar o editar fuentes del expediente.'
        USING ERRCODE = '42501';
    END IF;
    IF TG_OP = 'INSERT' AND NEW.recorded_by_admin_id IS DISTINCT FROM v_admin_id THEN
      RAISE EXCEPTION 'recorded_by_admin_id debe coincidir con el administrador autenticado activo.'
        USING ERRCODE = '42501';
    END IF;
  END IF;

  IF TG_OP = 'UPDATE' THEN
    IF NEW.dossier_id IS DISTINCT FROM OLD.dossier_id
       OR NEW.news_item_id IS DISTINCT FROM OLD.news_item_id
       OR NEW.source_url IS DISTINCT FROM OLD.source_url
       OR NEW.consulted_at IS DISTINCT FROM OLD.consulted_at
       OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
      RAISE EXCEPTION 'La URL original, la fecha de consulta y la relación de noticia en editorial_dossier_sources son inmutables.'
        USING ERRCODE = '42501';
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

CREATE TRIGGER trg_editorial_dossier_sources_guard
  BEFORE INSERT OR UPDATE OR DELETE ON public.editorial_dossier_sources
  FOR EACH ROW
  EXECUTE FUNCTION public.guard_editorial_dossier_sources();

-- =============================================================================
-- 4. public.editorial_dossier_claims (clasificación editorial con atribución obligatoria)
-- =============================================================================

CREATE TABLE public.editorial_dossier_claims (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  dossier_id uuid NOT NULL REFERENCES public.editorial_dossiers(id) ON DELETE RESTRICT,
  news_item_id uuid NOT NULL REFERENCES public.news_items(id) ON DELETE RESTRICT,
  claim_text text NOT NULL CHECK (length(trim(claim_text)) > 0),
  classification text NOT NULL DEFAULT 'pending_verification' CHECK (
    classification IN ('fact', 'statement', 'version', 'opinion', 'pending_verification')
  ),
  attribution text,
  verification_status text NOT NULL DEFAULT 'pending' CHECK (
    verification_status IN ('pending', 'supported', 'contradicted', 'unconfirmed')
  ),
  editor_notes text,
  created_by_admin_id uuid REFERENCES public.admin_profiles(id) ON DELETE RESTRICT,
  created_by_job_id uuid REFERENCES public.production_jobs(id) ON DELETE RESTRICT,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (
    classification NOT IN ('statement', 'version', 'opinion')
    OR (attribution IS NOT NULL AND length(trim(attribution)) > 0)
  )
);

CREATE INDEX idx_editorial_dossier_claims_dossier
  ON public.editorial_dossier_claims (dossier_id, classification, verification_status, created_at DESC);

CREATE TRIGGER trg_editorial_dossier_claims_updated_at
  BEFORE UPDATE ON public.editorial_dossier_claims
  FOR EACH ROW
  EXECUTE FUNCTION public.set_updated_at();

CREATE OR REPLACE FUNCTION public.guard_editorial_dossier_claims()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_dossier_news_id uuid;
  v_admin_id uuid;
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'No se permite eliminar editorial_dossier_claims; conserva la trazabilidad informativa.'
      USING ERRCODE = '42501';
  END IF;

  SELECT news_item_id INTO v_dossier_news_id
  FROM public.editorial_dossiers
  WHERE id = NEW.dossier_id;

  IF v_dossier_news_id IS NULL OR v_dossier_news_id IS DISTINCT FROM NEW.news_item_id THEN
    RAISE EXCEPTION 'editorial_dossier_claims.news_item_id debe coincidir con el expediente asociado.'
      USING ERRCODE = '23514';
  END IF;

  IF current_user = 'service_role' THEN
    IF NEW.created_by_admin_id IS NOT NULL THEN
      RAISE EXCEPTION 'service_role no puede suplantar al administrador al registrar afirmaciones.'
        USING ERRCODE = '42501';
    END IF;
    IF NEW.classification = 'fact' OR NEW.verification_status = 'supported' THEN
      RAISE EXCEPTION 'Un worker/IA no puede promover automáticamente una afirmación a hecho comprobado ni supported.'
        USING ERRCODE = '42501';
    END IF;
  ELSIF current_user = 'authenticated' THEN
    v_admin_id := public.current_admin_profile_id();
    IF v_admin_id IS NULL THEN
      RAISE EXCEPTION 'Solo un administrador humano activo puede gestionar editorial_dossier_claims.'
        USING ERRCODE = '42501';
    END IF;
    IF TG_OP = 'INSERT' AND NEW.created_by_admin_id IS DISTINCT FROM v_admin_id THEN
      RAISE EXCEPTION 'created_by_admin_id debe coincidir con el administrador autenticado activo.'
        USING ERRCODE = '42501';
    END IF;
  END IF;

  IF TG_OP = 'UPDATE' THEN
    IF NEW.dossier_id IS DISTINCT FROM OLD.dossier_id
       OR NEW.news_item_id IS DISTINCT FROM OLD.news_item_id
       OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
      RAISE EXCEPTION 'dossier_id, news_item_id y created_at de editorial_dossier_claims son inmutables.'
        USING ERRCODE = '42501';
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

CREATE TRIGGER trg_editorial_dossier_claims_guard
  BEFORE INSERT OR UPDATE OR DELETE ON public.editorial_dossier_claims
  FOR EACH ROW
  EXECUTE FUNCTION public.guard_editorial_dossier_claims();

-- =============================================================================
-- 5. public.editorial_dossier_evidences (evidencias inmutables en contenido original)
-- =============================================================================

CREATE TABLE public.editorial_dossier_evidences (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  dossier_id uuid NOT NULL REFERENCES public.editorial_dossiers(id) ON DELETE RESTRICT,
  news_item_id uuid NOT NULL REFERENCES public.news_items(id) ON DELETE RESTRICT,
  source_id uuid NOT NULL REFERENCES public.editorial_dossier_sources(id) ON DELETE RESTRICT,
  claim_id uuid REFERENCES public.editorial_dossier_claims(id) ON DELETE RESTRICT,
  evidence_type text NOT NULL CHECK (
    evidence_type IN (
      'document', 'official_release', 'quote', 'data_point',
      'media_clip', 'web_capture', 'other'
    )
  ),
  excerpt_or_data text NOT NULL CHECK (length(trim(excerpt_or_data)) > 0),
  media_asset_id uuid REFERENCES public.media_assets(id) ON DELETE RESTRICT,
  review_status text NOT NULL DEFAULT 'pending_review' CHECK (
    review_status IN ('pending_review', 'supports', 'partial', 'contradicts', 'insufficient')
  ),
  observations text,
  reviewed_by_admin_id uuid REFERENCES public.admin_profiles(id) ON DELETE RESTRICT,
  reviewed_at timestamptz,
  recorded_by_job_id uuid REFERENCES public.production_jobs(id) ON DELETE RESTRICT,
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (
    review_status = 'pending_review'
    OR (reviewed_by_admin_id IS NOT NULL AND reviewed_at IS NOT NULL)
  )
);

CREATE INDEX idx_editorial_dossier_evidences_dossier
  ON public.editorial_dossier_evidences (dossier_id, source_id, claim_id, created_at DESC);

CREATE OR REPLACE FUNCTION public.guard_editorial_dossier_evidences()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_src_dossier uuid;
  v_src_news uuid;
  v_claim_dossier uuid;
  v_admin_id uuid;
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'No se permite eliminar editorial_dossier_evidences; conserva las evidencias originales.'
      USING ERRCODE = '42501';
  END IF;

  SELECT dossier_id, news_item_id
    INTO v_src_dossier, v_src_news
  FROM public.editorial_dossier_sources
  WHERE id = NEW.source_id;

  IF v_src_dossier IS NULL
     OR v_src_dossier IS DISTINCT FROM NEW.dossier_id
     OR v_src_news IS DISTINCT FROM NEW.news_item_id THEN
    RAISE EXCEPTION 'La evidencia debe pertenecer al mismo expediente y noticia que su fuente asociada.'
      USING ERRCODE = '23514';
  END IF;

  IF NEW.claim_id IS NOT NULL THEN
    SELECT dossier_id INTO v_claim_dossier
    FROM public.editorial_dossier_claims
    WHERE id = NEW.claim_id;

    IF v_claim_dossier IS DISTINCT FROM NEW.dossier_id THEN
      RAISE EXCEPTION 'claim_id debe pertenecer al mismo expediente que la evidencia.'
        USING ERRCODE = '23514';
    END IF;
  END IF;

  IF current_user = 'service_role' THEN
    IF NEW.reviewed_by_admin_id IS NOT NULL
       OR NEW.reviewed_at IS NOT NULL
       OR NEW.review_status <> 'pending_review' THEN
      RAISE EXCEPTION 'Un worker/IA solo puede registrar evidencias en estado pending_review sin revisión humana.'
        USING ERRCODE = '42501';
    END IF;
  ELSIF current_user = 'authenticated' THEN
    v_admin_id := public.current_admin_profile_id();
    IF v_admin_id IS NULL THEN
      RAISE EXCEPTION 'Solo un administrador humano activo puede gestionar editorial_dossier_evidences.'
        USING ERRCODE = '42501';
    END IF;
    IF NEW.reviewed_by_admin_id IS NOT NULL AND NEW.reviewed_by_admin_id IS DISTINCT FROM v_admin_id THEN
      RAISE EXCEPTION 'reviewed_by_admin_id debe coincidir con el administrador autenticado activo.'
        USING ERRCODE = '42501';
    END IF;
  END IF;

  IF TG_OP = 'UPDATE' THEN
    IF NEW.dossier_id IS DISTINCT FROM OLD.dossier_id
       OR NEW.news_item_id IS DISTINCT FROM OLD.news_item_id
       OR NEW.source_id IS DISTINCT FROM OLD.source_id
       OR NEW.evidence_type IS DISTINCT FROM OLD.evidence_type
       OR NEW.excerpt_or_data IS DISTINCT FROM OLD.excerpt_or_data
       OR NEW.media_asset_id IS DISTINCT FROM OLD.media_asset_id
       OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
      RAISE EXCEPTION 'El contenido original de editorial_dossier_evidences es inmutable; solo puede actualizarse su revisión editorial.'
        USING ERRCODE = '42501';
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

CREATE TRIGGER trg_editorial_dossier_evidences_guard
  BEFORE INSERT OR UPDATE OR DELETE ON public.editorial_dossier_evidences
  FOR EACH ROW
  EXECUTE FUNCTION public.guard_editorial_dossier_evidences();

-- =============================================================================
-- 6. Extensiones aditivas en public.news_verifications y public.editorial_corrections
-- =============================================================================

ALTER TABLE public.news_verifications
  ADD COLUMN IF NOT EXISTS dossier_id uuid REFERENCES public.editorial_dossiers(id) ON DELETE RESTRICT,
  ADD COLUMN IF NOT EXISTS claim_id uuid REFERENCES public.editorial_dossier_claims(id) ON DELETE RESTRICT,
  ADD COLUMN IF NOT EXISTS contrasted_source_ids uuid[] NOT NULL DEFAULT '{}'::uuid[],
  ADD COLUMN IF NOT EXISTS agreements_summary text,
  ADD COLUMN IF NOT EXISTS contradictions_summary text,
  ADD COLUMN IF NOT EXISTS editorial_criteria text,
  ADD COLUMN IF NOT EXISTS pending_items text;

DO $$
DECLARE
  v_conname text;
BEGIN
  SELECT c.conname INTO v_conname
  FROM pg_constraint c
  WHERE c.conrelid = 'public.news_verifications'::regclass
    AND c.contype = 'c'
    AND pg_get_constraintdef(c.oid) LIKE '%claim_type%';

  IF v_conname IS NOT NULL THEN
    EXECUTE format('ALTER TABLE public.news_verifications DROP CONSTRAINT %I', v_conname);
  END IF;

  ALTER TABLE public.news_verifications
    ADD CONSTRAINT chk_news_verifications_claim_type CHECK (
      claim_type IN ('fact', 'statement', 'version', 'opinion', 'pending_verification')
    );
END;
$$;

CREATE OR REPLACE FUNCTION public.guard_news_verifications_insert()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_dossier_news_id uuid;
  v_claim_dossier_id uuid;
  v_admin_id uuid;
BEGIN
  IF NEW.dossier_id IS NOT NULL THEN
    SELECT news_item_id INTO v_dossier_news_id
    FROM public.editorial_dossiers
    WHERE id = NEW.dossier_id;

    IF v_dossier_news_id IS DISTINCT FROM NEW.news_item_id THEN
      RAISE EXCEPTION 'news_verifications.dossier_id no coincide con news_item_id.'
        USING ERRCODE = '23514';
    END IF;
  END IF;

  IF NEW.claim_id IS NOT NULL THEN
    SELECT dossier_id INTO v_claim_dossier_id
    FROM public.editorial_dossier_claims
    WHERE id = NEW.claim_id;

    IF NEW.dossier_id IS NOT NULL AND v_claim_dossier_id IS DISTINCT FROM NEW.dossier_id THEN
      RAISE EXCEPTION 'news_verifications.claim_id debe pertenecer al mismo expediente.'
        USING ERRCODE = '23514';
    END IF;
  END IF;

  IF current_user = 'service_role' THEN
    IF NEW.verified_by_admin_id IS NOT NULL THEN
      RAISE EXCEPTION 'service_role no puede registrar una verificación atribuida a un administrador humano.'
        USING ERRCODE = '42501';
    END IF;
  ELSIF current_user = 'authenticated' THEN
    v_admin_id := public.current_admin_profile_id();
    IF v_admin_id IS NULL THEN
      RAISE EXCEPTION 'Solo un administrador humano activo puede registrar verificaciones editoriales.'
        USING ERRCODE = '42501';
    END IF;
    IF NEW.verified_by_admin_id IS NOT NULL AND NEW.verified_by_admin_id IS DISTINCT FROM v_admin_id THEN
      RAISE EXCEPTION 'verified_by_admin_id debe coincidir con el administrador autenticado activo.'
        USING ERRCODE = '42501';
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_news_verifications_insert_guard ON public.news_verifications;
CREATE TRIGGER trg_news_verifications_insert_guard
  BEFORE INSERT ON public.news_verifications
  FOR EACH ROW
  EXECUTE FUNCTION public.guard_news_verifications_insert();

ALTER TABLE public.editorial_corrections
  ADD COLUMN IF NOT EXISTS dossier_id uuid REFERENCES public.editorial_dossiers(id) ON DELETE RESTRICT,
  ADD COLUMN IF NOT EXISTS corrected_field text,
  ADD COLUMN IF NOT EXISTS previous_version_id uuid REFERENCES public.editorial_dossier_versions(id) ON DELETE RESTRICT,
  ADD COLUMN IF NOT EXISTS corrected_version_id uuid REFERENCES public.editorial_dossier_versions(id) ON DELETE RESTRICT,
  ADD COLUMN IF NOT EXISTS correction_reason text,
  ADD COLUMN IF NOT EXISTS affected_edition_ids uuid[] NOT NULL DEFAULT '{}'::uuid[],
  ADD COLUMN IF NOT EXISTS affected_capsule_ids uuid[] NOT NULL DEFAULT '{}'::uuid[],
  ADD COLUMN IF NOT EXISTS recorded_by uuid REFERENCES public.admin_profiles(id) ON DELETE RESTRICT;

CREATE OR REPLACE FUNCTION public.guard_editorial_corrections_dossier()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_dossier_news_id uuid;
  v_prev_dossier uuid;
  v_prev_ver int;
  v_corr_dossier uuid;
  v_corr_ver int;
  v_admin_id uuid;
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'No se permite eliminar editorial_corrections; conserva el historial de correcciones.'
      USING ERRCODE = '42501';
  END IF;

  IF NEW.dossier_id IS NOT NULL THEN
    SELECT news_item_id INTO v_dossier_news_id
    FROM public.editorial_dossiers
    WHERE id = NEW.dossier_id;

    IF v_dossier_news_id IS DISTINCT FROM NEW.news_item_id THEN
      RAISE EXCEPTION 'editorial_corrections.dossier_id debe coincidir con news_item_id.'
        USING ERRCODE = '23514';
    END IF;
  END IF;

  IF NEW.previous_version_id IS NOT NULL THEN
    SELECT dossier_id, version_number INTO v_prev_dossier, v_prev_ver
    FROM public.editorial_dossier_versions
    WHERE id = NEW.previous_version_id;

    IF NEW.dossier_id IS NOT NULL AND v_prev_dossier IS DISTINCT FROM NEW.dossier_id THEN
      RAISE EXCEPTION 'previous_version_id debe pertenecer al mismo expediente.'
        USING ERRCODE = '23514';
    END IF;
  END IF;

  IF NEW.corrected_version_id IS NOT NULL THEN
    SELECT dossier_id, version_number INTO v_corr_dossier, v_corr_ver
    FROM public.editorial_dossier_versions
    WHERE id = NEW.corrected_version_id;

    IF NEW.dossier_id IS NOT NULL AND v_corr_dossier IS DISTINCT FROM NEW.dossier_id THEN
      RAISE EXCEPTION 'corrected_version_id debe pertenecer al mismo expediente.'
        USING ERRCODE = '23514';
    END IF;

    IF v_prev_ver IS NOT NULL AND v_corr_ver <= v_prev_ver THEN
      RAISE EXCEPTION 'corrected_version_id debe ser posterior a previous_version_id.'
        USING ERRCODE = '23514';
    END IF;
  END IF;

  IF current_user = 'service_role' AND NEW.recorded_by IS NOT NULL THEN
    RAISE EXCEPTION 'service_role no puede atribuir correcciones editoriales a un administrador humano.'
      USING ERRCODE = '42501';
  ELSIF current_user = 'authenticated' AND TG_OP = 'INSERT' AND NEW.recorded_by IS NOT NULL THEN
    v_admin_id := public.current_admin_profile_id();
    IF v_admin_id IS NULL OR NEW.recorded_by IS DISTINCT FROM v_admin_id THEN
      RAISE EXCEPTION 'recorded_by debe coincidir con el administrador autenticado activo.'
        USING ERRCODE = '42501';
    END IF;
  END IF;

  IF TG_OP = 'UPDATE' THEN
    IF NEW.news_item_id IS DISTINCT FROM OLD.news_item_id
       OR NEW.dossier_id IS DISTINCT FROM OLD.dossier_id
       OR NEW.previous_version_id IS DISTINCT FROM OLD.previous_version_id
       OR NEW.corrected_version_id IS DISTINCT FROM OLD.corrected_version_id
       OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
      RAISE EXCEPTION 'Las referencias históricas de editorial_corrections son inmutables.'
        USING ERRCODE = '42501';
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_editorial_corrections_dossier_guard ON public.editorial_corrections;
CREATE TRIGGER trg_editorial_corrections_dossier_guard
  BEFORE INSERT OR UPDATE OR DELETE ON public.editorial_corrections
  FOR EACH ROW
  EXECUTE FUNCTION public.guard_editorial_corrections_dossier();

-- =============================================================================
-- 7. CAPA A: Privilegios mínimos SQL (cero permisos para PUBLIC y anon)
-- =============================================================================

REVOKE ALL ON
  public.editorial_dossiers,
  public.editorial_dossier_versions,
  public.editorial_dossier_sources,
  public.editorial_dossier_claims,
  public.editorial_dossier_evidences
FROM PUBLIC, anon, authenticated, service_role;

REVOKE ALL ON FUNCTION
  public.guard_editorial_dossiers(),
  public.guard_editorial_dossier_versions_insert(),
  public.guard_editorial_dossier_sources(),
  public.guard_editorial_dossier_claims(),
  public.guard_editorial_dossier_evidences(),
  public.guard_news_verifications_insert(),
  public.guard_editorial_corrections_dossier()
FROM PUBLIC, anon, authenticated, service_role;

-- editorial_dossiers: solo administrador humano autenticado crea/actualiza; worker solo lectura.
GRANT SELECT, INSERT ON public.editorial_dossiers TO authenticated;
GRANT UPDATE (title, summary, category, region_scope, editorial_status, context_notes, current_version_number, current_version_sha256)
  ON public.editorial_dossiers TO authenticated;
GRANT SELECT ON public.editorial_dossiers TO service_role;

-- editorial_dossier_versions: append-only, solo administrador humano inserta; lectura para ambos.
GRANT SELECT, INSERT ON public.editorial_dossier_versions TO authenticated;
GRANT SELECT ON public.editorial_dossier_versions TO service_role;

-- editorial_dossier_sources: admin inserta y actualiza disponibilidad/notas/confiabilidad; worker solo inserta propuestas sin admin_id.
GRANT SELECT, INSERT ON public.editorial_dossier_sources TO authenticated, service_role;
GRANT UPDATE (source_name, source_type, author_or_entity, published_at, excerpt, reliability_tier, availability_status, editor_notes)
  ON public.editorial_dossier_sources TO authenticated;

-- editorial_dossier_claims: admin clasifica y actualiza; worker solo inserta propuestas no verificadas.
GRANT SELECT, INSERT ON public.editorial_dossier_claims TO authenticated, service_role;
GRANT UPDATE (claim_text, classification, attribution, verification_status, editor_notes)
  ON public.editorial_dossier_claims TO authenticated;

-- editorial_dossier_evidences: contenido original inmutable; admin puede revisar/vincular afirmación; worker solo inserta pending_review.
GRANT SELECT, INSERT ON public.editorial_dossier_evidences TO authenticated, service_role;
GRANT UPDATE (claim_id, review_status, observations, reviewed_by_admin_id, reviewed_at)
  ON public.editorial_dossier_evidences TO authenticated;

-- =============================================================================
-- 8. CAPA B: Políticas RLS explícitas por comando (SEC-02: cero FOR ALL, cero DELETE)
-- =============================================================================

ALTER TABLE public.editorial_dossiers ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.editorial_dossier_versions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.editorial_dossier_sources ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.editorial_dossier_claims ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.editorial_dossier_evidences ENABLE ROW LEVEL SECURITY;

-- editorial_dossiers
CREATE POLICY editorial_dossiers_admin_select ON public.editorial_dossiers
  FOR SELECT TO authenticated USING (public.is_active_admin());
CREATE POLICY editorial_dossiers_admin_insert ON public.editorial_dossiers
  FOR INSERT TO authenticated WITH CHECK (public.is_active_admin());
CREATE POLICY editorial_dossiers_admin_update ON public.editorial_dossiers
  FOR UPDATE TO authenticated
  USING (public.is_active_admin())
  WITH CHECK (public.is_active_admin());

-- editorial_dossier_versions (append-only: solo SELECT + INSERT)
CREATE POLICY editorial_dossier_versions_admin_select ON public.editorial_dossier_versions
  FOR SELECT TO authenticated USING (public.is_active_admin());
CREATE POLICY editorial_dossier_versions_admin_insert ON public.editorial_dossier_versions
  FOR INSERT TO authenticated WITH CHECK (public.is_active_admin());

-- editorial_dossier_sources
CREATE POLICY editorial_dossier_sources_admin_select ON public.editorial_dossier_sources
  FOR SELECT TO authenticated USING (public.is_active_admin());
CREATE POLICY editorial_dossier_sources_admin_insert ON public.editorial_dossier_sources
  FOR INSERT TO authenticated WITH CHECK (public.is_active_admin());
CREATE POLICY editorial_dossier_sources_admin_update ON public.editorial_dossier_sources
  FOR UPDATE TO authenticated
  USING (public.is_active_admin())
  WITH CHECK (public.is_active_admin());

-- editorial_dossier_claims
CREATE POLICY editorial_dossier_claims_admin_select ON public.editorial_dossier_claims
  FOR SELECT TO authenticated USING (public.is_active_admin());
CREATE POLICY editorial_dossier_claims_admin_insert ON public.editorial_dossier_claims
  FOR INSERT TO authenticated WITH CHECK (public.is_active_admin());
CREATE POLICY editorial_dossier_claims_admin_update ON public.editorial_dossier_claims
  FOR UPDATE TO authenticated
  USING (public.is_active_admin())
  WITH CHECK (public.is_active_admin());

-- editorial_dossier_evidences
CREATE POLICY editorial_dossier_evidences_admin_select ON public.editorial_dossier_evidences
  FOR SELECT TO authenticated USING (public.is_active_admin());
CREATE POLICY editorial_dossier_evidences_admin_insert ON public.editorial_dossier_evidences
  FOR INSERT TO authenticated WITH CHECK (public.is_active_admin());
CREATE POLICY editorial_dossier_evidences_admin_update ON public.editorial_dossier_evidences
  FOR UPDATE TO authenticated
  USING (public.is_active_admin())
  WITH CHECK (public.is_active_admin());

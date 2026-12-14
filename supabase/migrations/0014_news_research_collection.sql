-- 0014_news_research_collection.sql
-- US-010: Investigación y recopilación de noticias (Fase 2 — Redacción digital semiautomatizada).
-- Extensiones aditivas en public.editorial_sources y public.news_items + bitácora inmutable
-- public.news_source_fetch_logs (sin alterar migraciones históricas ni privilegios de aprobación).

-- =============================================================================
-- 1. Extensiones aditivas en public.editorial_sources (fuentes configurables por región y temática)
-- =============================================================================

ALTER TABLE public.editorial_sources
  ADD COLUMN IF NOT EXISTS topics text[] NOT NULL DEFAULT '{}'::text[],
  ADD COLUMN IF NOT EXISTS fetch_config jsonb NOT NULL DEFAULT '{}'::jsonb,
  ADD COLUMN IF NOT EXISTS schedule_cron text,
  ADD COLUMN IF NOT EXISTS rate_limit_per_hour int NOT NULL DEFAULT 60 CHECK (rate_limit_per_hour >= 1),
  ADD COLUMN IF NOT EXISTS last_consulted_at timestamptz,
  ADD COLUMN IF NOT EXISTS last_fetch_status text CHECK (
    last_fetch_status IS NULL
    OR last_fetch_status IN ('success', 'error', 'timeout', 'rate_limited', 'cached')
  ),
  ADD COLUMN IF NOT EXISTS last_error text;

DO $$
DECLARE
  v_conname text;
BEGIN
  SELECT c.conname INTO v_conname
  FROM pg_constraint c
  WHERE c.conrelid = 'public.editorial_sources'::regclass
    AND c.contype = 'c'
    AND pg_get_constraintdef(c.oid) LIKE '%source_type%';

  IF v_conname IS NOT NULL THEN
    EXECUTE format('ALTER TABLE public.editorial_sources DROP CONSTRAINT %I', v_conname);
  END IF;

  ALTER TABLE public.editorial_sources
    ADD CONSTRAINT chk_editorial_sources_source_type CHECK (
      source_type IN ('official', 'agency', 'rss', 'api', 'web', 'manual')
    );
END;
$$;

CREATE INDEX IF NOT EXISTS idx_editorial_sources_active_region
  ON public.editorial_sources (is_active, region_scope, source_type);

-- =============================================================================
-- 2. Extensiones aditivas en public.news_items (NoticiaRaw normalizada y deduplicación)
-- =============================================================================

ALTER TABLE public.news_items
  ADD COLUMN IF NOT EXISTS canonical_url text CHECK (
    canonical_url IS NULL OR length(trim(canonical_url)) > 0
  ),
  ADD COLUMN IF NOT EXISTS media_outlet text,
  ADD COLUMN IF NOT EXISTS author_name text NOT NULL DEFAULT 'no_disponible',
  ADD COLUMN IF NOT EXISTS language_code text NOT NULL DEFAULT 'es',
  ADD COLUMN IF NOT EXISTS regions text[] NOT NULL DEFAULT '{}'::text[],
  ADD COLUMN IF NOT EXISTS topic_key text,
  ADD COLUMN IF NOT EXISTS consulted_at timestamptz,
  ADD COLUMN IF NOT EXISTS raw_payload jsonb NOT NULL DEFAULT '{}'::jsonb,
  ADD COLUMN IF NOT EXISTS dedupe_cluster_key text,
  ADD COLUMN IF NOT EXISTS duplicate_of_news_item_id uuid REFERENCES public.news_items(id) ON DELETE RESTRICT,
  ADD COLUMN IF NOT EXISTS similarity_score numeric(4, 3) CHECK (
    similarity_score IS NULL OR (similarity_score >= 0 AND similarity_score <= 1)
  ),
  ADD COLUMN IF NOT EXISTS collected_by_job_id uuid REFERENCES public.production_jobs(id) ON DELETE RESTRICT;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public.news_items'::regclass
      AND conname = 'chk_news_items_no_self_duplicate'
  ) THEN
    ALTER TABLE public.news_items
      ADD CONSTRAINT chk_news_items_no_self_duplicate
      CHECK (duplicate_of_news_item_id IS NULL OR duplicate_of_news_item_id <> id);
  END IF;
END;
$$;

CREATE UNIQUE INDEX IF NOT EXISTS uq_news_items_canonical_primary
  ON public.news_items (canonical_url)
  WHERE canonical_url IS NOT NULL AND duplicate_of_news_item_id IS NULL;

CREATE INDEX IF NOT EXISTS idx_news_items_center_filters
  ON public.news_items (region_scope, topic_key, media_outlet, consulted_at DESC)
  WHERE duplicate_of_news_item_id IS NULL;

CREATE INDEX IF NOT EXISTS idx_news_items_dedupe_cluster
  ON public.news_items (dedupe_cluster_key)
  WHERE dedupe_cluster_key IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_news_items_duplicate_parent
  ON public.news_items (duplicate_of_news_item_id)
  WHERE duplicate_of_news_item_id IS NOT NULL;

-- Guard: garantiza que toda noticia recopilada por un worker/job inicie en awaiting_approval y sin approval_id.
CREATE OR REPLACE FUNCTION public.guard_news_items_research_insert()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public
AS $$
BEGIN
  IF NEW.selection_gate <> 'awaiting_approval' OR NEW.selection_approval_id IS NOT NULL THEN
    RAISE EXCEPTION 'Una nueva noticia debe iniciar en selection_gate=awaiting_approval y sin selection_approval_id.'
      USING ERRCODE = '42501';
  END IF;

  IF NEW.collected_by_job_id IS NOT NULL AND NEW.consulted_at IS NULL THEN
    RAISE EXCEPTION 'Toda noticia recopilada por un job debe registrar hora_consulta (consulted_at).'
      USING ERRCODE = '23514';
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_news_items_research_insert ON public.news_items;
CREATE TRIGGER trg_news_items_research_insert
  BEFORE INSERT ON public.news_items
  FOR EACH ROW
  EXECUTE FUNCTION public.guard_news_items_research_insert();

-- =============================================================================
-- 3. public.news_source_fetch_logs (bitácora inmutable de captura por fuente/corrida)
-- =============================================================================

CREATE TABLE public.news_source_fetch_logs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  production_job_id uuid REFERENCES public.production_jobs(id) ON DELETE RESTRICT,
  source_id uuid NOT NULL REFERENCES public.editorial_sources(id) ON DELETE RESTRICT,
  consulted_at timestamptz NOT NULL DEFAULT now(),
  status text NOT NULL CHECK (
    status IN ('success', 'error', 'timeout', 'rate_limited', 'cached')
  ),
  http_status int CHECK (http_status IS NULL OR (http_status >= 100 AND http_status <= 599)),
  items_fetched int NOT NULL DEFAULT 0 CHECK (items_fetched >= 0),
  items_created int NOT NULL DEFAULT 0 CHECK (items_created >= 0),
  items_deduplicated int NOT NULL DEFAULT 0 CHECK (items_deduplicated >= 0),
  duration_ms int CHECK (duration_ms IS NULL OR duration_ms >= 0),
  cache_hit boolean NOT NULL DEFAULT false,
  cost_usd numeric(12, 6) NOT NULL DEFAULT 0 CHECK (cost_usd >= 0),
  error_code text,
  error_message text,
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX idx_news_source_fetch_logs_source_time
  ON public.news_source_fetch_logs (source_id, consulted_at DESC);

CREATE INDEX idx_news_source_fetch_logs_job
  ON public.news_source_fetch_logs (production_job_id, consulted_at DESC)
  WHERE production_job_id IS NOT NULL;

CREATE TRIGGER trg_news_source_fetch_logs_append_only
  BEFORE UPDATE OR DELETE ON public.news_source_fetch_logs
  FOR EACH ROW
  EXECUTE FUNCTION public.enforce_append_only();

-- =============================================================================
-- 4. CAPA A: Privilegios mínimos SQL (cero permisos a PUBLIC y anon; protección de aprobación)
-- =============================================================================

REVOKE ALL ON public.news_source_fetch_logs
  FROM PUBLIC, anon, authenticated, service_role;

REVOKE ALL ON FUNCTION public.guard_news_items_research_insert()
  FROM PUBLIC, anon, authenticated, service_role;

GRANT SELECT, INSERT ON public.news_source_fetch_logs TO authenticated, service_role;

-- Telemetría de captura para workers sin permiso para alterar configuración editorial de fuentes.
GRANT UPDATE (last_consulted_at, last_fetch_status, last_error)
  ON public.editorial_sources TO service_role;

-- Columnas operativas nuevas en news_items (nunca selection_gate ni selection_approval_id).
GRANT UPDATE (
  canonical_url,
  media_outlet,
  author_name,
  language_code,
  regions,
  topic_key,
  consulted_at,
  raw_payload,
  dedupe_cluster_key,
  duplicate_of_news_item_id,
  similarity_score,
  collected_by_job_id
) ON public.news_items TO authenticated, service_role;

-- =============================================================================
-- 5. CAPA B: Políticas RLS explícitas por comando (SEC-02: cero FOR ALL, cero DELETE)
-- =============================================================================

ALTER TABLE public.news_source_fetch_logs ENABLE ROW LEVEL SECURITY;

CREATE POLICY news_source_fetch_logs_admin_select ON public.news_source_fetch_logs
  FOR SELECT TO authenticated USING (public.is_active_admin());

CREATE POLICY news_source_fetch_logs_admin_insert ON public.news_source_fetch_logs
  FOR INSERT TO authenticated WITH CHECK (public.is_active_admin());

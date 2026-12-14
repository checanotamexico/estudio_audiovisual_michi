-- 0005_editorial_desk_and_verifications.sql
-- US-005 Anillo 1: Mesa editorial, noticias y verificaciones independientes (3 tablas).

CREATE TABLE public.editorial_sources (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  slug text NOT NULL UNIQUE CHECK (length(trim(slug)) > 0),
  name text NOT NULL CHECK (length(trim(name)) > 0),
  source_type text NOT NULL CHECK (source_type IN ('official', 'agency', 'rss', 'web', 'manual')),
  region_scope text NOT NULL CHECK (
    region_scope IN ('mexico', 'queretaro', 'cdmx', 'edomex', 'internacional')
  ),
  base_url text,
  reliability_tier text NOT NULL DEFAULT 'standard' CHECK (
    reliability_tier IN ('high', 'standard', 'requires_corroboration')
  ),
  is_active boolean NOT NULL DEFAULT true,
  created_by uuid NOT NULL REFERENCES public.admin_profiles(id) ON DELETE RESTRICT,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TRIGGER trg_editorial_sources_updated_at
  BEFORE UPDATE ON public.editorial_sources
  FOR EACH ROW
  EXECUTE FUNCTION public.set_updated_at();

CREATE TABLE public.news_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  source_id uuid REFERENCES public.editorial_sources(id) ON DELETE RESTRICT,
  external_ref text,
  title text NOT NULL CHECK (length(trim(title)) > 0),
  summary text NOT NULL CHECK (length(trim(summary)) > 0),
  region_scope text NOT NULL CHECK (
    region_scope IN ('mexico', 'queretaro', 'cdmx', 'edomex', 'internacional')
  ),
  suggested_section_key text,
  is_tragic boolean NOT NULL DEFAULT false,
  evaluation_scores jsonb NOT NULL DEFAULT '{}'::jsonb,
  ai_priority int CHECK (ai_priority IS NULL OR ai_priority >= 1),
  ai_rationale text,
  lifecycle_status text NOT NULL DEFAULT 'detected' CHECK (
    lifecycle_status IN (
      'detected', 'evaluated', 'proposed', 'selected_approved',
      'scripted', 'produced', 'published', 'discarded'
    )
  ),
  selection_gate text NOT NULL DEFAULT 'awaiting_approval' CHECK (
    selection_gate IN ('awaiting_approval', 'approved', 'rejected')
  ),
  -- FK diferible hacia editorial_approvals agregada en 0008 (C-06).
  selection_approval_id uuid,
  content_sha256 text NOT NULL CHECK (public.is_valid_sha256(content_sha256)),
  published_source_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (selection_gate <> 'approved' OR selection_approval_id IS NOT NULL)
);

CREATE UNIQUE INDEX uq_news_items_source_external_ref
  ON public.news_items (source_id, external_ref)
  WHERE external_ref IS NOT NULL;

CREATE INDEX idx_news_items_desk
  ON public.news_items (lifecycle_status, selection_gate, region_scope, created_at DESC);

CREATE TRIGGER trg_news_items_updated_at
  BEFORE UPDATE ON public.news_items
  FOR EACH ROW
  EXECUTE FUNCTION public.set_updated_at();

CREATE TABLE public.news_verifications (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  news_item_id uuid NOT NULL REFERENCES public.news_items(id) ON DELETE RESTRICT,
  source_id uuid REFERENCES public.editorial_sources(id) ON DELETE RESTRICT,
  source_url text NOT NULL CHECK (length(trim(source_url)) > 0),
  consulted_at timestamptz NOT NULL DEFAULT now(),
  claim_type text NOT NULL CHECK (claim_type IN ('fact', 'statement', 'version', 'opinion')),
  excerpt_summary text NOT NULL CHECK (length(trim(excerpt_summary)) > 0),
  verification_result text NOT NULL DEFAULT 'corroborated' CHECK (
    verification_result IN ('corroborated', 'unconfirmed', 'contradicted')
  ),
  -- FK hacia production_jobs agregada en 0006 (C-05).
  verified_by_job_id uuid,
  verified_by_admin_id uuid REFERENCES public.admin_profiles(id) ON DELETE RESTRICT,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX idx_news_verifications_news_time
  ON public.news_verifications (news_item_id, consulted_at DESC);

CREATE TRIGGER trg_news_verifications_append_only
  BEFORE UPDATE OR DELETE ON public.news_verifications
  FOR EACH ROW
  EXECUTE FUNCTION public.enforce_append_only();

-- FK diferida hacia media_assets (C-04).
ALTER TABLE public.media_assets
  ADD CONSTRAINT fk_media_assets_news_item
  FOREIGN KEY (news_item_id)
  REFERENCES public.news_items(id)
  ON DELETE RESTRICT;

-- 0003_audit_events_and_media_assets_base.sql
-- US-005 Anillo 1: Auditoría inmutable y base de biblioteca de activos audiovisuales (2 tablas).

CREATE TABLE public.audit_events (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  occurred_at timestamptz NOT NULL DEFAULT now(),
  actor_type text NOT NULL CHECK (actor_type IN ('admin', 'worker', 'system')),
  actor_id uuid REFERENCES public.admin_profiles(id) ON DELETE RESTRICT,
  action text NOT NULL CHECK (length(trim(action)) > 0),
  entity_type text NOT NULL CHECK (length(trim(entity_type)) > 0),
  entity_id uuid NOT NULL,
  version_ref text,
  correlation_id text,
  before_state jsonb,
  after_state jsonb,
  reason text,
  CHECK (actor_type <> 'admin' OR actor_id IS NOT NULL)
);

CREATE INDEX idx_audit_events_entity_time
  ON public.audit_events (entity_type, entity_id, occurred_at DESC);

CREATE INDEX idx_audit_events_occurred_at
  ON public.audit_events (occurred_at DESC);

CREATE TRIGGER trg_audit_events_append_only
  BEFORE UPDATE OR DELETE ON public.audit_events
  FOR EACH ROW
  EXECUTE FUNCTION public.enforce_append_only();

CREATE TABLE public.media_assets (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  asset_class text NOT NULL CHECK (
    asset_class IN (
      'character_master_image', 'voice_master_sample', 'character_3d_model',
      'scene_background', 'original_source', 'voice_stem', 'intermediate_clip',
      'capsule_video', 'assembled_master', 'channel_adaptation', 'thumbnail',
      'subtitle', 'qa_evidence', 'publication_evidence'
    )
  ),
  is_original boolean NOT NULL DEFAULT false,
  parent_asset_id uuid REFERENCES public.media_assets(id) ON DELETE RESTRICT,
  -- FKs organizativas y de linaje agregadas por ALTER TABLE en 0004, 0005 y 0006.
  produced_by_job_id uuid,
  edition_id uuid,
  character_id uuid,
  news_item_id uuid,
  section_key text,
  manual_tags text[] NOT NULL DEFAULT '{}'::text[],
  is_reusable boolean NOT NULL DEFAULT false,
  storage_provider text NOT NULL CHECK (length(trim(storage_provider)) > 0),
  storage_bucket text NOT NULL CHECK (length(trim(storage_bucket)) > 0),
  storage_key text NOT NULL CHECK (length(trim(storage_key)) > 0),
  mime_type text NOT NULL CHECK (length(trim(mime_type)) > 0),
  byte_size bigint NOT NULL CHECK (byte_size > 0),
  duration_ms int CHECK (duration_ms IS NULL OR duration_ms > 0),
  technical_metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  sha256 text NOT NULL CHECK (public.is_valid_sha256(sha256)),
  retention_class text NOT NULL DEFAULT 'intermediate_90d' CHECK (
    retention_class IN (
      'final_indefinite', 'character_canonical', 'intermediate_90d', 'audit_evidence'
    )
  ),
  expires_at timestamptz,
  created_by uuid REFERENCES public.admin_profiles(id) ON DELETE RESTRICT,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (storage_provider, storage_bucket, storage_key),
  CHECK (parent_asset_id IS NULL OR parent_asset_id <> id),
  CHECK (
    (retention_class = 'intermediate_90d' AND expires_at IS NOT NULL)
    OR (retention_class IN ('final_indefinite', 'character_canonical', 'audit_evidence') AND expires_at IS NULL)
  )
);

CREATE INDEX idx_media_assets_library
  ON public.media_assets (edition_id, character_id, section_key, asset_class, created_at DESC);

CREATE INDEX idx_media_assets_manual_tags
  ON public.media_assets USING GIN (manual_tags);

CREATE INDEX idx_media_assets_parent
  ON public.media_assets (parent_asset_id)
  WHERE parent_asset_id IS NOT NULL;

CREATE INDEX idx_media_assets_sha256
  ON public.media_assets (sha256);

CREATE TRIGGER trg_media_assets_updated_at
  BEFORE UPDATE ON public.media_assets
  FOR EACH ROW
  EXECUTE FUNCTION public.set_updated_at();

CREATE OR REPLACE FUNCTION public.guard_media_assets_immutability()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public
AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF OLD.is_original OR OLD.retention_class IN ('final_indefinite', 'character_canonical', 'audit_evidence') THEN
      RAISE EXCEPTION 'No se permite eliminar activos originales, canónicos, finales o de evidencia (%).', OLD.id
        USING ERRCODE = '42501';
    END IF;
    RETURN OLD;
  END IF;

  IF NEW.storage_provider IS DISTINCT FROM OLD.storage_provider
     OR NEW.storage_bucket IS DISTINCT FROM OLD.storage_bucket
     OR NEW.storage_key IS DISTINCT FROM OLD.storage_key
     OR NEW.sha256 IS DISTINCT FROM OLD.sha256
     OR NEW.byte_size IS DISTINCT FROM OLD.byte_size
     OR NEW.is_original IS DISTINCT FROM OLD.is_original
     OR NEW.parent_asset_id IS DISTINCT FROM OLD.parent_asset_id
     OR NEW.asset_class IS DISTINCT FROM OLD.asset_class THEN
    RAISE EXCEPTION 'Los metadatos inmutables del archivo en media_assets no pueden modificarse.'
      USING ERRCODE = '42501';
  END IF;

  RETURN NEW;
END;
$$;

CREATE TRIGGER trg_media_assets_immutability
  BEFORE UPDATE OR DELETE ON public.media_assets
  FOR EACH ROW
  EXECUTE FUNCTION public.guard_media_assets_immutability();

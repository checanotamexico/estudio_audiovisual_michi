-- 0007_capsules_deliverables_and_qa.sql
-- US-005 Anillo 1: Cápsulas, versiones inmutables de cápsulas/entregables y QA (4 tablas).

CREATE TABLE public.capsules (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  edition_id uuid NOT NULL REFERENCES public.editions(id) ON DELETE RESTRICT,
  rundown_segment_id uuid NOT NULL UNIQUE REFERENCES public.rundown_segments(id) ON DELETE RESTRICT,
  status text NOT NULL DEFAULT 'pending' CHECK (
    status IN ('pending', 'in_production', 'qa', 'observations', 'blocked', 'approved', 'assembled')
  ),
  -- FK diferible hacia capsule_versions agregada al final de esta migración (C-03).
  active_version_id uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TRIGGER trg_capsules_updated_at
  BEFORE UPDATE ON public.capsules
  FOR EACH ROW
  EXECUTE FUNCTION public.set_updated_at();

CREATE TABLE public.capsule_versions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  capsule_id uuid NOT NULL REFERENCES public.capsules(id) ON DELETE RESTRICT,
  version_number int NOT NULL CHECK (version_number >= 1),
  parent_version_id uuid REFERENCES public.capsule_versions(id) ON DELETE RESTRICT,
  regeneration_mode text NOT NULL DEFAULT 'initial' CHECK (
    regeneration_mode IN ('initial', 'targeted_fix', 'full_regeneration')
  ),
  script_version_id uuid NOT NULL REFERENCES public.script_versions(id) ON DELETE RESTRICT,
  character_version_id uuid NOT NULL REFERENCES public.character_versions(id) ON DELETE RESTRICT,
  scene_asset_id uuid REFERENCES public.media_assets(id) ON DELETE RESTRICT,
  voice_asset_id uuid REFERENCES public.media_assets(id) ON DELETE RESTRICT,
  video_asset_id uuid NOT NULL REFERENCES public.media_assets(id) ON DELETE RESTRICT,
  produced_by_job_id uuid REFERENCES public.production_jobs(id) ON DELETE RESTRICT,
  content_sha256 text NOT NULL CHECK (public.is_valid_sha256(content_sha256)),
  qa_status text NOT NULL DEFAULT 'pending' CHECK (
    qa_status IN ('pending', 'passed', 'passed_with_warnings', 'failed_blocking', 'exception_approved')
  ),
  approval_gate text NOT NULL DEFAULT 'awaiting_approval' CHECK (
    approval_gate IN ('awaiting_approval', 'approved', 'rejected')
  ),
  -- FK diferible hacia editorial_approvals agregada en 0008 (C-06).
  approval_id uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (capsule_id, version_number),
  CHECK (parent_version_id IS NULL OR parent_version_id <> id),
  CHECK (approval_gate <> 'approved' OR approval_id IS NOT NULL)
);

CREATE INDEX idx_capsule_versions_cap_ver
  ON public.capsule_versions (capsule_id, version_number DESC);

CREATE TABLE public.deliverable_versions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  edition_id uuid NOT NULL REFERENCES public.editions(id) ON DELETE RESTRICT,
  deliverable_kind text NOT NULL CHECK (
    deliverable_kind IN ('assembled_newscast', 'channel_adaptation')
  ),
  platform_channel text CHECK (
    platform_channel IS NULL
    OR platform_channel IN ('web', 'facebook', 'tiktok', 'youtube', 'instagram')
  ),
  format_contract text NOT NULL CHECK (length(trim(format_contract)) > 0),
  version_number int NOT NULL CHECK (version_number >= 1),
  parent_version_id uuid REFERENCES public.deliverable_versions(id) ON DELETE RESTRICT,
  source_newscast_version_id uuid REFERENCES public.deliverable_versions(id) ON DELETE RESTRICT,
  script_version_id uuid NOT NULL REFERENCES public.script_versions(id) ON DELETE RESTRICT,
  included_capsule_version_ids uuid[] NOT NULL DEFAULT '{}'::uuid[],
  master_asset_id uuid NOT NULL REFERENCES public.media_assets(id) ON DELETE RESTRICT,
  thumbnail_asset_id uuid REFERENCES public.media_assets(id) ON DELETE RESTRICT,
  subtitle_asset_id uuid REFERENCES public.media_assets(id) ON DELETE RESTRICT,
  channel_copy jsonb NOT NULL DEFAULT '{}'::jsonb,
  produced_by_job_id uuid REFERENCES public.production_jobs(id) ON DELETE RESTRICT,
  content_sha256 text NOT NULL CHECK (public.is_valid_sha256(content_sha256)),
  qa_status text NOT NULL DEFAULT 'pending' CHECK (
    qa_status IN ('pending', 'passed', 'passed_with_warnings', 'failed_blocking', 'exception_approved')
  ),
  approval_gate text NOT NULL DEFAULT 'awaiting_approval' CHECK (
    approval_gate IN ('awaiting_approval', 'approved', 'rejected')
  ),
  -- FK diferible hacia editorial_approvals agregada en 0008 (C-06).
  final_approval_id uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (
    (deliverable_kind = 'assembled_newscast' AND platform_channel IS NULL)
    OR (deliverable_kind = 'channel_adaptation' AND platform_channel IS NOT NULL)
  ),
  CHECK (parent_version_id IS NULL OR parent_version_id <> id),
  CHECK (source_newscast_version_id IS NULL OR source_newscast_version_id <> id),
  CHECK (approval_gate <> 'approved' OR final_approval_id IS NOT NULL),
  CHECK (
    approval_gate <> 'approved'
    OR qa_status IN ('passed', 'passed_with_warnings', 'exception_approved')
  )
);

CREATE UNIQUE INDEX uq_deliverable_versions_identity
  ON public.deliverable_versions (
    edition_id,
    deliverable_kind,
    COALESCE(platform_channel, 'master'),
    format_contract,
    version_number
  );

CREATE INDEX idx_deliverable_versions_edition_gate
  ON public.deliverable_versions (edition_id, deliverable_kind, approval_gate);

CREATE TABLE public.qa_checks (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  capsule_version_id uuid REFERENCES public.capsule_versions(id) ON DELETE RESTRICT,
  deliverable_version_id uuid REFERENCES public.deliverable_versions(id) ON DELETE RESTRICT,
  production_job_id uuid REFERENCES public.production_jobs(id) ON DELETE RESTRICT,
  check_code text NOT NULL CHECK (length(trim(check_code)) > 0),
  severity text NOT NULL DEFAULT 'blocking' CHECK (severity IN ('blocking', 'warning')),
  result text NOT NULL CHECK (result IN ('passed', 'failed', 'error')),
  measured_metrics jsonb NOT NULL DEFAULT '{}'::jsonb,
  evidence_asset_id uuid REFERENCES public.media_assets(id) ON DELETE RESTRICT,
  -- FK diferible hacia editorial_approvals agregada en 0008 (C-06).
  exception_approval_id uuid,
  executed_at timestamptz NOT NULL DEFAULT now(),
  CHECK (pg_catalog.num_nonnulls(capsule_version_id, deliverable_version_id) = 1)
);

CREATE INDEX idx_qa_checks_deliverable
  ON public.qa_checks (deliverable_version_id, severity, result)
  WHERE deliverable_version_id IS NOT NULL;

CREATE INDEX idx_qa_checks_capsule
  ON public.qa_checks (capsule_version_id, severity, result)
  WHERE capsule_version_id IS NOT NULL;

-- FKs diferidas de esta migración (C-02, C-03, C-05).
ALTER TABLE public.capsules
  ADD CONSTRAINT fk_capsules_active_version
  FOREIGN KEY (active_version_id)
  REFERENCES public.capsule_versions(id)
  ON DELETE RESTRICT
  DEFERRABLE INITIALLY DEFERRED;

ALTER TABLE public.editions
  ADD CONSTRAINT fk_editions_approved_final_version
  FOREIGN KEY (approved_final_version_id)
  REFERENCES public.deliverable_versions(id)
  ON DELETE RESTRICT
  DEFERRABLE INITIALLY DEFERRED;

ALTER TABLE public.production_jobs
  ADD CONSTRAINT fk_production_jobs_capsule
  FOREIGN KEY (capsule_id)
  REFERENCES public.capsules(id)
  ON DELETE RESTRICT;

-- Triggers de integridad de capsules, capsule_versions, deliverable_versions y qa_checks.
CREATE OR REPLACE FUNCTION public.guard_capsules_active_version()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_cap_id uuid;
BEGIN
  IF NEW.active_version_id IS NOT NULL THEN
    SELECT capsule_id INTO v_cap_id FROM public.capsule_versions WHERE id = NEW.active_version_id;
    IF v_cap_id IS DISTINCT FROM NEW.id THEN
      RAISE EXCEPTION 'active_version_id debe pertenecer a la misma cápsula.' USING ERRCODE = '23514';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER trg_capsules_active_version
  BEFORE INSERT OR UPDATE ON public.capsules
  FOR EACH ROW
  EXECUTE FUNCTION public.guard_capsules_active_version();

CREATE OR REPLACE FUNCTION public.guard_capsule_versions_insert()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_parent_cap uuid;
  v_parent_ver int;
BEGIN
  IF NEW.approval_gate <> 'awaiting_approval' OR NEW.approval_id IS NOT NULL THEN
    RAISE EXCEPTION 'Una nueva capsule_version debe iniciar en awaiting_approval y sin approval_id.'
      USING ERRCODE = '42501';
  END IF;

  IF NOT public.is_character_version_production_ready(NEW.character_version_id) THEN
    RAISE EXCEPTION 'No se puede producir cápsula con una character_version sin gobernanza DOC-06 vigente.'
      USING ERRCODE = '23514';
  END IF;

  IF NEW.parent_version_id IS NOT NULL THEN
    SELECT capsule_id, version_number INTO v_parent_cap, v_parent_ver
    FROM public.capsule_versions WHERE id = NEW.parent_version_id;
    IF v_parent_cap IS DISTINCT FROM NEW.capsule_id OR v_parent_ver >= NEW.version_number THEN
      RAISE EXCEPTION 'parent_version_id inválido en capsule_versions.' USING ERRCODE = '23514';
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

CREATE TRIGGER trg_capsule_versions_insert
  BEFORE INSERT ON public.capsule_versions
  FOR EACH ROW
  EXECUTE FUNCTION public.guard_capsule_versions_insert();

CREATE OR REPLACE FUNCTION public.guard_capsule_versions_immutability()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public
AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'No se permite eliminar capsule_versions.' USING ERRCODE = '42501';
  END IF;

  IF NEW.capsule_id IS DISTINCT FROM OLD.capsule_id
     OR NEW.version_number IS DISTINCT FROM OLD.version_number
     OR NEW.parent_version_id IS DISTINCT FROM OLD.parent_version_id
     OR NEW.script_version_id IS DISTINCT FROM OLD.script_version_id
     OR NEW.character_version_id IS DISTINCT FROM OLD.character_version_id
     OR NEW.video_asset_id IS DISTINCT FROM OLD.video_asset_id
     OR NEW.content_sha256 IS DISTINCT FROM OLD.content_sha256
     OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
    RAISE EXCEPTION 'El contenido de capsule_versions es inmutable.' USING ERRCODE = '42501';
  END IF;

  RETURN NEW;
END;
$$;

CREATE TRIGGER trg_capsule_versions_immutability
  BEFORE UPDATE OR DELETE ON public.capsule_versions
  FOR EACH ROW
  EXECUTE FUNCTION public.guard_capsule_versions_immutability();

CREATE OR REPLACE FUNCTION public.guard_deliverable_versions_insert()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_parent_edition uuid;
  v_parent_ver int;
  v_src_edition uuid;
  v_src_kind text;
  v_bad_cap_id uuid;
BEGIN
  IF NEW.approval_gate <> 'awaiting_approval' OR NEW.final_approval_id IS NOT NULL THEN
    RAISE EXCEPTION 'Una nueva deliverable_version debe iniciar en awaiting_approval y sin final_approval_id.'
      USING ERRCODE = '42501';
  END IF;

  IF NEW.deliverable_kind = 'assembled_newscast' THEN
    PERFORM public.validate_edition_rundown_roster(NEW.edition_id);
  END IF;

  IF NEW.parent_version_id IS NOT NULL THEN
    SELECT edition_id, version_number INTO v_parent_edition, v_parent_ver
    FROM public.deliverable_versions WHERE id = NEW.parent_version_id;
    IF v_parent_edition IS DISTINCT FROM NEW.edition_id OR v_parent_ver >= NEW.version_number THEN
      RAISE EXCEPTION 'parent_version_id inválido en deliverable_versions.' USING ERRCODE = '23514';
    END IF;
  END IF;

  IF NEW.source_newscast_version_id IS NOT NULL THEN
    SELECT edition_id, deliverable_kind INTO v_src_edition, v_src_kind
    FROM public.deliverable_versions WHERE id = NEW.source_newscast_version_id;
    IF v_src_edition IS DISTINCT FROM NEW.edition_id OR v_src_kind <> 'assembled_newscast' THEN
      RAISE EXCEPTION 'source_newscast_version_id debe apuntar a un assembled_newscast de la misma edición.'
        USING ERRCODE = '23514';
    END IF;
  END IF;

  IF cardinality(NEW.included_capsule_version_ids) > 0 THEN
    SELECT cv.id INTO v_bad_cap_id
    FROM unnest(NEW.included_capsule_version_ids) AS cid
    LEFT JOIN public.capsule_versions cv ON cv.id = cid
    WHERE cv.id IS NULL OR NOT public.is_character_version_production_ready(cv.character_version_id)
    LIMIT 1;

    IF v_bad_cap_id IS NOT NULL THEN
      RAISE EXCEPTION 'included_capsule_version_ids contiene una cápsula con gobernanza DOC-06 no vigente.'
        USING ERRCODE = '23514';
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

CREATE TRIGGER trg_deliverable_versions_insert
  BEFORE INSERT ON public.deliverable_versions
  FOR EACH ROW
  EXECUTE FUNCTION public.guard_deliverable_versions_insert();

CREATE OR REPLACE FUNCTION public.guard_deliverable_versions_immutability()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public
AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'No se permite eliminar deliverable_versions.' USING ERRCODE = '42501';
  END IF;

  IF NEW.edition_id IS DISTINCT FROM OLD.edition_id
     OR NEW.deliverable_kind IS DISTINCT FROM OLD.deliverable_kind
     OR NEW.platform_channel IS DISTINCT FROM OLD.platform_channel
     OR NEW.format_contract IS DISTINCT FROM OLD.format_contract
     OR NEW.version_number IS DISTINCT FROM OLD.version_number
     OR NEW.parent_version_id IS DISTINCT FROM OLD.parent_version_id
     OR NEW.source_newscast_version_id IS DISTINCT FROM OLD.source_newscast_version_id
     OR NEW.script_version_id IS DISTINCT FROM OLD.script_version_id
     OR NEW.included_capsule_version_ids IS DISTINCT FROM OLD.included_capsule_version_ids
     OR NEW.master_asset_id IS DISTINCT FROM OLD.master_asset_id
     OR NEW.content_sha256 IS DISTINCT FROM OLD.content_sha256
     OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
    RAISE EXCEPTION 'El contenido de deliverable_versions es inmutable.' USING ERRCODE = '42501';
  END IF;

  RETURN NEW;
END;
$$;

CREATE TRIGGER trg_deliverable_versions_immutability
  BEFORE UPDATE OR DELETE ON public.deliverable_versions
  FOR EACH ROW
  EXECUTE FUNCTION public.guard_deliverable_versions_immutability();

CREATE OR REPLACE FUNCTION public.guard_qa_checks_immutability()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public
AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'No se permite eliminar qa_checks.' USING ERRCODE = '42501';
  END IF;

  IF NEW.capsule_version_id IS DISTINCT FROM OLD.capsule_version_id
     OR NEW.deliverable_version_id IS DISTINCT FROM OLD.deliverable_version_id
     OR NEW.production_job_id IS DISTINCT FROM OLD.production_job_id
     OR NEW.check_code IS DISTINCT FROM OLD.check_code
     OR NEW.severity IS DISTINCT FROM OLD.severity
     OR NEW.result IS DISTINCT FROM OLD.result
     OR NEW.measured_metrics IS DISTINCT FROM OLD.measured_metrics
     OR NEW.evidence_asset_id IS DISTINCT FROM OLD.evidence_asset_id
     OR NEW.executed_at IS DISTINCT FROM OLD.executed_at THEN
    RAISE EXCEPTION 'qa_checks es inmutable salvo enlace de exception_approval_id.' USING ERRCODE = '42501';
  END IF;

  RETURN NEW;
END;
$$;

CREATE TRIGGER trg_qa_checks_immutability
  BEFORE UPDATE OR DELETE ON public.qa_checks
  FOR EACH ROW
  EXECUTE FUNCTION public.guard_qa_checks_immutability();

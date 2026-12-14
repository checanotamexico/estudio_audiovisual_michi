-- 0018_studio_environments_and_props.sql
-- US-018: Gestión de escenarios, entornos y utilería audiovisual (3 tablas -> 45 totales sobre 0001..0017).
-- Justificación: ninguna tabla existente en 0001..0017 modela entidades gobernadas de escenarios/entornos
-- ni utilería con versionado inmutable, aprobación humana vía editorial_approvals y asociaciones
-- estructuradas entre escenarios, utilería, personajes y secciones.
-- Reutiliza: public.media_assets, public.characters, public.admin_profiles, public.audit_events,
-- public.editorial_approvals, public.record_editorial_decision() y public.revoke_editorial_approval().

-- =============================================================================
-- 1. Tablas de dominio US-018
-- =============================================================================

CREATE TABLE public.studio_scenery_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  code text NOT NULL UNIQUE CHECK (length(trim(code)) > 0),
  item_kind text NOT NULL CHECK (item_kind IN ('environment', 'prop')),
  category text NOT NULL CHECK (
    category IN (
      'interior_scene',
      'exterior_scene',
      'tv_set',
      'urban_regional_ambient',
      'furniture',
      'prop_object',
      'decorative_element',
      'ambient_element'
    )
  ),
  name text NOT NULL CHECK (length(trim(name)) > 0),
  description text NOT NULL CHECK (length(trim(description)) > 0),
  lifecycle_status text NOT NULL DEFAULT 'draft' CHECK (
    lifecycle_status IN ('draft', 'active', 'archived')
  ),
  region_tags text[] NOT NULL DEFAULT '{}'::text[],
  section_keys text[] NOT NULL DEFAULT '{}'::text[],
  manual_tags text[] NOT NULL DEFAULT '{}'::text[],
  -- FK diferible hacia studio_scenery_versions agregada al final de esta sección.
  active_version_id uuid,
  created_by uuid NOT NULL REFERENCES public.admin_profiles(id) ON DELETE RESTRICT,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (
    (item_kind = 'environment' AND category IN ('interior_scene', 'exterior_scene', 'tv_set', 'urban_regional_ambient'))
    OR (item_kind = 'prop' AND category IN ('furniture', 'prop_object', 'decorative_element', 'ambient_element'))
  ),
  CHECK (lifecycle_status <> 'active' OR active_version_id IS NOT NULL)
);

CREATE INDEX idx_studio_scenery_items_kind_status
  ON public.studio_scenery_items (item_kind, category, lifecycle_status, updated_at DESC);

CREATE INDEX idx_studio_scenery_items_section_keys
  ON public.studio_scenery_items USING GIN (section_keys);

CREATE INDEX idx_studio_scenery_items_manual_tags
  ON public.studio_scenery_items USING GIN (manual_tags);

CREATE TRIGGER trg_studio_scenery_items_updated_at
  BEFORE UPDATE ON public.studio_scenery_items
  FOR EACH ROW
  EXECUTE FUNCTION public.set_updated_at();

CREATE TABLE public.studio_scenery_versions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  scenery_item_id uuid NOT NULL REFERENCES public.studio_scenery_items(id) ON DELETE RESTRICT,
  version_number int NOT NULL CHECK (version_number >= 1),
  parent_version_id uuid REFERENCES public.studio_scenery_versions(id) ON DELETE RESTRICT,
  visual_style_spec jsonb NOT NULL DEFAULT '{}'::jsonb,
  spatial_and_props_spec jsonb NOT NULL DEFAULT '{}'::jsonb,
  technical_metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  visual_ref_asset_id uuid NOT NULL REFERENCES public.media_assets(id) ON DELETE RESTRICT,
  model_3d_asset_id uuid REFERENCES public.media_assets(id) ON DELETE RESTRICT,
  additional_ref_asset_ids uuid[] NOT NULL DEFAULT '{}'::uuid[],
  spec_sha256 text NOT NULL CHECK (public.is_valid_sha256(spec_sha256)),
  approval_gate text NOT NULL DEFAULT 'awaiting_approval' CHECK (
    approval_gate IN ('awaiting_approval', 'approved', 'rejected')
  ),
  -- FK diferible hacia editorial_approvals agregada en sección 2.
  approval_id uuid,
  change_reason text NOT NULL CHECK (length(trim(change_reason)) > 0),
  created_by uuid NOT NULL REFERENCES public.admin_profiles(id) ON DELETE RESTRICT,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (scenery_item_id, version_number),
  CHECK (parent_version_id IS NULL OR parent_version_id <> id),
  CHECK (approval_gate <> 'approved' OR approval_id IS NOT NULL)
);

CREATE INDEX idx_studio_scenery_versions_item_ver
  ON public.studio_scenery_versions (scenery_item_id, version_number DESC);

ALTER TABLE public.studio_scenery_items
  ADD CONSTRAINT fk_studio_scenery_items_active_version
  FOREIGN KEY (active_version_id)
  REFERENCES public.studio_scenery_versions(id)
  ON DELETE RESTRICT
  DEFERRABLE INITIALLY DEFERRED;

CREATE TABLE public.studio_scenery_links (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  scenery_item_id uuid NOT NULL REFERENCES public.studio_scenery_items(id) ON DELETE RESTRICT,
  link_type text NOT NULL CHECK (
    link_type IN ('environment_prop', 'character_scenery', 'section_scenery')
  ),
  related_scenery_item_id uuid REFERENCES public.studio_scenery_items(id) ON DELETE RESTRICT,
  character_id uuid REFERENCES public.characters(id) ON DELETE RESTRICT,
  section_key text CHECK (section_key IS NULL OR length(trim(section_key)) > 0),
  placement_notes text,
  created_by uuid NOT NULL REFERENCES public.admin_profiles(id) ON DELETE RESTRICT,
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (
    (link_type = 'environment_prop'
      AND related_scenery_item_id IS NOT NULL
      AND related_scenery_item_id <> scenery_item_id
      AND character_id IS NULL
      AND section_key IS NULL)
    OR (link_type = 'character_scenery'
      AND character_id IS NOT NULL
      AND related_scenery_item_id IS NULL
      AND section_key IS NULL)
    OR (link_type = 'section_scenery'
      AND section_key IS NOT NULL
      AND related_scenery_item_id IS NULL
      AND character_id IS NULL)
  )
);

CREATE UNIQUE INDEX uq_studio_scenery_links_env_prop
  ON public.studio_scenery_links (scenery_item_id, related_scenery_item_id)
  WHERE link_type = 'environment_prop';

CREATE UNIQUE INDEX uq_studio_scenery_links_character
  ON public.studio_scenery_links (scenery_item_id, character_id)
  WHERE link_type = 'character_scenery';

CREATE UNIQUE INDEX uq_studio_scenery_links_section
  ON public.studio_scenery_links (scenery_item_id, section_key)
  WHERE link_type = 'section_scenery';

CREATE INDEX idx_studio_scenery_links_item
  ON public.studio_scenery_links (scenery_item_id, link_type);

-- =============================================================================
-- 2. Extensión evolutiva de editorial_approvals para scenery_version (patrón 0010)
-- =============================================================================

ALTER TABLE public.editorial_approvals
  ADD COLUMN scenery_version_id uuid REFERENCES public.studio_scenery_versions(id) ON DELETE RESTRICT;

ALTER TABLE public.editorial_approvals
  DROP CONSTRAINT chk_editorial_approvals_scope,
  ADD CONSTRAINT chk_editorial_approvals_scope CHECK (
    approval_scope IN (
      'news_selection', 'edition_proposal', 'edition_rundown',
      'character_version', 'script_version', 'capsule_version',
      'deliverable_final', 'approval_package', 'qa_exception',
      'editorial_correction', 'reply_draft', 'scenery_version'
    )
  );

ALTER TABLE public.editorial_approvals
  DROP CONSTRAINT chk_editorial_approvals_single_target,
  ADD CONSTRAINT chk_editorial_approvals_single_target CHECK (
    pg_catalog.num_nonnulls(
      news_item_id, edition_id, character_version_id, script_version_id,
      capsule_version_id, deliverable_version_id, approval_package_id,
      qa_check_id, editorial_correction_id, reply_draft_id, scenery_version_id
    ) = 1
  );

ALTER TABLE public.editorial_approvals
  ADD CONSTRAINT chk_editorial_approvals_scenery_version_hash CHECK (
    approval_scope <> 'scenery_version'
    OR (target_version_number IS NOT NULL AND target_sha256 IS NOT NULL)
  );

CREATE INDEX idx_editorial_approvals_scenery_version
  ON public.editorial_approvals (scenery_version_id, decided_at DESC)
  WHERE scenery_version_id IS NOT NULL;

ALTER TABLE public.studio_scenery_versions
  ADD CONSTRAINT fk_studio_scenery_versions_approval
  FOREIGN KEY (approval_id)
  REFERENCES public.editorial_approvals(id)
  ON DELETE RESTRICT
  DEFERRABLE INITIALLY DEFERRED;

-- =============================================================================
-- 3. Triggers de integridad, inmutabilidad y gobierno (sin GUCs)
-- =============================================================================

CREATE OR REPLACE FUNCTION public.guard_studio_scenery_versions_insert()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_parent_item_id uuid;
  v_parent_version int;
BEGIN
  IF NEW.approval_gate <> 'awaiting_approval' OR NEW.approval_id IS NOT NULL THEN
    RAISE EXCEPTION 'Una nueva studio_scenery_version debe iniciar en awaiting_approval y sin approval_id.'
      USING ERRCODE = '42501';
  END IF;

  IF NEW.parent_version_id IS NOT NULL THEN
    SELECT scenery_item_id, version_number
      INTO v_parent_item_id, v_parent_version
    FROM public.studio_scenery_versions
    WHERE id = NEW.parent_version_id;

    IF v_parent_item_id IS DISTINCT FROM NEW.scenery_item_id OR v_parent_version >= NEW.version_number THEN
      RAISE EXCEPTION 'parent_version_id debe pertenecer al mismo escenario/utilería con version_number menor.'
        USING ERRCODE = '23514';
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

CREATE TRIGGER trg_studio_scenery_versions_insert
  BEFORE INSERT ON public.studio_scenery_versions
  FOR EACH ROW
  EXECUTE FUNCTION public.guard_studio_scenery_versions_insert();

CREATE OR REPLACE FUNCTION public.guard_studio_scenery_versions_immutability()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public
AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'No se permite eliminar versiones históricas de studio_scenery_versions.'
      USING ERRCODE = '42501';
  END IF;

  IF NEW.scenery_item_id IS DISTINCT FROM OLD.scenery_item_id
     OR NEW.version_number IS DISTINCT FROM OLD.version_number
     OR NEW.parent_version_id IS DISTINCT FROM OLD.parent_version_id
     OR NEW.visual_style_spec IS DISTINCT FROM OLD.visual_style_spec
     OR NEW.spatial_and_props_spec IS DISTINCT FROM OLD.spatial_and_props_spec
     OR NEW.technical_metadata IS DISTINCT FROM OLD.technical_metadata
     OR NEW.visual_ref_asset_id IS DISTINCT FROM OLD.visual_ref_asset_id
     OR NEW.model_3d_asset_id IS DISTINCT FROM OLD.model_3d_asset_id
     OR NEW.additional_ref_asset_ids IS DISTINCT FROM OLD.additional_ref_asset_ids
     OR NEW.spec_sha256 IS DISTINCT FROM OLD.spec_sha256
     OR NEW.change_reason IS DISTINCT FROM OLD.change_reason
     OR NEW.created_by IS DISTINCT FROM OLD.created_by
     OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
    RAISE EXCEPTION 'El contenido de studio_scenery_versions es inmutable; crea una nueva versión.'
      USING ERRCODE = '42501';
  END IF;

  RETURN NEW;
END;
$$;

CREATE TRIGGER trg_studio_scenery_versions_immutability
  BEFORE UPDATE OR DELETE ON public.studio_scenery_versions
  FOR EACH ROW
  EXECUTE FUNCTION public.guard_studio_scenery_versions_immutability();

CREATE OR REPLACE FUNCTION public.guard_studio_scenery_versions_approval_columns()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public
AS $$
BEGIN
  IF NEW.approval_gate IS DISTINCT FROM OLD.approval_gate
     OR NEW.approval_id IS DISTINCT FROM OLD.approval_id THEN
    IF NOT public.is_active_admin() THEN
      RAISE EXCEPTION 'Solo un administrador humano autenticado activo puede aprobar o revocar studio_scenery_versions.'
        USING ERRCODE = '42501';
    END IF;

    IF OLD.approval_gate = 'rejected' THEN
      RAISE EXCEPTION 'Una versión rechazada de escenario/utilería no puede reactivarse; crea una nueva versión.'
        USING ERRCODE = '23514';
    END IF;

    IF NEW.approval_gate = 'approved' THEN
      IF NOT EXISTS (
        SELECT 1 FROM public.editorial_approvals a
        WHERE a.id = NEW.approval_id
          AND a.scenery_version_id = NEW.id
          AND a.approval_scope = 'scenery_version'
          AND a.target_version_number = NEW.version_number
          AND a.target_sha256 = NEW.spec_sha256
          AND public.is_editorial_approval_active(a.id)
      ) THEN
        RAISE EXCEPTION 'No existe una aprobación vigente consistente en editorial_approvals para studio_scenery_versions.'
          USING ERRCODE = '42501';
      END IF;
    ELSIF OLD.approval_gate = 'approved' AND NEW.approval_gate <> 'approved' THEN
      IF NOT EXISTS (
        SELECT 1 FROM public.editorial_approvals r
        WHERE r.revokes_approval_id = OLD.approval_id
          AND r.decision = 'revoked'
      ) THEN
        RAISE EXCEPTION 'No se puede revertir una aprobación de studio_scenery_versions sin revocación previa en editorial_approvals.'
          USING ERRCODE = '42501';
      END IF;
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

CREATE TRIGGER trg_studio_scenery_versions_approval_guard
  BEFORE UPDATE ON public.studio_scenery_versions
  FOR EACH ROW
  EXECUTE FUNCTION public.guard_studio_scenery_versions_approval_columns();

-- Protocolo determinista de adquisición de locks para US-018 (AUD-01 / AUD-06, sin deadlocks bajo READ COMMITTED):
--   Nivel 1: public.studio_scenery_items (FOR UPDATE en activación/revocación; FOR SHARE en record_editorial_decision)
--   Nivel 2: public.studio_scenery_versions (FOR SHARE en guard_studio_scenery_items_governance; FOR UPDATE en decisión/revocación)
--   Nivel 3: public.editorial_approvals (FOR UPDATE en revoke_editorial_approval)
-- SECURITY DEFINER permite adquirir FOR SHARE sobre studio_scenery_versions sin otorgar UPDATE directo a authenticated.
CREATE OR REPLACE FUNCTION public.guard_studio_scenery_items_governance()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_ver_item_id uuid;
  v_ver_gate text;
  v_ver_approval_id uuid;
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'No se permite eliminar elementos de studio_scenery_items; archívalo con lifecycle_status = archived.'
      USING ERRCODE = '42501';
  END IF;

  IF NEW.item_kind IS DISTINCT FROM OLD.item_kind THEN
    RAISE EXCEPTION 'No se permite cambiar item_kind de un escenario/utilería existente.'
      USING ERRCODE = '42501';
  END IF;

  IF NEW.active_version_id IS NOT NULL THEN
    IF NOT public.is_active_admin() THEN
      RAISE EXCEPTION 'Solo un administrador humano autenticado activo puede activar versiones de studio_scenery_items.'
        USING ERRCODE = '42501';
    END IF;

    -- El UPDATE sobre studio_scenery_items ya sostiene lock Nivel 1 (FOR UPDATE) en la fila padre.
    -- Adquirimos lock Nivel 2 (FOR SHARE) sobre studio_scenery_versions para serializar contra revocación/decisión.
    SELECT scenery_item_id, approval_gate, approval_id
      INTO v_ver_item_id, v_ver_gate, v_ver_approval_id
    FROM public.studio_scenery_versions
    WHERE id = NEW.active_version_id
    FOR SHARE;

    IF v_ver_item_id IS DISTINCT FROM NEW.id THEN
      RAISE EXCEPTION 'active_version_id debe pertenecer al mismo escenario o elemento de utilería.'
        USING ERRCODE = '23514';
    END IF;

    IF v_ver_gate <> 'approved'
       OR v_ver_approval_id IS NULL
       OR NOT public.is_editorial_approval_active(v_ver_approval_id) THEN
      RAISE EXCEPTION 'No se puede activar una versión de escenario o utilería sin aprobación humana vigente.'
        USING ERRCODE = '23514';
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

CREATE TRIGGER trg_studio_scenery_items_governance
  BEFORE UPDATE OR DELETE ON public.studio_scenery_items
  FOR EACH ROW
  EXECUTE FUNCTION public.guard_studio_scenery_items_governance();

CREATE OR REPLACE FUNCTION public.guard_studio_scenery_links_integrity()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_source_kind text;
  v_related_kind text;
BEGIN
  IF NEW.link_type = 'environment_prop' THEN
    SELECT item_kind INTO v_source_kind
    FROM public.studio_scenery_items
    WHERE id = NEW.scenery_item_id;

    SELECT item_kind INTO v_related_kind
    FROM public.studio_scenery_items
    WHERE id = NEW.related_scenery_item_id;

    IF v_source_kind <> 'environment' OR v_related_kind <> 'prop' THEN
      RAISE EXCEPTION 'Una asociación environment_prop debe vincular un escenario (environment) con un objeto de utilería (prop).'
        USING ERRCODE = '23514';
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

CREATE TRIGGER trg_studio_scenery_links_integrity
  BEFORE INSERT ON public.studio_scenery_links
  FOR EACH ROW
  EXECUTE FUNCTION public.guard_studio_scenery_links_integrity();

-- =============================================================================
-- 4. Actualización de guard_editorial_approval_insert, record_editorial_decision y revoke_editorial_approval
--    preservando 100% de 0008 y 0010 e incorporando únicamente scenery_version.
-- =============================================================================

CREATE OR REPLACE FUNCTION public.guard_editorial_approval_insert()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_admin_id uuid;
  v_expected_ver int;
  v_expected_sha text;
  v_scenery_gate text;
  v_edition public.editions%ROWTYPE;
  v_pkg public.approval_packages%ROWTYPE;
  v_revoked_row public.editorial_approvals%ROWTYPE;
  v_item record;
BEGIN
  v_admin_id := public.current_admin_profile_id();
  IF v_admin_id IS NULL OR NEW.decided_by IS DISTINCT FROM v_admin_id THEN
    RAISE EXCEPTION 'Solo un administrador humano autenticado activo puede registrar editorial_approvals.'
      USING ERRCODE = '42501';
  END IF;

  IF (NEW.approval_scope = 'news_selection' AND NEW.news_item_id IS NULL)
     OR (NEW.approval_scope IN ('edition_proposal', 'edition_rundown') AND NEW.edition_id IS NULL)
     OR (NEW.approval_scope = 'character_version' AND NEW.character_version_id IS NULL)
     OR (NEW.approval_scope = 'script_version' AND NEW.script_version_id IS NULL)
     OR (NEW.approval_scope = 'capsule_version' AND NEW.capsule_version_id IS NULL)
     OR (NEW.approval_scope = 'deliverable_final' AND NEW.deliverable_version_id IS NULL)
     OR (NEW.approval_scope = 'approval_package' AND NEW.approval_package_id IS NULL)
     OR (NEW.approval_scope = 'qa_exception' AND NEW.qa_check_id IS NULL)
     OR (NEW.approval_scope = 'editorial_correction' AND NEW.editorial_correction_id IS NULL)
     OR (NEW.approval_scope = 'reply_draft' AND NEW.reply_draft_id IS NULL)
     OR (NEW.approval_scope = 'scenery_version' AND NEW.scenery_version_id IS NULL) THEN
    RAISE EXCEPTION 'approval_scope (%) no coincide con la columna FK no nula.', NEW.approval_scope
      USING ERRCODE = '23514';
  END IF;

  IF NEW.approval_scope = 'character_version' THEN
    SELECT version_number, spec_sha256 INTO v_expected_ver, v_expected_sha
    FROM public.character_versions WHERE id = NEW.character_version_id;
    IF NEW.target_version_number IS DISTINCT FROM v_expected_ver
       OR NEW.target_sha256 IS DISTINCT FROM v_expected_sha THEN
      RAISE EXCEPTION 'Versión o spec_sha256 no coincide con character_versions.' USING ERRCODE = '23514';
    END IF;
  ELSIF NEW.approval_scope = 'scenery_version' THEN
    IF NEW.decision NOT IN ('approved', 'rejected', 'revoked') THEN
      RAISE EXCEPTION 'El ámbito scenery_version solo admite decisiones approved, rejected o revoked.'
        USING ERRCODE = '22023';
    END IF;

    SELECT version_number, spec_sha256, approval_gate
      INTO v_expected_ver, v_expected_sha, v_scenery_gate
    FROM public.studio_scenery_versions
    WHERE id = NEW.scenery_version_id;

    IF NEW.target_version_number IS DISTINCT FROM v_expected_ver
       OR NEW.target_sha256 IS DISTINCT FROM v_expected_sha THEN
      RAISE EXCEPTION 'Versión o spec_sha256 no coincide con studio_scenery_versions.' USING ERRCODE = '23514';
    END IF;

    IF NEW.decision IN ('approved', 'rejected') THEN
      IF v_scenery_gate = 'rejected' THEN
        RAISE EXCEPTION 'Una versión rechazada de escenario/utilería no puede recibir nuevas decisiones; crea una nueva versión.'
          USING ERRCODE = '23514';
      END IF;

      IF EXISTS (
        SELECT 1
        FROM public.editorial_approvals a
        WHERE a.scenery_version_id = NEW.scenery_version_id
          AND a.approval_scope = 'scenery_version'
          AND public.is_editorial_approval_active(a.id)
      ) THEN
        IF NEW.decision = 'approved' THEN
          RAISE EXCEPTION 'La versión de escenario/utilería ya cuenta con una aprobación editorial vigente.'
            USING ERRCODE = '23505';
        ELSE
          RAISE EXCEPTION 'No se puede rechazar una versión de escenario/utilería con aprobación vigente; revoca primero la aprobación actual.'
            USING ERRCODE = '23514';
        END IF;
      END IF;
    END IF;
  ELSIF NEW.approval_scope = 'script_version' THEN
    SELECT version_number, content_sha256 INTO v_expected_ver, v_expected_sha
    FROM public.script_versions WHERE id = NEW.script_version_id;
    IF NEW.target_version_number IS DISTINCT FROM v_expected_ver
       OR NEW.target_sha256 IS DISTINCT FROM v_expected_sha THEN
      RAISE EXCEPTION 'Versión o content_sha256 no coincide con script_versions.' USING ERRCODE = '23514';
    END IF;
  ELSIF NEW.approval_scope = 'capsule_version' THEN
    SELECT version_number, content_sha256 INTO v_expected_ver, v_expected_sha
    FROM public.capsule_versions WHERE id = NEW.capsule_version_id;
    IF NEW.target_version_number IS DISTINCT FROM v_expected_ver
       OR NEW.target_sha256 IS DISTINCT FROM v_expected_sha THEN
      RAISE EXCEPTION 'Versión o content_sha256 no coincide con capsule_versions.' USING ERRCODE = '23514';
    END IF;
  ELSIF NEW.approval_scope = 'deliverable_final' THEN
    SELECT dv.version_number, dv.content_sha256 INTO v_expected_ver, v_expected_sha
    FROM public.deliverable_versions dv WHERE dv.id = NEW.deliverable_version_id;
    IF NEW.target_version_number IS DISTINCT FROM v_expected_ver
       OR NEW.target_sha256 IS DISTINCT FROM v_expected_sha THEN
      RAISE EXCEPTION 'Versión o content_sha256 no coincide con deliverable_versions.' USING ERRCODE = '23514';
    END IF;

    IF NEW.decision = 'approved' THEN
      SELECT e.* INTO v_edition
      FROM public.deliverable_versions dv
      JOIN public.editions e ON e.id = dv.edition_id
      WHERE dv.id = NEW.deliverable_version_id;

      IF v_edition.edition_type <> 'daily_regular' AND v_edition.proposal_gate <> 'approved' THEN
        RAISE EXCEPTION 'No se puede aprobar versión final de una edición especial sin propuesta aprobada.'
          USING ERRCODE = '23514';
      END IF;

      IF public.deliverable_has_unresolved_blocking_qa(NEW.deliverable_version_id) THEN
        RAISE EXCEPTION 'Existen controles QA bloqueantes fallidos sin excepción justificada para esta versión.'
          USING ERRCODE = '23514';
      END IF;

      IF NOT public.deliverable_has_valid_doc06_characters(NEW.deliverable_version_id) THEN
        RAISE EXCEPTION 'El entregable depende de un personaje cuya gobernanza DOC-06 ya no está vigente.'
          USING ERRCODE = '23514';
      END IF;
    END IF;
  ELSIF NEW.approval_scope = 'approval_package' THEN
    SELECT * INTO v_pkg FROM public.approval_packages WHERE id = NEW.approval_package_id;
    IF v_pkg.sealed_at IS NULL OR v_pkg.package_sha256 IS NULL THEN
      RAISE EXCEPTION 'No se puede aprobar un approval_package que no esté sellado.' USING ERRCODE = '23514';
    END IF;
    IF NEW.target_sha256 IS DISTINCT FROM v_pkg.package_sha256 THEN
      RAISE EXCEPTION 'target_sha256 no coincide con package_sha256 del paquete sellado.' USING ERRCODE = '23514';
    END IF;

    IF NEW.decision = 'approved' THEN
      SELECT * INTO v_edition FROM public.editions WHERE id = v_pkg.edition_id;
      IF v_edition.edition_type <> 'daily_regular' AND v_edition.proposal_gate <> 'approved' THEN
        RAISE EXCEPTION 'No se puede aprobar paquete de una edición especial sin propuesta aprobada.'
          USING ERRCODE = '23514';
      END IF;

      FOR v_item IN SELECT * FROM public.approval_package_items WHERE package_id = v_pkg.id LOOP
        IF v_item.deliverable_version_id IS NOT NULL THEN
          IF public.deliverable_has_unresolved_blocking_qa(v_item.deliverable_version_id) THEN
            RAISE EXCEPTION 'Un entregable del paquete tiene QA bloqueante fallido sin excepción.'
              USING ERRCODE = '23514';
          END IF;
          IF NOT public.deliverable_has_valid_doc06_characters(v_item.deliverable_version_id) THEN
            RAISE EXCEPTION 'Un entregable del paquete usa un personaje con gobernanza DOC-06 revocada.'
              USING ERRCODE = '23514';
          END IF;
        END IF;
      END LOOP;
    END IF;
  ELSIF NEW.approval_scope = 'edition_rundown' AND NEW.decision = 'approved' THEN
    PERFORM public.validate_edition_rundown_roster(NEW.edition_id);
  END IF;

  IF NEW.decision = 'revoked' THEN
    SELECT * INTO v_revoked_row FROM public.editorial_approvals WHERE id = NEW.revokes_approval_id;
    IF NOT FOUND OR v_revoked_row.decision NOT IN ('approved', 'exception_approved') THEN
      RAISE EXCEPTION 'revokes_approval_id debe referenciar una aprobación previa existente.'
        USING ERRCODE = '23514';
    END IF;

    IF v_revoked_row.approval_scope IS DISTINCT FROM NEW.approval_scope
       OR v_revoked_row.news_item_id IS DISTINCT FROM NEW.news_item_id
       OR v_revoked_row.edition_id IS DISTINCT FROM NEW.edition_id
       OR v_revoked_row.character_version_id IS DISTINCT FROM NEW.character_version_id
       OR v_revoked_row.script_version_id IS DISTINCT FROM NEW.script_version_id
       OR v_revoked_row.capsule_version_id IS DISTINCT FROM NEW.capsule_version_id
       OR v_revoked_row.deliverable_version_id IS DISTINCT FROM NEW.deliverable_version_id
       OR v_revoked_row.approval_package_id IS DISTINCT FROM NEW.approval_package_id
       OR v_revoked_row.qa_check_id IS DISTINCT FROM NEW.qa_check_id
       OR v_revoked_row.editorial_correction_id IS DISTINCT FROM NEW.editorial_correction_id
       OR v_revoked_row.reply_draft_id IS DISTINCT FROM NEW.reply_draft_id
       OR v_revoked_row.scenery_version_id IS DISTINCT FROM NEW.scenery_version_id
       OR v_revoked_row.target_version_number IS DISTINCT FROM NEW.target_version_number
       OR v_revoked_row.target_sha256 IS DISTINCT FROM NEW.target_sha256 THEN
      RAISE EXCEPTION 'La revocación debe coincidir exactamente en ámbito, objeto, versión y hash con la aprobación revocada.'
        USING ERRCODE = '23514';
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.record_editorial_decision(
  p_approval_scope text,
  p_target_id uuid,
  p_decision text,
  p_target_version_number int DEFAULT NULL,
  p_target_sha256 text DEFAULT NULL,
  p_rationale text DEFAULT NULL
)
RETURNS public.editorial_approvals
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_admin_id uuid;
  v_inserted public.editorial_approvals%ROWTYPE;
  v_item record;
  v_edition_id uuid;
  v_deliverable_kind text;
  v_scenery_item_id uuid;
  v_scenery_gate text;
  v_scenery_approval_id uuid;
BEGIN
  v_admin_id := public.current_admin_profile_id();
  IF v_admin_id IS NULL THEN
    RAISE EXCEPTION 'Solo un administrador humano autenticado activo puede registrar decisiones editoriales.'
      USING ERRCODE = '42501';
  END IF;

  IF p_decision NOT IN ('approved', 'rejected', 'exception_approved') THEN
    RAISE EXCEPTION 'Usa revoke_editorial_approval para revocaciones; decisión inválida: %.', p_decision
      USING ERRCODE = '22023';
  END IF;

  -- Serialización transaccional AUD-06 bajo READ COMMITTED siguiendo orden Top-Down:
  -- Nivel 1: studio_scenery_items (FOR SHARE) -> Nivel 2: studio_scenery_versions (FOR UPDATE).
  IF p_approval_scope = 'scenery_version' THEN
    IF p_decision NOT IN ('approved', 'rejected') THEN
      RAISE EXCEPTION 'El ámbito scenery_version solo admite decisiones approved o rejected.'
        USING ERRCODE = '22023';
    END IF;

    SELECT scenery_item_id INTO v_scenery_item_id
    FROM public.studio_scenery_versions
    WHERE id = p_target_id;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'Versión de escenario/utilería no encontrada: %.', p_target_id
        USING ERRCODE = '23503';
    END IF;

    PERFORM 1
    FROM public.studio_scenery_items
    WHERE id = v_scenery_item_id
    FOR SHARE;

    SELECT approval_gate, approval_id
      INTO v_scenery_gate, v_scenery_approval_id
    FROM public.studio_scenery_versions
    WHERE id = p_target_id
    FOR UPDATE;

    IF v_scenery_gate = 'rejected' THEN
      RAISE EXCEPTION 'Una versión rechazada de escenario/utilería no puede reactivarse; crea una nueva versión.'
        USING ERRCODE = '23514';
    END IF;

    IF (v_scenery_gate = 'approved' AND v_scenery_approval_id IS NOT NULL AND public.is_editorial_approval_active(v_scenery_approval_id))
       OR EXISTS (
         SELECT 1
         FROM public.editorial_approvals a
         WHERE a.scenery_version_id = p_target_id
           AND a.approval_scope = 'scenery_version'
           AND public.is_editorial_approval_active(a.id)
       ) THEN
      IF p_decision = 'approved' THEN
        RAISE EXCEPTION 'La versión de escenario/utilería ya cuenta con una aprobación editorial vigente.'
          USING ERRCODE = '23505';
      ELSE
        RAISE EXCEPTION 'No se puede rechazar una versión de escenario/utilería con aprobación vigente; revoca primero la aprobación actual.'
          USING ERRCODE = '23514';
      END IF;
    END IF;
  END IF;

  INSERT INTO public.editorial_approvals (
    approval_scope,
    news_item_id,
    edition_id,
    character_version_id,
    script_version_id,
    capsule_version_id,
    deliverable_version_id,
    approval_package_id,
    qa_check_id,
    editorial_correction_id,
    reply_draft_id,
    scenery_version_id,
    target_version_number,
    target_sha256,
    decision,
    decided_by,
    rationale
  ) VALUES (
    p_approval_scope,
    CASE WHEN p_approval_scope = 'news_selection' THEN p_target_id END,
    CASE WHEN p_approval_scope IN ('edition_proposal', 'edition_rundown') THEN p_target_id END,
    CASE WHEN p_approval_scope = 'character_version' THEN p_target_id END,
    CASE WHEN p_approval_scope = 'script_version' THEN p_target_id END,
    CASE WHEN p_approval_scope = 'capsule_version' THEN p_target_id END,
    CASE WHEN p_approval_scope = 'deliverable_final' THEN p_target_id END,
    CASE WHEN p_approval_scope = 'approval_package' THEN p_target_id END,
    CASE WHEN p_approval_scope = 'qa_exception' THEN p_target_id END,
    CASE WHEN p_approval_scope = 'editorial_correction' THEN p_target_id END,
    CASE WHEN p_approval_scope = 'reply_draft' THEN p_target_id END,
    CASE WHEN p_approval_scope = 'scenery_version' THEN p_target_id END,
    p_target_version_number,
    p_target_sha256,
    p_decision,
    v_admin_id,
    p_rationale
  )
  RETURNING * INTO v_inserted;

  IF p_approval_scope = 'news_selection' THEN
    UPDATE public.news_items
    SET selection_gate = CASE WHEN p_decision = 'approved' THEN 'approved' ELSE 'rejected' END,
        selection_approval_id = CASE WHEN p_decision = 'approved' THEN v_inserted.id ELSE NULL END,
        lifecycle_status = CASE WHEN p_decision = 'approved' THEN 'selected_approved' ELSE 'discarded' END
    WHERE id = p_target_id;
  ELSIF p_approval_scope = 'edition_proposal' THEN
    UPDATE public.editions
    SET proposal_gate = CASE WHEN p_decision = 'approved' THEN 'approved' ELSE 'rejected' END,
        proposal_approval_id = CASE WHEN p_decision = 'approved' THEN v_inserted.id ELSE NULL END,
        status = CASE WHEN p_decision = 'approved' AND status = 'proposal_pending' THEN 'in_preparation' ELSE status END
    WHERE id = p_target_id;
  ELSIF p_approval_scope = 'edition_rundown' THEN
    UPDATE public.editions
    SET rundown_gate = CASE WHEN p_decision = 'approved' THEN 'approved' ELSE 'rejected' END,
        rundown_approval_id = CASE WHEN p_decision = 'approved' THEN v_inserted.id ELSE NULL END
    WHERE id = p_target_id;
  ELSIF p_approval_scope = 'character_version' THEN
    UPDATE public.character_versions
    SET approval_gate = CASE WHEN p_decision = 'approved' THEN 'approved' ELSE 'rejected' END,
        approval_id = CASE WHEN p_decision = 'approved' THEN v_inserted.id ELSE NULL END
    WHERE id = p_target_id;
  ELSIF p_approval_scope = 'scenery_version' THEN
    UPDATE public.studio_scenery_versions
    SET approval_gate = CASE WHEN p_decision = 'approved' THEN 'approved' ELSE 'rejected' END,
        approval_id = CASE WHEN p_decision = 'approved' THEN v_inserted.id ELSE NULL END
    WHERE id = p_target_id;
  ELSIF p_approval_scope = 'script_version' THEN
    UPDATE public.script_versions
    SET approval_gate = CASE WHEN p_decision = 'approved' THEN 'approved' ELSE 'rejected' END,
        approval_id = CASE WHEN p_decision = 'approved' THEN v_inserted.id ELSE NULL END,
        lifecycle_status = CASE WHEN p_decision = 'approved' THEN 'approved' ELSE 'correction_requested' END
    WHERE id = p_target_id;
  ELSIF p_approval_scope = 'capsule_version' THEN
    UPDATE public.capsule_versions
    SET approval_gate = CASE WHEN p_decision = 'approved' THEN 'approved' ELSE 'rejected' END,
        approval_id = CASE WHEN p_decision = 'approved' THEN v_inserted.id ELSE NULL END
    WHERE id = p_target_id;
  ELSIF p_approval_scope = 'deliverable_final' THEN
    UPDATE public.deliverable_versions
    SET approval_gate = CASE WHEN p_decision = 'approved' THEN 'approved' ELSE 'rejected' END,
        final_approval_id = CASE WHEN p_decision = 'approved' THEN v_inserted.id ELSE NULL END
    WHERE id = p_target_id
    RETURNING edition_id, deliverable_kind INTO v_edition_id, v_deliverable_kind;

    IF p_decision = 'approved' AND v_deliverable_kind = 'assembled_newscast' THEN
      UPDATE public.editions
      SET approved_final_version_id = p_target_id,
          status = 'approved'
      WHERE id = v_edition_id;
    END IF;
  ELSIF p_approval_scope = 'approval_package' THEN
    UPDATE public.approval_packages
    SET approval_gate = CASE WHEN p_decision = 'approved' THEN 'approved' ELSE 'rejected' END,
        approval_id = CASE WHEN p_decision = 'approved' THEN v_inserted.id ELSE NULL END
    WHERE id = p_target_id;

    IF p_decision = 'approved' THEN
      FOR v_item IN SELECT * FROM public.approval_package_items WHERE package_id = p_target_id LOOP
        IF v_item.capsule_version_id IS NOT NULL THEN
          UPDATE public.capsule_versions
          SET approval_gate = 'approved', approval_id = v_inserted.id
          WHERE id = v_item.capsule_version_id;
        ELSIF v_item.deliverable_version_id IS NOT NULL THEN
          UPDATE public.deliverable_versions
          SET approval_gate = 'approved', final_approval_id = v_inserted.id
          WHERE id = v_item.deliverable_version_id
          RETURNING edition_id, deliverable_kind INTO v_edition_id, v_deliverable_kind;

          IF v_deliverable_kind = 'assembled_newscast' THEN
            UPDATE public.editions
            SET approved_final_version_id = v_item.deliverable_version_id,
                status = 'approved'
            WHERE id = v_edition_id;
          END IF;
        END IF;
      END LOOP;
    END IF;
  ELSIF p_approval_scope = 'qa_exception' THEN
    UPDATE public.qa_checks
    SET exception_approval_id = v_inserted.id
    WHERE id = p_target_id;

    UPDATE public.deliverable_versions dv
    SET qa_status = 'exception_approved'
    FROM public.qa_checks q
    WHERE q.id = p_target_id
      AND q.deliverable_version_id = dv.id
      AND NOT public.deliverable_has_unresolved_blocking_qa(dv.id);
  ELSIF p_approval_scope = 'editorial_correction' THEN
    UPDATE public.editorial_corrections
    SET approval_gate = CASE WHEN p_decision = 'approved' THEN 'approved' ELSE 'rejected' END,
        approval_id = CASE WHEN p_decision = 'approved' THEN v_inserted.id ELSE NULL END,
        status = CASE WHEN p_decision = 'approved' THEN 'approved' ELSE 'dismissed' END
    WHERE id = p_target_id;
  ELSIF p_approval_scope = 'reply_draft' THEN
    UPDATE public.reply_drafts
    SET approval_gate = CASE WHEN p_decision = 'approved' THEN 'approved' ELSE 'rejected' END,
        approval_id = CASE WHEN p_decision = 'approved' THEN v_inserted.id ELSE NULL END
    WHERE id = p_target_id;
  END IF;

  INSERT INTO public.audit_events (
    actor_type, actor_id, action, entity_type, entity_id, version_ref, after_state, reason
  ) VALUES (
    'admin',
    v_admin_id,
    'editorial.' || p_approval_scope || '_' || p_decision,
    'editorial_approvals',
    v_inserted.id,
    COALESCE(p_target_sha256, p_target_id::text),
    jsonb_build_object(
      'scope', p_approval_scope,
      'target_id', p_target_id,
      'decision', p_decision,
      'version', p_target_version_number
    ),
    p_rationale
  );

  RETURN v_inserted;
END;
$$;

CREATE OR REPLACE FUNCTION public.revoke_editorial_approval(
  p_approval_id uuid,
  p_rationale text
)
RETURNS public.editorial_approvals
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_admin_id uuid;
  v_orig_scope text;
  v_orig_scenery_version_id uuid;
  v_scenery_item_id uuid;
  v_orig public.editorial_approvals%ROWTYPE;
  v_revoked public.editorial_approvals%ROWTYPE;
  v_pub public.publications%ROWTYPE;
  v_item record;
  v_news_id uuid;
BEGIN
  v_admin_id := public.current_admin_profile_id();
  IF v_admin_id IS NULL THEN
    RAISE EXCEPTION 'Solo un administrador humano autenticado activo puede revocar aprobaciones.'
      USING ERRCODE = '42501';
  END IF;

  IF p_rationale IS NULL OR length(trim(p_rationale)) = 0 THEN
    RAISE EXCEPTION 'La revocación exige un motivo (rationale) no vacío.' USING ERRCODE = '22023';
  END IF;

  -- Lectura de columnas inmutables para adquirir locks en orden Top-Down antes de bloquear editorial_approvals (AUD-01).
  SELECT approval_scope, scenery_version_id
    INTO v_orig_scope, v_orig_scenery_version_id
  FROM public.editorial_approvals
  WHERE id = p_approval_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Aprobación no encontrada: %.', p_approval_id USING ERRCODE = '23503';
  END IF;

  IF v_orig_scope = 'scenery_version' AND v_orig_scenery_version_id IS NOT NULL THEN
    SELECT scenery_item_id INTO v_scenery_item_id
    FROM public.studio_scenery_versions
    WHERE id = v_orig_scenery_version_id;

    -- Nivel 1: fila padre studio_scenery_items (FOR UPDATE) serializa estrictamente contra activación concurrente.
    IF v_scenery_item_id IS NOT NULL THEN
      PERFORM 1
      FROM public.studio_scenery_items
      WHERE id = v_scenery_item_id
      FOR UPDATE;
    END IF;

    -- Nivel 2: versión studio_scenery_versions (FOR UPDATE) serializa contra decisiones/lecturas concurrentes.
    PERFORM 1
    FROM public.studio_scenery_versions
    WHERE id = v_orig_scenery_version_id
    FOR UPDATE;
  END IF;

  -- Nivel 3: aprobación original en editorial_approvals (FOR UPDATE).
  SELECT * INTO v_orig FROM public.editorial_approvals WHERE id = p_approval_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Aprobación no encontrada: %.', p_approval_id USING ERRCODE = '23503';
  END IF;

  INSERT INTO public.editorial_approvals (
    approval_scope,
    news_item_id,
    edition_id,
    character_version_id,
    script_version_id,
    capsule_version_id,
    deliverable_version_id,
    approval_package_id,
    qa_check_id,
    editorial_correction_id,
    reply_draft_id,
    scenery_version_id,
    revokes_approval_id,
    target_version_number,
    target_sha256,
    decision,
    decided_by,
    rationale
  ) VALUES (
    v_orig.approval_scope,
    v_orig.news_item_id,
    v_orig.edition_id,
    v_orig.character_version_id,
    v_orig.script_version_id,
    v_orig.capsule_version_id,
    v_orig.deliverable_version_id,
    v_orig.approval_package_id,
    v_orig.qa_check_id,
    v_orig.editorial_correction_id,
    v_orig.reply_draft_id,
    v_orig.scenery_version_id,
    v_orig.id,
    v_orig.target_version_number,
    v_orig.target_sha256,
    'revoked',
    v_admin_id,
    p_rationale
  )
  RETURNING * INTO v_revoked;

  IF v_orig.approval_scope = 'deliverable_final' THEN
    UPDATE public.deliverable_versions
    SET approval_gate = 'awaiting_approval', final_approval_id = NULL
    WHERE id = v_orig.deliverable_version_id AND final_approval_id = v_orig.id;

    UPDATE public.editions
    SET approved_final_version_id = NULL,
        status = CASE WHEN status = 'approved' THEN 'awaiting_final_approval' ELSE status END
    WHERE approved_final_version_id = v_orig.deliverable_version_id;
  ELSIF v_orig.approval_scope = 'approval_package' THEN
    UPDATE public.approval_packages
    SET approval_gate = 'awaiting_approval', approval_id = NULL
    WHERE id = v_orig.approval_package_id AND approval_id = v_orig.id;

    FOR v_item IN SELECT * FROM public.approval_package_items WHERE package_id = v_orig.approval_package_id LOOP
      IF v_item.capsule_version_id IS NOT NULL THEN
        UPDATE public.capsule_versions
        SET approval_gate = 'awaiting_approval', approval_id = NULL
        WHERE id = v_item.capsule_version_id AND approval_id = v_orig.id;
      ELSIF v_item.deliverable_version_id IS NOT NULL THEN
        UPDATE public.deliverable_versions
        SET approval_gate = 'awaiting_approval', final_approval_id = NULL
        WHERE id = v_item.deliverable_version_id AND final_approval_id = v_orig.id;

        UPDATE public.editions
        SET approved_final_version_id = NULL,
            status = CASE WHEN status = 'approved' THEN 'awaiting_final_approval' ELSE status END
        WHERE approved_final_version_id = v_item.deliverable_version_id;
      END IF;
    END LOOP;
  ELSIF v_orig.approval_scope = 'capsule_version' THEN
    UPDATE public.capsule_versions
    SET approval_gate = 'awaiting_approval', approval_id = NULL
    WHERE id = v_orig.capsule_version_id AND approval_id = v_orig.id;
  ELSIF v_orig.approval_scope = 'script_version' THEN
    UPDATE public.script_versions
    SET approval_gate = 'awaiting_approval', approval_id = NULL
    WHERE id = v_orig.script_version_id AND approval_id = v_orig.id;
  ELSIF v_orig.approval_scope = 'character_version' THEN
    UPDATE public.character_versions
    SET approval_gate = 'awaiting_approval', approval_id = NULL
    WHERE id = v_orig.character_version_id AND approval_id = v_orig.id;
  ELSIF v_orig.approval_scope = 'scenery_version' THEN
    UPDATE public.studio_scenery_versions
    SET approval_gate = 'awaiting_approval', approval_id = NULL
    WHERE id = v_orig.scenery_version_id AND approval_id = v_orig.id;

    UPDATE public.studio_scenery_items
    SET active_version_id = NULL,
        lifecycle_status = CASE WHEN lifecycle_status = 'active' THEN 'draft' ELSE lifecycle_status END
    WHERE id = v_scenery_item_id
      AND active_version_id = v_orig.scenery_version_id;
  ELSIF v_orig.approval_scope = 'news_selection' THEN
    UPDATE public.news_items
    SET selection_gate = 'awaiting_approval', selection_approval_id = NULL
    WHERE id = v_orig.news_item_id AND selection_approval_id = v_orig.id;
  ELSIF v_orig.approval_scope = 'reply_draft' THEN
    UPDATE public.reply_drafts
    SET approval_gate = 'awaiting_approval', approval_id = NULL
    WHERE id = v_orig.reply_draft_id AND approval_id = v_orig.id;
  END IF;

  FOR v_pub IN
    SELECT * FROM public.publications
    WHERE final_approval_id = v_orig.id
    FOR UPDATE
  LOOP
    IF v_pub.status IN ('prepared', 'authorized', 'retrying', 'error', 'dispatch_claimed') THEN
      UPDATE public.publications
      SET status = 'cancelled',
          revocation_approval_id = v_revoked.id,
          revocation_requested_at = now()
      WHERE id = v_pub.id;

      IF v_pub.dispatch_job_id IS NOT NULL THEN
        UPDATE public.production_jobs
        SET status = 'cancelled',
            error_code = 'APPROVAL_REVOKED',
            error_message = 'Cancelado antes del compromiso de despacho por revocación editorial.'
        WHERE id = v_pub.dispatch_job_id AND status IN ('queued', 'paused');
      END IF;
    ELSIF v_pub.status IN ('dispatching_http', 'reconciliation_required') THEN
      UPDATE public.publications
      SET revocation_approval_id = v_revoked.id,
          revocation_requested_at = COALESCE(revocation_requested_at, now())
      WHERE id = v_pub.id;
    ELSIF v_pub.status IN ('published', 'published_after_revocation') THEN
      UPDATE public.publications
      SET revocation_approval_id = v_revoked.id,
          revocation_requested_at = COALESCE(revocation_requested_at, now()),
          post_publish_revocation = true
      WHERE id = v_pub.id;

      SELECT rs.news_item_id INTO v_news_id
      FROM public.deliverable_versions dv
      JOIN public.rundown_segments rs ON rs.edition_id = dv.edition_id
      WHERE dv.id = v_pub.deliverable_version_id AND rs.news_item_id IS NOT NULL
      ORDER BY rs.position ASC
      LIMIT 1;

      IF v_news_id IS NOT NULL THEN
        INSERT INTO public.editorial_corrections (
          news_item_id, affected_publication_id, detected_update_summary, proposed_action, status
        ) VALUES (
          v_news_id,
          v_pub.id,
          'Revocación editorial posterior a publicación: ' || p_rationale,
          'Verificar publicación remota y ejecutar retiro manual / aclaración con evidencia.',
          'proposed'
        );
      END IF;
    END IF;
  END LOOP;

  INSERT INTO public.audit_events (
    actor_type, actor_id, action, entity_type, entity_id, version_ref, after_state, reason
  ) VALUES (
    'admin',
    v_admin_id,
    'editorial.approval_revoked',
    'editorial_approvals',
    v_revoked.id,
    v_orig.id::text,
    jsonb_build_object('revoked_approval_id', v_orig.id, 'scope', v_orig.approval_scope),
    p_rationale
  );

  RETURN v_revoked;
END;
$$;

-- =============================================================================
-- 5. CAPA A (GRANT/REVOKE mínimos) y CAPA B (RLS explícito por comando, 0 FOR ALL)
-- =============================================================================

REVOKE ALL ON
  public.studio_scenery_items,
  public.studio_scenery_versions,
  public.studio_scenery_links
FROM PUBLIC, anon, authenticated, service_role;

-- studio_scenery_items: admin gestiona catálogo/metadatos y activación (validada por trigger); worker solo lectura.
GRANT SELECT, INSERT ON public.studio_scenery_items TO authenticated;
GRANT UPDATE (
  category, name, description, lifecycle_status,
  region_tags, section_keys, manual_tags, active_version_id
) ON public.studio_scenery_items TO authenticated;
GRANT SELECT ON public.studio_scenery_items TO service_role;

-- studio_scenery_versions: admin solo lee e inserta (aprobaciones exclusivamente vía RPC record_editorial_decision/revoke_editorial_approval).
GRANT SELECT, INSERT ON public.studio_scenery_versions TO authenticated;
GRANT SELECT ON public.studio_scenery_versions TO service_role;

-- studio_scenery_links: admin gestiona asociaciones gobernadas (sin mutar historial de versiones); worker solo lectura.
GRANT SELECT, INSERT, DELETE ON public.studio_scenery_links TO authenticated;
GRANT SELECT ON public.studio_scenery_links TO service_role;

-- Privilegios mínimos sobre funciones trigger y RPCs reemplazadas (US-006 / SEC-05).
REVOKE ALL ON FUNCTION
  public.guard_studio_scenery_versions_insert(),
  public.guard_studio_scenery_versions_immutability(),
  public.guard_studio_scenery_versions_approval_columns(),
  public.guard_studio_scenery_items_governance(),
  public.guard_studio_scenery_links_integrity(),
  public.guard_editorial_approval_insert(),
  public.record_editorial_decision(text, uuid, text, int, text, text),
  public.revoke_editorial_approval(uuid, text)
FROM PUBLIC, anon, authenticated, service_role;

GRANT EXECUTE ON FUNCTION
  public.record_editorial_decision(text, uuid, text, int, text, text),
  public.revoke_editorial_approval(uuid, text)
TO authenticated;

-- RLS habilitado en las 3 tablas nuevas con políticas explícitas por comando (sin FOR ALL).
ALTER TABLE public.studio_scenery_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.studio_scenery_versions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.studio_scenery_links ENABLE ROW LEVEL SECURITY;

CREATE POLICY studio_scenery_items_admin_select ON public.studio_scenery_items
  FOR SELECT TO authenticated USING (public.is_active_admin());

CREATE POLICY studio_scenery_items_admin_insert ON public.studio_scenery_items
  FOR INSERT TO authenticated WITH CHECK (public.is_active_admin());

CREATE POLICY studio_scenery_items_admin_update ON public.studio_scenery_items
  FOR UPDATE TO authenticated
  USING (public.is_active_admin())
  WITH CHECK (public.is_active_admin());

CREATE POLICY studio_scenery_versions_admin_select ON public.studio_scenery_versions
  FOR SELECT TO authenticated USING (public.is_active_admin());

CREATE POLICY studio_scenery_versions_admin_insert ON public.studio_scenery_versions
  FOR INSERT TO authenticated WITH CHECK (public.is_active_admin());

CREATE POLICY studio_scenery_links_admin_select ON public.studio_scenery_links
  FOR SELECT TO authenticated USING (public.is_active_admin());

CREATE POLICY studio_scenery_links_admin_insert ON public.studio_scenery_links
  FOR INSERT TO authenticated WITH CHECK (public.is_active_admin());

CREATE POLICY studio_scenery_links_admin_delete ON public.studio_scenery_links
  FOR DELETE TO authenticated USING (public.is_active_admin());

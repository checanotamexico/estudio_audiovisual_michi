-- 0004_characters_and_doc06_governance.sql
-- US-005 Anillo 1: Los 8 personajes oficiales, versiones inmutables y gobernanza DOC-06 (3 tablas).

CREATE TABLE public.characters (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  code text NOT NULL UNIQUE CHECK (length(trim(code)) > 0),
  name text NOT NULL CHECK (length(trim(name)) > 0),
  editorial_function text NOT NULL CHECK (length(trim(editorial_function)) > 0),
  section_key text NOT NULL CHECK (length(trim(section_key)) > 0),
  default_segments int[] NOT NULL CHECK (cardinality(default_segments) >= 1),
  region_affinity text[] NOT NULL DEFAULT '{}'::text[],
  is_opener_closer boolean NOT NULL DEFAULT false,
  can_present_tragic_news boolean NOT NULL DEFAULT false,
  initial_governance_complete boolean NOT NULL DEFAULT false,
  -- FK diferible hacia character_versions agregada al final de esta migración (C-01).
  active_version_id uuid,
  is_official boolean NOT NULL DEFAULT true,
  is_active boolean NOT NULL DEFAULT true,
  -- Nullable únicamente para semilla canónica de los 8 personajes oficiales.
  created_by uuid REFERENCES public.admin_profiles(id) ON DELETE RESTRICT,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK ((code = 'CAT-01') = is_opener_closer),
  CHECK ((code = 'CAT-01') = can_present_tragic_news),
  CHECK (
    NOT is_official
    OR code IN ('CAT-01', 'CAT-02', 'CAT-03', 'CAT-04', 'CAT-05', 'CAT-06', 'CAT-07', 'CAT-08')
  ),
  CHECK (created_by IS NOT NULL OR is_official = true)
);

CREATE UNIQUE INDEX uq_characters_single_opener_closer
  ON public.characters (is_opener_closer)
  WHERE is_opener_closer = true;

CREATE TRIGGER trg_characters_updated_at
  BEFORE UPDATE ON public.characters
  FOR EACH ROW
  EXECUTE FUNCTION public.set_updated_at();

CREATE TABLE public.character_versions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  character_id uuid NOT NULL REFERENCES public.characters(id) ON DELETE RESTRICT,
  version_number int NOT NULL CHECK (version_number >= 1),
  parent_version_id uuid REFERENCES public.character_versions(id) ON DELETE RESTRICT,
  canonical_colors_hex jsonb NOT NULL DEFAULT '{}'::jsonb,
  wardrobe_and_traits jsonb NOT NULL DEFAULT '{}'::jsonb,
  narrative_style jsonb NOT NULL DEFAULT '{}'::jsonb,
  voice_profile_spec jsonb NOT NULL DEFAULT '{}'::jsonb,
  visual_ref_asset_id uuid NOT NULL REFERENCES public.media_assets(id) ON DELETE RESTRICT,
  voice_ref_asset_id uuid REFERENCES public.media_assets(id) ON DELETE RESTRICT,
  model_3d_asset_id uuid REFERENCES public.media_assets(id) ON DELETE RESTRICT,
  spec_sha256 text NOT NULL CHECK (public.is_valid_sha256(spec_sha256)),
  approval_gate text NOT NULL DEFAULT 'awaiting_approval' CHECK (
    approval_gate IN ('awaiting_approval', 'approved', 'rejected')
  ),
  -- FK diferible hacia editorial_approvals agregada en 0008 (C-06).
  approval_id uuid,
  change_reason text NOT NULL CHECK (length(trim(change_reason)) > 0),
  created_by uuid NOT NULL REFERENCES public.admin_profiles(id) ON DELETE RESTRICT,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (character_id, version_number),
  CHECK (parent_version_id IS NULL OR parent_version_id <> id),
  CHECK (approval_gate <> 'approved' OR approval_id IS NOT NULL)
);

CREATE INDEX idx_character_versions_char_ver
  ON public.character_versions (character_id, version_number DESC);

-- Tabla append-only para las 4 áreas DOC-06 vinculadas a una character_version_id exacta (H-01, H-03).
CREATE TABLE public.character_initial_approvals (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  character_id uuid NOT NULL REFERENCES public.characters(id) ON DELETE RESTRICT,
  character_version_id uuid NOT NULL REFERENCES public.character_versions(id) ON DELETE RESTRICT,
  review_area text NOT NULL CHECK (
    review_area IN ('produccion_visual', 'direccion_editorial', 'etica_diversidad', 'legal')
  ),
  decision text NOT NULL CHECK (decision IN ('approved', 'rejected', 'revoked')),
  revokes_initial_approval_id uuid REFERENCES public.character_initial_approvals(id) ON DELETE RESTRICT,
  reviewer_name text,
  decided_by uuid NOT NULL REFERENCES public.admin_profiles(id) ON DELETE RESTRICT,
  decided_at timestamptz NOT NULL DEFAULT now(),
  notes text,
  CHECK ((decision = 'revoked') = (revokes_initial_approval_id IS NOT NULL)),
  CHECK (
    decision NOT IN ('rejected', 'revoked')
    OR (notes IS NOT NULL AND length(trim(notes)) > 0)
  ),
  CHECK (revokes_initial_approval_id IS NULL OR revokes_initial_approval_id <> id)
);

-- Impide atómicamente dos revocaciones de la misma aprobación DOC-06 (H-03).
CREATE UNIQUE INDEX uq_char_init_approvals_single_revocation
  ON public.character_initial_approvals (revokes_initial_approval_id)
  WHERE revokes_initial_approval_id IS NOT NULL;

CREATE INDEX idx_char_init_approvals_version_area
  ON public.character_initial_approvals (character_version_id, review_area, decided_at DESC);

CREATE TRIGGER trg_char_init_approvals_append_only
  BEFORE UPDATE OR DELETE ON public.character_initial_approvals
  FOR EACH ROW
  EXECUTE FUNCTION public.enforce_append_only();

-- FKs diferidas de esta migración (C-01 y C-04).
ALTER TABLE public.characters
  ADD CONSTRAINT fk_characters_active_version
  FOREIGN KEY (active_version_id)
  REFERENCES public.character_versions(id)
  ON DELETE RESTRICT
  DEFERRABLE INITIALLY DEFERRED;

ALTER TABLE public.media_assets
  ADD CONSTRAINT fk_media_assets_character
  FOREIGN KEY (character_id)
  REFERENCES public.characters(id)
  ON DELETE RESTRICT;

-- Helper de cálculo exacto de gobernanza DOC-06 vigente sobre una versión concreta (H-03 / CR-05).
CREATE OR REPLACE FUNCTION public.has_complete_doc06_governance(p_character_version_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
  SELECT (
    SELECT COUNT(DISTINCT a.review_area)
    FROM public.character_initial_approvals a
    WHERE a.character_version_id = p_character_version_id
      AND a.decision = 'approved'
      AND NOT EXISTS (
        SELECT 1
        FROM public.character_initial_approvals r
        WHERE r.revokes_initial_approval_id = a.id
          AND r.decision = 'revoked'
      )
  ) = 4;
$$;

-- Trigger BEFORE INSERT en character_versions: prohíbe herencia de aprobaciones y valida linaje.
CREATE OR REPLACE FUNCTION public.guard_character_versions_insert()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_parent_char_id uuid;
  v_parent_version int;
BEGIN
  IF NEW.approval_gate <> 'awaiting_approval' OR NEW.approval_id IS NOT NULL THEN
    RAISE EXCEPTION 'Una nueva character_version debe iniciar en awaiting_approval y sin approval_id.'
      USING ERRCODE = '42501';
  END IF;

  IF NEW.parent_version_id IS NOT NULL THEN
    SELECT character_id, version_number
      INTO v_parent_char_id, v_parent_version
    FROM public.character_versions
    WHERE id = NEW.parent_version_id;

    IF v_parent_char_id IS DISTINCT FROM NEW.character_id OR v_parent_version >= NEW.version_number THEN
      RAISE EXCEPTION 'parent_version_id debe pertenecer al mismo personaje con version_number menor.'
        USING ERRCODE = '23514';
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

CREATE TRIGGER trg_character_versions_insert
  BEFORE INSERT ON public.character_versions
  FOR EACH ROW
  EXECUTE FUNCTION public.guard_character_versions_insert();

CREATE OR REPLACE FUNCTION public.guard_character_versions_immutability()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public
AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'No se permite eliminar character_versions.'
      USING ERRCODE = '42501';
  END IF;

  IF NEW.character_id IS DISTINCT FROM OLD.character_id
     OR NEW.version_number IS DISTINCT FROM OLD.version_number
     OR NEW.parent_version_id IS DISTINCT FROM OLD.parent_version_id
     OR NEW.canonical_colors_hex IS DISTINCT FROM OLD.canonical_colors_hex
     OR NEW.wardrobe_and_traits IS DISTINCT FROM OLD.wardrobe_and_traits
     OR NEW.narrative_style IS DISTINCT FROM OLD.narrative_style
     OR NEW.voice_profile_spec IS DISTINCT FROM OLD.voice_profile_spec
     OR NEW.visual_ref_asset_id IS DISTINCT FROM OLD.visual_ref_asset_id
     OR NEW.voice_ref_asset_id IS DISTINCT FROM OLD.voice_ref_asset_id
     OR NEW.model_3d_asset_id IS DISTINCT FROM OLD.model_3d_asset_id
     OR NEW.spec_sha256 IS DISTINCT FROM OLD.spec_sha256
     OR NEW.change_reason IS DISTINCT FROM OLD.change_reason
     OR NEW.created_by IS DISTINCT FROM OLD.created_by
     OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
    RAISE EXCEPTION 'El contenido de character_versions es inmutable; crea una nueva versión.'
      USING ERRCODE = '42501';
  END IF;

  RETURN NEW;
END;
$$;

CREATE TRIGGER trg_character_versions_immutability
  BEFORE UPDATE OR DELETE ON public.character_versions
  FOR EACH ROW
  EXECUTE FUNCTION public.guard_character_versions_immutability();

-- Trigger BEFORE INSERT en character_initial_approvals:
-- valida identidad humana (bloquea service_role), serializa concurrencia (H-01) y valida revocación (H-03).
CREATE OR REPLACE FUNCTION public.guard_character_initial_approval_insert()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_admin_id uuid;
  v_ver_char_id uuid;
  v_revoked_row public.character_initial_approvals%ROWTYPE;
BEGIN
  v_admin_id := public.current_admin_profile_id();
  IF v_admin_id IS NULL OR NEW.decided_by IS DISTINCT FROM v_admin_id THEN
    RAISE EXCEPTION 'Las aprobaciones DOC-06 requieren un administrador humano autenticado activo.'
      USING ERRCODE = '42501';
  END IF;

  SELECT character_id INTO v_ver_char_id
  FROM public.character_versions
  WHERE id = NEW.character_version_id;

  IF v_ver_char_id IS DISTINCT FROM NEW.character_id THEN
    RAISE EXCEPTION 'character_version_id no pertenece al character_id indicado.'
      USING ERRCODE = '23514';
  END IF;

  -- Serialización transaccional anti-duplicados concurrentes bajo READ COMMITTED (H-01).
  PERFORM pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended(NEW.character_version_id::text || ':' || NEW.review_area, 0)
  );

  IF NEW.decision = 'approved' THEN
    IF EXISTS (
      SELECT 1
      FROM public.character_initial_approvals a
      WHERE a.character_version_id = NEW.character_version_id
        AND a.review_area = NEW.review_area
        AND a.decision = 'approved'
        AND NOT EXISTS (
          SELECT 1
          FROM public.character_initial_approvals r
          WHERE r.revokes_initial_approval_id = a.id
            AND r.decision = 'revoked'
        )
    ) THEN
      RAISE EXCEPTION 'Ya existe una aprobación DOC-06 vigente para la versión % y el área %.',
        NEW.character_version_id, NEW.review_area
        USING ERRCODE = '23505';
    END IF;
  ELSIF NEW.decision = 'revoked' THEN
    SELECT * INTO v_revoked_row
    FROM public.character_initial_approvals
    WHERE id = NEW.revokes_initial_approval_id;

    IF NOT FOUND OR v_revoked_row.decision <> 'approved' THEN
      RAISE EXCEPTION 'revokes_initial_approval_id debe apuntar a una aprobación DOC-06 existente.'
        USING ERRCODE = '23514';
    END IF;

    IF v_revoked_row.character_id IS DISTINCT FROM NEW.character_id
       OR v_revoked_row.character_version_id IS DISTINCT FROM NEW.character_version_id
       OR v_revoked_row.review_area IS DISTINCT FROM NEW.review_area THEN
      RAISE EXCEPTION 'La revocación DOC-06 debe coincidir en personaje, versión y área con la aprobación revocada.'
        USING ERRCODE = '23514';
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

CREATE TRIGGER trg_char_init_approvals_guard
  BEFORE INSERT ON public.character_initial_approvals
  FOR EACH ROW
  EXECUTE FUNCTION public.guard_character_initial_approval_insert();

-- Trigger de validación en characters: active_version_id e initial_governance_complete.
CREATE OR REPLACE FUNCTION public.guard_characters_governance()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_ver_char_id uuid;
  v_ver_gate text;
  v_has_any_complete boolean;
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'No se permite eliminar personajes del catálogo.'
      USING ERRCODE = '42501';
  END IF;

  IF NEW.active_version_id IS NOT NULL THEN
    SELECT character_id, approval_gate
      INTO v_ver_char_id, v_ver_gate
    FROM public.character_versions
    WHERE id = NEW.active_version_id;

    IF v_ver_char_id IS DISTINCT FROM NEW.id THEN
      RAISE EXCEPTION 'active_version_id debe pertenecer al mismo personaje.'
        USING ERRCODE = '23514';
    END IF;

    IF NOT NEW.initial_governance_complete THEN
      RAISE EXCEPTION 'No se puede activar active_version_id sin gobernanza DOC-06 completa.'
        USING ERRCODE = '23514';
    END IF;

    IF NOT public.has_complete_doc06_governance(NEW.active_version_id) AND v_ver_gate <> 'approved' THEN
      RAISE EXCEPTION 'active_version_id debe contar con gobernanza DOC-06 completa o aprobación editorial vigente.'
        USING ERRCODE = '23514';
    END IF;
  END IF;

  IF NEW.initial_governance_complete THEN
    SELECT EXISTS (
      SELECT 1
      FROM public.character_versions cv
      WHERE cv.character_id = NEW.id
        AND public.has_complete_doc06_governance(cv.id)
    ) INTO v_has_any_complete;

    IF NOT v_has_any_complete THEN
      RAISE EXCEPTION 'initial_governance_complete solo puede ser true si una misma versión del personaje tiene las 4 áreas DOC-06 vigentes.'
        USING ERRCODE = '23514';
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

CREATE TRIGGER trg_characters_governance
  BEFORE UPDATE OR DELETE ON public.characters
  FOR EACH ROW
  EXECUTE FUNCTION public.guard_characters_governance();

-- RPC transaccional para registrar una decisión DOC-06 (H-01).
CREATE OR REPLACE FUNCTION public.record_character_initial_approval(
  p_character_id uuid,
  p_character_version_id uuid,
  p_review_area text,
  p_decision text,
  p_reviewer_name text DEFAULT NULL,
  p_notes text DEFAULT NULL
)
RETURNS public.character_initial_approvals
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_admin_id uuid;
  v_inserted public.character_initial_approvals%ROWTYPE;
  v_now_complete boolean;
BEGIN
  v_admin_id := public.current_admin_profile_id();
  IF v_admin_id IS NULL THEN
    RAISE EXCEPTION 'Solo un administrador humano autenticado activo puede registrar aprobaciones DOC-06.'
      USING ERRCODE = '42501';
  END IF;

  IF p_decision NOT IN ('approved', 'rejected') THEN
    RAISE EXCEPTION 'Usa revoke_character_initial_approval para revocaciones; decisión inválida: %.', p_decision
      USING ERRCODE = '22023';
  END IF;

  -- Orden determinista de bloqueos (H-01).
  PERFORM 1 FROM public.characters WHERE id = p_character_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Personaje no encontrado: %.', p_character_id USING ERRCODE = '23503';
  END IF;

  PERFORM 1 FROM public.character_versions
  WHERE id = p_character_version_id AND character_id = p_character_id
  FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Versión de personaje % no pertenece al personaje %.', p_character_version_id, p_character_id
      USING ERRCODE = '23503';
  END IF;

  INSERT INTO public.character_initial_approvals (
    character_id,
    character_version_id,
    review_area,
    decision,
    reviewer_name,
    decided_by,
    notes
  ) VALUES (
    p_character_id,
    p_character_version_id,
    p_review_area,
    p_decision,
    p_reviewer_name,
    v_admin_id,
    p_notes
  )
  RETURNING * INTO v_inserted;

  v_now_complete := public.has_complete_doc06_governance(p_character_version_id);

  IF v_now_complete THEN
    UPDATE public.characters
    SET initial_governance_complete = true,
        active_version_id = COALESCE(active_version_id, p_character_version_id)
    WHERE id = p_character_id;
  END IF;

  INSERT INTO public.audit_events (
    actor_type, actor_id, action, entity_type, entity_id, version_ref, after_state, reason
  ) VALUES (
    'admin',
    v_admin_id,
    'character.doc06_' || p_decision,
    'character_initial_approvals',
    v_inserted.id,
    p_character_version_id::text,
    jsonb_build_object(
      'character_id', p_character_id,
      'character_version_id', p_character_version_id,
      'review_area', p_review_area,
      'decision', p_decision,
      'initial_governance_complete', v_now_complete
    ),
    p_notes
  );

  RETURN v_inserted;
END;
$$;

-- Semilla canónica de los 8 personajes oficiales (PRD §6 y §22) con gobernanza incompleta y producción bloqueada.
INSERT INTO public.characters (
  code, name, editorial_function, section_key, default_segments,
  region_affinity, is_opener_closer, can_present_tragic_news,
  initial_governance_complete, is_official, is_active, created_by
) VALUES
  ('CAT-01', 'Gatalina Ríos', 'Conductora; abre y cierra; noticias serias y trágicas con tratamiento sobrio.', 'conduccion_central', ARRAY[1, 4], ARRAY['cdmx', 'mexico'], true, true, false, true, true, NULL),
  ('CAT-02', 'Michi Reportero', 'Calle y vida urbana.', 'calle_vida_urbana', ARRAY[2, 5], ARRAY['edomex', 'valle_mexico', 'queretaro'], false, false, false, true, true, NULL),
  ('CAT-03', 'Lic. Garras', 'Análisis político.', 'analisis_politico', ARRAY[1, 3], ARRAY['edomex', 'mexico'], false, false, false, true, true, NULL),
  ('CAT-04', 'Michelle Michi', 'Espectáculos y tendencias.', 'espectaculos_tendencias', ARRAY[2], ARRAY['cdmx'], false, false, false, true, true, NULL),
  ('CAT-05', 'Don Ronroneo', 'Costumbres y vida local.', 'costumbres_vida_local', ARRAY[4, 5], ARRAY['queretaro'], false, false, false, true, true, NULL),
  ('CAT-06', 'La Checadora', 'Verificación «¿Neta o fake?».', 'verificacion_neta_o_fake', ARRAY[2, 5], ARRAY['cdmx', 'mexico'], false, false, false, true, true, NULL),
  ('CAT-07', 'Madame Miaurora', 'Clima y horóscopo.', 'clima_horoscopo', ARRAY[1, 4], ARRAY['edomex', 'mexico'], false, false, false, true, true, NULL),
  ('CAT-08', 'Mimoso', 'Deportes.', 'deportes', ARRAY[2, 5], ARRAY['valle_mexico', 'mexico'], false, false, false, true, true, NULL)
ON CONFLICT (code) DO NOTHING;

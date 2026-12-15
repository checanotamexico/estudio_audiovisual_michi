-- 0020_scripts_and_rundown_editorial.sql
-- US-020: Guiones y rundown editorial (0 tablas nuevas; mantiene 47 tablas totales en public).
--
-- Alcance implementado conforme a US-020-SQL-CHANGE-PROPOSAL.md v7.0 (AG-020-07):
--   1. Columna aditiva nullable coverage_section_key en public.rundown_segments (H-09).
--   2. Restricción daily_regular = 900 s en public.editions y protección de target_duration_sec /
--      edition_type / approved_character_codes mientras rundown_gate = 'approved' (F-05).
--   3. Endurecimiento de guard_rundown_segments_rules() (R-06) y guard_rundown_segments_lock() (4.2).
--   4. Ampliación de validate_edition_rundown_roster() (R-04 / H-04): posiciones 1..N, CAT-01 en
--      1 y N, suma exacta = target_duration_sec y revalidación de elegibilidad editorial.
--   5. Serialización Top-Down y correcciones R-01, R-02, R-03, R-07 en guard_editorial_approval_insert(),
--      record_editorial_decision() y revoke_editorial_approval() preservando 100% de 0008, 0010 y 0018.
--   6. Alternativa A (AG-03-01 / F-07 / H-11 / H-15 / Bloque B): 4 RPCs definitivas de rundown_segments
--      (create, update, delete, reorder) + REVOKE INSERT/UPDATE/DELETE directo en rundown_segments.
--   7. RPC STABLE de consistencia MVCC en 1 sola sentencia CTE: get_edition_handoff_consistent_snapshot()
--      (4.1 / H-18 / Bloque C) y RPC concurrente create_next_script_version() (4.3).
--   8. ACL mínima en todas las funciones nuevas y reemplazadas (Bloque A: 0 PUBLIC/anon;
--      EXECUTE exclusivo para authenticated en RPCs editoriales).

-- =============================================================================
-- 1. Columna aditiva coverage_section_key en rundown_segments (H-09)
--    y regla daily_regular = 900 s en editions (F-05)
-- =============================================================================

ALTER TABLE public.rundown_segments
  ADD COLUMN IF NOT EXISTS coverage_section_key text
  CHECK (
    coverage_section_key IS NULL
    OR coverage_section_key IN (
      'nacional', 'queretaro', 'cdmx_edomex',
      'economia', 'internacional', 'sociedad_servicios'
    )
  );

ALTER TABLE public.editions
  DROP CONSTRAINT IF EXISTS chk_editions_daily_regular_900s;

ALTER TABLE public.editions
  ADD CONSTRAINT chk_editions_daily_regular_900s
  CHECK (edition_type <> 'daily_regular' OR target_duration_sec = 900);

-- =============================================================================
-- 2. Ampliación de validate_edition_rundown_roster() (R-04 / H-04)
-- =============================================================================

CREATE OR REPLACE FUNCTION public.validate_edition_rundown_roster(p_edition_id uuid)
RETURNS void
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_edition public.editions%ROWTYPE;
  v_seg_count int;
  v_min_pos int;
  v_max_pos int;
  v_distinct_pos int;
  v_total_duration int;
  v_opening_pos int;
  v_opening_code text;
  v_closing_pos int;
  v_closing_code text;
  v_present_codes text[];
  v_required_official text[] := ARRAY['CAT-01','CAT-02','CAT-03','CAT-04','CAT-05','CAT-06','CAT-07','CAT-08'];
  v_missing text[];
  v_unauthorized text[];
  v_bad_seg record;
BEGIN
  SELECT * INTO v_edition FROM public.editions WHERE id = p_edition_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Edición no encontrada: %.', p_edition_id USING ERRCODE = 'P0002';
  END IF;

  IF v_edition.edition_type = 'daily_regular' AND v_edition.target_duration_sec <> 900 THEN
    RAISE EXCEPTION 'Una edición daily_regular exige target_duration_sec = 900 (actual: %).',
      v_edition.target_duration_sec
      USING ERRCODE = '23514';
  END IF;

  SELECT
    COUNT(*)::int,
    MIN(rs.position),
    MAX(rs.position),
    COUNT(DISTINCT rs.position)::int,
    COALESCE(SUM(rs.target_duration_sec), 0)::int
  INTO v_seg_count, v_min_pos, v_max_pos, v_distinct_pos, v_total_duration
  FROM public.rundown_segments rs
  WHERE rs.edition_id = p_edition_id;

  IF v_seg_count < 2 THEN
    RAISE EXCEPTION 'La escaleta requiere al menos apertura y cierre (segmentos actuales: %).', v_seg_count
      USING ERRCODE = '23514';
  END IF;

  IF v_min_pos <> 1 OR v_max_pos <> v_seg_count OR v_distinct_pos <> v_seg_count THEN
    RAISE EXCEPTION 'Las posiciones de rundown_segments deben ser consecutivas 1..% sin huecos ni duplicados (min=%, max=%, distinct=%).',
      v_seg_count, v_min_pos, v_max_pos, v_distinct_pos
      USING ERRCODE = '23514';
  END IF;

  IF v_total_duration <> v_edition.target_duration_sec THEN
    RAISE EXCEPTION 'La suma de duraciones de la escaleta (% s) debe coincidir exactamente con target_duration_sec (% s).',
      v_total_duration, v_edition.target_duration_sec
      USING ERRCODE = '23514';
  END IF;

  SELECT rs.position, c.code
    INTO v_opening_pos, v_opening_code
  FROM public.rundown_segments rs
  JOIN public.character_versions cv ON cv.id = rs.character_version_id
  JOIN public.characters c ON c.id = cv.character_id
  WHERE rs.edition_id = p_edition_id AND rs.slot_role = 'opening';

  SELECT rs.position, c.code
    INTO v_closing_pos, v_closing_code
  FROM public.rundown_segments rs
  JOIN public.character_versions cv ON cv.id = rs.character_version_id
  JOIN public.characters c ON c.id = cv.character_id
  WHERE rs.edition_id = p_edition_id AND rs.slot_role = 'closing';

  IF v_opening_code IS DISTINCT FROM 'CAT-01' OR v_opening_pos IS DISTINCT FROM 1 THEN
    RAISE EXCEPTION 'Gatalina Ríos (CAT-01) debe ocupar la apertura (opening) en posición 1.'
      USING ERRCODE = '23514';
  END IF;

  IF v_closing_code IS DISTINCT FROM 'CAT-01' OR v_closing_pos IS DISTINCT FROM v_seg_count THEN
    RAISE EXCEPTION 'Gatalina Ríos (CAT-01) debe ocupar el cierre (closing) en la última posición (%).', v_seg_count
      USING ERRCODE = '23514';
  END IF;

  -- Revalidación en tiempo real de DOC-06 y elegibilidad editorial (H-04).
  FOR v_bad_seg IN
    SELECT
      rs.id AS segment_id,
      rs.position,
      rs.character_version_id,
      rs.cameo_character_version_id,
      rs.news_item_id,
      c.code AS char_code,
      c.can_present_tragic_news,
      ni.selection_gate,
      ni.selection_approval_id,
      ni.lifecycle_status AS news_lifecycle_status,
      ni.is_tragic,
      ed.editorial_status AS dossier_editorial_status
    FROM public.rundown_segments rs
    JOIN public.character_versions cv ON cv.id = rs.character_version_id
    JOIN public.characters c ON c.id = cv.character_id
    LEFT JOIN public.news_items ni ON ni.id = rs.news_item_id
    LEFT JOIN public.editorial_dossiers ed ON ed.news_item_id = rs.news_item_id
    WHERE rs.edition_id = p_edition_id
    ORDER BY rs.position ASC
  LOOP
    IF NOT public.is_character_version_production_ready(v_bad_seg.character_version_id) THEN
      RAISE EXCEPTION 'El personaje % en posición % ya no tiene gobernanza DOC-06 completa vigente.',
        v_bad_seg.char_code, v_bad_seg.position
        USING ERRCODE = '23514';
    END IF;

    IF v_bad_seg.cameo_character_version_id IS NOT NULL
       AND NOT public.is_character_version_production_ready(v_bad_seg.cameo_character_version_id) THEN
      RAISE EXCEPTION 'El personaje cameo en posición % ya no tiene gobernanza DOC-06 completa vigente.',
        v_bad_seg.position
        USING ERRCODE = '23514';
    END IF;

    IF v_bad_seg.news_item_id IS NOT NULL THEN
      IF v_bad_seg.selection_gate IS DISTINCT FROM 'approved'
         OR v_bad_seg.selection_approval_id IS NULL
         OR NOT public.is_editorial_approval_active(v_bad_seg.selection_approval_id)
         OR v_bad_seg.news_lifecycle_status = 'discarded' THEN
        RAISE EXCEPTION 'La noticia % en posición % ya no cuenta con selección editorial aprobada vigente.',
          v_bad_seg.news_item_id, v_bad_seg.position
          USING ERRCODE = '23514';
      END IF;

      IF v_bad_seg.dossier_editorial_status = 'archived' THEN
        RAISE EXCEPTION 'El expediente de la noticia % en posición % está archivado y no es elegible.',
          v_bad_seg.news_item_id, v_bad_seg.position
          USING ERRCODE = '23514';
      END IF;

      IF v_bad_seg.is_tragic THEN
        IF NOT v_bad_seg.can_present_tragic_news THEN
          RAISE EXCEPTION 'La noticia trágica % en posición % solo puede ser presentada por Gatalina Ríos (CAT-01).',
            v_bad_seg.news_item_id, v_bad_seg.position
            USING ERRCODE = '23514';
        END IF;
        IF v_bad_seg.cameo_character_version_id IS NOT NULL THEN
          RAISE EXCEPTION 'La noticia trágica % en posición % no admite personajes cameo.',
            v_bad_seg.news_item_id, v_bad_seg.position
            USING ERRCODE = '23514';
        END IF;
      END IF;
    END IF;
  END LOOP;

  -- Elenco titular (exclusivamente character_version_id; un cameo no sustituye participación titular).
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
      RAISE EXCEPTION 'Una edición daily_regular requiere los 8 personajes oficiales como titulares (faltan: %).',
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

-- =============================================================================
-- 3. Endurecimiento de triggers en rundown_segments (R-06 y 4.2)
-- =============================================================================

CREATE OR REPLACE FUNCTION public.guard_rundown_segments_rules()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_char public.characters%ROWTYPE;
  v_cameo_char public.characters%ROWTYPE;
  v_edition public.editions%ROWTYPE;
  v_news public.news_items%ROWTYPE;
  v_dossier_status text;
BEGIN
  SELECT * INTO v_edition FROM public.editions WHERE id = NEW.edition_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Edición no encontrada: %.', NEW.edition_id USING ERRCODE = '23503';
  END IF;

  SELECT c.* INTO v_char
  FROM public.character_versions cv
  JOIN public.characters c ON c.id = cv.character_id
  WHERE cv.id = NEW.character_version_id;

  IF NOT FOUND OR NOT public.is_character_version_production_ready(NEW.character_version_id) THEN
    RAISE EXCEPTION 'El personaje % (versión %) no cuenta con gobernanza DOC-06 completa y versión habilitada.',
      COALESCE(v_char.code, 'DESCONOCIDO'), NEW.character_version_id
      USING ERRCODE = '23514';
  END IF;

  IF NEW.cameo_character_version_id IS NOT NULL THEN
    SELECT c.* INTO v_cameo_char
    FROM public.character_versions cv
    JOIN public.characters c ON c.id = cv.character_id
    WHERE cv.id = NEW.cameo_character_version_id;

    IF NOT FOUND OR NOT public.is_character_version_production_ready(NEW.cameo_character_version_id) THEN
      RAISE EXCEPTION 'La versión de personaje cameo % no está habilitada por DOC-06.',
        NEW.cameo_character_version_id
        USING ERRCODE = '23514';
    END IF;
  END IF;

  IF NEW.slot_role IN ('opening', 'closing') AND NOT v_char.is_opener_closer THEN
    RAISE EXCEPTION 'Solo Gatalina Ríos (CAT-01) puede abrir o cerrar un noticiero (slot_role=%).', NEW.slot_role
      USING ERRCODE = '23514';
  END IF;

  IF NEW.news_item_id IS NOT NULL THEN
    SELECT * INTO v_news FROM public.news_items WHERE id = NEW.news_item_id;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Noticia no encontrada: %.', NEW.news_item_id USING ERRCODE = '23503';
    END IF;

    -- R-06: solo noticias con selección aprobada vigente y no descartadas pueden asignarse.
    IF v_news.selection_gate IS DISTINCT FROM 'approved'
       OR v_news.selection_approval_id IS NULL
       OR NOT public.is_editorial_approval_active(v_news.selection_approval_id)
       OR v_news.lifecycle_status = 'discarded' THEN
      RAISE EXCEPTION 'Solo se pueden asignar noticias con selection_gate = approved vigente y no descartadas (news_item_id=%).',
        NEW.news_item_id
        USING ERRCODE = '23514';
    END IF;

    SELECT editorial_status INTO v_dossier_status
    FROM public.editorial_dossiers
    WHERE news_item_id = NEW.news_item_id;

    IF v_dossier_status = 'archived' THEN
      RAISE EXCEPTION 'No se puede asignar una noticia cuyo expediente editorial está archivado (%).',
        NEW.news_item_id
        USING ERRCODE = '23514';
    END IF;

    IF v_news.is_tragic THEN
      IF NOT v_char.can_present_tragic_news THEN
        RAISE EXCEPTION 'Las notas trágicas solo pueden ser presentadas por Gatalina Ríos (CAT-01).'
          USING ERRCODE = '23514';
      END IF;
      -- R-06: prohibir cameos en noticias trágicas.
      IF NEW.cameo_character_version_id IS NOT NULL THEN
        RAISE EXCEPTION 'No se permiten cameos en segmentos de noticias trágicas.'
          USING ERRCODE = '23514';
      END IF;
    END IF;
  END IF;

  IF v_edition.edition_type <> 'daily_regular'
     AND v_edition.approved_character_codes IS NOT NULL THEN
    IF NOT (v_char.code = ANY(v_edition.approved_character_codes)) THEN
      RAISE EXCEPTION 'El personaje % no pertenece al subconjunto aprobado de esta edición especial.', v_char.code
        USING ERRCODE = '23514';
    END IF;
    IF NEW.cameo_character_version_id IS NOT NULL
       AND NOT (v_cameo_char.code = ANY(v_edition.approved_character_codes)) THEN
      RAISE EXCEPTION 'El personaje cameo % no pertenece al subconjunto aprobado de esta edición especial.', v_cameo_char.code
        USING ERRCODE = '23514';
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

-- 4.2: Segunda línea de defensa con FOR SHARE sobre editions (SECURITY DEFINER).
CREATE OR REPLACE FUNCTION public.guard_rundown_segments_lock()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_edition_id uuid;
  v_edition public.editions%ROWTYPE;
BEGIN
  v_edition_id := CASE WHEN TG_OP = 'DELETE' THEN OLD.edition_id ELSE NEW.edition_id END;

  SELECT * INTO v_edition
  FROM public.editions
  WHERE id = v_edition_id
  FOR SHARE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Edición no encontrada: %.', v_edition_id USING ERRCODE = 'P0002';
  END IF;

  IF v_edition.rundown_gate = 'approved'
     OR v_edition.status IN ('assembled', 'qa', 'awaiting_final_approval', 'approved', 'published', 'partial_publication') THEN
    RAISE EXCEPTION 'No se permite modificar ni eliminar rundown_segments tras aprobar la escaleta o iniciar ensamblaje (%).',
      v_edition.code
      USING ERRCODE = '42501';
  END IF;

  RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
END;
$$;

-- =============================================================================
-- 4. Protección F-05 en guard_governable_approval_columns() preservando 0008
-- =============================================================================

CREATE OR REPLACE FUNCTION public.guard_governable_approval_columns()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_old_gate text;
  v_new_gate text;
  v_old_app_id uuid;
  v_new_app_id uuid;
  v_gate_changed boolean := false;
  v_app_changed boolean := false;
  v_valid_ledger boolean := false;
  v_revoked_exists boolean := false;
BEGIN
  IF TG_TABLE_NAME = 'news_items' THEN
    v_old_gate := OLD.selection_gate; v_new_gate := NEW.selection_gate;
    v_old_app_id := OLD.selection_approval_id; v_new_app_id := NEW.selection_approval_id;
  ELSIF TG_TABLE_NAME = 'deliverable_versions' THEN
    v_old_gate := OLD.approval_gate; v_new_gate := NEW.approval_gate;
    v_old_app_id := OLD.final_approval_id; v_new_app_id := NEW.final_approval_id;
  ELSIF TG_TABLE_NAME = 'qa_checks' THEN
    v_old_gate := CASE WHEN OLD.exception_approval_id IS NULL THEN 'awaiting_approval' ELSE 'approved' END;
    v_new_gate := CASE WHEN NEW.exception_approval_id IS NULL THEN 'awaiting_approval' ELSE 'approved' END;
    v_old_app_id := OLD.exception_approval_id; v_new_app_id := NEW.exception_approval_id;
  ELSIF TG_TABLE_NAME = 'editions' THEN
    -- F-05: daily_regular siempre exige 900 s exactos.
    IF NEW.edition_type = 'daily_regular' AND NEW.target_duration_sec <> 900 THEN
      RAISE EXCEPTION 'Una edición daily_regular debe tener target_duration_sec = 900.'
        USING ERRCODE = '23514';
    END IF;

    -- F-05: bloqueo de target_duration_sec, edition_type y approved_character_codes mientras rundown_gate = 'approved'.
    IF OLD.rundown_gate = 'approved'
       AND NEW.rundown_gate = 'approved'
       AND (
         NEW.target_duration_sec IS DISTINCT FROM OLD.target_duration_sec
         OR NEW.edition_type IS DISTINCT FROM OLD.edition_type
         OR NEW.approved_character_codes IS DISTINCT FROM OLD.approved_character_codes
       ) THEN
      RAISE EXCEPTION 'No se permite modificar target_duration_sec, edition_type ni approved_character_codes mientras rundown_gate = approved; revoca primero edition_rundown.'
        USING ERRCODE = '42501';
    END IF;

    -- CR-03: Proteger transiciones de status frente a service_role y ediciones ya publicadas.
    IF NEW.status IS DISTINCT FROM OLD.status THEN
      IF OLD.status = 'published' THEN
        RAISE EXCEPTION 'No se permite alterar el estado de una edición ya publicada (%).', OLD.code
          USING ERRCODE = '42501';
      END IF;
      IF NEW.status = 'approved' AND NOT public.is_active_admin() THEN
        RAISE EXCEPTION 'Solo un administrador humano autenticado activo puede marcar una edición como approved.'
          USING ERRCODE = '42501';
      END IF;
    END IF;

    IF NEW.proposal_gate IS DISTINCT FROM OLD.proposal_gate
       OR NEW.proposal_approval_id IS DISTINCT FROM OLD.proposal_approval_id
       OR NEW.rundown_gate IS DISTINCT FROM OLD.rundown_gate
       OR NEW.rundown_approval_id IS DISTINCT FROM OLD.rundown_approval_id
       OR NEW.approved_final_version_id IS DISTINCT FROM OLD.approved_final_version_id THEN
      IF NOT public.is_active_admin() THEN
        RAISE EXCEPTION 'Solo un administrador humano autenticado activo puede modificar columnas de autorización en editions.'
          USING ERRCODE = '42501';
      END IF;

      IF NEW.proposal_gate = 'approved' THEN
        IF NOT EXISTS (
          SELECT 1 FROM public.editorial_approvals a
          WHERE a.id = NEW.proposal_approval_id AND a.edition_id = NEW.id
            AND a.approval_scope = 'edition_proposal' AND public.is_editorial_approval_active(a.id)
        ) THEN
          RAISE EXCEPTION 'proposal_approval_id inválido o no vigente en editorial_approvals.' USING ERRCODE = '42501';
        END IF;
      ELSIF OLD.proposal_gate = 'approved' AND NEW.proposal_gate <> 'approved' THEN
        IF NOT EXISTS (
          SELECT 1 FROM public.editorial_approvals r
          WHERE r.revokes_approval_id = OLD.proposal_approval_id AND r.decision = 'revoked'
        ) THEN
          RAISE EXCEPTION 'No se puede revertir proposal_gate sin revocación previa en editorial_approvals.'
            USING ERRCODE = '42501';
        END IF;
      END IF;

      IF NEW.rundown_gate = 'approved' THEN
        IF NOT EXISTS (
          SELECT 1 FROM public.editorial_approvals a
          WHERE a.id = NEW.rundown_approval_id AND a.edition_id = NEW.id
            AND a.approval_scope = 'edition_rundown' AND public.is_editorial_approval_active(a.id)
        ) THEN
          RAISE EXCEPTION 'rundown_approval_id inválido o no vigente en editorial_approvals.' USING ERRCODE = '42501';
        END IF;
      ELSIF OLD.rundown_gate = 'approved' AND NEW.rundown_gate <> 'approved' THEN
        IF NOT EXISTS (
          SELECT 1 FROM public.editorial_approvals r
          WHERE r.revokes_approval_id = OLD.rundown_approval_id AND r.decision = 'revoked'
        ) THEN
          RAISE EXCEPTION 'No se puede revertir rundown_gate sin revocación previa en editorial_approvals.'
            USING ERRCODE = '42501';
        END IF;
      END IF;

      IF NEW.approved_final_version_id IS NOT NULL THEN
        IF NOT EXISTS (
          SELECT 1 FROM public.deliverable_versions dv
          WHERE dv.id = NEW.approved_final_version_id
            AND dv.edition_id = NEW.id
            AND dv.deliverable_kind = 'assembled_newscast'
            AND dv.approval_gate = 'approved'
            AND dv.final_approval_id IS NOT NULL
            AND public.is_editorial_approval_active(dv.final_approval_id)
        ) THEN
          RAISE EXCEPTION 'approved_final_version_id debe apuntar a un assembled_newscast aprobado y vigente de la misma edición.'
            USING ERRCODE = '42501';
        END IF;
      END IF;
    END IF;
    RETURN NEW;
  ELSE
    v_old_gate := OLD.approval_gate; v_new_gate := NEW.approval_gate;
    v_old_app_id := OLD.approval_id; v_new_app_id := NEW.approval_id;
  END IF;

  v_gate_changed := (v_new_gate IS DISTINCT FROM v_old_gate);
  v_app_changed := (v_new_app_id IS DISTINCT FROM v_old_app_id);

  IF NOT v_gate_changed AND NOT v_app_changed THEN
    RETURN NEW;
  END IF;

  IF NOT public.is_active_admin() THEN
    RAISE EXCEPTION 'Solo un administrador humano autenticado activo puede modificar columnas de aprobación en %.',
      TG_TABLE_NAME
      USING ERRCODE = '42501';
  END IF;

  IF v_old_gate = 'rejected' AND TG_TABLE_NAME IN ('character_versions', 'script_versions', 'capsule_versions', 'deliverable_versions') THEN
    RAISE EXCEPTION 'Una versión rechazada no puede reactivarse; crea una nueva versión.' USING ERRCODE = '23514';
  END IF;

  IF v_new_gate = 'approved' THEN
    IF v_new_app_id IS NULL THEN
      RAISE EXCEPTION 'Se requiere un registro vigente en editorial_approvals para aprobar %.', TG_TABLE_NAME
        USING ERRCODE = '42501';
    END IF;

    IF TG_TABLE_NAME = 'news_items' THEN
      SELECT EXISTS (
        SELECT 1 FROM public.editorial_approvals a
        WHERE a.id = v_new_app_id AND a.news_item_id = NEW.id
          AND a.approval_scope = 'news_selection' AND public.is_editorial_approval_active(a.id)
      ) INTO v_valid_ledger;
    ELSIF TG_TABLE_NAME = 'character_versions' THEN
      SELECT EXISTS (
        SELECT 1 FROM public.editorial_approvals a
        WHERE a.id = v_new_app_id AND a.character_version_id = NEW.id
          AND a.approval_scope = 'character_version' AND a.target_sha256 = NEW.spec_sha256
          AND public.is_editorial_approval_active(a.id)
      ) INTO v_valid_ledger;
    ELSIF TG_TABLE_NAME = 'script_versions' THEN
      SELECT EXISTS (
        SELECT 1 FROM public.editorial_approvals a
        WHERE a.id = v_new_app_id AND a.script_version_id = NEW.id
          AND a.approval_scope = 'script_version' AND a.target_sha256 = NEW.content_sha256
          AND public.is_editorial_approval_active(a.id)
      ) INTO v_valid_ledger;
    ELSIF TG_TABLE_NAME = 'capsule_versions' THEN
      SELECT EXISTS (
        SELECT 1 FROM public.editorial_approvals a
        WHERE a.id = v_new_app_id AND public.is_editorial_approval_active(a.id)
          AND (
            (a.approval_scope = 'capsule_version' AND a.capsule_version_id = NEW.id AND a.target_sha256 = NEW.content_sha256)
            OR (a.approval_scope = 'approval_package' AND EXISTS (
              SELECT 1 FROM public.approval_package_items api
              WHERE api.package_id = a.approval_package_id
                AND api.capsule_version_id = NEW.id
                AND api.item_sha256 = NEW.content_sha256
            ))
          )
      ) INTO v_valid_ledger;
    ELSIF TG_TABLE_NAME = 'deliverable_versions' THEN
      SELECT EXISTS (
        SELECT 1 FROM public.editorial_approvals a
        WHERE a.id = v_new_app_id AND public.is_editorial_approval_active(a.id)
          AND (
            (a.approval_scope = 'deliverable_final' AND a.deliverable_version_id = NEW.id AND a.target_sha256 = NEW.content_sha256)
            OR (a.approval_scope = 'approval_package' AND EXISTS (
              SELECT 1 FROM public.approval_package_items api
              WHERE api.package_id = a.approval_package_id
                AND api.deliverable_version_id = NEW.id
                AND api.item_sha256 = NEW.content_sha256
            ))
          )
      ) INTO v_valid_ledger;
    ELSIF TG_TABLE_NAME = 'approval_packages' THEN
      SELECT EXISTS (
        SELECT 1 FROM public.editorial_approvals a
        WHERE a.id = v_new_app_id AND a.approval_package_id = NEW.id
          AND a.approval_scope = 'approval_package' AND a.target_sha256 = NEW.package_sha256
          AND public.is_editorial_approval_active(a.id)
      ) INTO v_valid_ledger;
    ELSIF TG_TABLE_NAME = 'qa_checks' THEN
      SELECT EXISTS (
        SELECT 1 FROM public.editorial_approvals a
        WHERE a.id = v_new_app_id AND a.qa_check_id = NEW.id
          AND a.approval_scope = 'qa_exception' AND a.decision = 'exception_approved'
          AND public.is_editorial_approval_active(a.id)
      ) INTO v_valid_ledger;
    ELSIF TG_TABLE_NAME = 'editorial_corrections' THEN
      SELECT EXISTS (
        SELECT 1 FROM public.editorial_approvals a
        WHERE a.id = v_new_app_id AND a.editorial_correction_id = NEW.id
          AND a.approval_scope = 'editorial_correction' AND public.is_editorial_approval_active(a.id)
      ) INTO v_valid_ledger;
    END IF;

    IF NOT v_valid_ledger THEN
      RAISE EXCEPTION 'No existe una aprobación vigente consistente en editorial_approvals para % (%).',
        TG_TABLE_NAME, NEW.id
        USING ERRCODE = '42501';
    END IF;
  ELSIF v_old_gate = 'approved' AND v_new_gate <> 'approved' THEN
    SELECT EXISTS (
      SELECT 1 FROM public.editorial_approvals r
      WHERE r.revokes_approval_id = v_old_app_id
        AND r.decision = 'revoked'
    ) INTO v_revoked_exists;

    IF NOT v_revoked_exists THEN
      RAISE EXCEPTION 'No se puede revertir una aprobación sin un registro previo decision=revoked en editorial_approvals.'
        USING ERRCODE = '42501';
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

-- =============================================================================
-- 5. Actualización de guard_editorial_approval_insert(), record_editorial_decision()
--    y revoke_editorial_approval() preservando 100% de 0008, 0010 y 0018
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
  v_sv public.script_versions%ROWTYPE;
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
    IF NEW.decision NOT IN ('approved', 'rejected', 'revoked') THEN
      RAISE EXCEPTION 'El ámbito script_version solo admite decisiones approved, rejected o revoked.'
        USING ERRCODE = '22023';
    END IF;

    SELECT * INTO v_sv FROM public.script_versions WHERE id = NEW.script_version_id;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'script_version no encontrada: %.', NEW.script_version_id USING ERRCODE = '23503';
    END IF;

    IF NEW.target_version_number IS DISTINCT FROM v_sv.version_number
       OR NEW.target_sha256 IS DISTINCT FROM v_sv.content_sha256 THEN
      RAISE EXCEPTION 'Versión o content_sha256 no coincide con script_versions.' USING ERRCODE = '23514';
    END IF;

    IF NEW.decision IN ('approved', 'rejected') THEN
      IF v_sv.approval_gate = 'rejected' THEN
        RAISE EXCEPTION 'Una script_version rechazada es terminal; crea una nueva versión.'
          USING ERRCODE = '23514';
      END IF;

      -- R-07: impedir aprobar/decidir una versión superseded o superada por vN+1.
      IF v_sv.lifecycle_status = 'superseded'
         OR EXISTS (
           SELECT 1 FROM public.script_versions newer
           WHERE newer.edition_id = v_sv.edition_id
             AND newer.version_number > v_sv.version_number
         ) THEN
        RAISE EXCEPTION 'SUPERSEDED_BY_NEW_VERSION: la script_version % fue reemplazada por una versión posterior.',
          v_sv.id
          USING ERRCODE = '23514';
      END IF;

      IF EXISTS (
        SELECT 1
        FROM public.editorial_approvals a
        WHERE a.script_version_id = NEW.script_version_id
          AND a.approval_scope = 'script_version'
          AND public.is_editorial_approval_active(a.id)
      ) THEN
        IF NEW.decision = 'approved' THEN
          RAISE EXCEPTION 'La script_version ya cuenta con una aprobación editorial vigente.'
            USING ERRCODE = '23505';
        ELSE
          RAISE EXCEPTION 'No se puede rechazar una script_version con aprobación vigente; revoca primero la aprobación actual.'
            USING ERRCODE = '23514';
        END IF;
      END IF;

      IF NEW.decision = 'approved' THEN
        SELECT * INTO v_edition FROM public.editions WHERE id = v_sv.edition_id;
        IF v_edition.rundown_gate <> 'approved'
           OR v_edition.rundown_approval_id IS NULL
           OR NOT public.is_editorial_approval_active(v_edition.rundown_approval_id) THEN
          RAISE EXCEPTION 'No se puede aprobar script_version sin edition_rundown aprobado y vigente.'
            USING ERRCODE = '23514';
        END IF;

        -- H-04 Momento 2: revalidar escaleta, DOC-06 y elegibilidad editorial vigente.
        PERFORM public.validate_edition_rundown_roster(v_sv.edition_id);
      END IF;
    END IF;
  ELSIF NEW.approval_scope = 'edition_proposal' THEN
    IF NEW.decision NOT IN ('approved', 'rejected', 'revoked') THEN
      RAISE EXCEPTION 'El ámbito edition_proposal solo admite decisiones approved, rejected o revoked.'
        USING ERRCODE = '22023';
    END IF;

    SELECT * INTO v_edition FROM public.editions WHERE id = NEW.edition_id;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Edición no encontrada: %.', NEW.edition_id USING ERRCODE = '23503';
    END IF;

    IF v_edition.edition_type = 'daily_regular' THEN
      RAISE EXCEPTION 'Las ediciones daily_regular no utilizan edition_proposal.' USING ERRCODE = '23514';
    END IF;

    IF NEW.decision IN ('approved', 'rejected') THEN
      IF v_edition.proposal_gate = 'rejected' THEN
        RAISE EXCEPTION 'La propuesta de edición especial ya fue rechazada; crea una nueva propuesta o edición.'
          USING ERRCODE = '23514';
      END IF;

      IF EXISTS (
        SELECT 1
        FROM public.editorial_approvals a
        WHERE a.edition_id = NEW.edition_id
          AND a.approval_scope = 'edition_proposal'
          AND public.is_editorial_approval_active(a.id)
      ) THEN
        IF NEW.decision = 'approved' THEN
          RAISE EXCEPTION 'La edición ya cuenta con una aprobación vigente de edition_proposal.'
            USING ERRCODE = '23505';
        ELSE
          RAISE EXCEPTION 'No se puede rechazar edition_proposal con aprobación vigente; revoca primero la aprobación.'
            USING ERRCODE = '23514';
        END IF;
      END IF;

      IF NEW.decision = 'approved'
         AND (v_edition.approved_character_codes IS NULL OR NOT ('CAT-01' = ANY(v_edition.approved_character_codes))) THEN
        RAISE EXCEPTION 'La propuesta especial aprobada debe incluir a Gatalina Ríos (CAT-01) en approved_character_codes.'
          USING ERRCODE = '23514';
      END IF;
    END IF;
  ELSIF NEW.approval_scope = 'edition_rundown' THEN
    IF NEW.decision NOT IN ('approved', 'rejected', 'revoked') THEN
      RAISE EXCEPTION 'El ámbito edition_rundown solo admite decisiones approved, rejected o revoked.'
        USING ERRCODE = '22023';
    END IF;

    IF NEW.decision IN ('approved', 'rejected') THEN
      IF EXISTS (
        SELECT 1
        FROM public.editorial_approvals a
        WHERE a.edition_id = NEW.edition_id
          AND a.approval_scope = 'edition_rundown'
          AND public.is_editorial_approval_active(a.id)
      ) THEN
        IF NEW.decision = 'approved' THEN
          RAISE EXCEPTION 'La edición ya cuenta con una aprobación vigente de edition_rundown.'
            USING ERRCODE = '23505';
        ELSE
          RAISE EXCEPTION 'No se puede rechazar edition_rundown con aprobación vigente; revoca primero la aprobación.'
            USING ERRCODE = '23514';
        END IF;
      END IF;

      IF NEW.decision = 'approved' THEN
        PERFORM public.validate_edition_rundown_roster(NEW.edition_id);
      END IF;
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
  v_edition public.editions%ROWTYPE;
  v_edition_id uuid;
  v_deliverable_kind text;
  v_scenery_item_id uuid;
  v_scenery_gate text;
  v_scenery_approval_id uuid;
  v_sv public.script_versions%ROWTYPE;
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

  -- Serialización Top-Down US-018 (scenery_version): studio_scenery_items FOR SHARE -> studio_scenery_versions FOR UPDATE.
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

  -- Serialización Top-Down US-020 (edition_proposal / edition_rundown): Nivel 1 editions FOR UPDATE.
  ELSIF p_approval_scope = 'edition_proposal' THEN
    IF p_decision NOT IN ('approved', 'rejected') THEN
      RAISE EXCEPTION 'El ámbito edition_proposal solo admite decisiones approved o rejected.'
        USING ERRCODE = '22023';
    END IF;

    SELECT * INTO v_edition
    FROM public.editions
    WHERE id = p_target_id
    FOR UPDATE;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'Edición no encontrada: %.', p_target_id USING ERRCODE = 'P0002';
    END IF;

    IF v_edition.edition_type = 'daily_regular' THEN
      RAISE EXCEPTION 'Las ediciones daily_regular no utilizan edition_proposal.' USING ERRCODE = '23514';
    END IF;

    IF v_edition.proposal_gate = 'rejected' THEN
      RAISE EXCEPTION 'La propuesta de edición especial ya fue rechazada.' USING ERRCODE = '23514';
    END IF;

    IF (v_edition.proposal_gate = 'approved' AND v_edition.proposal_approval_id IS NOT NULL AND public.is_editorial_approval_active(v_edition.proposal_approval_id))
       OR EXISTS (
         SELECT 1 FROM public.editorial_approvals a
         WHERE a.edition_id = p_target_id
           AND a.approval_scope = 'edition_proposal'
           AND public.is_editorial_approval_active(a.id)
       ) THEN
      IF p_decision = 'approved' THEN
        RAISE EXCEPTION 'La edición ya cuenta con una aprobación vigente de edition_proposal.'
          USING ERRCODE = '23505';
      ELSE
        RAISE EXCEPTION 'No se puede rechazar edition_proposal con aprobación vigente; revoca primero la aprobación.'
          USING ERRCODE = '23514';
      END IF;
    END IF;

  ELSIF p_approval_scope = 'edition_rundown' THEN
    IF p_decision NOT IN ('approved', 'rejected') THEN
      RAISE EXCEPTION 'El ámbito edition_rundown solo admite decisiones approved o rejected.'
        USING ERRCODE = '22023';
    END IF;

    SELECT * INTO v_edition
    FROM public.editions
    WHERE id = p_target_id
    FOR UPDATE;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'Edición no encontrada: %.', p_target_id USING ERRCODE = 'P0002';
    END IF;

    IF (v_edition.rundown_gate = 'approved' AND v_edition.rundown_approval_id IS NOT NULL AND public.is_editorial_approval_active(v_edition.rundown_approval_id))
       OR EXISTS (
         SELECT 1 FROM public.editorial_approvals a
         WHERE a.edition_id = p_target_id
           AND a.approval_scope = 'edition_rundown'
           AND public.is_editorial_approval_active(a.id)
       ) THEN
      IF p_decision = 'approved' THEN
        RAISE EXCEPTION 'La edición ya cuenta con una aprobación vigente de edition_rundown.'
          USING ERRCODE = '23505';
      ELSE
        RAISE EXCEPTION 'No se puede rechazar edition_rundown con aprobación vigente; revoca primero la aprobación.'
          USING ERRCODE = '23514';
      END IF;
    END IF;

  -- Serialización Top-Down US-020 (script_version): Paso 0 -> Nivel 1 editions FOR SHARE -> Nivel 2 script_versions FOR UPDATE.
  ELSIF p_approval_scope = 'script_version' THEN
    IF p_decision NOT IN ('approved', 'rejected') THEN
      RAISE EXCEPTION 'El ámbito script_version solo admite decisiones approved o rejected.'
        USING ERRCODE = '22023';
    END IF;

    SELECT edition_id INTO v_edition_id
    FROM public.script_versions
    WHERE id = p_target_id;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'script_version no encontrada: %.', p_target_id USING ERRCODE = 'P0002';
    END IF;

    SELECT * INTO v_edition
    FROM public.editions
    WHERE id = v_edition_id
    FOR SHARE;

    SELECT * INTO v_sv
    FROM public.script_versions
    WHERE id = p_target_id
    FOR UPDATE;

    IF v_sv.approval_gate = 'rejected' THEN
      RAISE EXCEPTION 'Una script_version rechazada es terminal; crea una nueva versión.'
        USING ERRCODE = '23514';
    END IF;

    IF v_sv.lifecycle_status = 'superseded'
       OR EXISTS (
         SELECT 1 FROM public.script_versions newer
         WHERE newer.edition_id = v_sv.edition_id
           AND newer.version_number > v_sv.version_number
       ) THEN
      RAISE EXCEPTION 'SUPERSEDED_BY_NEW_VERSION: la script_version % fue reemplazada por una versión posterior.',
        p_target_id
        USING ERRCODE = '23514';
    END IF;

    IF (v_sv.approval_gate = 'approved' AND v_sv.approval_id IS NOT NULL AND public.is_editorial_approval_active(v_sv.approval_id))
       OR EXISTS (
         SELECT 1 FROM public.editorial_approvals a
         WHERE a.script_version_id = p_target_id
           AND a.approval_scope = 'script_version'
           AND public.is_editorial_approval_active(a.id)
       ) THEN
      IF p_decision = 'approved' THEN
        RAISE EXCEPTION 'La script_version ya cuenta con una aprobación editorial vigente.'
          USING ERRCODE = '23505';
      ELSE
        RAISE EXCEPTION 'No se puede rechazar una script_version con aprobación vigente; revoca primero la aprobación.'
          USING ERRCODE = '23514';
      END IF;
    END IF;

    IF p_decision = 'approved' THEN
      IF v_edition.rundown_gate <> 'approved'
         OR v_edition.rundown_approval_id IS NULL
         OR NOT public.is_editorial_approval_active(v_edition.rundown_approval_id) THEN
        RAISE EXCEPTION 'No se puede aprobar script_version sin edition_rundown aprobado y vigente.'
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
  v_orig_edition_id uuid;
  v_orig_script_version_id uuid;
  v_orig_scenery_version_id uuid;
  v_scenery_item_id uuid;
  v_script_edition_id uuid;
  v_edition public.editions%ROWTYPE;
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

  -- Paso 0 sin lock: leer columnas inmutables para adquirir locks en orden Top-Down (AUD-01 / H-03 / H-06).
  SELECT approval_scope, edition_id, script_version_id, scenery_version_id
    INTO v_orig_scope, v_orig_edition_id, v_orig_script_version_id, v_orig_scenery_version_id
  FROM public.editorial_approvals
  WHERE id = p_approval_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Aprobación no encontrada: %.', p_approval_id USING ERRCODE = '23503';
  END IF;

  IF v_orig_scope = 'scenery_version' AND v_orig_scenery_version_id IS NOT NULL THEN
    SELECT scenery_item_id INTO v_scenery_item_id
    FROM public.studio_scenery_versions
    WHERE id = v_orig_scenery_version_id;

    IF v_scenery_item_id IS NOT NULL THEN
      PERFORM 1 FROM public.studio_scenery_items WHERE id = v_scenery_item_id FOR UPDATE;
    END IF;
    PERFORM 1 FROM public.studio_scenery_versions WHERE id = v_orig_scenery_version_id FOR UPDATE;

  ELSIF v_orig_scope = 'edition_proposal' AND v_orig_edition_id IS NOT NULL THEN
    -- Nivel 1: editions FOR UPDATE.
    SELECT * INTO v_edition FROM public.editions WHERE id = v_orig_edition_id FOR UPDATE;
    -- APP-20-10 / H-03: no se puede revocar edition_proposal mientras edition_rundown siga aprobado.
    IF v_edition.rundown_gate = 'approved' THEN
      RAISE EXCEPTION 'No se puede revocar edition_proposal mientras edition_rundown siga aprobado; revoca primero edition_rundown.'
        USING ERRCODE = '23514';
    END IF;

  ELSIF v_orig_scope = 'edition_rundown' AND v_orig_edition_id IS NOT NULL THEN
    -- Nivel 1: editions FOR UPDATE.
    PERFORM 1 FROM public.editions WHERE id = v_orig_edition_id FOR UPDATE;

  ELSIF v_orig_scope = 'script_version' AND v_orig_script_version_id IS NOT NULL THEN
    SELECT edition_id INTO v_script_edition_id
    FROM public.script_versions
    WHERE id = v_orig_script_version_id;

    -- Nivel 1: editions FOR SHARE -> Nivel 2: script_versions FOR UPDATE.
    IF v_script_edition_id IS NOT NULL THEN
      PERFORM 1 FROM public.editions WHERE id = v_script_edition_id FOR SHARE;
    END IF;
    PERFORM 1 FROM public.script_versions WHERE id = v_orig_script_version_id FOR UPDATE;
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

  -- Revertir estado en la entidad gobernada (R-01 y R-02 incluidos).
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
  ELSIF v_orig.approval_scope = 'edition_proposal' THEN
    -- R-01: revertir proposal_gate y regresar status a proposal_pending si estaba en in_preparation.
    UPDATE public.editions
    SET proposal_gate = 'awaiting_approval',
        proposal_approval_id = NULL,
        status = CASE WHEN status = 'in_preparation' THEN 'proposal_pending' ELSE status END
    WHERE id = v_orig.edition_id AND proposal_approval_id = v_orig.id;
  ELSIF v_orig.approval_scope = 'edition_rundown' THEN
    -- R-01: revertir rundown_gate y desbloquear escaleta.
    UPDATE public.editions
    SET rundown_gate = 'awaiting_approval',
        rundown_approval_id = NULL
    WHERE id = v_orig.edition_id AND rundown_approval_id = v_orig.id;
  ELSIF v_orig.approval_scope = 'capsule_version' THEN
    UPDATE public.capsule_versions
    SET approval_gate = 'awaiting_approval', approval_id = NULL
    WHERE id = v_orig.capsule_version_id AND approval_id = v_orig.id;
  ELSIF v_orig.approval_scope = 'script_version' THEN
    -- R-02: revertir lifecycle_status a awaiting_approval preservando superseded.
    UPDATE public.script_versions
    SET approval_gate = 'awaiting_approval',
        approval_id = NULL,
        lifecycle_status = CASE WHEN lifecycle_status = 'superseded' THEN 'superseded' ELSE 'awaiting_approval' END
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
-- 6. Las 4 RPCs definitivas de public.rundown_segments (Alternativa A — §3.1..3.4)
-- =============================================================================

-- 6.1 create_edition_rundown_segment (§3.1)
CREATE OR REPLACE FUNCTION public.create_edition_rundown_segment(
  p_edition_id uuid,
  p_position int,
  p_slot_role text,
  p_section_key text,
  p_character_version_id uuid,
  p_target_duration_sec int,
  p_coverage_mode text DEFAULT 'news',
  p_coverage_section_key text DEFAULT NULL,
  p_news_item_id uuid DEFAULT NULL,
  p_cameo_character_version_id uuid DEFAULT NULL,
  p_editorial_notes text DEFAULT NULL
)
RETURNS public.rundown_segments
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_admin_id uuid;
  v_edition public.editions%ROWTYPE;
  v_inserted public.rundown_segments%ROWTYPE;
BEGIN
  v_admin_id := public.current_admin_profile_id();
  IF v_admin_id IS NULL THEN
    RAISE EXCEPTION 'Solo un administrador humano autenticado activo puede crear segmentos de escaleta.'
      USING ERRCODE = '42501';
  END IF;

  IF p_edition_id IS NULL OR p_position IS NULL OR p_slot_role IS NULL
     OR p_section_key IS NULL OR p_character_version_id IS NULL
     OR p_target_duration_sec IS NULL OR p_coverage_mode IS NULL THEN
    RAISE EXCEPTION 'Parámetros obligatorios nulos en create_edition_rundown_segment.'
      USING ERRCODE = '22023';
  END IF;

  -- Nivel 1: editions FOR UPDATE.
  SELECT * INTO v_edition
  FROM public.editions
  WHERE id = p_edition_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Edición no encontrada: %.', p_edition_id USING ERRCODE = 'P0002';
  END IF;

  IF v_edition.rundown_gate = 'approved'
     OR v_edition.status IN ('assembled', 'qa', 'awaiting_final_approval', 'approved', 'published', 'partial_publication') THEN
    RAISE EXCEPTION 'No se permite crear segmentos en una escaleta aprobada o en producción (%).', v_edition.code
      USING ERRCODE = '42501';
  END IF;

  IF p_slot_role = 'section' AND p_coverage_mode = 'news' AND p_news_item_id IS NULL THEN
    RAISE EXCEPTION 'Un segmento section con coverage_mode = news requiere news_item_id.'
      USING ERRCODE = '23514';
  END IF;

  IF p_slot_role = 'section' AND p_coverage_mode <> 'institutional' AND p_coverage_section_key IS NULL THEN
    RAISE EXCEPTION 'Un segmento section con coverage_mode <> institutional requiere coverage_section_key.'
      USING ERRCODE = '23514';
  END IF;

  INSERT INTO public.rundown_segments (
    edition_id,
    position,
    slot_role,
    section_key,
    coverage_mode,
    coverage_section_key,
    news_item_id,
    character_version_id,
    cameo_character_version_id,
    target_duration_sec,
    editorial_notes
  ) VALUES (
    p_edition_id,
    p_position,
    p_slot_role,
    trim(p_section_key),
    p_coverage_mode,
    p_coverage_section_key,
    p_news_item_id,
    p_character_version_id,
    p_cameo_character_version_id,
    p_target_duration_sec,
    p_editorial_notes
  )
  RETURNING * INTO v_inserted;

  INSERT INTO public.audit_events (
    actor_type, actor_id, action, entity_type, entity_id, version_ref, after_state, reason
  ) VALUES (
    'admin',
    v_admin_id,
    'rundown.segment_created',
    'rundown_segments',
    v_inserted.id,
    v_edition.code,
    jsonb_build_object(
      'edition_id', p_edition_id,
      'position', v_inserted.position,
      'slot_role', v_inserted.slot_role,
      'section_key', v_inserted.section_key,
      'coverage_section_key', v_inserted.coverage_section_key,
      'target_duration_sec', v_inserted.target_duration_sec
    ),
    'Alta de segmento vía create_edition_rundown_segment'
  );

  RETURN v_inserted;
END;
$$;

-- 6.2 update_edition_rundown_segment (§3.2)
CREATE OR REPLACE FUNCTION public.update_edition_rundown_segment(
  p_edition_id uuid,
  p_segment_id uuid,
  p_expected_updated_at timestamptz,
  p_slot_role text,
  p_section_key text,
  p_character_version_id uuid,
  p_target_duration_sec int,
  p_coverage_mode text,
  p_coverage_section_key text DEFAULT NULL,
  p_news_item_id uuid DEFAULT NULL,
  p_cameo_character_version_id uuid DEFAULT NULL,
  p_editorial_notes text DEFAULT NULL
)
RETURNS public.rundown_segments
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_admin_id uuid;
  v_edition public.editions%ROWTYPE;
  v_seg public.rundown_segments%ROWTYPE;
  v_updated public.rundown_segments%ROWTYPE;
BEGIN
  v_admin_id := public.current_admin_profile_id();
  IF v_admin_id IS NULL THEN
    RAISE EXCEPTION 'Solo un administrador humano autenticado activo puede actualizar segmentos de escaleta.'
      USING ERRCODE = '42501';
  END IF;

  IF p_edition_id IS NULL OR p_segment_id IS NULL OR p_expected_updated_at IS NULL
     OR p_slot_role IS NULL OR p_section_key IS NULL OR p_character_version_id IS NULL
     OR p_target_duration_sec IS NULL OR p_coverage_mode IS NULL THEN
    RAISE EXCEPTION 'Parámetros obligatorios nulos en update_edition_rundown_segment.'
      USING ERRCODE = '22023';
  END IF;

  -- Nivel 1: editions FOR UPDATE.
  SELECT * INTO v_edition
  FROM public.editions
  WHERE id = p_edition_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Edición no encontrada: %.', p_edition_id USING ERRCODE = 'P0002';
  END IF;

  IF v_edition.rundown_gate = 'approved'
     OR v_edition.status IN ('assembled', 'qa', 'awaiting_final_approval', 'approved', 'published', 'partial_publication') THEN
    RAISE EXCEPTION 'No se permite actualizar segmentos en una escaleta aprobada o en producción (%).', v_edition.code
      USING ERRCODE = '42501';
  END IF;

  -- Nivel 2: rundown_segments FOR UPDATE.
  SELECT * INTO v_seg
  FROM public.rundown_segments
  WHERE id = p_segment_id AND edition_id = p_edition_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Segmento % no encontrado en la edición %.', p_segment_id, p_edition_id
      USING ERRCODE = 'P0002';
  END IF;

  IF v_seg.updated_at IS DISTINCT FROM p_expected_updated_at THEN
    RAISE EXCEPTION 'STALE_SEGMENT_VERSION: el segmento % fue modificado concurrentemente (esperado %, actual %).',
      p_segment_id, p_expected_updated_at, v_seg.updated_at
      USING ERRCODE = '23514';
  END IF;

  IF p_slot_role = 'section' AND p_coverage_mode = 'news' AND p_news_item_id IS NULL THEN
    RAISE EXCEPTION 'Un segmento section con coverage_mode = news requiere news_item_id.'
      USING ERRCODE = '23514';
  END IF;

  IF p_slot_role = 'section' AND p_coverage_mode <> 'institutional' AND p_coverage_section_key IS NULL THEN
    RAISE EXCEPTION 'Un segmento section con coverage_mode <> institutional requiere coverage_section_key.'
      USING ERRCODE = '23514';
  END IF;

  UPDATE public.rundown_segments
  SET slot_role = p_slot_role,
      section_key = trim(p_section_key),
      character_version_id = p_character_version_id,
      target_duration_sec = p_target_duration_sec,
      coverage_mode = p_coverage_mode,
      coverage_section_key = p_coverage_section_key,
      news_item_id = p_news_item_id,
      cameo_character_version_id = p_cameo_character_version_id,
      editorial_notes = p_editorial_notes
  WHERE id = p_segment_id
  RETURNING * INTO v_updated;

  INSERT INTO public.audit_events (
    actor_type, actor_id, action, entity_type, entity_id, version_ref, before_state, after_state, reason
  ) VALUES (
    'admin',
    v_admin_id,
    'rundown.segment_updated',
    'rundown_segments',
    v_updated.id,
    v_edition.code,
    jsonb_build_object(
      'slot_role', v_seg.slot_role,
      'section_key', v_seg.section_key,
      'coverage_section_key', v_seg.coverage_section_key,
      'target_duration_sec', v_seg.target_duration_sec
    ),
    jsonb_build_object(
      'slot_role', v_updated.slot_role,
      'section_key', v_updated.section_key,
      'coverage_section_key', v_updated.coverage_section_key,
      'target_duration_sec', v_updated.target_duration_sec
    ),
    'Actualización de segmento vía update_edition_rundown_segment'
  );

  RETURN v_updated;
END;
$$;

-- 6.3 delete_edition_rundown_segment (§3.3)
CREATE OR REPLACE FUNCTION public.delete_edition_rundown_segment(
  p_edition_id uuid,
  p_segment_id uuid
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_admin_id uuid;
  v_edition public.editions%ROWTYPE;
  v_seg public.rundown_segments%ROWTYPE;
BEGIN
  v_admin_id := public.current_admin_profile_id();
  IF v_admin_id IS NULL THEN
    RAISE EXCEPTION 'Solo un administrador humano autenticado activo puede eliminar segmentos de escaleta.'
      USING ERRCODE = '42501';
  END IF;

  IF p_edition_id IS NULL OR p_segment_id IS NULL THEN
    RAISE EXCEPTION 'Parámetros obligatorios nulos en delete_edition_rundown_segment.'
      USING ERRCODE = '22023';
  END IF;

  -- Nivel 1: editions FOR UPDATE.
  SELECT * INTO v_edition
  FROM public.editions
  WHERE id = p_edition_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Edición no encontrada: %.', p_edition_id USING ERRCODE = 'P0002';
  END IF;

  IF v_edition.rundown_gate = 'approved'
     OR v_edition.status IN ('assembled', 'qa', 'awaiting_final_approval', 'approved', 'published', 'partial_publication') THEN
    RAISE EXCEPTION 'No se permite eliminar segmentos en una escaleta aprobada o en producción (%).', v_edition.code
      USING ERRCODE = '42501';
  END IF;

  -- Nivel 2: rundown_segments FOR UPDATE.
  SELECT * INTO v_seg
  FROM public.rundown_segments
  WHERE id = p_segment_id AND edition_id = p_edition_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Segmento % no encontrado en la edición %.', p_segment_id, p_edition_id
      USING ERRCODE = 'P0002';
  END IF;

  -- Si existe una cápsula referenciando rundown_segment_id (ON DELETE RESTRICT, 0007:7),
  -- PostgreSQL lanzará de forma nativa SQLSTATE 23503 (foreign_key_violation).
  DELETE FROM public.rundown_segments WHERE id = p_segment_id;

  INSERT INTO public.audit_events (
    actor_type, actor_id, action, entity_type, entity_id, version_ref, before_state, reason
  ) VALUES (
    'admin',
    v_admin_id,
    'rundown.segment_deleted',
    'rundown_segments',
    p_segment_id,
    v_edition.code,
    jsonb_build_object(
      'edition_id', p_edition_id,
      'position', v_seg.position,
      'slot_role', v_seg.slot_role,
      'section_key', v_seg.section_key
    ),
    'Eliminación de segmento vía delete_edition_rundown_segment'
  );

  RETURN p_segment_id;
END;
$$;

-- 6.4 reorder_edition_rundown_segments (§3.4 / H-11 / Bloque B)
CREATE OR REPLACE FUNCTION public.reorder_edition_rundown_segments(
  p_edition_id uuid,
  p_ordered_segment_ids uuid[]
)
RETURNS SETOF public.rundown_segments
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_admin_id uuid;
  v_edition public.editions%ROWTYPE;
  v_count int;
  v_max_pos int;
  v_base int;
  v_input_len int;
  v_distinct_input_len int;
  v_matched_count int;
  v_first_role text;
  v_last_role text;
  v_i int;
BEGIN
  v_admin_id := public.current_admin_profile_id();
  IF v_admin_id IS NULL THEN
    RAISE EXCEPTION 'Solo un administrador humano autenticado activo puede reordenar segmentos de escaleta.'
      USING ERRCODE = '42501';
  END IF;

  IF p_edition_id IS NULL THEN
    RAISE EXCEPTION 'p_edition_id no puede ser NULL.' USING ERRCODE = '22023';
  END IF;

  -- Bloque B: separación explícita de NULL vs elemento NULL vs arreglo vacío.
  IF p_ordered_segment_ids IS NULL THEN
    RAISE EXCEPTION 'p_ordered_segment_ids no puede ser NULL.' USING ERRCODE = '22023';
  END IF;

  IF EXISTS (SELECT 1 FROM unnest(p_ordered_segment_ids) AS u(seg_id) WHERE u.seg_id IS NULL) THEN
    RAISE EXCEPTION 'p_ordered_segment_ids no admite elementos NULL.' USING ERRCODE = '22023';
  END IF;

  -- Nivel 1: editions FOR UPDATE.
  SELECT * INTO v_edition
  FROM public.editions
  WHERE id = p_edition_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Edición no encontrada: %.', p_edition_id USING ERRCODE = 'P0002';
  END IF;

  IF v_edition.rundown_gate = 'approved'
     OR v_edition.status IN ('assembled', 'qa', 'awaiting_final_approval', 'approved', 'published', 'partial_publication') THEN
    RAISE EXCEPTION 'No se permite reordenar segmentos en una escaleta aprobada o en producción (%).', v_edition.code
      USING ERRCODE = '42501';
  END IF;

  -- Nivel 2: bloquear todos los segmentos de la edición en orden determinista ORDER BY id ASC.
  PERFORM 1
  FROM public.rundown_segments
  WHERE edition_id = p_edition_id
  ORDER BY id ASC
  FOR UPDATE;

  SELECT COUNT(*)::int, COALESCE(MAX(position), 0)::int
    INTO v_count, v_max_pos
  FROM public.rundown_segments
  WHERE edition_id = p_edition_id;

  -- Bloque B: una escaleta vacía (v_count = 0) NO puede reordenarse.
  IF v_count = 0 THEN
    RAISE EXCEPTION 'RUNDOWN_EMPTY_CANNOT_REORDER: no se puede reordenar una escaleta sin segmentos.'
      USING ERRCODE = '23514';
  END IF;

  v_input_len := COALESCE(cardinality(p_ordered_segment_ids), 0);
  IF v_input_len = 0 THEN
    RAISE EXCEPTION 'p_ordered_segment_ids no puede estar vacío para una escaleta con % segmentos.', v_count
      USING ERRCODE = '23514';
  END IF;

  SELECT COUNT(DISTINCT u.seg_id)::int
    INTO v_distinct_input_len
  FROM unnest(p_ordered_segment_ids) AS u(seg_id);

  IF v_input_len <> v_count OR v_distinct_input_len <> v_count THEN
    RAISE EXCEPTION 'p_ordered_segment_ids debe ser una permutación exacta sin duplicados de los % segmentos de la edición.', v_count
      USING ERRCODE = '23514';
  END IF;

  SELECT COUNT(*)::int
    INTO v_matched_count
  FROM public.rundown_segments rs
  WHERE rs.edition_id = p_edition_id
    AND rs.id = ANY(p_ordered_segment_ids);

  IF v_matched_count <> v_count THEN
    RAISE EXCEPTION 'p_ordered_segment_ids contiene segmentos inexistentes o pertenecientes a otra edición.'
      USING ERRCODE = '23514';
  END IF;

  -- Si existen opening o closing en la escaleta, deben permanecer en extremos 1 y v_count.
  SELECT slot_role INTO v_first_role
  FROM public.rundown_segments
  WHERE id = p_ordered_segment_ids[1];

  SELECT slot_role INTO v_last_role
  FROM public.rundown_segments
  WHERE id = p_ordered_segment_ids[v_count];

  IF EXISTS (SELECT 1 FROM public.rundown_segments WHERE edition_id = p_edition_id AND slot_role = 'opening')
     AND v_first_role IS DISTINCT FROM 'opening' THEN
    RAISE EXCEPTION 'El segmento opening debe permanecer en la posición 1.' USING ERRCODE = '23514';
  END IF;

  IF EXISTS (SELECT 1 FROM public.rundown_segments WHERE edition_id = p_edition_id AND slot_role = 'closing')
     AND v_last_role IS DISTINCT FROM 'closing' THEN
    RAISE EXCEPTION 'El segmento closing debe permanecer en la última posición (%).', v_count USING ERRCODE = '23514';
  END IF;

  -- H-11: offset dinámico anti-colisión con guarda anti-overflow int4 (22003).
  v_base := GREATEST(v_max_pos, v_count);
  IF (v_base::bigint + v_count::bigint) > 2147483647 THEN
    RAISE EXCEPTION 'Desbordamiento int4 al calcular desplazamiento temporal de reordenamiento (base=%, count=%).',
      v_base, v_count
      USING ERRCODE = '22003';
  END IF;

  -- Fase 1: mover a rango temporal libre [v_base + 1 .. v_base + v_count].
  FOR v_i IN 1..v_count LOOP
    UPDATE public.rundown_segments
    SET position = v_base + v_i
    WHERE id = p_ordered_segment_ids[v_i]
      AND edition_id = p_edition_id;
  END LOOP;

  -- Fase 2: consolidar posiciones finales contiguas [1 .. v_count].
  FOR v_i IN 1..v_count LOOP
    UPDATE public.rundown_segments
    SET position = v_i
    WHERE id = p_ordered_segment_ids[v_i]
      AND edition_id = p_edition_id;
  END LOOP;

  INSERT INTO public.audit_events (
    actor_type, actor_id, action, entity_type, entity_id, version_ref, after_state, reason
  ) VALUES (
    'admin',
    v_admin_id,
    'rundown.segments_reordered',
    'editions',
    p_edition_id,
    v_edition.code,
    jsonb_build_object(
      'segment_count', v_count,
      'ordered_segment_ids', to_jsonb(p_ordered_segment_ids)
    ),
    'Reordenamiento atómico vía reorder_edition_rundown_segments'
  );

  RETURN QUERY
    SELECT *
    FROM public.rundown_segments
    WHERE edition_id = p_edition_id
    ORDER BY position ASC;
END;
$$;

-- =============================================================================
-- 7. RPC STABLE de consistencia MVCC en 1 sola sentencia CTE (§8.1 / Bloque C)
--    y RPC concurrente create_next_script_version (§8.2 / 4.3)
-- =============================================================================

CREATE OR REPLACE FUNCTION public.get_edition_handoff_consistent_snapshot(
  p_edition_id uuid
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_admin_id uuid;
  v_edition_found boolean := false;
  v_has_incomplete_excerpt boolean := false;
  v_snapshot jsonb;
BEGIN
  v_admin_id := public.current_admin_profile_id();
  IF v_admin_id IS NULL THEN
    RAISE EXCEPTION 'Solo un administrador humano autenticado activo puede consultar el snapshot de handoff.'
      USING ERRCODE = '42501';
  END IF;

  IF p_edition_id IS NULL THEN
    RAISE EXCEPTION 'p_edition_id no puede ser NULL.' USING ERRCODE = '22023';
  END IF;

  -- ÚNICA sentencia SELECT basada en CTEs dentro de función STABLE:
  -- en PostgreSQL 17 bajo READ COMMITTED garantiza exactamente 1 snapshot MVCC atómico
  -- sin lecturas mezcladas entre ediciones, escaleta, guiones, aprobaciones, DOC-06 y fuentes.
  WITH
    ed AS (
      SELECT *
      FROM public.editions
      WHERE id = p_edition_id
    ),
    segs AS (
      SELECT
        rs.*,
        c.id AS character_id,
        c.code AS character_code,
        c.name AS character_name,
        c.section_key AS character_section_key,
        c.is_active AS character_is_active,
        c.initial_governance_complete AS character_initial_governance_complete,
        c.is_opener_closer AS character_is_opener_closer,
        c.can_present_tragic_news AS character_can_present_tragic_news,
        cv.version_number AS character_version_number,
        cv.spec_sha256 AS character_spec_sha256,
        cv.approval_gate AS character_version_approval_gate,
        cv.visual_ref_asset_id AS character_visual_ref_asset_id,
        cv.voice_ref_asset_id AS character_voice_ref_asset_id,
        cv.model_3d_asset_id AS character_model_3d_asset_id,
        cv.voice_profile_spec AS character_voice_profile_spec,
        cameo_c.code AS cameo_character_code,
        cameo_c.is_active AS cameo_character_is_active,
        cameo_c.initial_governance_complete AS cameo_character_initial_governance_complete,
        cameo_cv.approval_gate AS cameo_character_version_approval_gate,
        ni.title AS news_title,
        ni.summary AS news_summary,
        ni.region_scope AS news_region_scope,
        ni.suggested_section_key AS news_suggested_section_key,
        ni.is_tragic AS news_is_tragic,
        ni.lifecycle_status AS news_lifecycle_status,
        ni.selection_gate AS news_selection_gate,
        ni.selection_approval_id AS news_selection_approval_id,
        ni.content_sha256 AS news_content_sha256,
        dos.id AS dossier_id,
        dos.dossier_code,
        dos.editorial_status AS dossier_editorial_status,
        dos.current_version_number AS dossier_current_version_number,
        dos.current_version_sha256 AS dossier_current_version_sha256
      FROM public.rundown_segments rs
      JOIN ed ON ed.id = rs.edition_id
      JOIN public.character_versions cv ON cv.id = rs.character_version_id
      JOIN public.characters c ON c.id = cv.character_id
      LEFT JOIN public.character_versions cameo_cv ON cameo_cv.id = rs.cameo_character_version_id
      LEFT JOIN public.characters cameo_c ON cameo_c.id = cameo_cv.character_id
      LEFT JOIN public.news_items ni ON ni.id = rs.news_item_id
      LEFT JOIN public.editorial_dossiers dos ON dos.news_item_id = rs.news_item_id
      ORDER BY rs.position ASC
    ),
    latest_sv AS (
      SELECT sv.*
      FROM public.script_versions sv
      JOIN ed ON ed.id = sv.edition_id
      ORDER BY sv.version_number DESC
      LIMIT 1
    ),
    ref_character_versions AS (
      SELECT DISTINCT character_version_id AS cv_id FROM segs
      UNION
      SELECT DISTINCT cameo_character_version_id AS cv_id FROM segs WHERE cameo_character_version_id IS NOT NULL
    ),
    doc06_status AS (
      SELECT
        rcv.cv_id AS character_version_id,
        cv.character_id,
        c.code AS character_code,
        c.is_active,
        c.initial_governance_complete,
        cv.approval_gate,
        (
          SELECT COUNT(DISTINCT cia.review_area)::int
          FROM public.character_initial_approvals cia
          WHERE cia.character_version_id = rcv.cv_id
            AND cia.decision = 'approved'
            AND NOT EXISTS (
              SELECT 1
              FROM public.character_initial_approvals rev
              WHERE rev.revokes_initial_approval_id = cia.id
                AND rev.decision = 'revoked'
            )
        ) AS active_doc06_areas_count
      FROM ref_character_versions rcv
      JOIN public.character_versions cv ON cv.id = rcv.cv_id
      JOIN public.characters c ON c.id = cv.character_id
    ),
    ref_news AS (
      SELECT DISTINCT news_item_id, dossier_id
      FROM segs
      WHERE news_item_id IS NOT NULL
    ),
    news_selection_approvals AS (
      SELECT
        rn.news_item_id,
        ea.id AS approval_id,
        ea.decided_by,
        ea.decided_at,
        (
          ea.decision IN ('approved', 'exception_approved')
          AND NOT EXISTS (
            SELECT 1 FROM public.editorial_approvals r
            WHERE r.revokes_approval_id = ea.id AND r.decision = 'revoked'
          )
        ) AS is_active
      FROM ref_news rn
      JOIN public.news_items ni ON ni.id = rn.news_item_id
      LEFT JOIN public.editorial_approvals ea ON ea.id = ni.selection_approval_id
    ),
    dossier_sources AS (
      SELECT
        s.id,
        s.dossier_id,
        s.news_item_id,
        s.source_name,
        s.source_url,
        s.source_type,
        s.consulted_at,
        s.excerpt,
        s.reliability_tier,
        s.availability_status
      FROM public.editorial_dossier_sources s
      JOIN ref_news rn ON rn.news_item_id = s.news_item_id
      ORDER BY s.consulted_at ASC, s.id ASC
    ),
    dossier_claims AS (
      SELECT
        cl.id,
        cl.dossier_id,
        cl.news_item_id,
        cl.claim_text,
        cl.classification,
        cl.attribution,
        cl.verification_status
      FROM public.editorial_dossier_claims cl
      JOIN ref_news rn ON rn.news_item_id = cl.news_item_id
      ORDER BY cl.created_at ASC, cl.id ASC
    ),
    dossier_evidences AS (
      SELECT
        ev.id,
        ev.dossier_id,
        ev.news_item_id,
        ev.source_id,
        ev.claim_id,
        ev.evidence_type,
        ev.excerpt_or_data,
        ev.review_status
      FROM public.editorial_dossier_evidences ev
      JOIN ref_news rn ON rn.news_item_id = ev.news_item_id
      ORDER BY ev.created_at ASC, ev.id ASC
    ),
    latest_verif AS (
      SELECT DISTINCT ON (dvr.dossier_id)
        dvr.id,
        dvr.dossier_id,
        dvr.news_item_id,
        dvr.report_version,
        dvr.verification_status,
        dvr.created_at
      FROM public.dossier_verification_reports dvr
      JOIN ref_news rn ON rn.dossier_id = dvr.dossier_id
      ORDER BY dvr.dossier_id, dvr.report_version DESC
    ),
    pending_critical_updates AS (
      SELECT
        eup.id,
        eup.dossier_id,
        eup.news_item_id,
        eup.update_kind,
        eup.impact_level,
        eup.proposal_status
      FROM public.editorial_update_proposals eup
      JOIN ref_news rn ON rn.news_item_id = eup.news_item_id
      WHERE eup.proposal_status = 'propuesta'
        AND eup.impact_level IN ('critico', 'alto')
    ),
    open_corrections AS (
      SELECT
        ec.id,
        ec.news_item_id,
        ec.status,
        ec.approval_gate
      FROM public.editorial_corrections ec
      JOIN ref_news rn ON rn.news_item_id = ec.news_item_id
      WHERE ec.status IN ('proposed', 'approved')
    ),
    key_approvals AS (
      SELECT
        ea.id,
        ea.approval_scope,
        ea.decision,
        ea.decided_by,
        ea.decided_at,
        ea.target_version_number,
        ea.target_sha256,
        (
          ea.decision IN ('approved', 'exception_approved')
          AND NOT EXISTS (
            SELECT 1 FROM public.editorial_approvals r
            WHERE r.revokes_approval_id = ea.id AND r.decision = 'revoked'
          )
        ) AS is_active
      FROM public.editorial_approvals ea
      WHERE ea.id IN (
        SELECT proposal_approval_id FROM ed WHERE proposal_approval_id IS NOT NULL
        UNION
        SELECT rundown_approval_id FROM ed WHERE rundown_approval_id IS NOT NULL
        UNION
        SELECT approval_id FROM latest_sv WHERE approval_id IS NOT NULL
      )
    ),
    referenced_scenery_ids AS (
      SELECT DISTINCT (seg_elem ->> 'sceneryVersionId')::uuid AS scenery_version_id
      FROM latest_sv,
           LATERAL jsonb_array_elements(COALESCE(latest_sv.script_body -> 'segments', '[]'::jsonb)) AS seg_elem
      WHERE (seg_elem ->> 'sceneryVersionId') ~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$'
    ),
    scenery_versions AS (
      SELECT
        ssv.id AS scenery_version_id,
        ssv.scenery_item_id,
        ssi.code AS scenery_code,
        ssi.name AS scenery_name,
        ssi.lifecycle_status AS scenery_lifecycle_status,
        ssi.active_version_id AS scenery_active_version_id,
        ssv.version_number,
        ssv.visual_ref_asset_id,
        ssv.model_3d_asset_id,
        ssv.additional_ref_asset_ids,
        ssv.spec_sha256,
        ssv.approval_gate,
        ssv.approval_id,
        (
          ssv.approval_gate = 'approved'
          AND ssv.approval_id IS NOT NULL
          AND EXISTS (
            SELECT 1
            FROM public.editorial_approvals a
            WHERE a.id = ssv.approval_id
              AND a.decision = 'approved'
              AND NOT EXISTS (
                SELECT 1 FROM public.editorial_approvals r
                WHERE r.revokes_approval_id = a.id AND r.decision = 'revoked'
              )
          )
        ) AS is_approval_active
      FROM referenced_scenery_ids rsi
      JOIN public.studio_scenery_versions ssv ON ssv.id = rsi.scenery_version_id
      JOIN public.studio_scenery_items ssi ON ssi.id = ssv.scenery_item_id
    )
  SELECT
    EXISTS (SELECT 1 FROM ed),
    EXISTS (
      SELECT 1
      FROM dossier_sources ds
      WHERE ds.excerpt IS NULL OR length(trim(ds.excerpt)) = 0
    ),
    jsonb_build_object(
      'mvccSnapshot', pg_catalog.pg_current_snapshot()::text,
      'edition', (SELECT to_jsonb(ed.*) FROM ed),
      'segments', COALESCE((SELECT jsonb_agg(to_jsonb(segs.*) ORDER BY segs.position ASC) FROM segs), '[]'::jsonb),
      'latestScriptVersion', (SELECT to_jsonb(latest_sv.*) FROM latest_sv),
      'approvals', COALESCE((SELECT jsonb_agg(to_jsonb(key_approvals.*)) FROM key_approvals), '[]'::jsonb),
      'characterDoc06', COALESCE((SELECT jsonb_agg(to_jsonb(doc06_status.*)) FROM doc06_status), '[]'::jsonb),
      'newsSelectionApprovals', COALESCE((SELECT jsonb_agg(to_jsonb(news_selection_approvals.*)) FROM news_selection_approvals), '[]'::jsonb),
      'dossierSources', COALESCE((SELECT jsonb_agg(to_jsonb(dossier_sources.*)) FROM dossier_sources), '[]'::jsonb),
      'dossierClaims', COALESCE((SELECT jsonb_agg(to_jsonb(dossier_claims.*)) FROM dossier_claims), '[]'::jsonb),
      'dossierEvidences', COALESCE((SELECT jsonb_agg(to_jsonb(dossier_evidences.*)) FROM dossier_evidences), '[]'::jsonb),
      'verificationReports', COALESCE((SELECT jsonb_agg(to_jsonb(latest_verif.*)) FROM latest_verif), '[]'::jsonb),
      'pendingCriticalUpdates', COALESCE((SELECT jsonb_agg(to_jsonb(pending_critical_updates.*)) FROM pending_critical_updates), '[]'::jsonb),
      'openCorrections', COALESCE((SELECT jsonb_agg(to_jsonb(open_corrections.*)) FROM open_corrections), '[]'::jsonb),
      'sceneryVersions', COALESCE((SELECT jsonb_agg(to_jsonb(scenery_versions.*)) FROM scenery_versions), '[]'::jsonb)
    )
  INTO v_edition_found, v_has_incomplete_excerpt, v_snapshot;

  IF NOT v_edition_found THEN
    RAISE EXCEPTION 'Edición no encontrada: %.', p_edition_id USING ERRCODE = 'P0002';
  END IF;

  IF v_has_incomplete_excerpt THEN
    RAISE EXCEPTION 'INCOMPLETE_SOURCE_EXCERPT: existe una fuente referenciada en el expediente con excerpt nulo o vacío.'
      USING ERRCODE = '23514';
  END IF;

  RETURN v_snapshot;
END;
$$;

-- 7.2 create_next_script_version (§8.2 / 4.3)
CREATE OR REPLACE FUNCTION public.create_next_script_version(
  p_edition_id uuid,
  p_expected_parent_version_id uuid,
  p_script_body jsonb,
  p_content_sha256 text,
  p_produced_by_job_id uuid DEFAULT NULL
)
RETURNS public.script_versions
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_admin_id uuid;
  v_edition public.editions%ROWTYPE;
  v_latest public.script_versions%ROWTYPE;
  v_next_ver int;
  v_inserted public.script_versions%ROWTYPE;
BEGIN
  v_admin_id := public.current_admin_profile_id();
  IF v_admin_id IS NULL THEN
    RAISE EXCEPTION 'Solo un administrador humano autenticado activo puede crear versiones de guion.'
      USING ERRCODE = '42501';
  END IF;

  IF p_edition_id IS NULL OR p_script_body IS NULL OR jsonb_typeof(p_script_body) <> 'object' THEN
    RAISE EXCEPTION 'p_edition_id y p_script_body (objeto JSONB) son obligatorios.'
      USING ERRCODE = '22023';
  END IF;

  IF p_content_sha256 IS NULL OR NOT public.is_valid_sha256(p_content_sha256) THEN
    RAISE EXCEPTION 'p_content_sha256 debe ser un SHA-256 hexadecimal válido de 64 caracteres.'
      USING ERRCODE = '23514';
  END IF;

  -- Nivel 1: editions FOR UPDATE.
  SELECT * INTO v_edition
  FROM public.editions
  WHERE id = p_edition_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Edición no encontrada: %.', p_edition_id USING ERRCODE = 'P0002';
  END IF;

  -- Nivel 2: última script_version FOR UPDATE.
  SELECT * INTO v_latest
  FROM public.script_versions
  WHERE edition_id = p_edition_id
  ORDER BY version_number DESC
  LIMIT 1
  FOR UPDATE;

  IF v_latest.id IS DISTINCT FROM p_expected_parent_version_id THEN
    RAISE EXCEPTION 'STALE_PARENT_SCRIPT_VERSION: versión padre esperada (%) no coincide con la versión más reciente (%).',
      COALESCE(p_expected_parent_version_id::text, 'NULL'),
      COALESCE(v_latest.id::text, 'NULL')
      USING ERRCODE = '23514';
  END IF;

  IF v_latest.id IS NOT NULL THEN
    UPDATE public.script_versions
    SET lifecycle_status = 'superseded'
    WHERE edition_id = p_edition_id
      AND lifecycle_status <> 'superseded';
  END IF;

  v_next_ver := COALESCE(v_latest.version_number, 0) + 1;

  INSERT INTO public.script_versions (
    edition_id,
    version_number,
    parent_version_id,
    script_body,
    content_sha256,
    lifecycle_status,
    approval_gate,
    approval_id,
    produced_by_job_id,
    created_by
  ) VALUES (
    p_edition_id,
    v_next_ver,
    v_latest.id,
    p_script_body,
    p_content_sha256,
    'awaiting_approval',
    'awaiting_approval',
    NULL,
    p_produced_by_job_id,
    v_admin_id
  )
  RETURNING * INTO v_inserted;

  INSERT INTO public.audit_events (
    actor_type, actor_id, action, entity_type, entity_id, version_ref, after_state, reason
  ) VALUES (
    'admin',
    v_admin_id,
    'script.version_created',
    'script_versions',
    v_inserted.id,
    v_inserted.content_sha256,
    jsonb_build_object(
      'edition_id', p_edition_id,
      'version_number', v_inserted.version_number,
      'parent_version_id', v_inserted.parent_version_id
    ),
    'Creación atómica de versión de guion vía create_next_script_version'
  );

  RETURN v_inserted;
END;
$$;

-- =============================================================================
-- 8. CAPA 1 y CAPA 2 (ACL mínima) + alineación Capa 3 RLS en rundown_segments
-- =============================================================================

-- Alternativa A: revocar DML directo sobre rundown_segments para todos los roles de aplicación.
REVOKE ALL ON public.rundown_segments FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT ON public.rundown_segments TO authenticated, service_role;

-- Alinear políticas RLS de rundown_segments 1:1 con Capa 1 (SELECT exclusivo para authenticated admin).
DROP POLICY IF EXISTS rundown_segments_admin_insert ON public.rundown_segments;
DROP POLICY IF EXISTS rundown_segments_admin_update ON public.rundown_segments;
DROP POLICY IF EXISTS rundown_segments_admin_delete ON public.rundown_segments;

-- Revocar EXECUTE de PUBLIC, anon, authenticated y service_role sobre todas las funciones tocadas/creadas.
REVOKE ALL ON FUNCTION
  public.validate_edition_rundown_roster(uuid),
  public.guard_rundown_segments_rules(),
  public.guard_rundown_segments_lock(),
  public.guard_governable_approval_columns(),
  public.guard_editorial_approval_insert(),
  public.record_editorial_decision(text, uuid, text, int, text, text),
  public.revoke_editorial_approval(uuid, text),
  public.create_edition_rundown_segment(uuid, int, text, text, uuid, int, text, text, uuid, uuid, text),
  public.update_edition_rundown_segment(uuid, uuid, timestamptz, text, text, uuid, int, text, text, uuid, uuid, text),
  public.delete_edition_rundown_segment(uuid, uuid),
  public.reorder_edition_rundown_segments(uuid, uuid[]),
  public.get_edition_handoff_consistent_snapshot(uuid),
  public.create_next_script_version(uuid, uuid, jsonb, text, uuid)
FROM PUBLIC, anon, authenticated, service_role;

-- Helper de solo lectura (conserva matriz de 0009:104).
GRANT EXECUTE ON FUNCTION
  public.validate_edition_rundown_roster(uuid)
TO authenticated, service_role;

-- RPCs humanas y editoriales: EXECUTE exclusivo para authenticated (0 entradas para PUBLIC/anon/service_role).
GRANT EXECUTE ON FUNCTION
  public.record_editorial_decision(text, uuid, text, int, text, text),
  public.revoke_editorial_approval(uuid, text),
  public.create_edition_rundown_segment(uuid, int, text, text, uuid, int, text, text, uuid, uuid, text),
  public.update_edition_rundown_segment(uuid, uuid, timestamptz, text, text, uuid, int, text, text, uuid, uuid, text),
  public.delete_edition_rundown_segment(uuid, uuid),
  public.reorder_edition_rundown_segments(uuid, uuid[]),
  public.get_edition_handoff_consistent_snapshot(uuid),
  public.create_next_script_version(uuid, uuid, jsonb, text, uuid)
TO authenticated;

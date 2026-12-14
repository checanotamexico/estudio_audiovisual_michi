-- 0008_approvals_packages_and_publications.sql
-- US-005 Anillo 1: Paquetes sellados, libro de aprobaciones, destinos, publicaciones y correcciones (6 tablas -> 24 total Anillo 1).

CREATE TABLE public.approval_packages (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  edition_id uuid NOT NULL REFERENCES public.editions(id) ON DELETE RESTRICT,
  -- Nullable durante construcción intra-transacción en create_and_seal_approval_package();
  -- garantizado NOT NULL y coincidente al COMMIT por CONSTRAINT TRIGGER diferido (sin GUCs).
  package_sha256 text CHECK (package_sha256 IS NULL OR public.is_valid_sha256(package_sha256)),
  sealed_at timestamptz,
  approval_gate text NOT NULL DEFAULT 'awaiting_approval' CHECK (
    approval_gate IN ('awaiting_approval', 'approved', 'rejected')
  ),
  -- FK diferible hacia editorial_approvals agregada al final de esta migración.
  approval_id uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (approval_gate <> 'approved' OR (approval_id IS NOT NULL AND sealed_at IS NOT NULL AND package_sha256 IS NOT NULL))
);

CREATE INDEX idx_approval_packages_edition
  ON public.approval_packages (edition_id, created_at DESC);

CREATE TABLE public.approval_package_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  package_id uuid NOT NULL REFERENCES public.approval_packages(id) ON DELETE RESTRICT,
  capsule_version_id uuid REFERENCES public.capsule_versions(id) ON DELETE RESTRICT,
  deliverable_version_id uuid REFERENCES public.deliverable_versions(id) ON DELETE RESTRICT,
  item_version_number int NOT NULL CHECK (item_version_number >= 1),
  item_sha256 text NOT NULL CHECK (public.is_valid_sha256(item_sha256)),
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (pg_catalog.num_nonnulls(capsule_version_id, deliverable_version_id) = 1)
);

CREATE UNIQUE INDEX uq_approval_pkg_items_capsule
  ON public.approval_package_items (package_id, capsule_version_id)
  WHERE capsule_version_id IS NOT NULL;

CREATE UNIQUE INDEX uq_approval_pkg_items_deliverable
  ON public.approval_package_items (package_id, deliverable_version_id)
  WHERE deliverable_version_id IS NOT NULL;

CREATE TRIGGER trg_approval_package_items_append_only
  BEFORE UPDATE OR DELETE ON public.approval_package_items
  FOR EACH ROW
  EXECUTE FUNCTION public.enforce_append_only();

CREATE TABLE public.publication_targets (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  channel_code text NOT NULL UNIQUE CHECK (length(trim(channel_code)) > 0),
  platform text NOT NULL CHECK (platform IN ('web', 'facebook', 'tiktok', 'youtube', 'instagram')),
  priority_order int NOT NULL UNIQUE CHECK (priority_order BETWEEN 1 AND 5),
  display_name text NOT NULL CHECK (length(trim(display_name)) > 0),
  format_contract text NOT NULL CHECK (length(trim(format_contract)) > 0),
  integration_stage text NOT NULL DEFAULT 'designed' CHECK (
    integration_stage IN ('designed', 'configured', 'tested', 'production')
  ),
  api_limitations jsonb NOT NULL DEFAULT '{}'::jsonb,
  non_secret_config jsonb NOT NULL DEFAULT '{}'::jsonb,
  is_active boolean NOT NULL DEFAULT false,
  -- Nullable solo para semilla inicial priorizada 1..5.
  updated_by uuid REFERENCES public.admin_profiles(id) ON DELETE RESTRICT,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TRIGGER trg_publication_targets_updated_at
  BEFORE UPDATE ON public.publication_targets
  FOR EACH ROW
  EXECUTE FUNCTION public.set_updated_at();

-- Semilla priorizada de los 5 canales (PRD Decisión 4: Web -> Facebook -> TikTok -> YouTube -> Instagram).
INSERT INTO public.publication_targets (
  channel_code, platform, priority_order, display_name, format_contract, integration_stage, is_active, updated_by
) VALUES
  ('web-portal', 'web', 1, 'Portal Web El Michinoticiero', 'master_16x9', 'designed', false, NULL),
  ('facebook-main', 'facebook', 2, 'Facebook Oficial', 'master_16x9', 'designed', false, NULL),
  ('tiktok-main', 'tiktok', 3, 'TikTok Oficial', 'vertical_9x16', 'designed', false, NULL),
  ('youtube-main', 'youtube', 4, 'YouTube Oficial', 'master_16x9', 'designed', false, NULL),
  ('instagram-main', 'instagram', 5, 'Instagram Reels', 'vertical_9x16', 'designed', false, NULL)
ON CONFLICT (channel_code) DO NOTHING;

CREATE TABLE public.publications (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  deliverable_version_id uuid NOT NULL REFERENCES public.deliverable_versions(id) ON DELETE RESTRICT,
  target_id uuid NOT NULL REFERENCES public.publication_targets(id) ON DELETE RESTRICT,
  -- FKs diferibles hacia editorial_approvals agregadas al final de esta migración.
  final_approval_id uuid NOT NULL,
  revocation_approval_id uuid,
  idempotency_key text NOT NULL UNIQUE CHECK (length(trim(idempotency_key)) > 0),
  status text NOT NULL DEFAULT 'prepared' CHECK (
    status IN (
      'prepared', 'authorized', 'dispatch_claimed', 'dispatching_http',
      'reconciliation_required', 'published', 'published_after_revocation',
      'retrying', 'error', 'cancelled'
    )
  ),
  scheduled_for timestamptz,
  dispatch_job_id uuid REFERENCES public.production_jobs(id) ON DELETE RESTRICT,
  dispatch_fencing_token uuid,
  dispatch_started_at timestamptz,
  reconciliation_reason text,
  reconciled_at timestamptz,
  external_post_id text,
  external_url text,
  evidence_asset_id uuid REFERENCES public.media_assets(id) ON DELETE RESTRICT,
  attempt_count int NOT NULL DEFAULT 0 CHECK (attempt_count >= 0),
  last_error text,
  revocation_requested_at timestamptz,
  post_publish_revocation boolean NOT NULL DEFAULT false,
  manual_takedown_recorded_at timestamptz,
  manual_takedown_evidence_asset_id uuid REFERENCES public.media_assets(id) ON DELETE RESTRICT,
  published_at timestamptz,
  created_by uuid NOT NULL REFERENCES public.admin_profiles(id) ON DELETE RESTRICT,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (status <> 'published_after_revocation' OR (post_publish_revocation = true AND revocation_approval_id IS NOT NULL)),
  CHECK (status <> 'dispatching_http' OR dispatch_started_at IS NOT NULL)
);

CREATE UNIQUE INDEX uq_publications_active_deliverable_target
  ON public.publications (deliverable_version_id, target_id)
  WHERE status <> 'cancelled';

CREATE INDEX idx_publications_status_schedule
  ON public.publications (status, scheduled_for);

CREATE TRIGGER trg_publications_updated_at
  BEFORE UPDATE ON public.publications
  FOR EACH ROW
  EXECUTE FUNCTION public.set_updated_at();

CREATE TABLE public.editorial_corrections (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  news_item_id uuid NOT NULL REFERENCES public.news_items(id) ON DELETE RESTRICT,
  affected_publication_id uuid REFERENCES public.publications(id) ON DELETE RESTRICT,
  detected_update_summary text NOT NULL CHECK (length(trim(detected_update_summary)) > 0),
  proposed_action text NOT NULL CHECK (length(trim(proposed_action)) > 0),
  status text NOT NULL DEFAULT 'proposed' CHECK (
    status IN ('proposed', 'approved', 'applied', 'dismissed')
  ),
  approval_gate text NOT NULL DEFAULT 'awaiting_approval' CHECK (
    approval_gate IN ('awaiting_approval', 'approved', 'rejected')
  ),
  -- FK diferible hacia editorial_approvals agregada al final de esta migración.
  approval_id uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (approval_gate <> 'approved' OR approval_id IS NOT NULL)
);

CREATE TRIGGER trg_editorial_corrections_updated_at
  BEFORE UPDATE ON public.editorial_corrections
  FOR EACH ROW
  EXECUTE FUNCTION public.set_updated_at();

-- Libro mayor inmutable (append-only) de aprobaciones humanas (9 FKs exclusivas de Anillo 1; cero reply_draft_id aquí).
CREATE TABLE public.editorial_approvals (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  approval_scope text NOT NULL,
  news_item_id uuid REFERENCES public.news_items(id) ON DELETE RESTRICT,
  edition_id uuid REFERENCES public.editions(id) ON DELETE RESTRICT,
  character_version_id uuid REFERENCES public.character_versions(id) ON DELETE RESTRICT,
  script_version_id uuid REFERENCES public.script_versions(id) ON DELETE RESTRICT,
  capsule_version_id uuid REFERENCES public.capsule_versions(id) ON DELETE RESTRICT,
  deliverable_version_id uuid REFERENCES public.deliverable_versions(id) ON DELETE RESTRICT,
  approval_package_id uuid REFERENCES public.approval_packages(id) ON DELETE RESTRICT,
  qa_check_id uuid REFERENCES public.qa_checks(id) ON DELETE RESTRICT,
  editorial_correction_id uuid REFERENCES public.editorial_corrections(id) ON DELETE RESTRICT,
  revokes_approval_id uuid REFERENCES public.editorial_approvals(id) ON DELETE RESTRICT,
  target_version_number int CHECK (target_version_number IS NULL OR target_version_number >= 1),
  target_sha256 text CHECK (target_sha256 IS NULL OR public.is_valid_sha256(target_sha256)),
  decision text NOT NULL CHECK (decision IN ('approved', 'rejected', 'revoked', 'exception_approved')),
  decided_by uuid NOT NULL REFERENCES public.admin_profiles(id) ON DELETE RESTRICT,
  decided_at timestamptz NOT NULL DEFAULT now(),
  rationale text,
  CONSTRAINT chk_editorial_approvals_scope CHECK (
    approval_scope IN (
      'news_selection', 'edition_proposal', 'edition_rundown',
      'character_version', 'script_version', 'capsule_version',
      'deliverable_final', 'approval_package', 'qa_exception', 'editorial_correction'
    )
  ),
  CONSTRAINT chk_editorial_approvals_single_target CHECK (
    pg_catalog.num_nonnulls(
      news_item_id, edition_id, character_version_id, script_version_id,
      capsule_version_id, deliverable_version_id, approval_package_id,
      qa_check_id, editorial_correction_id
    ) = 1
  ),
  CHECK ((decision = 'revoked') = (revokes_approval_id IS NOT NULL)),
  CHECK (revokes_approval_id IS NULL OR revokes_approval_id <> id),
  CHECK (
    decision NOT IN ('rejected', 'revoked', 'exception_approved')
    OR (rationale IS NOT NULL AND length(trim(rationale)) > 0)
  ),
  CHECK (
    approval_scope NOT IN ('character_version', 'script_version', 'capsule_version', 'deliverable_final')
    OR (target_version_number IS NOT NULL AND target_sha256 IS NOT NULL)
  ),
  CHECK (
    approval_scope <> 'approval_package'
    OR target_sha256 IS NOT NULL
  )
);

CREATE UNIQUE INDEX uq_editorial_approvals_single_revocation
  ON public.editorial_approvals (revokes_approval_id)
  WHERE revokes_approval_id IS NOT NULL;

CREATE INDEX idx_editorial_approvals_deliverable
  ON public.editorial_approvals (deliverable_version_id, decided_at DESC)
  WHERE deliverable_version_id IS NOT NULL;

CREATE INDEX idx_editorial_approvals_package
  ON public.editorial_approvals (approval_package_id, decided_at DESC)
  WHERE approval_package_id IS NOT NULL;

CREATE TRIGGER trg_editorial_approvals_append_only
  BEFORE UPDATE OR DELETE ON public.editorial_approvals
  FOR EACH ROW
  EXECUTE FUNCTION public.enforce_append_only();

-- Las 12 FKs de retorno hacia editorial_approvals (DEFERRABLE INITIALLY DEFERRED — C-06).
ALTER TABLE public.character_versions
  ADD CONSTRAINT fk_character_versions_approval
  FOREIGN KEY (approval_id) REFERENCES public.editorial_approvals(id) ON DELETE RESTRICT DEFERRABLE INITIALLY DEFERRED;

ALTER TABLE public.news_items
  ADD CONSTRAINT fk_news_items_selection_approval
  FOREIGN KEY (selection_approval_id) REFERENCES public.editorial_approvals(id) ON DELETE RESTRICT DEFERRABLE INITIALLY DEFERRED;

ALTER TABLE public.editions
  ADD CONSTRAINT fk_editions_proposal_approval
  FOREIGN KEY (proposal_approval_id) REFERENCES public.editorial_approvals(id) ON DELETE RESTRICT DEFERRABLE INITIALLY DEFERRED;

ALTER TABLE public.editions
  ADD CONSTRAINT fk_editions_rundown_approval
  FOREIGN KEY (rundown_approval_id) REFERENCES public.editorial_approvals(id) ON DELETE RESTRICT DEFERRABLE INITIALLY DEFERRED;

ALTER TABLE public.script_versions
  ADD CONSTRAINT fk_script_versions_approval
  FOREIGN KEY (approval_id) REFERENCES public.editorial_approvals(id) ON DELETE RESTRICT DEFERRABLE INITIALLY DEFERRED;

ALTER TABLE public.capsule_versions
  ADD CONSTRAINT fk_capsule_versions_approval
  FOREIGN KEY (approval_id) REFERENCES public.editorial_approvals(id) ON DELETE RESTRICT DEFERRABLE INITIALLY DEFERRED;

ALTER TABLE public.deliverable_versions
  ADD CONSTRAINT fk_deliverable_versions_final_approval
  FOREIGN KEY (final_approval_id) REFERENCES public.editorial_approvals(id) ON DELETE RESTRICT DEFERRABLE INITIALLY DEFERRED;

ALTER TABLE public.qa_checks
  ADD CONSTRAINT fk_qa_checks_exception_approval
  FOREIGN KEY (exception_approval_id) REFERENCES public.editorial_approvals(id) ON DELETE RESTRICT DEFERRABLE INITIALLY DEFERRED;

ALTER TABLE public.approval_packages
  ADD CONSTRAINT fk_approval_packages_approval
  FOREIGN KEY (approval_id) REFERENCES public.editorial_approvals(id) ON DELETE RESTRICT DEFERRABLE INITIALLY DEFERRED;

ALTER TABLE public.editorial_corrections
  ADD CONSTRAINT fk_editorial_corrections_approval
  FOREIGN KEY (approval_id) REFERENCES public.editorial_approvals(id) ON DELETE RESTRICT DEFERRABLE INITIALLY DEFERRED;

ALTER TABLE public.publications
  ADD CONSTRAINT fk_publications_final_approval
  FOREIGN KEY (final_approval_id) REFERENCES public.editorial_approvals(id) ON DELETE RESTRICT DEFERRABLE INITIALLY DEFERRED;

ALTER TABLE public.publications
  ADD CONSTRAINT fk_publications_revocation_approval
  FOREIGN KEY (revocation_approval_id) REFERENCES public.editorial_approvals(id) ON DELETE RESTRICT DEFERRABLE INITIALLY DEFERRED;

-- =============================================================================
-- Paquetes sellados atómicamente (sin variables de sesión app.*)
-- =============================================================================

CREATE OR REPLACE FUNCTION public.compute_approval_package_sha256(p_package_id uuid)
RETURNS text
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
  SELECT pg_catalog.encode(
    extensions.digest(
      pg_catalog.convert_to(
        COALESCE((
          SELECT string_agg(
            CASE
              WHEN capsule_version_id IS NOT NULL THEN 'capsule:' || capsule_version_id::text
              ELSE 'deliverable:' || deliverable_version_id::text
            END || ':' || item_version_number::text || ':' || item_sha256,
            '|' ORDER BY
              CASE WHEN capsule_version_id IS NOT NULL THEN 'capsule:' || capsule_version_id::text
                   ELSE 'deliverable:' || deliverable_version_id::text END
          )
          FROM public.approval_package_items
          WHERE package_id = p_package_id
        ), ''),
        'UTF8'
      ),
      'sha256'
    ),
    'hex'
  );
$$;

CREATE OR REPLACE FUNCTION public.guard_approval_package_items_insert()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_pkg public.approval_packages%ROWTYPE;
  v_item_edition uuid;
  v_ver int;
  v_sha text;
BEGIN
  SELECT * INTO v_pkg FROM public.approval_packages WHERE id = NEW.package_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Paquete no encontrado: %.', NEW.package_id USING ERRCODE = '23503';
  END IF;

  IF v_pkg.sealed_at IS NOT NULL THEN
    RAISE EXCEPTION 'No se pueden agregar elementos a un approval_package ya sellado (%).', NEW.package_id
      USING ERRCODE = '42501';
  END IF;

  IF NEW.capsule_version_id IS NOT NULL THEN
    SELECT c.edition_id, cv.version_number, cv.content_sha256
      INTO v_item_edition, v_ver, v_sha
    FROM public.capsule_versions cv
    JOIN public.capsules c ON c.id = cv.capsule_id
    WHERE cv.id = NEW.capsule_version_id;
  ELSE
    SELECT dv.edition_id, dv.version_number, dv.content_sha256
      INTO v_item_edition, v_ver, v_sha
    FROM public.deliverable_versions dv
    WHERE dv.id = NEW.deliverable_version_id;
  END IF;

  IF v_item_edition IS DISTINCT FROM v_pkg.edition_id THEN
    RAISE EXCEPTION 'Todos los ítems de un approval_package deben pertenecer a la misma edición.'
      USING ERRCODE = '23514';
  END IF;

  IF NEW.item_version_number IS DISTINCT FROM v_ver OR NEW.item_sha256 IS DISTINCT FROM v_sha THEN
    RAISE EXCEPTION 'item_version_number o item_sha256 no coincide con la versión real en base de datos.'
      USING ERRCODE = '23514';
  END IF;

  RETURN NEW;
END;
$$;

CREATE TRIGGER trg_approval_package_items_insert
  BEFORE INSERT ON public.approval_package_items
  FOR EACH ROW
  EXECUTE FUNCTION public.guard_approval_package_items_insert();

CREATE OR REPLACE FUNCTION public.guard_approval_packages_immutability()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public
AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'No se permite eliminar approval_packages.' USING ERRCODE = '42501';
  END IF;

  IF NEW.edition_id IS DISTINCT FROM OLD.edition_id
     OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
    RAISE EXCEPTION 'edition_id y created_at de approval_packages son inmutables.' USING ERRCODE = '42501';
  END IF;

  IF OLD.sealed_at IS NOT NULL THEN
    IF NEW.sealed_at IS DISTINCT FROM OLD.sealed_at
       OR NEW.package_sha256 IS DISTINCT FROM OLD.package_sha256 THEN
      RAISE EXCEPTION 'Un approval_package sellado es inmutable en sealed_at y package_sha256.'
        USING ERRCODE = '42501';
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

CREATE TRIGGER trg_approval_packages_immutability
  BEFORE UPDATE OR DELETE ON public.approval_packages
  FOR EACH ROW
  EXECUTE FUNCTION public.guard_approval_packages_immutability();

-- CONSTRAINT TRIGGER diferido al COMMIT: impide confirmar cualquier paquete sin sellar, vacío o con hash incoherente.
CREATE OR REPLACE FUNCTION public.enforce_package_sealed_at_commit()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_pkg public.approval_packages%ROWTYPE;
  v_item_count int;
  v_expected_sha text;
BEGIN
  SELECT * INTO v_pkg FROM public.approval_packages WHERE id = NEW.id;
  IF NOT FOUND THEN
    RETURN NULL;
  END IF;

  SELECT COUNT(*) INTO v_item_count
  FROM public.approval_package_items
  WHERE package_id = v_pkg.id;

  IF v_pkg.sealed_at IS NULL OR v_pkg.package_sha256 IS NULL OR v_item_count < 1 THEN
    RAISE EXCEPTION 'Todo approval_package debe quedar sellado con al menos 1 ítem y package_sha256 válido al COMMIT.'
      USING ERRCODE = '23514';
  END IF;

  v_expected_sha := public.compute_approval_package_sha256(v_pkg.id);
  IF v_pkg.package_sha256 IS DISTINCT FROM v_expected_sha THEN
    RAISE EXCEPTION 'package_sha256 no coincide con el hash determinista de approval_package_items.'
      USING ERRCODE = '23514';
  END IF;

  RETURN NULL;
END;
$$;

CREATE CONSTRAINT TRIGGER trg_approval_packages_sealed_at_commit
  AFTER INSERT OR UPDATE ON public.approval_packages
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW
  EXECUTE FUNCTION public.enforce_package_sealed_at_commit();

-- Función autorizada para crear y sellar paquetes en una sola transacción (sin GUCs).
CREATE OR REPLACE FUNCTION public.create_and_seal_approval_package(
  p_edition_id uuid,
  p_items jsonb
)
RETURNS public.approval_packages
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_pkg_id uuid;
  v_item jsonb;
  v_kind text;
  v_target_id uuid;
  v_ver int;
  v_sha text;
  v_pkg_sha text;
  v_result public.approval_packages%ROWTYPE;
BEGIN
  IF p_items IS NULL OR jsonb_typeof(p_items) <> 'array' OR jsonb_array_length(p_items) < 1 THEN
    RAISE EXCEPTION 'p_items debe ser un arreglo JSONB con al menos un elemento.' USING ERRCODE = '22023';
  END IF;

  -- Permitido para admin autenticado o worker confiable (solo crea en awaiting_approval; nunca aprueba).
  IF NOT public.is_active_admin() AND public.current_jwt_role() <> 'service_role' THEN
    RAISE EXCEPTION 'No autorizado para crear approval_packages.' USING ERRCODE = '42501';
  END IF;

  INSERT INTO public.approval_packages (edition_id)
  VALUES (p_edition_id)
  RETURNING id INTO v_pkg_id;

  FOR v_item IN SELECT * FROM jsonb_array_elements(p_items)
  LOOP
    v_kind := v_item ->> 'kind';
    v_target_id := (v_item ->> 'id')::uuid;

    IF v_kind = 'capsule_version' THEN
      SELECT version_number, content_sha256 INTO v_ver, v_sha
      FROM public.capsule_versions WHERE id = v_target_id;
      IF NOT FOUND THEN
        RAISE EXCEPTION 'capsule_version no encontrada: %.', v_target_id USING ERRCODE = '23503';
      END IF;
      INSERT INTO public.approval_package_items (
        package_id, capsule_version_id, item_version_number, item_sha256
      ) VALUES (v_pkg_id, v_target_id, v_ver, v_sha);
    ELSIF v_kind = 'deliverable_version' THEN
      SELECT version_number, content_sha256 INTO v_ver, v_sha
      FROM public.deliverable_versions WHERE id = v_target_id;
      IF NOT FOUND THEN
        RAISE EXCEPTION 'deliverable_version no encontrada: %.', v_target_id USING ERRCODE = '23503';
      END IF;
      INSERT INTO public.approval_package_items (
        package_id, deliverable_version_id, item_version_number, item_sha256
      ) VALUES (v_pkg_id, v_target_id, v_ver, v_sha);
    ELSE
      RAISE EXCEPTION 'Tipo de ítem inválido en paquete: %.', COALESCE(v_kind, 'NULL') USING ERRCODE = '22023';
    END IF;
  END LOOP;

  v_pkg_sha := public.compute_approval_package_sha256(v_pkg_id);

  UPDATE public.approval_packages
  SET package_sha256 = v_pkg_sha,
      sealed_at = now()
  WHERE id = v_pkg_id
  RETURNING * INTO v_result;

  RETURN v_result;
END;
$$;

-- =============================================================================
-- Helpers de vigencia de aprobaciones, QA y DOC-06
-- =============================================================================

CREATE OR REPLACE FUNCTION public.is_editorial_approval_active(p_approval_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.editorial_approvals a
    WHERE a.id = p_approval_id
      AND a.decision IN ('approved', 'exception_approved')
      AND NOT EXISTS (
        SELECT 1
        FROM public.editorial_approvals r
        WHERE r.revokes_approval_id = a.id
          AND r.decision = 'revoked'
      )
  );
$$;

CREATE OR REPLACE FUNCTION public.deliverable_has_unresolved_blocking_qa(p_deliverable_version_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.qa_checks q
    WHERE q.deliverable_version_id = p_deliverable_version_id
      AND q.severity = 'blocking'
      AND q.result IN ('failed', 'error')
      AND (
        q.exception_approval_id IS NULL
        OR NOT public.is_editorial_approval_active(q.exception_approval_id)
      )
  );
$$;

CREATE OR REPLACE FUNCTION public.deliverable_has_valid_doc06_characters(p_deliverable_version_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
  SELECT NOT EXISTS (
    SELECT 1
    FROM public.deliverable_versions dv
    CROSS JOIN LATERAL unnest(dv.included_capsule_version_ids) AS cap_ver_id
    JOIN public.capsule_versions cv ON cv.id = cap_ver_id
    WHERE dv.id = p_deliverable_version_id
      AND NOT public.is_character_version_production_ready(cv.character_version_id)
  );
$$;

-- =============================================================================
-- Triggers de autorización sin GUCs app.* (Capas D)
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
  v_edition public.editions%ROWTYPE;
  v_pkg public.approval_packages%ROWTYPE;
  v_revoked_row public.editorial_approvals%ROWTYPE;
  v_item record;
BEGIN
  -- 1. Validación estricta de identidad humana autenticada (bloquea service_role/BYPASSRLS y anon).
  v_admin_id := public.current_admin_profile_id();
  IF v_admin_id IS NULL OR NEW.decided_by IS DISTINCT FROM v_admin_id THEN
    RAISE EXCEPTION 'Solo un administrador humano autenticado activo puede registrar editorial_approvals.'
      USING ERRCODE = '42501';
  END IF;

  -- 2. Validación de correspondencia exacta entre approval_scope y columna FK.
  IF (NEW.approval_scope = 'news_selection' AND NEW.news_item_id IS NULL)
     OR (NEW.approval_scope IN ('edition_proposal', 'edition_rundown') AND NEW.edition_id IS NULL)
     OR (NEW.approval_scope = 'character_version' AND NEW.character_version_id IS NULL)
     OR (NEW.approval_scope = 'script_version' AND NEW.script_version_id IS NULL)
     OR (NEW.approval_scope = 'capsule_version' AND NEW.capsule_version_id IS NULL)
     OR (NEW.approval_scope = 'deliverable_final' AND NEW.deliverable_version_id IS NULL)
     OR (NEW.approval_scope = 'approval_package' AND NEW.approval_package_id IS NULL)
     OR (NEW.approval_scope = 'qa_exception' AND NEW.qa_check_id IS NULL)
     OR (NEW.approval_scope = 'editorial_correction' AND NEW.editorial_correction_id IS NULL) THEN
    RAISE EXCEPTION 'approval_scope (%) no coincide con la columna FK no nula.', NEW.approval_scope
      USING ERRCODE = '23514';
  END IF;

  -- 3. Validación criptográfica exacta de versión y SHA-256 contra estado real en DB.
  IF NEW.approval_scope = 'character_version' THEN
    SELECT version_number, spec_sha256 INTO v_expected_ver, v_expected_sha
    FROM public.character_versions WHERE id = NEW.character_version_id;
    IF NEW.target_version_number IS DISTINCT FROM v_expected_ver
       OR NEW.target_sha256 IS DISTINCT FROM v_expected_sha THEN
      RAISE EXCEPTION 'Versión o spec_sha256 no coincide con character_versions.' USING ERRCODE = '23514';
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

      FOR v_item IN
        SELECT * FROM public.approval_package_items WHERE package_id = v_pkg.id
      LOOP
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

  -- 4. Validación de coherencia de revocación (H-03 / Corrección 5).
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
       OR v_revoked_row.target_version_number IS DISTINCT FROM NEW.target_version_number
       OR v_revoked_row.target_sha256 IS DISTINCT FROM NEW.target_sha256 THEN
      RAISE EXCEPTION 'La revocación debe coincidir exactamente en ámbito, objeto, versión y hash con la aprobación revocada.'
        USING ERRCODE = '23514';
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

CREATE TRIGGER trg_editorial_approvals_guard
  BEFORE INSERT ON public.editorial_approvals
  FOR EACH ROW
  EXECUTE FUNCTION public.guard_editorial_approval_insert();

-- Trigger sin GUCs para columnas de aprobación en tablas gobernables (Capa D).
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
      END IF;
      IF NEW.rundown_gate = 'approved' THEN
        IF NOT EXISTS (
          SELECT 1 FROM public.editorial_approvals a
          WHERE a.id = NEW.rundown_approval_id AND a.edition_id = NEW.id
            AND a.approval_scope = 'edition_rundown' AND public.is_editorial_approval_active(a.id)
        ) THEN
          RAISE EXCEPTION 'rundown_approval_id inválido o no vigente en editorial_approvals.' USING ERRCODE = '42501';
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

  -- Sin GUCs: valida identidad humana autenticada y prueba en el ledger inmutable editorial_approvals.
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

CREATE TRIGGER trg_news_items_approval_guard
  BEFORE UPDATE ON public.news_items
  FOR EACH ROW EXECUTE FUNCTION public.guard_governable_approval_columns();

CREATE TRIGGER trg_character_versions_approval_guard
  BEFORE UPDATE ON public.character_versions
  FOR EACH ROW EXECUTE FUNCTION public.guard_governable_approval_columns();

CREATE TRIGGER trg_editions_approval_guard
  BEFORE UPDATE ON public.editions
  FOR EACH ROW EXECUTE FUNCTION public.guard_governable_approval_columns();

CREATE TRIGGER trg_script_versions_approval_guard
  BEFORE UPDATE ON public.script_versions
  FOR EACH ROW EXECUTE FUNCTION public.guard_governable_approval_columns();

CREATE TRIGGER trg_capsule_versions_approval_guard
  BEFORE UPDATE ON public.capsule_versions
  FOR EACH ROW EXECUTE FUNCTION public.guard_governable_approval_columns();

CREATE TRIGGER trg_deliverable_versions_approval_guard
  BEFORE UPDATE ON public.deliverable_versions
  FOR EACH ROW EXECUTE FUNCTION public.guard_governable_approval_columns();

CREATE TRIGGER trg_qa_checks_approval_guard
  BEFORE UPDATE ON public.qa_checks
  FOR EACH ROW EXECUTE FUNCTION public.guard_governable_approval_columns();

CREATE TRIGGER trg_approval_packages_approval_guard
  BEFORE UPDATE ON public.approval_packages
  FOR EACH ROW EXECUTE FUNCTION public.guard_governable_approval_columns();

CREATE TRIGGER trg_editorial_corrections_approval_guard
  BEFORE UPDATE ON public.editorial_corrections
  FOR EACH ROW EXECUTE FUNCTION public.guard_governable_approval_columns();

-- =============================================================================
-- Trigger en publications: bloqueo sin aprobación vigente y protocolo H-02
-- =============================================================================

CREATE OR REPLACE FUNCTION public.guard_publications_rules()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_dv public.deliverable_versions%ROWTYPE;
  v_edition public.editions%ROWTYPE;
  v_approval_covers boolean;
  v_rev_valid boolean;
BEGIN
  SELECT * INTO v_dv FROM public.deliverable_versions WHERE id = NEW.deliverable_version_id;
  SELECT * INTO v_edition FROM public.editions WHERE id = v_dv.edition_id;

  -- Verifica que final_approval_id cubra exactamente (deliverable_version_id, version_number, content_sha256).
  SELECT EXISTS (
    SELECT 1 FROM public.editorial_approvals a
    WHERE a.id = NEW.final_approval_id
      AND a.decision = 'approved'
      AND (
        (a.approval_scope = 'deliverable_final'
         AND a.deliverable_version_id = v_dv.id
         AND a.target_version_number = v_dv.version_number
         AND a.target_sha256 = v_dv.content_sha256)
        OR (a.approval_scope = 'approval_package'
            AND EXISTS (
              SELECT 1 FROM public.approval_package_items api
              WHERE api.package_id = a.approval_package_id
                AND api.deliverable_version_id = v_dv.id
                AND api.item_version_number = v_dv.version_number
                AND api.item_sha256 = v_dv.content_sha256
            ))
      )
  ) INTO v_approval_covers;

  IF NOT v_approval_covers THEN
    RAISE EXCEPTION 'final_approval_id no cubre exactamente la versión y hash del entregable %.',
      NEW.deliverable_version_id
      USING ERRCODE = '42501';
  END IF;

  -- Verifica consistencia de revocation_approval_id -> final_approval_id.
  IF NEW.revocation_approval_id IS NOT NULL THEN
    SELECT EXISTS (
      SELECT 1 FROM public.editorial_approvals r
      WHERE r.id = NEW.revocation_approval_id
        AND r.decision = 'revoked'
        AND r.revokes_approval_id = NEW.final_approval_id
    ) INTO v_rev_valid;

    IF NOT v_rev_valid THEN
      RAISE EXCEPTION 'revocation_approval_id debe apuntar a una revocación válida de final_approval_id.'
        USING ERRCODE = '23514';
    END IF;
  END IF;

  -- Al insertar o transicionar a estados activos previos/compromiso de despacho, exige aprobación vigente, QA y DOC-06.
  IF TG_OP = 'INSERT' OR (
    NEW.status IN ('prepared', 'authorized', 'dispatch_claimed', 'dispatching_http', 'retrying')
    AND NEW.status IS DISTINCT FROM OLD.status
  ) THEN
    IF NOT public.is_editorial_approval_active(NEW.final_approval_id)
       OR NEW.revocation_approval_id IS NOT NULL
       OR NEW.revocation_requested_at IS NOT NULL THEN
      RAISE EXCEPTION 'No se permite autorizar ni despachar publicación sin aprobación final vigente y no revocada.'
        USING ERRCODE = '42501';
    END IF;

    IF v_edition.edition_type <> 'daily_regular' AND v_edition.proposal_gate <> 'approved' THEN
      RAISE EXCEPTION 'No se puede publicar una edición especial sin propuesta aprobada.'
        USING ERRCODE = '23514';
    END IF;

    IF public.deliverable_has_unresolved_blocking_qa(v_dv.id) THEN
      RAISE EXCEPTION 'No se puede publicar un entregable con QA bloqueante fallido sin excepción.'
        USING ERRCODE = '23514';
    END IF;

    IF NOT public.deliverable_has_valid_doc06_characters(v_dv.id) THEN
      RAISE EXCEPTION 'No se puede publicar un entregable con personaje cuya gobernanza DOC-06 fue revocada.'
        USING ERRCODE = '23514';
    END IF;
  END IF;

  -- CR-04: Monotonicidad de estados terminales y post_publish_revocation en publications.
  IF TG_OP = 'UPDATE' THEN
    IF OLD.post_publish_revocation = true AND NEW.post_publish_revocation = false THEN
      RAISE EXCEPTION 'post_publish_revocation es monotónico y no puede revertirse a false.'
        USING ERRCODE = '42501';
    END IF;

    IF OLD.status IN ('published', 'published_after_revocation', 'cancelled')
       AND NEW.status IS DISTINCT FROM OLD.status THEN
      IF NOT (OLD.status = 'published' AND NEW.status = 'published_after_revocation') THEN
        RAISE EXCEPTION 'No se permite regresar una publicación desde el estado terminal % hacia %.',
          OLD.status, NEW.status
          USING ERRCODE = '23514';
      END IF;
    END IF;
  END IF;

  -- Regla estricta H-02: tras confirmar dispatching_http, prohibido pasar a cancelled por comprobación local.
  IF TG_OP = 'UPDATE' AND OLD.status = 'dispatching_http' AND NEW.status = 'cancelled' THEN
    IF NEW.reconciliation_reason IS NULL
       OR NEW.reconciliation_reason NOT LIKE 'external_deterministic_rejection:%' THEN
      RAISE EXCEPTION 'Tras confirmar dispatching_http no se permite marcar cancelled por comprobación local; usa reconciliation_required salvo rechazo externo determinista documentado.'
        USING ERRCODE = '23514';
    END IF;
  END IF;

  -- Prohibido reintento ciego desde reconciliation_required si existe revocación.
  IF TG_OP = 'UPDATE' AND OLD.status = 'reconciliation_required' AND NEW.status IN ('retrying', 'dispatch_claimed', 'dispatching_http') THEN
    IF NEW.reconciled_at IS NULL OR NOT public.is_editorial_approval_active(NEW.final_approval_id) THEN
      RAISE EXCEPTION 'No se permite reintentar desde reconciliation_required sin reconciliación confirmada y aprobación vigente.'
        USING ERRCODE = '23514';
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

CREATE TRIGGER trg_publications_rules
  BEFORE INSERT OR UPDATE ON public.publications
  FOR EACH ROW
  EXECUTE FUNCTION public.guard_publications_rules();

-- =============================================================================
-- RPCs transaccionales de gobierno editorial y revocación (solo authenticated admin)
-- =============================================================================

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
    p_target_version_number,
    p_target_sha256,
    p_decision,
    v_admin_id,
    p_rationale
  )
  RETURNING * INTO v_inserted;

  -- Propagación atómica al registro objetivo.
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
    v_orig.id,
    v_orig.target_version_number,
    v_orig.target_sha256,
    'revoked',
    v_admin_id,
    p_rationale
  )
  RETURNING * INTO v_revoked;

  -- Revertir estado en la entidad gobernada.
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
  ELSIF v_orig.approval_scope = 'news_selection' THEN
    UPDATE public.news_items
    SET selection_gate = 'awaiting_approval', selection_approval_id = NULL
    WHERE id = v_orig.news_item_id AND selection_approval_id = v_orig.id;
  END IF;

  -- Máquina de estados de revocación en publications (H-02).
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
      -- Nunca se fuerza cancelled sobre un despacho ya comprometido (H-02).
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

-- RPC de revocación DOC-06 con recálculo de gobernanza, limpieza de active_version_id y bloqueo de producción (H-03).
CREATE OR REPLACE FUNCTION public.revoke_character_initial_approval(
  p_initial_approval_id uuid,
  p_notes text
)
RETURNS public.character_initial_approvals
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_admin_id uuid;
  v_orig public.character_initial_approvals%ROWTYPE;
  v_revoked public.character_initial_approvals%ROWTYPE;
  v_char_before public.characters%ROWTYPE;
  v_still_has_complete boolean;
  v_new_active_version uuid;
BEGIN
  v_admin_id := public.current_admin_profile_id();
  IF v_admin_id IS NULL THEN
    RAISE EXCEPTION 'Solo un administrador humano autenticado activo puede revocar aprobaciones DOC-06.'
      USING ERRCODE = '42501';
  END IF;

  IF p_notes IS NULL OR length(trim(p_notes)) = 0 THEN
    RAISE EXCEPTION 'La revocación DOC-06 exige una nota justificativa no vacía.' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_orig FROM public.character_initial_approvals WHERE id = p_initial_approval_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Aprobación DOC-06 no encontrada: %.', p_initial_approval_id USING ERRCODE = '23503';
  END IF;

  -- Orden determinista de bloqueos (H-01 / H-03).
  SELECT * INTO v_char_before FROM public.characters WHERE id = v_orig.character_id FOR UPDATE;
  PERFORM 1 FROM public.character_versions WHERE id = v_orig.character_version_id FOR UPDATE;

  INSERT INTO public.character_initial_approvals (
    character_id,
    character_version_id,
    review_area,
    decision,
    revokes_initial_approval_id,
    decided_by,
    notes
  ) VALUES (
    v_orig.character_id,
    v_orig.character_version_id,
    v_orig.review_area,
    'revoked',
    v_orig.id,
    v_admin_id,
    p_notes
  )
  RETURNING * INTO v_revoked;

  -- Recalcular vigencia DOC-06 del personaje y limpiar active_version_id si correspondía a la versión revocada.
  SELECT EXISTS (
    SELECT 1 FROM public.character_versions cv
    WHERE cv.character_id = v_orig.character_id
      AND public.has_complete_doc06_governance(cv.id)
  ) INTO v_still_has_complete;

  v_new_active_version := CASE
    WHEN v_char_before.active_version_id = v_orig.character_version_id THEN NULL
    ELSE v_char_before.active_version_id
  END;

  UPDATE public.characters
  SET active_version_id = v_new_active_version,
      initial_governance_complete = v_still_has_complete
  WHERE id = v_orig.character_id;

  -- Pausar jobs no terminados y bloquear cápsulas no ensambladas que dependan de la versión revocada.
  UPDATE public.production_jobs pj
  SET status = 'paused',
      error_code = 'CHARACTER_DOC06_REVOKED',
      error_message = 'Pausado automáticamente por revocación de aprobación DOC-06 del personaje.'
  WHERE pj.status IN ('queued', 'paused')
    AND (
      EXISTS (
        SELECT 1 FROM public.capsules c
        JOIN public.rundown_segments rs ON rs.id = c.rundown_segment_id
        WHERE c.id = pj.capsule_id
          AND (rs.character_version_id = v_orig.character_version_id
               OR rs.cameo_character_version_id = v_orig.character_version_id)
      )
      OR EXISTS (
        SELECT 1 FROM public.rundown_segments rs
        JOIN public.editions e ON e.id = rs.edition_id
        WHERE rs.edition_id = pj.edition_id
          AND e.status NOT IN ('published', 'cancelled')
          AND (rs.character_version_id = v_orig.character_version_id
               OR rs.cameo_character_version_id = v_orig.character_version_id)
      )
    );

  UPDATE public.capsules c
  SET status = 'blocked'
  FROM public.rundown_segments rs, public.editions e
  WHERE rs.id = c.rundown_segment_id
    AND e.id = c.edition_id
    AND e.status NOT IN ('published', 'cancelled')
    AND c.status <> 'assembled'
    AND (rs.character_version_id = v_orig.character_version_id
         OR rs.cameo_character_version_id = v_orig.character_version_id);

  INSERT INTO public.audit_events (
    actor_type, actor_id, action, entity_type, entity_id, version_ref, before_state, after_state, reason
  ) VALUES (
    'admin',
    v_admin_id,
    'character.doc06_revoked',
    'characters',
    v_orig.character_id,
    v_orig.character_version_id::text,
    jsonb_build_object(
      'active_version_id', v_char_before.active_version_id,
      'initial_governance_complete', v_char_before.initial_governance_complete
    ),
    jsonb_build_object(
      'active_version_id', v_new_active_version,
      'initial_governance_complete', v_still_has_complete,
      'revoked_area', v_orig.review_area
    ),
    p_notes
  );

  RETURN v_revoked;
END;
$$;

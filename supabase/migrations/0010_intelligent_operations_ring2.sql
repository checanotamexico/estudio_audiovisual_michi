-- 0010_intelligent_operations_ring2.sql
-- US-005 Anillo 2 (Etapa 4 MVP): Operación inteligente (6 tablas -> 30 totales, 111 FKs).
-- Incluye extensión evolutiva limpia de editorial_approvals para reply_draft_id sin alterar filas previas de Anillo 1.

CREATE TABLE public.cost_ledger (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  provider_config_id uuid NOT NULL REFERENCES public.provider_configs(id) ON DELETE RESTRICT,
  edition_id uuid REFERENCES public.editions(id) ON DELETE RESTRICT,
  capsule_version_id uuid REFERENCES public.capsule_versions(id) ON DELETE RESTRICT,
  production_job_id uuid REFERENCES public.production_jobs(id) ON DELETE RESTRICT,
  process_type text NOT NULL CHECK (length(trim(process_type)) > 0),
  usage_units numeric(14, 4) CHECK (usage_units IS NULL OR usage_units >= 0),
  unit_type text,
  cost_usd numeric(12, 6) NOT NULL CHECK (cost_usd >= 0),
  incurred_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX idx_cost_ledger_time_provider
  ON public.cost_ledger (incurred_at DESC, provider_config_id, edition_id);

CREATE TABLE public.publication_metrics_snapshots (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  publication_id uuid NOT NULL REFERENCES public.publications(id) ON DELETE RESTRICT,
  captured_at timestamptz NOT NULL DEFAULT now(),
  views_count bigint CHECK (views_count IS NULL OR views_count >= 0),
  reach_count bigint CHECK (reach_count IS NULL OR reach_count >= 0),
  interactions_count bigint CHECK (interactions_count IS NULL OR interactions_count >= 0),
  followers_delta int,
  retention_pct numeric(5, 2) CHECK (retention_pct IS NULL OR (retention_pct >= 0 AND retention_pct <= 100)),
  raw_metrics jsonb NOT NULL DEFAULT '{}'::jsonb,
  UNIQUE (publication_id, captured_at)
);

CREATE TABLE public.audience_interactions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  publication_id uuid NOT NULL REFERENCES public.publications(id) ON DELETE RESTRICT,
  platform text NOT NULL CHECK (platform IN ('web', 'facebook', 'tiktok', 'youtube', 'instagram')),
  external_comment_id text NOT NULL CHECK (length(trim(external_comment_id)) > 0),
  author_handle text,
  body text NOT NULL CHECK (length(trim(body)) > 0),
  classification text NOT NULL CHECK (
    classification IN ('question', 'praise', 'criticism', 'correction_tip', 'spam')
  ),
  received_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (platform, external_comment_id)
);

CREATE TABLE public.reply_drafts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  interaction_id uuid NOT NULL REFERENCES public.audience_interactions(id) ON DELETE RESTRICT,
  reply_identity text NOT NULL CHECK (reply_identity IN ('institutional', 'character')),
  character_version_id uuid REFERENCES public.character_versions(id) ON DELETE RESTRICT,
  draft_text text NOT NULL CHECK (length(trim(draft_text)) > 0),
  approval_gate text NOT NULL DEFAULT 'awaiting_approval' CHECK (
    approval_gate IN ('awaiting_approval', 'approved', 'rejected')
  ),
  -- FK diferible hacia editorial_approvals agregada abajo en esta misma migración.
  approval_id uuid,
  -- Prohibición estructural de envío automático (PRD §4.3 y §20).
  auto_send_prohibited boolean GENERATED ALWAYS AS (true) STORED,
  sent_manually_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (reply_identity <> 'character' OR character_version_id IS NOT NULL),
  CHECK (approval_gate <> 'approved' OR approval_id IS NOT NULL)
);

CREATE TRIGGER trg_reply_drafts_updated_at
  BEFORE UPDATE ON public.reply_drafts
  FOR EACH ROW
  EXECUTE FUNCTION public.set_updated_at();

CREATE TABLE public.notifications (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  edition_id uuid REFERENCES public.editions(id) ON DELETE RESTRICT,
  notification_type text NOT NULL CHECK (
    notification_type IN ('alert', 'approval_needed', 'daily_digest_20h', 'job_failure')
  ),
  channel text NOT NULL CHECK (channel IN ('panel', 'email_gmail', 'whatsapp_business')),
  severity text NOT NULL DEFAULT 'info' CHECK (severity IN ('info', 'warning', 'critical')),
  title text NOT NULL CHECK (length(trim(title)) > 0),
  payload jsonb NOT NULL DEFAULT '{}'::jsonb,
  status text NOT NULL DEFAULT 'queued' CHECK (status IN ('queued', 'sent', 'failed', 'read')),
  sent_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX idx_notifications_status_created
  ON public.notifications (status, created_at DESC);

CREATE TABLE public.backup_records (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  backup_scope text NOT NULL CHECK (backup_scope IN ('database', 'configs_and_scripts', 'assets_manifest')),
  storage_ref text NOT NULL CHECK (length(trim(storage_ref)) > 0),
  checksum_sha256 text NOT NULL CHECK (public.is_valid_sha256(checksum_sha256)),
  status text NOT NULL CHECK (status IN ('succeeded', 'failed')),
  restore_tested_at timestamptz,
  restore_test_result text,
  verified_by uuid REFERENCES public.admin_profiles(id) ON DELETE RESTRICT,
  executed_at timestamptz NOT NULL DEFAULT now()
);

-- =============================================================================
-- Extensión evolutiva de editorial_approvals para reply_drafts (sin romper Anillo 1)
-- =============================================================================

ALTER TABLE public.editorial_approvals
  ADD COLUMN reply_draft_id uuid REFERENCES public.reply_drafts(id) ON DELETE RESTRICT;

ALTER TABLE public.editorial_approvals
  DROP CONSTRAINT chk_editorial_approvals_scope,
  ADD CONSTRAINT chk_editorial_approvals_scope CHECK (
    approval_scope IN (
      'news_selection', 'edition_proposal', 'edition_rundown',
      'character_version', 'script_version', 'capsule_version',
      'deliverable_final', 'approval_package', 'qa_exception',
      'editorial_correction', 'reply_draft'
    )
  );

ALTER TABLE public.editorial_approvals
  DROP CONSTRAINT chk_editorial_approvals_single_target,
  ADD CONSTRAINT chk_editorial_approvals_single_target CHECK (
    pg_catalog.num_nonnulls(
      news_item_id, edition_id, character_version_id, script_version_id,
      capsule_version_id, deliverable_version_id, approval_package_id,
      qa_check_id, editorial_correction_id, reply_draft_id
    ) = 1
  );

ALTER TABLE public.reply_drafts
  ADD CONSTRAINT fk_reply_drafts_approval
  FOREIGN KEY (approval_id)
  REFERENCES public.editorial_approvals(id)
  ON DELETE RESTRICT
  DEFERRABLE INITIALLY DEFERRED;

-- Actualizar guardas y RPCs para incorporar reply_draft manteniendo íntegro Anillo 1.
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
     OR (NEW.approval_scope = 'reply_draft' AND NEW.reply_draft_id IS NULL) THEN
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
       OR v_revoked_row.target_version_number IS DISTINCT FROM NEW.target_version_number
       OR v_revoked_row.target_sha256 IS DISTINCT FROM NEW.target_sha256 THEN
      RAISE EXCEPTION 'La revocación debe coincidir exactamente en ámbito, objeto, versión y hash con la aprobación revocada.'
        USING ERRCODE = '23514';
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.guard_reply_drafts_approval_columns()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public
AS $$
BEGIN
  IF NEW.approval_gate IS DISTINCT FROM OLD.approval_gate
     OR NEW.approval_id IS DISTINCT FROM OLD.approval_id THEN
    IF NOT public.is_active_admin() THEN
      RAISE EXCEPTION 'Solo un administrador humano autenticado activo puede aprobar o revocar reply_drafts.'
        USING ERRCODE = '42501';
    END IF;

    IF NEW.approval_gate = 'approved' THEN
      IF NOT EXISTS (
        SELECT 1 FROM public.editorial_approvals a
        WHERE a.id = NEW.approval_id
          AND a.reply_draft_id = NEW.id
          AND a.approval_scope = 'reply_draft'
          AND public.is_editorial_approval_active(a.id)
      ) THEN
        RAISE EXCEPTION 'No existe una aprobación vigente en editorial_approvals para reply_drafts.'
          USING ERRCODE = '42501';
      END IF;
    ELSIF OLD.approval_gate = 'approved' AND NEW.approval_gate <> 'approved' THEN
      IF NOT EXISTS (
        SELECT 1 FROM public.editorial_approvals r
        WHERE r.revokes_approval_id = OLD.approval_id
          AND r.decision = 'revoked'
      ) THEN
        RAISE EXCEPTION 'No se puede revertir reply_drafts sin revocación previa en editorial_approvals.'
          USING ERRCODE = '42501';
      END IF;
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

CREATE TRIGGER trg_reply_drafts_approval_guard
  BEFORE UPDATE ON public.reply_drafts
  FOR EACH ROW
  EXECUTE FUNCTION public.guard_reply_drafts_approval_columns();

CREATE OR REPLACE FUNCTION public.guard_reply_drafts_insert()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public
AS $$
BEGIN
  IF NEW.approval_gate <> 'awaiting_approval' OR NEW.approval_id IS NOT NULL THEN
    RAISE EXCEPTION 'Todo nuevo reply_draft debe iniciar en awaiting_approval y sin approval_id.'
      USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER trg_reply_drafts_insert
  BEFORE INSERT ON public.reply_drafts
  FOR EACH ROW
  EXECUTE FUNCTION public.guard_reply_drafts_insert();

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
    reply_draft_id,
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

-- CR-02: Actualizar revoke_editorial_approval() para soportar revocación de reply_draft en Anillo 2.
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
    reply_draft_id,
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
-- CAPA A: Privilegios SQL mínimos para las 6 tablas del Anillo 2
-- =============================================================================

REVOKE ALL ON
  public.cost_ledger,
  public.publication_metrics_snapshots,
  public.audience_interactions,
  public.reply_drafts,
  public.notifications,
  public.backup_records
FROM PUBLIC, anon, authenticated, service_role;

GRANT SELECT ON
  public.cost_ledger,
  public.publication_metrics_snapshots,
  public.audience_interactions,
  public.reply_drafts,
  public.notifications,
  public.backup_records
TO authenticated, service_role;

GRANT INSERT ON
  public.cost_ledger,
  public.publication_metrics_snapshots,
  public.audience_interactions,
  public.reply_drafts,
  public.notifications,
  public.backup_records
TO service_role;

GRANT UPDATE (status, sent_at) ON public.notifications TO service_role;
GRANT UPDATE (status) ON public.notifications TO authenticated;
GRANT UPDATE (draft_text, sent_manually_at) ON public.reply_drafts TO authenticated;
GRANT UPDATE (restore_tested_at, restore_test_result, verified_by) ON public.backup_records TO authenticated, service_role;

-- Reconfirmar privilegios de funciones creadas o reemplazadas en 0010 (CR-01 / H-05).
REVOKE ALL ON FUNCTION
  public.guard_reply_drafts_approval_columns(),
  public.guard_reply_drafts_insert(),
  public.record_editorial_decision(text, uuid, text, int, text, text),
  public.revoke_editorial_approval(uuid, text)
FROM PUBLIC, anon, authenticated, service_role;

GRANT EXECUTE ON FUNCTION
  public.record_editorial_decision(text, uuid, text, int, text, text),
  public.revoke_editorial_approval(uuid, text)
TO authenticated;

-- =============================================================================
-- CAPA B: Políticas RLS para las 6 tablas del Anillo 2 (solo roles sin BYPASSRLS: anon y authenticated)
-- =============================================================================

ALTER TABLE public.cost_ledger ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.publication_metrics_snapshots ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.audience_interactions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.reply_drafts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.notifications ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.backup_records ENABLE ROW LEVEL SECURITY;

CREATE POLICY cost_ledger_admin_select ON public.cost_ledger
  FOR SELECT TO authenticated USING (public.is_active_admin());

CREATE POLICY pub_metrics_admin_select ON public.publication_metrics_snapshots
  FOR SELECT TO authenticated USING (public.is_active_admin());

CREATE POLICY audience_interactions_admin_select ON public.audience_interactions
  FOR SELECT TO authenticated USING (public.is_active_admin());

CREATE POLICY reply_drafts_admin_select ON public.reply_drafts
  FOR SELECT TO authenticated USING (public.is_active_admin());

CREATE POLICY reply_drafts_admin_update ON public.reply_drafts
  FOR UPDATE TO authenticated
  USING (public.is_active_admin())
  WITH CHECK (public.is_active_admin());

CREATE POLICY notifications_admin_select ON public.notifications
  FOR SELECT TO authenticated USING (public.is_active_admin());

CREATE POLICY notifications_admin_update ON public.notifications
  FOR UPDATE TO authenticated
  USING (public.is_active_admin())
  WITH CHECK (public.is_active_admin());

CREATE POLICY backup_records_admin_select ON public.backup_records
  FOR SELECT TO authenticated USING (public.is_active_admin());

CREATE POLICY backup_records_admin_update ON public.backup_records
  FOR UPDATE TO authenticated
  USING (public.is_active_admin())
  WITH CHECK (public.is_active_admin());

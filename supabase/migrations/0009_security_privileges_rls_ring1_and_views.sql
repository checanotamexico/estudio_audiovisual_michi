-- 0009_security_privileges_rls_ring1_and_views.sql
-- US-005 Anillo 1: Capa A (GRANT/REVOKE mínimos), Capa B (RLS en las 24 tablas) y Capa C (vista security_invoker = true).

-- =============================================================================
-- CAPA A: Privilegios SQL mínimos sobre tablas, columnas y funciones (aplica a anon, authenticated y service_role)
-- =============================================================================

REVOKE ALL ON ALL TABLES IN SCHEMA public FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON ALL SEQUENCES IN SCHEMA public FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA public FROM PUBLIC, anon, authenticated, service_role;

GRANT USAGE ON SCHEMA public TO authenticated, service_role;

-- 1. Tablas de escritura exclusiva vía RPC (sin INSERT/UPDATE/DELETE directo ni para authenticated ni para service_role).
GRANT SELECT ON
  public.editorial_approvals,
  public.character_initial_approvals,
  public.approval_packages,
  public.approval_package_items
TO authenticated, service_role;

-- 2. Auditoría y verificaciones (append-only).
GRANT SELECT, INSERT ON public.audit_events TO authenticated, service_role;
GRANT USAGE, SELECT ON SEQUENCE public.audit_events_id_seq TO authenticated, service_role;
GRANT SELECT, INSERT ON public.news_verifications TO authenticated, service_role;

-- 3. Identidad y configuración.
GRANT SELECT ON public.admin_profiles TO authenticated, service_role;
GRANT UPDATE (display_name, timezone) ON public.admin_profiles TO authenticated;
GRANT INSERT, UPDATE (display_name, timezone, is_active) ON public.admin_profiles TO service_role;

GRANT SELECT, INSERT, UPDATE ON public.provider_configs TO authenticated;
GRANT SELECT ON public.provider_configs TO service_role;

GRANT SELECT, INSERT, UPDATE ON public.publication_targets TO authenticated;
GRANT SELECT ON public.publication_targets TO service_role;

-- 4. Personajes y versiones (sin UPDATE directo en columnas de autorización ni initial_governance_complete).
GRANT SELECT, INSERT ON public.characters TO authenticated;
GRANT UPDATE (name, editorial_function, section_key, default_segments, region_affinity, active_version_id, is_active)
  ON public.characters TO authenticated;
GRANT SELECT ON public.characters TO service_role;

GRANT SELECT, INSERT ON public.character_versions TO authenticated;
GRANT SELECT ON public.character_versions TO service_role;

-- 5. Mesa editorial y correcciones (sin UPDATE directo en selection_gate/approval_gate/*_approval_id).
GRANT SELECT, INSERT, UPDATE ON public.editorial_sources TO authenticated;
GRANT SELECT ON public.editorial_sources TO service_role;

GRANT SELECT, INSERT ON public.news_items TO authenticated, service_role;
GRANT UPDATE (source_id, external_ref, title, summary, region_scope, suggested_section_key, is_tragic, evaluation_scores, ai_priority, ai_rationale, lifecycle_status, published_source_at)
  ON public.news_items TO authenticated, service_role;

GRANT SELECT, INSERT ON public.editorial_corrections TO authenticated, service_role;
GRANT UPDATE (detected_update_summary, proposed_action, status)
  ON public.editorial_corrections TO authenticated;

-- 6. Ediciones, escaleta, guiones y producción (sin UPDATE directo en columnas de autorización).
GRANT SELECT, INSERT ON public.editions TO authenticated, service_role;
GRANT UPDATE (title, broadcast_date, target_publish_at, target_duration_sec, special_proposal_payload, approved_character_codes, status)
  ON public.editions TO authenticated;
GRANT UPDATE (status) ON public.editions TO service_role;

GRANT SELECT, INSERT, UPDATE, DELETE ON public.rundown_segments TO authenticated;
GRANT SELECT, INSERT ON public.rundown_segments TO service_role;

GRANT SELECT, INSERT ON public.script_versions TO authenticated, service_role;
GRANT UPDATE (lifecycle_status) ON public.script_versions TO authenticated, service_role;

GRANT SELECT, INSERT, UPDATE ON public.production_jobs TO authenticated, service_role;

GRANT SELECT, INSERT, UPDATE ON public.capsules TO authenticated, service_role;

GRANT SELECT, INSERT ON public.capsule_versions TO authenticated, service_role;
GRANT UPDATE (qa_status) ON public.capsule_versions TO service_role;

GRANT SELECT, INSERT ON public.deliverable_versions TO authenticated, service_role;
GRANT UPDATE (qa_status) ON public.deliverable_versions TO service_role;

GRANT SELECT, INSERT ON public.qa_checks TO service_role;
GRANT SELECT ON public.qa_checks TO authenticated;

-- 7. Biblioteca de activos (sin DELETE de originales y sin mutar storage/sha256).
GRANT SELECT, INSERT ON public.media_assets TO authenticated, service_role;
GRANT UPDATE (section_key, manual_tags, is_reusable) ON public.media_assets TO authenticated;

-- 8. Publicaciones.
GRANT SELECT, INSERT ON public.publications TO authenticated;
GRANT UPDATE (scheduled_for, manual_takedown_recorded_at, manual_takedown_evidence_asset_id)
  ON public.publications TO authenticated;
GRANT SELECT ON public.publications TO service_role;
GRANT UPDATE (status, dispatch_job_id, dispatch_fencing_token, dispatch_started_at, reconciliation_reason, reconciled_at, external_post_id, external_url, evidence_asset_id, attempt_count, last_error, post_publish_revocation, published_at)
  ON public.publications TO service_role;

-- 9. Privilegios mínimos sobre funciones (H-05: service_role SIN EXECUTE en RPCs de aprobación/revocación).
GRANT EXECUTE ON FUNCTION
  public.is_valid_sha256(text),
  public.current_jwt_role(),
  public.is_active_admin(),
  public.current_admin_profile_id(),
  public.has_complete_doc06_governance(uuid),
  public.is_character_version_production_ready(uuid),
  public.validate_edition_rundown_roster(uuid),
  public.is_editorial_approval_active(uuid),
  public.deliverable_has_unresolved_blocking_qa(uuid),
  public.deliverable_has_valid_doc06_characters(uuid),
  public.compute_approval_package_sha256(uuid)
TO authenticated, service_role;

GRANT EXECUTE ON FUNCTION
  public.record_character_initial_approval(uuid, uuid, text, text, text, text),
  public.revoke_character_initial_approval(uuid, text),
  public.record_editorial_decision(text, uuid, text, int, text, text),
  public.revoke_editorial_approval(uuid, text)
TO authenticated;

GRANT EXECUTE ON FUNCTION
  public.create_and_seal_approval_package(uuid, jsonb)
TO authenticated, service_role;

-- =============================================================================
-- CAPA B: Políticas RLS en las 24 tablas del Anillo 1 (aplica solo a roles sin BYPASSRLS: anon y authenticated)
-- =============================================================================

ALTER TABLE public.admin_profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.provider_configs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.audit_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.media_assets ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.characters ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.character_versions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.character_initial_approvals ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.editorial_sources ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.news_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.news_verifications ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.editions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.rundown_segments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.script_versions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.production_jobs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.capsules ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.capsule_versions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.deliverable_versions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.qa_checks ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.approval_packages ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.approval_package_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.editorial_approvals ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.publication_targets ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.publications ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.editorial_corrections ENABLE ROW LEVEL SECURITY;

-- Políticas de admin_profiles (solo propio perfil activo).
CREATE POLICY admin_profiles_select_own ON public.admin_profiles
  FOR SELECT TO authenticated
  USING (auth_user_id = auth.uid() AND public.is_active_admin());

CREATE POLICY admin_profiles_update_own ON public.admin_profiles
  FOR UPDATE TO authenticated
  USING (auth_user_id = auth.uid() AND public.is_active_admin())
  WITH CHECK (auth_user_id = auth.uid() AND public.is_active_admin());

-- Políticas para audit_events (admin solo lee e inserta actor_type='admin' propio).
CREATE POLICY audit_events_admin_select ON public.audit_events
  FOR SELECT TO authenticated
  USING (public.is_active_admin());

CREATE POLICY audit_events_admin_insert ON public.audit_events
  FOR INSERT TO authenticated
  WITH CHECK (
    public.is_active_admin()
    AND actor_type = 'admin'
    AND actor_id = public.current_admin_profile_id()
  );

-- Políticas de solo lectura para tablas escritas únicamente vía RPC (Capa A además revoca escrituras).
CREATE POLICY editorial_approvals_admin_select ON public.editorial_approvals
  FOR SELECT TO authenticated USING (public.is_active_admin());

CREATE POLICY char_init_approvals_admin_select ON public.character_initial_approvals
  FOR SELECT TO authenticated USING (public.is_active_admin());

CREATE POLICY approval_packages_admin_select ON public.approval_packages
  FOR SELECT TO authenticated USING (public.is_active_admin());

CREATE POLICY approval_package_items_admin_select ON public.approval_package_items
  FOR SELECT TO authenticated USING (public.is_active_admin());

CREATE POLICY qa_checks_admin_select ON public.qa_checks
  FOR SELECT TO authenticated USING (public.is_active_admin());

-- Políticas para tablas operativas accesibles al administrador activo.
DO $$
DECLARE
  v_tbl text;
BEGIN
  FOREACH v_tbl IN ARRAY ARRAY[
    'provider_configs', 'media_assets', 'characters', 'character_versions',
    'editorial_sources', 'news_items', 'news_verifications', 'editions',
    'rundown_segments', 'script_versions', 'production_jobs', 'capsules',
    'capsule_versions', 'deliverable_versions', 'publication_targets',
    'publications', 'editorial_corrections'
  ]
  LOOP
    EXECUTE format(
      'CREATE POLICY %I ON public.%I FOR ALL TO authenticated USING (public.is_active_admin()) WITH CHECK (public.is_active_admin())',
      v_tbl || '_admin_all',
      v_tbl
    );
  END LOOP;
END;
$$;

-- =============================================================================
-- CAPA C: Vista de expediente editorial (FR-21) con security_invoker = true
-- =============================================================================

CREATE OR REPLACE VIEW public.v_editorial_dossier
WITH (security_invoker = true) AS
SELECT
  e.id AS edition_id,
  e.code AS edition_code,
  e.edition_type,
  e.broadcast_date,
  e.status AS edition_status,
  e.proposal_gate,
  e.rundown_gate,
  dv.id AS deliverable_version_id,
  dv.deliverable_kind,
  dv.platform_channel,
  dv.version_number AS deliverable_version_number,
  dv.content_sha256 AS deliverable_sha256,
  dv.qa_status,
  dv.approval_gate AS deliverable_approval_gate,
  dv.final_approval_id,
  ea.decided_by AS approved_by_admin_id,
  ea.decided_at AS approved_at,
  p.id AS publication_id,
  pt.channel_code,
  p.status AS publication_status,
  p.external_post_id,
  p.published_at,
  p.post_publish_revocation
FROM public.editions e
LEFT JOIN public.deliverable_versions dv ON dv.edition_id = e.id
LEFT JOIN public.editorial_approvals ea ON ea.id = dv.final_approval_id
LEFT JOIN public.publications p ON p.deliverable_version_id = dv.id
LEFT JOIN public.publication_targets pt ON pt.id = p.target_id;

REVOKE ALL ON public.v_editorial_dossier FROM PUBLIC, anon;
GRANT SELECT ON public.v_editorial_dossier TO authenticated, service_role;

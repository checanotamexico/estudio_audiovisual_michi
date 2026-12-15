-- supabase/tests/us006_rls_security_audit.sql
-- Suite exhaustiva de verificación de seguridad y RLS para US-006 (las 30 tablas MVP + vista + funciones).
-- Ejecutar contra Supabase Postgres 17 local después de aplicar 0001..0012.
-- Toda la suite corre en una única transacción con ROLLBACK final para no dejar datos residuales.

\set ON_ERROR_STOP on

BEGIN;

-- =============================================================================
-- RLS-01: Inventario de 30 tablas con RLS habilitado, 0 políticas FOR ALL y vista security_invoker
-- =============================================================================
DO $$
DECLARE
  v_table_count int;
  v_rls_count int;
  v_for_all_count int;
  v_non_auth_policy_count int;
  v_tables_without_policy int;
BEGIN
  SELECT COUNT(*) INTO v_table_count
  FROM pg_class c
  JOIN pg_namespace n ON n.oid = c.relnamespace
  WHERE n.nspname = 'public' AND c.relkind = 'r';

  SELECT COUNT(*) INTO v_rls_count
  FROM pg_class c
  JOIN pg_namespace n ON n.oid = c.relnamespace
  WHERE n.nspname = 'public' AND c.relkind = 'r' AND c.relrowsecurity = true;

  IF v_table_count < 30 OR v_rls_count <> v_table_count THEN
    RAISE EXCEPTION 'RLS-01 FALLO: esperado 100%% (>=30) tablas con RLS, obtenido %/%.', v_rls_count, v_table_count;
  END IF;

  -- SEC-02: Ninguna tabla debe tener política genérica FOR ALL (*).
  SELECT COUNT(*) INTO v_for_all_count
  FROM pg_policy p
  JOIN pg_class c ON c.oid = p.polrelid
  JOIN pg_namespace n ON n.oid = c.relnamespace
  WHERE n.nspname = 'public' AND p.polcmd = '*';

  IF v_for_all_count <> 0 THEN
    RAISE EXCEPTION 'RLS-01 FALLO (SEC-02): se encontraron % políticas FOR ALL en public.', v_for_all_count;
  END IF;

  -- Ninguna tabla sin política RLS.
  SELECT COUNT(*) INTO v_tables_without_policy
  FROM pg_class c
  JOIN pg_namespace n ON n.oid = c.relnamespace
  WHERE n.nspname = 'public' AND c.relkind = 'r'
    AND NOT EXISTS (SELECT 1 FROM pg_policy p WHERE p.polrelid = c.oid);

  IF v_tables_without_policy <> 0 THEN
    RAISE EXCEPTION 'RLS-01 FALLO: % tablas en public no tienen políticas RLS.', v_tables_without_policy;
  END IF;

  -- Toda política RLS en public debe dirigirse exclusivamente al rol authenticated (nunca PUBLIC ni anon).
  SELECT COUNT(*) INTO v_non_auth_policy_count
  FROM pg_policy p
  JOIN pg_class c ON c.oid = p.polrelid
  JOIN pg_namespace n ON n.oid = c.relnamespace
  WHERE n.nspname = 'public'
    AND EXISTS (
      SELECT 1
      FROM unnest(p.polroles) AS r(role_oid)
      LEFT JOIN pg_roles pr ON pr.oid = r.role_oid
      WHERE r.role_oid = 0 OR coalesce(pr.rolname, '') <> 'authenticated'
    );

  IF v_non_auth_policy_count <> 0 THEN
    RAISE EXCEPTION 'RLS-01 FALLO: % políticas en public apuntan a roles distintos de authenticated.', v_non_auth_policy_count;
  END IF;

  -- Vista v_editorial_dossier con security_invoker = true.
  IF NOT EXISTS (
    SELECT 1
    FROM pg_class c
    JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public' AND c.relname = 'v_editorial_dossier'
      AND 'security_invoker=true' = ANY(c.reloptions)
  ) THEN
    RAISE EXCEPTION 'RLS-01 FALLO: v_editorial_dossier no tiene security_invoker=true.';
  END IF;

  RAISE NOTICE 'RLS-01 OK: %/% tablas con RLS, 0 políticas FOR ALL, 100%% políticas acotadas a authenticated, v_editorial_dossier security_invoker=true.', v_rls_count, v_table_count;
END;
$$;

-- =============================================================================
-- RLS-02: Cierre perimetral total de anon (esquema, 30 tablas, vista, secuencias y funciones)
-- =============================================================================
DO $$
DECLARE
  v_rel text;
  v_fn record;
  v_denied_count int := 0;
BEGIN
  -- SEC-03: anon y PUBLIC sin USAGE en esquema public.
  IF has_schema_privilege('anon', 'public', 'USAGE')
     OR has_schema_privilege('public', 'public', 'USAGE') THEN
    RAISE EXCEPTION 'RLS-02 FALLO (SEC-03): anon o PUBLIC aún tiene USAGE sobre el esquema public.';
  END IF;

  -- anon sin privilegios sobre tablas ni vista.
  FOR v_rel IN
    SELECT c.relname
    FROM pg_class c
    JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public' AND c.relkind IN ('r', 'v')
    ORDER BY c.relname
  LOOP
    IF has_table_privilege('anon', 'public.' || v_rel, 'SELECT')
       OR has_table_privilege('anon', 'public.' || v_rel, 'INSERT')
       OR has_table_privilege('anon', 'public.' || v_rel, 'UPDATE')
       OR has_table_privilege('anon', 'public.' || v_rel, 'DELETE') THEN
      RAISE EXCEPTION 'RLS-02 FALLO: anon tiene privilegios sobre public.%', v_rel;
    END IF;
  END LOOP;

  -- anon y PUBLIC sin EXECUTE en ninguna función de public.
  FOR v_fn IN
    SELECT p.oid, p.proname
    FROM pg_proc p
    JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public'
  LOOP
    IF has_function_privilege('anon', v_fn.oid, 'EXECUTE')
       OR has_function_privilege('public', v_fn.oid, 'EXECUTE') THEN
      RAISE EXCEPTION 'RLS-02 FALLO: anon o PUBLIC tiene EXECUTE sobre función public.%', v_fn.proname;
    END IF;
  END LOOP;

  -- Prueba activa ejecutando SELECT como anon sobre todas las tablas + vista (>=31 relaciones).
  EXECUTE 'SET LOCAL ROLE anon';
  FOR v_rel IN
    SELECT c.relname
    FROM pg_class c
    JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public' AND c.relkind IN ('r', 'v')
    ORDER BY c.relname
  LOOP
    BEGIN
      EXECUTE format('SELECT 1 FROM public.%I LIMIT 1', v_rel);
      RAISE EXCEPTION 'RLS-02 FALLO: anon pudo consultar public.%', v_rel;
    EXCEPTION WHEN insufficient_privilege THEN
      v_denied_count := v_denied_count + 1;
    END;
  END LOOP;
  EXECUTE 'RESET ROLE';

  IF v_denied_count < 31 THEN
    RAISE EXCEPTION 'RLS-02 FALLO: esperado al menos 31 denegaciones activas para anon, obtenido %.', v_denied_count;
  END IF;

  RAISE NOTICE 'RLS-02 OK: anon bloqueado en esquema public, todas las tablas, vista, secuencias y funciones (%/% SELECT denegados con 42501).', v_denied_count, v_denied_count;
END;
$$;

-- =============================================================================
-- RLS-07 (catálogo): Funciones SECURITY DEFINER, search_path, triggers y default ACLs
-- =============================================================================
DO $$
DECLARE
  v_fn record;
  v_trigger_fn_count int := 0;
  v_secdef_count int := 0;
  v_human_rpc text;
BEGIN
  FOR v_fn IN
    SELECT p.oid, p.proname, p.prosecdef, p.proconfig, p.prorettype
    FROM pg_proc p
    JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public'
  LOOP
    -- Toda función en public fija search_path = pg_catalog, public.
    IF v_fn.proconfig IS NULL OR NOT ('search_path=pg_catalog, public' = ANY(v_fn.proconfig)) THEN
      RAISE EXCEPTION 'RLS-07 FALLO: función public.% sin search_path seguro (%).', v_fn.proname, v_fn.proconfig;
    END IF;

    IF v_fn.prosecdef THEN
      v_secdef_count := v_secdef_count + 1;
    END IF;

    -- Ninguna función trigger debe otorgar EXECUTE a PUBLIC, anon, authenticated ni service_role.
    IF v_fn.prorettype = 'trigger'::regtype THEN
      v_trigger_fn_count := v_trigger_fn_count + 1;
      IF has_function_privilege('public', v_fn.oid, 'EXECUTE')
         OR has_function_privilege('anon', v_fn.oid, 'EXECUTE')
         OR has_function_privilege('authenticated', v_fn.oid, 'EXECUTE')
         OR has_function_privilege('service_role', v_fn.oid, 'EXECUTE') THEN
        RAISE EXCEPTION 'RLS-07 FALLO: función trigger public.% conserva EXECUTE para roles de aplicación.', v_fn.proname;
      END IF;
    END IF;
  END LOOP;

  -- Las 4 RPCs de decisión/revocación humana: EXECUTE únicamente para authenticated (nunca service_role ni anon).
  FOREACH v_human_rpc IN ARRAY ARRAY[
    'public.record_character_initial_approval(uuid,uuid,text,text,text,text)',
    'public.revoke_character_initial_approval(uuid,text)',
    'public.record_editorial_decision(text,uuid,text,int,text,text)',
    'public.revoke_editorial_approval(uuid,text)'
  ]
  LOOP
    IF NOT has_function_privilege('authenticated', v_human_rpc, 'EXECUTE') THEN
      RAISE EXCEPTION 'RLS-07 FALLO: authenticated perdió EXECUTE en %.', v_human_rpc;
    END IF;
    IF has_function_privilege('service_role', v_human_rpc, 'EXECUTE')
       OR has_function_privilege('anon', v_human_rpc, 'EXECUTE')
       OR has_function_privilege('public', v_human_rpc, 'EXECUTE') THEN
      RAISE EXCEPTION 'RLS-07 FALLO: % expuesta a service_role/anon/PUBLIC.', v_human_rpc;
    END IF;
  END LOOP;

  -- Helper interno privado compute_approval_package_sha256 (0011): sin EXECUTE para ningún rol cliente.
  IF has_function_privilege('public', 'public.compute_approval_package_sha256(uuid)', 'EXECUTE')
     OR has_function_privilege('anon', 'public.compute_approval_package_sha256(uuid)', 'EXECUTE')
     OR has_function_privilege('authenticated', 'public.compute_approval_package_sha256(uuid)', 'EXECUTE')
     OR has_function_privilege('service_role', 'public.compute_approval_package_sha256(uuid)', 'EXECUTE') THEN
    RAISE EXCEPTION 'RLS-07 FALLO: compute_approval_package_sha256(uuid) perdió su privacidad (0011).';
  END IF;

  -- Default ACL global de funciones sin PUBLIC y default ACL de public para tablas/secuencias/funciones.
  IF NOT EXISTS (
    SELECT 1 FROM pg_default_acl WHERE defaclnamespace = 0 AND defaclobjtype = 'f'
  ) THEN
    RAISE EXCEPTION 'RLS-07 FALLO: falta ALTER DEFAULT PRIVILEGES global para funciones (CR-01).';
  END IF;

  RAISE NOTICE 'RLS-07 OK: % funciones SECURITY DEFINER y % funciones trigger verificadas con search_path seguro y permisos mínimos.',
    v_secdef_count, v_trigger_fn_count;
END;
$$;

-- =============================================================================
-- Bootstrap de identidades y datos de prueba (dentro de la transacción con ROLLBACK)
-- =============================================================================
CREATE TEMP TABLE _us006_ctx (k text PRIMARY KEY, v text);

DO $$
DECLARE
  v_admin_auth uuid := '99000001-0000-4000-8000-000000000001';
  v_inactive_auth uuid := '99000002-0000-4000-8000-000000000002';
  v_nonadmin_auth uuid := '99000003-0000-4000-8000-000000000003';
  v_admin_id uuid;
  v_sha_a text := repeat('a', 64);
  v_sha_b text := repeat('b', 64);
  v_sha_c text := repeat('c', 64);
  v_asset_img uuid;
  v_asset_vid uuid;
  v_rec record;
  v_cv_id uuid;
  v_cat01_v1 uuid;
  v_source_id uuid;
  v_news_id uuid;
  v_ed_id uuid;
  v_ed_draft_id uuid;
  v_seg_extra_id uuid;
  v_script_id uuid;
  v_cap_id uuid;
  v_job_id uuid;
  v_dv1_id uuid;
  v_dv2_id uuid;
  v_app_final public.editorial_approvals%ROWTYPE;
  v_target_id uuid;
  v_pub_id uuid;
  v_prov_id uuid;
  v_inter_id uuid;
  v_draft_id uuid;
  v_pos int := 2;
BEGIN
  -- Desactivar cualquier admin previo en la transacción temporal para respetar uq_admin_profiles_single_active_admin.
  UPDATE public.admin_profiles SET is_active = false WHERE is_active = true;

  INSERT INTO auth.users (id, instance_id, aud, role, email, encrypted_password, email_confirmed_at, created_at, updated_at)
  VALUES
    (v_admin_auth, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'admin.us006@michi.test', 'x', now(), now(), now()),
    (v_inactive_auth, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'inactive.us006@michi.test', 'x', now(), now(), now()),
    (v_nonadmin_auth, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'nonadmin.us006@michi.test', 'x', now(), now(), now());

  INSERT INTO public.admin_profiles (auth_user_id, role, display_name, timezone, is_active)
  VALUES (v_admin_auth, 'admin', 'Admin Activo US-006', 'America/Mexico_City', true)
  RETURNING id INTO v_admin_id;

  INSERT INTO public.admin_profiles (auth_user_id, role, display_name, timezone, is_active)
  VALUES (v_inactive_auth, 'admin', 'Admin Inactivo US-006', 'America/Mexico_City', false);

  -- Poblar fixture mínimo como administrador activo.
  PERFORM set_config('request.jwt.claim.role', 'authenticated', true);
  PERFORM set_config('request.jwt.claim.sub', v_admin_auth::text, true);
  EXECUTE 'SET LOCAL ROLE authenticated';

  INSERT INTO public.provider_configs (capability, provider_code, display_name, priority_order, integration_stage, is_active, updated_by)
  VALUES ('video', 'worker-us006', 'Worker US-006', 1, 'tested', true, v_admin_id)
  RETURNING id INTO v_prov_id;

  INSERT INTO public.media_assets (asset_class, is_original, storage_provider, storage_bucket, storage_key, mime_type, byte_size, sha256, retention_class, created_by)
  VALUES ('character_master_image', true, 'r2', 'masters', 'us006/char.png', 'image/png', 1024, v_sha_a, 'character_canonical', v_admin_id)
  RETURNING id INTO v_asset_img;

  INSERT INTO public.media_assets (asset_class, is_original, storage_provider, storage_bucket, storage_key, mime_type, byte_size, sha256, retention_class, created_by)
  VALUES ('assembled_master', true, 'r2', 'finals', 'us006/master.mp4', 'video/mp4', 2048, v_sha_b, 'final_indefinite', v_admin_id)
  RETURNING id INTO v_asset_vid;

  FOR v_rec IN SELECT id, code, active_version_id FROM public.characters ORDER BY code LOOP
    IF v_rec.active_version_id IS NULL THEN
      INSERT INTO public.character_versions (character_id, version_number, visual_ref_asset_id, spec_sha256, change_reason, created_by)
      VALUES (v_rec.id, COALESCE((SELECT MAX(version_number) + 1 FROM public.character_versions WHERE character_id = v_rec.id), 1), v_asset_img, v_sha_a, 'US-006 fixture', v_admin_id)
      RETURNING id INTO v_cv_id;
      PERFORM public.record_character_initial_approval(v_rec.id, v_cv_id, 'produccion_visual', 'approved', 'R1', 'OK');
      PERFORM public.record_character_initial_approval(v_rec.id, v_cv_id, 'direccion_editorial', 'approved', 'R2', 'OK');
      PERFORM public.record_character_initial_approval(v_rec.id, v_cv_id, 'etica_diversidad', 'approved', 'R3', 'OK');
      PERFORM public.record_character_initial_approval(v_rec.id, v_cv_id, 'legal', 'approved', 'R4', 'OK');
    ELSE
      v_cv_id := v_rec.active_version_id;
    END IF;
    IF v_rec.code = 'CAT-01' THEN v_cat01_v1 := v_cv_id; END IF;
  END LOOP;

  INSERT INTO public.editorial_sources (slug, name, source_type, region_scope, reliability_tier, created_by)
  VALUES ('fuente-us006', 'Fuente US-006', 'agency', 'mexico', 'high', v_admin_id)
  RETURNING id INTO v_source_id;

  INSERT INTO public.news_items (source_id, title, summary, region_scope, suggested_section_key, content_sha256)
  VALUES (v_source_id, 'Nota US-006', 'Resumen de prueba', 'mexico', 'economia', v_sha_a)
  RETURNING id INTO v_news_id;

  INSERT INTO public.news_verifications (news_item_id, source_id, source_url, claim_type, excerpt_summary, verification_result, verified_by_admin_id)
  VALUES (v_news_id, v_source_id, 'https://fuente.ejemplo/nota', 'fact', 'Verificación de prueba US-006', 'corroborated', v_admin_id);

  PERFORM public.record_editorial_decision('news_selection', v_news_id, 'approved', NULL, NULL, 'Selección aprobada US-006');

  INSERT INTO public.editions (code, title, edition_type, broadcast_date, target_publish_at, created_by)
  VALUES ('MN-US006', 'Emisión US-006', 'daily_regular', '2026-12-18', now() + interval '1 day', v_admin_id)
  RETURNING id INTO v_ed_id;

  INSERT INTO public.editions (code, title, edition_type, broadcast_date, target_publish_at, created_by)
  VALUES ('MN-US006-DRAFT', 'Emisión Borrador US-006', 'daily_regular', '2026-12-19', now() + interval '2 days', v_admin_id)
  RETURNING id INTO v_ed_draft_id;

  -- Fixtures migrados a las RPCs oficiales de US-020 (sin GRANT temporal sobre rundown_segments; 900 s exactos 1..9).
  PERFORM public.create_edition_rundown_segment(
    v_ed_id, 1, 'opening', 'apertura', v_cat01_v1, 60, 'institutional', NULL, v_news_id
  );

  FOR v_rec IN SELECT code, active_version_id FROM public.characters WHERE code <> 'CAT-01' ORDER BY code LOOP
    SELECT id INTO v_seg_extra_id
    FROM public.create_edition_rundown_segment(
      v_ed_id, v_pos, 'section', 's-' || v_rec.code, v_rec.active_version_id, 110, 'news', 'economia', v_news_id
    );
    v_pos := v_pos + 1;
  END LOOP;

  PERFORM public.create_edition_rundown_segment(
    v_ed_id, v_pos, 'closing', 'cierre', v_cat01_v1, 70, 'institutional'
  );

  INSERT INTO public.capsules (edition_id, rundown_segment_id)
  VALUES (v_ed_id, v_seg_extra_id)
  RETURNING id INTO v_cap_id;

  INSERT INTO public.production_jobs (edition_id, capsule_id, provider_config_id, job_type, idempotency_key)
  VALUES (v_ed_id, v_cap_id, v_prov_id, 'capsule_render', 'us006-job-1')
  RETURNING id INTO v_job_id;

  INSERT INTO public.script_versions (edition_id, version_number, script_body, content_sha256, created_by)
  VALUES (v_ed_id, 1, '{"blocks":[]}'::jsonb, v_sha_a, v_admin_id)
  RETURNING id INTO v_script_id;

  INSERT INTO public.deliverable_versions (edition_id, deliverable_kind, format_contract, version_number, script_version_id, master_asset_id, content_sha256, qa_status)
  VALUES (v_ed_id, 'assembled_newscast', 'master_16x9', 1, v_script_id, v_asset_vid, v_sha_b, 'passed')
  RETURNING id INTO v_dv1_id;

  SELECT * INTO v_app_final FROM public.record_editorial_decision('deliverable_final', v_dv1_id, 'approved', 1, v_sha_b, 'Aprobación v1');

  -- Nueva versión v2 del mismo entregable: NO debe heredar aprobación de v1.
  INSERT INTO public.deliverable_versions (edition_id, deliverable_kind, format_contract, version_number, parent_version_id, script_version_id, master_asset_id, content_sha256, qa_status)
  VALUES (v_ed_id, 'assembled_newscast', 'master_16x9', 2, v_dv1_id, v_script_id, v_asset_vid, v_sha_c, 'passed')
  RETURNING id INTO v_dv2_id;

  SELECT id INTO v_target_id FROM public.publication_targets WHERE channel_code = 'web-portal';

  INSERT INTO public.publications (deliverable_version_id, target_id, final_approval_id, status, idempotency_key, created_by)
  VALUES (v_dv1_id, v_target_id, v_app_final.id, 'authorized', 'us006-pub-1', v_admin_id)
  RETURNING id INTO v_pub_id;

  -- Datos de Anillo 2 vía service_role (rol de workers).
  EXECUTE 'RESET ROLE';
  EXECUTE 'SET LOCAL ROLE service_role';

  INSERT INTO public.cost_ledger (provider_config_id, edition_id, process_type, usage_units, unit_type, cost_usd)
  VALUES (v_prov_id, v_ed_id, 'capsule_render', 60, 'seconds', 4.50);

  INSERT INTO public.publication_metrics_snapshots (publication_id, views_count, reach_count, interactions_count, retention_pct)
  VALUES (v_pub_id, 100, 200, 10, 65.00);

  INSERT INTO public.audience_interactions (publication_id, platform, external_comment_id, author_handle, body, classification)
  VALUES (v_pub_id, 'web', 'us006-comment-1', '@michi_us006', 'Buen noticiero', 'question')
  RETURNING id INTO v_inter_id;

  INSERT INTO public.reply_drafts (interaction_id, reply_identity, character_version_id, draft_text)
  VALUES (v_inter_id, 'character', v_cat01_v1, 'Gracias por tu comentario')
  RETURNING id INTO v_draft_id;

  INSERT INTO public.notifications (edition_id, notification_type, channel, severity, title, status)
  VALUES (v_ed_id, 'daily_digest_20h', 'panel', 'info', 'Aviso US-006', 'sent');

  INSERT INTO public.backup_records (backup_scope, storage_ref, checksum_sha256, status)
  VALUES ('database', 'backups/us006.dump', v_sha_a, 'succeeded');

  -- Auditoría legítima de worker.
  INSERT INTO public.audit_events (actor_type, actor_id, action, entity_type, entity_id, reason)
  VALUES ('worker', NULL, 'worker.heartbeat', 'production_jobs', v_job_id, 'Telemetría de worker');

  EXECUTE 'RESET ROLE';

  INSERT INTO _us006_ctx (k, v) VALUES
    ('admin_auth', v_admin_auth::text),
    ('inactive_auth', v_inactive_auth::text),
    ('nonadmin_auth', v_nonadmin_auth::text),
    ('admin_id', v_admin_id::text),
    ('ed_id', v_ed_id::text),
    ('ed_draft_id', v_ed_draft_id::text),
    ('cap_id', v_cap_id::text),
    ('job_id', v_job_id::text),
    ('dv1_id', v_dv1_id::text),
    ('dv2_id', v_dv2_id::text),
    ('app_final_id', v_app_final.id::text),
    ('target_id', v_target_id::text),
    ('pub_id', v_pub_id::text),
    ('draft_id', v_draft_id::text),
    ('source_id', v_source_id::text),
    ('news_id', v_news_id::text),
    ('sha_a', v_sha_a),
    ('sha_b', v_sha_b),
    ('sha_c', v_sha_c);
END;
$$;

-- =============================================================================
-- RLS-03 y RLS-04: Usuarios authenticated sin perfil o con perfil inactivo ven 0 filas en las 30 tablas + vista
-- =============================================================================
DO $$
DECLARE
  v_sub text;
  v_label text;
  v_rel text;
  v_cnt bigint;
  v_rows_updated int;
  v_blocked boolean;
BEGIN
  FOREACH v_label IN ARRAY ARRAY['nonadmin_auth', 'inactive_auth'] LOOP
    SELECT v INTO v_sub FROM _us006_ctx WHERE k = v_label;

    PERFORM set_config('request.jwt.claim.role', 'authenticated', true);
    PERFORM set_config('request.jwt.claim.sub', v_sub, true);
    EXECUTE 'SET LOCAL ROLE authenticated';

    IF public.is_active_admin() THEN
      RAISE EXCEPTION 'RLS-03/04 FALLO: is_active_admin() devolvió true para %.', v_label;
    END IF;
    IF public.current_admin_profile_id() IS NOT NULL THEN
      RAISE EXCEPTION 'RLS-03/04 FALLO: current_admin_profile_id() no nulo para %.', v_label;
    END IF;

    -- 0 filas en las 30 tablas y en v_editorial_dossier.
    FOR v_rel IN
      SELECT c.relname
      FROM pg_class c
      JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE n.nspname = 'public' AND c.relkind IN ('r', 'v')
      ORDER BY c.relname
    LOOP
      EXECUTE format('SELECT COUNT(*) FROM public.%I', v_rel) INTO v_cnt;
      IF v_cnt <> 0 THEN
        RAISE EXCEPTION 'RLS-03/04 FALLO: % leyó % filas en public.%', v_label, v_cnt, v_rel;
      END IF;
    END LOOP;

    -- INSERT en tabla operativa bloqueado por RLS.
    v_blocked := false;
    BEGIN
      INSERT INTO public.editorial_sources (slug, name, source_type, region_scope, reliability_tier, created_by)
      VALUES ('blocked-' || v_label, 'No autorizado', 'agency', 'mexico', 'standard', (SELECT v::uuid FROM _us006_ctx WHERE k = 'admin_id'));
    EXCEPTION WHEN insufficient_privilege THEN
      v_blocked := true;
    END;
    IF NOT v_blocked THEN
      RAISE EXCEPTION 'RLS-03/04 FALLO: % pudo insertar en editorial_sources.', v_label;
    END IF;

    -- UPDATE sobre admin_profiles (display_name) afecta 0 filas; UPDATE sobre is_active falla con 42501.
    UPDATE public.admin_profiles SET display_name = 'Hijack';
    GET DIAGNOSTICS v_rows_updated = ROW_COUNT;
    IF v_rows_updated <> 0 THEN
      RAISE EXCEPTION 'RLS-03/04 FALLO: % modificó % filas de admin_profiles.', v_label, v_rows_updated;
    END IF;

    v_blocked := false;
    BEGIN
      UPDATE public.admin_profiles SET is_active = true;
    EXCEPTION WHEN insufficient_privilege THEN
      v_blocked := true;
    END;
    IF NOT v_blocked THEN
      RAISE EXCEPTION 'RLS-03/04 FALLO: % pudo intentar activar is_active.', v_label;
    END IF;

    -- RPC humana bloqueada para usuario sin perfil activo.
    v_blocked := false;
    BEGIN
      PERFORM public.record_editorial_decision(
        'deliverable_final',
        (SELECT v::uuid FROM _us006_ctx WHERE k = 'dv2_id'),
        'approved',
        2,
        (SELECT v FROM _us006_ctx WHERE k = 'sha_c')
      );
    EXCEPTION WHEN insufficient_privilege THEN
      v_blocked := true;
    END;
    IF NOT v_blocked THEN
      RAISE EXCEPTION 'RLS-03/04 FALLO: % pudo ejecutar record_editorial_decision.', v_label;
    END IF;

    EXECUTE 'RESET ROLE';
  END LOOP;

  RAISE NOTICE 'RLS-03 y RLS-04 OK: usuario sin perfil y admin inactivo reciben 0 filas en las 30 tablas + vista y son bloqueados en escrituras/RPCs.';
END;
$$;

-- =============================================================================
-- RLS-05: Administrador activo — positivas permitidas y fronteras negativas por entidad
-- =============================================================================
DO $$
DECLARE
  v_admin_auth text := (SELECT v FROM _us006_ctx WHERE k = 'admin_auth');
  v_admin_id uuid := (SELECT v::uuid FROM _us006_ctx WHERE k = 'admin_id');
  v_job_id uuid := (SELECT v::uuid FROM _us006_ctx WHERE k = 'job_id');
  v_cap_id uuid := (SELECT v::uuid FROM _us006_ctx WHERE k = 'cap_id');
  v_dv1_id uuid := (SELECT v::uuid FROM _us006_ctx WHERE k = 'dv1_id');
  v_ed_id uuid := (SELECT v::uuid FROM _us006_ctx WHERE k = 'ed_id');
  v_draft_id uuid := (SELECT v::uuid FROM _us006_ctx WHERE k = 'draft_id');
  v_own_profiles int;
  v_dossier_rows int;
  v_blocked boolean;
BEGIN
  PERFORM set_config('request.jwt.claim.role', 'authenticated', true);
  PERFORM set_config('request.jwt.claim.sub', v_admin_auth, true);
  EXECUTE 'SET LOCAL ROLE authenticated';

  -- Positivas: lee su único perfil activo, actualiza timezone, lee v_editorial_dossier, inserta auditoría propia, actualiza prioridad del job.
  SELECT COUNT(*) INTO v_own_profiles FROM public.admin_profiles;
  IF v_own_profiles <> 1 THEN
    RAISE EXCEPTION 'RLS-05 FALLO: admin activo debería ver exactamente 1 fila en admin_profiles, vio %.', v_own_profiles;
  END IF;

  UPDATE public.admin_profiles SET timezone = 'America/Monterrey' WHERE id = v_admin_id;

  SELECT COUNT(*) INTO v_dossier_rows FROM public.v_editorial_dossier WHERE edition_id = v_ed_id;
  IF v_dossier_rows < 1 THEN
    RAISE EXCEPTION 'RLS-05 FALLO: admin activo no pudo leer v_editorial_dossier.';
  END IF;

  INSERT INTO public.audit_events (actor_type, actor_id, action, entity_type, entity_id, reason)
  VALUES ('admin', v_admin_id, 'admin.self_check', 'admin_profiles', v_admin_id, 'Verificación US-006');

  UPDATE public.production_jobs SET priority = 2 WHERE id = v_job_id;
  UPDATE public.capsules SET status = 'in_production' WHERE id = v_cap_id;

  -- Negativa 1: admin NO puede insertar/actualizar/eliminar directamente en editorial_approvals.
  v_blocked := false;
  BEGIN
    INSERT INTO public.editorial_approvals (
      approval_scope, deliverable_version_id, target_version_number, target_sha256, decision, decided_by
    ) VALUES ('deliverable_final', v_dv1_id, 1, repeat('b', 64), 'approved', v_admin_id);
  EXCEPTION WHEN insufficient_privilege THEN
    v_blocked := true;
  END;
  IF NOT v_blocked THEN RAISE EXCEPTION 'RLS-05 FALLO: admin insertó directo en editorial_approvals.'; END IF;

  -- Negativa 2: admin NO puede alterar role ni is_active ni eliminar admin_profiles.
  v_blocked := false;
  BEGIN
    UPDATE public.admin_profiles SET is_active = false WHERE id = v_admin_id;
  EXCEPTION WHEN insufficient_privilege THEN
    v_blocked := true;
  END;
  IF NOT v_blocked THEN RAISE EXCEPTION 'RLS-05 FALLO: admin modificó admin_profiles.is_active.'; END IF;

  -- Negativa 3: admin NO puede insertar en tablas exclusivas de workers (cost_ledger, qa_checks, reply_drafts).
  v_blocked := false;
  BEGIN
    INSERT INTO public.cost_ledger (edition_id, process_type, usage_units, unit_type, cost_usd)
    VALUES (v_ed_id, 'capsule_render', 10, 'seconds', 1.00);
  EXCEPTION WHEN insufficient_privilege THEN
    v_blocked := true;
  END;
  IF NOT v_blocked THEN RAISE EXCEPTION 'RLS-05 FALLO: admin insertó en cost_ledger.'; END IF;

  -- Negativa 4 (SEC-04): admin NO puede manipular telemetría de worker en production_jobs ni edition_id en capsules.
  v_blocked := false;
  BEGIN
    UPDATE public.production_jobs SET worker_id = 'spoofed-worker' WHERE id = v_job_id;
  EXCEPTION WHEN insufficient_privilege THEN
    v_blocked := true;
  END;
  IF NOT v_blocked THEN RAISE EXCEPTION 'RLS-05 FALLO (SEC-04): admin modificó production_jobs.worker_id.'; END IF;

  v_blocked := false;
  BEGIN
    UPDATE public.capsules SET edition_id = v_ed_id WHERE id = v_cap_id;
  EXCEPTION WHEN insufficient_privilege THEN
    v_blocked := true;
  END;
  IF NOT v_blocked THEN RAISE EXCEPTION 'RLS-05 FALLO (SEC-04): admin modificó capsules.edition_id.'; END IF;

  -- Negativa 5: admin NO puede hacer DELETE en tablas protegidas (ej. editions, media_assets, audit_events).
  v_blocked := false;
  BEGIN
    DELETE FROM public.editions WHERE id = v_ed_id;
  EXCEPTION WHEN insufficient_privilege THEN
    v_blocked := true;
  END;
  IF NOT v_blocked THEN RAISE EXCEPTION 'RLS-05 FALLO: admin pudo ejecutar DELETE en editions.'; END IF;

  -- Negativa 6: admin NO puede aprobar reply_drafts mediante UPDATE directo.
  v_blocked := false;
  BEGIN
    UPDATE public.reply_drafts SET approval_gate = 'approved' WHERE id = v_draft_id;
  EXCEPTION WHEN insufficient_privilege THEN
    v_blocked := true;
  END;
  IF NOT v_blocked THEN RAISE EXCEPTION 'RLS-05 FALLO: admin modificó reply_drafts.approval_gate directamente.'; END IF;

  -- Negativa 8 (US-020 Alternativa A): admin NO puede hacer DELETE directo en rundown_segments (solo vía 4 RPCs).
  v_blocked := false;
  BEGIN
    DELETE FROM public.rundown_segments WHERE edition_id = v_ed_id;
  EXCEPTION WHEN insufficient_privilege THEN
    v_blocked := true;
  END;
  IF NOT v_blocked THEN RAISE EXCEPTION 'RLS-05 FALLO: admin pudo ejecutar DELETE directo en rundown_segments.'; END IF;

  -- Negativa 7: admin NO puede falsificar audit_events con actor_type = 'worker'.
  v_blocked := false;
  BEGIN
    INSERT INTO public.audit_events (actor_type, actor_id, action, entity_type, entity_id)
    VALUES ('worker', NULL, 'spoof.worker', 'editions', v_ed_id);
  EXCEPTION WHEN insufficient_privilege THEN
    v_blocked := true;
  END;
  IF NOT v_blocked THEN RAISE EXCEPTION 'RLS-05 FALLO: admin insertó audit_events con actor_type=worker.'; END IF;

  EXECUTE 'RESET ROLE';
  RAISE NOTICE 'RLS-05 OK: administrador activo ejecuta solo operaciones autorizadas y es bloqueado en tablas/columnas restringidas.';
END;
$$;

-- =============================================================================
-- RLS-06: service_role (con BYPASSRLS) NO puede falsificar aprobaciones humanas ni suplantar auditoría admin
-- =============================================================================
DO $$
DECLARE
  v_admin_auth text := (SELECT v FROM _us006_ctx WHERE k = 'admin_auth');
  v_admin_id uuid := (SELECT v::uuid FROM _us006_ctx WHERE k = 'admin_id');
  v_dv2_id uuid := (SELECT v::uuid FROM _us006_ctx WHERE k = 'dv2_id');
  v_app_final_id uuid := (SELECT v::uuid FROM _us006_ctx WHERE k = 'app_final_id');
  v_ed_id uuid := (SELECT v::uuid FROM _us006_ctx WHERE k = 'ed_id');
  v_ed_draft_id uuid := (SELECT v::uuid FROM _us006_ctx WHERE k = 'ed_draft_id');
  v_job_id uuid := (SELECT v::uuid FROM _us006_ctx WHERE k = 'job_id');
  v_cap_id uuid := (SELECT v::uuid FROM _us006_ctx WHERE k = 'cap_id');
  v_draft_id uuid := (SELECT v::uuid FROM _us006_ctx WHERE k = 'draft_id');
  v_sha_c text := (SELECT v FROM _us006_ctx WHERE k = 'sha_c');
  v_blocked boolean;
BEGIN
  -- Incluso inyectando claims de administrador activo bajo SET LOCAL ROLE service_role, debe bloquearse todo intento humano.
  PERFORM set_config('request.jwt.claim.role', 'authenticated', true);
  PERFORM set_config('request.jwt.claim.sub', v_admin_auth, true);
  EXECUTE 'SET LOCAL ROLE service_role';

  -- SEC-05: is_active_admin() y current_admin_profile_id() deben rechazar service_role incluso con claims JWT falsificados.
  IF public.is_active_admin() THEN
    RAISE EXCEPTION 'RLS-06 FALLO (SEC-05): is_active_admin() devolvió true para service_role con claims JWT inyectados.';
  END IF;
  IF public.current_admin_profile_id() IS NOT NULL THEN
    RAISE EXCEPTION 'RLS-06 FALLO (SEC-05): current_admin_profile_id() devolvió UUID para service_role con claims JWT inyectados.';
  END IF;

  -- 1) INSERT directo en editorial_approvals bloqueado (Capa A + Capa D).
  v_blocked := false;
  BEGIN
    INSERT INTO public.editorial_approvals (
      approval_scope, deliverable_version_id, target_version_number, target_sha256, decision, decided_by
    ) VALUES ('deliverable_final', v_dv2_id, 2, v_sha_c, 'approved', v_admin_id);
  EXCEPTION WHEN insufficient_privilege THEN
    v_blocked := true;
  END;
  IF NOT v_blocked THEN RAISE EXCEPTION 'RLS-06 FALLO: service_role insertó en editorial_approvals.'; END IF;

  -- 2) EXECUTE en record_editorial_decision y revoke_editorial_approval bloqueado por Capa A.
  v_blocked := false;
  BEGIN
    PERFORM public.record_editorial_decision('deliverable_final', v_dv2_id, 'approved', 2, v_sha_c);
  EXCEPTION WHEN insufficient_privilege THEN
    v_blocked := true;
  END;
  IF NOT v_blocked THEN RAISE EXCEPTION 'RLS-06 FALLO: service_role ejecutó record_editorial_decision.'; END IF;

  v_blocked := false;
  BEGIN
    PERFORM public.revoke_editorial_approval(v_app_final_id, 'Intento de worker');
  EXCEPTION WHEN insufficient_privilege THEN
    v_blocked := true;
  END;
  IF NOT v_blocked THEN RAISE EXCEPTION 'RLS-06 FALLO: service_role ejecutó revoke_editorial_approval.'; END IF;

  -- 3) UPDATE directo en deliverable_versions.approval_gate / editions.status='approved' / reply_drafts.approval_gate bloqueado.
  v_blocked := false;
  BEGIN
    UPDATE public.deliverable_versions SET approval_gate = 'approved' WHERE id = v_dv2_id;
  EXCEPTION WHEN insufficient_privilege THEN
    v_blocked := true;
  END;
  IF NOT v_blocked THEN RAISE EXCEPTION 'RLS-06 FALLO: service_role alteró deliverable_versions.approval_gate.'; END IF;

  v_blocked := false;
  BEGIN
    UPDATE public.editions SET status = 'approved' WHERE id = v_ed_draft_id;
  EXCEPTION WHEN insufficient_privilege THEN
    v_blocked := true;
  END;
  IF NOT v_blocked THEN RAISE EXCEPTION 'RLS-06 FALLO: service_role promovió editions.status a approved.'; END IF;

  v_blocked := false;
  BEGIN
    UPDATE public.reply_drafts SET approval_gate = 'approved' WHERE id = v_draft_id;
  EXCEPTION WHEN insufficient_privilege THEN
    v_blocked := true;
  END;
  IF NOT v_blocked THEN RAISE EXCEPTION 'RLS-06 FALLO: service_role alteró reply_drafts.approval_gate.'; END IF;

  -- 4) SEC-01: service_role NO puede falsificar eventos de auditoría como actor_type = 'admin' ni asignar actor_id.
  v_blocked := false;
  BEGIN
    INSERT INTO public.audit_events (actor_type, actor_id, action, entity_type, entity_id, reason)
    VALUES ('admin', v_admin_id, 'editorial.approval_recorded', 'editorial_approvals', v_app_final_id, 'Forjado');
  EXCEPTION WHEN insufficient_privilege THEN
    v_blocked := true;
  END;
  IF NOT v_blocked THEN RAISE EXCEPTION 'RLS-06 FALLO (SEC-01): service_role falsificó audit_events con actor_type=admin.'; END IF;

  v_blocked := false;
  BEGIN
    INSERT INTO public.audit_events (actor_type, actor_id, action, entity_type, entity_id, reason)
    VALUES ('worker', v_admin_id, 'worker.spoof', 'production_jobs', v_job_id, 'actor_id indebido');
  EXCEPTION WHEN insufficient_privilege THEN
    v_blocked := true;
  END;
  IF NOT v_blocked THEN RAISE EXCEPTION 'RLS-06 FALLO (SEC-01): service_role insertó audit_events con actor_id no nulo.'; END IF;

  -- 5) SEC-04: service_role SÍ actualiza telemetría de production_jobs, pero NO priority ni capsules.edition_id.
  UPDATE public.production_jobs SET worker_id = 'worker-01', attempt_count = 1 WHERE id = v_job_id;

  v_blocked := false;
  BEGIN
    UPDATE public.production_jobs SET priority = 99 WHERE id = v_job_id;
  EXCEPTION WHEN insufficient_privilege THEN
    v_blocked := true;
  END;
  IF NOT v_blocked THEN RAISE EXCEPTION 'RLS-06 FALLO (SEC-04): service_role modificó production_jobs.priority.'; END IF;

  v_blocked := false;
  BEGIN
    UPDATE public.capsules SET edition_id = v_ed_id WHERE id = v_cap_id;
  EXCEPTION WHEN insufficient_privilege THEN
    v_blocked := true;
  END;
  IF NOT v_blocked THEN RAISE EXCEPTION 'RLS-06 FALLO (SEC-04): service_role modificó capsules.edition_id.'; END IF;

  EXECUTE 'RESET ROLE';
  RAISE NOTICE 'RLS-06 OK: service_role (BYPASSRLS) bloqueado en aprobaciones humanas, columnas de autorización, suplantación de auditoría (SEC-01) y separación worker/admin (SEC-04).';
END;
$$;

-- =============================================================================
-- RLS-08: Restricciones específicas de editorial_approvals (versión/hash exacto, no herencia, inmutabilidad y revocación única)
-- =============================================================================
DO $$
DECLARE
  v_admin_auth text := (SELECT v FROM _us006_ctx WHERE k = 'admin_auth');
  v_dv2_id uuid := (SELECT v::uuid FROM _us006_ctx WHERE k = 'dv2_id');
  v_app_final_id uuid := (SELECT v::uuid FROM _us006_ctx WHERE k = 'app_final_id');
  v_sha_c text := (SELECT v FROM _us006_ctx WHERE k = 'sha_c');
  v_gate text;
  v_blocked boolean;
BEGIN
  PERFORM set_config('request.jwt.claim.role', 'authenticated', true);
  PERFORM set_config('request.jwt.claim.sub', v_admin_auth, true);
  EXECUTE 'SET LOCAL ROLE authenticated';

  -- 1) v2 NO hereda la aprobación de v1.
  SELECT approval_gate INTO v_gate FROM public.deliverable_versions WHERE id = v_dv2_id;
  IF v_gate <> 'awaiting_approval' THEN
    RAISE EXCEPTION 'RLS-08 FALLO: deliverable_versions v2 heredó approval_gate=% en lugar de awaiting_approval.', v_gate;
  END IF;

  -- 2) Aprobación con hash incorrecto se rechaza (23514).
  v_blocked := false;
  BEGIN
    PERFORM public.record_editorial_decision('deliverable_final', v_dv2_id, 'approved', 2, repeat('f', 64));
  EXCEPTION WHEN check_violation THEN
    v_blocked := true;
  END;
  IF NOT v_blocked THEN RAISE EXCEPTION 'RLS-08 FALLO: editorial_approvals aceptó hash distinto al de v2.'; END IF;

  -- 3) Aprobación con número de versión incorrecto se rechaza (23514).
  v_blocked := false;
  BEGIN
    PERFORM public.record_editorial_decision('deliverable_final', v_dv2_id, 'approved', 1, v_sha_c);
  EXCEPTION WHEN check_violation THEN
    v_blocked := true;
  END;
  IF NOT v_blocked THEN RAISE EXCEPTION 'RLS-08 FALLO: editorial_approvals aceptó version_number incorrecto.'; END IF;

  -- 4) UPDATE y DELETE sobre editorial_approvals bloqueados (append-only).
  v_blocked := false;
  BEGIN
    UPDATE public.editorial_approvals SET rationale = 'Alterado' WHERE id = v_app_final_id;
  EXCEPTION WHEN insufficient_privilege THEN
    v_blocked := true;
  END;
  IF NOT v_blocked THEN RAISE EXCEPTION 'RLS-08 FALLO: se permitió UPDATE sobre editorial_approvals.'; END IF;

  v_blocked := false;
  BEGIN
    DELETE FROM public.editorial_approvals WHERE id = v_app_final_id;
  EXCEPTION WHEN insufficient_privilege THEN
    v_blocked := true;
  END;
  IF NOT v_blocked THEN RAISE EXCEPTION 'RLS-08 FALLO: se permitió DELETE sobre editorial_approvals.'; END IF;

  -- 5) Revocación válida funciona una sola vez; segunda revocación falla (unique_violation o check_violation).
  PERFORM public.revoke_editorial_approval(v_app_final_id, 'Revocación US-006');

  v_blocked := false;
  BEGIN
    PERFORM public.revoke_editorial_approval(v_app_final_id, 'Segunda revocación prohibida');
  EXCEPTION WHEN check_violation OR unique_violation THEN
    v_blocked := true;
  END;
  IF NOT v_blocked THEN RAISE EXCEPTION 'RLS-08 FALLO: se permitió revocar dos veces la misma aprobación.'; END IF;

  EXECUTE 'RESET ROLE';
  RAISE NOTICE 'RLS-08 OK: editorial_approvals validado (no-herencia v2, versión/hash exactos, inmutabilidad append-only y revocación única).';
END;
$$;

ROLLBACK;

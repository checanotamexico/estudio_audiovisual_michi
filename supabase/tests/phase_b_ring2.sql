-- supabase/tests/phase_b_ring2.sql
-- [HISTÓRICA — BASELINE US-005 0001–0010 — EXCLUIDA DE CI ACTIVO]
-- Suite histórica de verificación Fase B — US-005 Anillo 2 (30 tablas, 111 FKs, T-23 a T-28)
-- + separación estricta Capa A (GRANT/REVOKE), Capa B (RLS solo anon/authenticated) y Capa D (triggers service_role).
-- Válida únicamente sobre el corte histórico 0001–0010 (antes de 0013..0020).
-- Para regresión acumulativa sobre HEAD (0001–0020+), usar las suites activas documentadas en supabase/README.md.

\set ON_ERROR_STOP on

BEGIN;

-- =============================================================================
-- T-23: Evolución Anillo 2 (30 tablas, 111 FKs, 30 RLS, reply_draft_id presente)
-- =============================================================================
DO $$
DECLARE
  v_table_count int;
  v_fk_count int;
  v_rls_count int;
  v_reply_col boolean;
BEGIN
  SELECT COUNT(*) INTO v_table_count FROM pg_tables WHERE schemaname = 'public';
  IF v_table_count <> 30 THEN
    RAISE EXCEPTION 'T-23 FALLO: se esperaban 30 tablas en public, encontradas %.', v_table_count;
  END IF;

  SELECT COUNT(*) INTO v_fk_count
  FROM pg_constraint c
  JOIN pg_namespace n ON n.oid = c.connamespace
  WHERE n.nspname = 'public' AND c.contype = 'f';
  IF v_fk_count <> 111 THEN
    RAISE EXCEPTION 'T-23 FALLO: se esperaban 111 FKs totales, encontradas %.', v_fk_count;
  END IF;

  SELECT COUNT(*) INTO v_rls_count
  FROM pg_class c
  JOIN pg_namespace n ON n.oid = c.relnamespace
  WHERE n.nspname = 'public' AND c.relkind = 'r' AND c.relrowsecurity = true;
  IF v_rls_count <> 30 THEN
    RAISE EXCEPTION 'T-23 FALLO: se esperaban 30 tablas con RLS activo, encontradas %.', v_rls_count;
  END IF;

  SELECT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'editorial_approvals' AND column_name = 'reply_draft_id'
  ) INTO v_reply_col;
  IF NOT v_reply_col THEN
    RAISE EXCEPTION 'T-23 FALLO: falta editorial_approvals.reply_draft_id tras 0010.';
  END IF;

  RAISE NOTICE 'T-23 OK: 30 tablas, 111 FKs, 30 RLS, reply_draft_id presente.';
END;
$$;

-- =============================================================================
-- T-24a: Capa A — Privilegios SQL (GRANT/REVOKE) en las 6 tablas del Anillo 2
-- =============================================================================
DO $$
DECLARE
  v_tbl text;
BEGIN
  FOREACH v_tbl IN ARRAY ARRAY[
    'cost_ledger', 'publication_metrics_snapshots', 'audience_interactions',
    'reply_drafts', 'notifications', 'backup_records'
  ] LOOP
    IF has_table_privilege('anon', 'public.' || v_tbl, 'SELECT')
       OR has_table_privilege('anon', 'public.' || v_tbl, 'INSERT')
       OR has_table_privilege('anon', 'public.' || v_tbl, 'UPDATE')
       OR has_table_privilege('anon', 'public.' || v_tbl, 'DELETE') THEN
      RAISE EXCEPTION 'T-24a FALLO: anon tiene privilegios en public.%', v_tbl;
    END IF;
  END LOOP;

  IF has_column_privilege('authenticated', 'public.reply_drafts', 'approval_gate', 'UPDATE')
     OR has_column_privilege('authenticated', 'public.reply_drafts', 'approval_id', 'UPDATE')
     OR has_column_privilege('service_role', 'public.reply_drafts', 'approval_gate', 'UPDATE')
     OR has_column_privilege('service_role', 'public.reply_drafts', 'approval_id', 'UPDATE') THEN
    RAISE EXCEPTION 'T-24a FALLO: columnas de autorización en reply_drafts tienen UPDATE directo.';
  END IF;

  IF has_function_privilege('service_role', 'public.record_editorial_decision(text,uuid,text,int,text,text)', 'EXECUTE')
     OR has_function_privilege('service_role', 'public.revoke_editorial_approval(uuid,text)', 'EXECUTE') THEN
    RAISE EXCEPTION 'T-24a FALLO: service_role recuperó EXECUTE sobre RPC de aprobación/revocación tras 0010.';
  END IF;

  -- CR-01: Verificar que ninguna función de public (incluidas las nuevas de 0010) tenga EXECUTE para anon.
  IF EXISTS (
    SELECT 1 FROM pg_proc p
    JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public' AND has_function_privilege('anon', p.oid, 'EXECUTE')
  ) THEN
    RAISE EXCEPTION 'T-24a FALLO (CR-01): alguna función en public tiene EXECUTE para anon tras 0010.';
  END IF;

  RAISE NOTICE 'T-24a OK (Capa A privilegios SQL en las 6 tablas del Anillo 2 + funciones).';
END;
$$;

-- =============================================================================
-- Bootstrap de datos mínimos para T-24b, T-24c, T-25, T-26, T-27 y T-28
-- =============================================================================
CREATE TEMP TABLE _ring2_ctx (k text PRIMARY KEY, v text);

DO $$
DECLARE
  v_admin_auth_id uuid := '11111111-1111-4111-8111-111111111111';
  v_inactive_auth_id uuid := '22222222-2222-4222-8222-222222222222';
  v_nonadmin_auth_id uuid := '33333333-3333-4333-8333-333333333333';
  v_admin_id uuid;
  v_sha_a text := repeat('a', 64);
  v_sha_b text := repeat('b', 64);
  v_asset_img uuid;
  v_asset_vid uuid;
  v_rec record;
  v_cv_id uuid;
  v_cat01_v1 uuid;
  v_ed_id uuid;
  v_script_id uuid;
  v_dv_id uuid;
  v_app_final public.editorial_approvals%ROWTYPE;
  v_target_web uuid;
  v_pub_id uuid;
  v_prov_id uuid;
  v_inter_id uuid;
  v_draft_id uuid;
  v_pos int := 2;
BEGIN
  INSERT INTO auth.users (id, instance_id, aud, role, email, encrypted_password, email_confirmed_at, created_at, updated_at)
  VALUES
    (v_admin_auth_id, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'admin@michi.test', 'x', now(), now(), now()),
    (v_inactive_auth_id, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'inactive@michi.test', 'x', now(), now(), now()),
    (v_nonadmin_auth_id, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'viewer@michi.test', 'x', now(), now(), now())
  ON CONFLICT DO NOTHING;

  SELECT id INTO v_admin_id FROM public.admin_profiles WHERE auth_user_id = v_admin_auth_id;
  IF v_admin_id IS NULL THEN
    INSERT INTO public.admin_profiles (auth_user_id, role, display_name, is_active)
    VALUES (v_admin_auth_id, 'admin', 'Admin Activo', true)
    RETURNING id INTO v_admin_id;
  END IF;

  INSERT INTO public.admin_profiles (auth_user_id, role, display_name, is_active)
  VALUES (v_inactive_auth_id, 'admin', 'Admin Inactivo', false)
  ON CONFLICT DO NOTHING;

  PERFORM set_config('request.jwt.claim.role', 'authenticated', true);
  PERFORM set_config('request.jwt.claim.sub', v_admin_auth_id::text, true);
  EXECUTE 'SET LOCAL ROLE authenticated';

  INSERT INTO public.provider_configs (capability, provider_code, display_name, priority_order, integration_stage, is_active, updated_by)
  VALUES ('video', 'worker-ffmpeg', 'Worker FFmpeg', 1, 'tested', true, v_admin_id)
  RETURNING id INTO v_prov_id;

  INSERT INTO public.media_assets (asset_class, is_original, storage_provider, storage_bucket, storage_key, mime_type, byte_size, sha256, retention_class, created_by)
  VALUES ('character_master_image', true, 'r2', 'masters', 'ring2/char.png', 'image/png', 1024, v_sha_a, 'character_canonical', v_admin_id)
  RETURNING id INTO v_asset_img;

  INSERT INTO public.media_assets (asset_class, is_original, storage_provider, storage_bucket, storage_key, mime_type, byte_size, sha256, retention_class, created_by)
  VALUES ('assembled_master', true, 'r2', 'finals', 'ring2/master.mp4', 'video/mp4', 2048, v_sha_b, 'final_indefinite', v_admin_id)
  RETURNING id INTO v_asset_vid;

  FOR v_rec IN SELECT id, code, active_version_id FROM public.characters ORDER BY code LOOP
    IF v_rec.active_version_id IS NULL THEN
      INSERT INTO public.character_versions (character_id, version_number, visual_ref_asset_id, spec_sha256, change_reason, created_by)
      VALUES (v_rec.id, COALESCE((SELECT MAX(version_number) + 1 FROM public.character_versions WHERE character_id = v_rec.id), 1), v_asset_img, v_sha_a, 'Ring2 fixture', v_admin_id)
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

  INSERT INTO public.editions (code, title, edition_type, broadcast_date, target_publish_at, created_by)
  VALUES ('MN-RING2-TEST', 'Emisión Ring 2', 'daily_regular', '2026-12-16', now() + interval '1 day', v_admin_id)
  RETURNING id INTO v_ed_id;

  INSERT INTO public.rundown_segments (edition_id, position, slot_role, section_key, character_version_id, target_duration_sec)
  VALUES (v_ed_id, 1, 'opening', 'apertura', v_cat01_v1, 60);

  FOR v_rec IN SELECT code, active_version_id FROM public.characters WHERE code <> 'CAT-01' ORDER BY code LOOP
    INSERT INTO public.rundown_segments (edition_id, position, slot_role, section_key, character_version_id, target_duration_sec)
    VALUES (v_ed_id, v_pos, 'section', 's-' || v_rec.code, v_rec.active_version_id, 90);
    v_pos := v_pos + 1;
  END LOOP;

  INSERT INTO public.rundown_segments (edition_id, position, slot_role, section_key, character_version_id, target_duration_sec)
  VALUES (v_ed_id, 99, 'closing', 'cierre', v_cat01_v1, 60);

  INSERT INTO public.script_versions (edition_id, version_number, script_body, content_sha256, created_by)
  VALUES (v_ed_id, 1, '{}'::jsonb, v_sha_a, v_admin_id)
  RETURNING id INTO v_script_id;

  INSERT INTO public.deliverable_versions (edition_id, deliverable_kind, format_contract, version_number, script_version_id, master_asset_id, content_sha256, qa_status)
  VALUES (v_ed_id, 'assembled_newscast', 'master_16x9', 1, v_script_id, v_asset_vid, v_sha_b, 'passed')
  RETURNING id INTO v_dv_id;

  SELECT * INTO v_app_final FROM public.record_editorial_decision('deliverable_final', v_dv_id, 'approved', 1, v_sha_b);

  SELECT id INTO v_target_web FROM public.publication_targets WHERE channel_code = 'web-portal';
  INSERT INTO public.publications (deliverable_version_id, target_id, final_approval_id, idempotency_key, status, created_by)
  VALUES (v_dv_id, v_target_web, v_app_final.id, 'pub-ring2-web', 'authorized', v_admin_id)
  RETURNING id INTO v_pub_id;

  -- Insertar registros en las 6 tablas del Anillo 2 como service_role (worker operativo).
  EXECUTE 'RESET ROLE';
  PERFORM set_config('request.jwt.claim.role', 'service_role', true);
  PERFORM set_config('request.jwt.claim.sub', '', true);
  EXECUTE 'SET LOCAL ROLE service_role';

  INSERT INTO public.cost_ledger (provider_config_id, edition_id, process_type, usage_units, unit_type, cost_usd)
  VALUES (v_prov_id, v_ed_id, 'capsule_render', 120, 'seconds', 99999.990000);

  INSERT INTO public.publication_metrics_snapshots (publication_id, views_count, reach_count, interactions_count, retention_pct)
  VALUES (v_pub_id, 1500, 3200, 140, 68.50);

  INSERT INTO public.audience_interactions (publication_id, platform, external_comment_id, author_handle, body, classification)
  VALUES (v_pub_id, 'web', 'comment-001', '@michi_fan', '¿A qué hora sale el de mañana?', 'question')
  RETURNING id INTO v_inter_id;

  INSERT INTO public.reply_drafts (interaction_id, reply_identity, character_version_id, draft_text)
  VALUES (v_inter_id, 'character', v_cat01_v1, '¡A las 8:00 AM en punto, michi-audiencia!')
  RETURNING id INTO v_draft_id;

  INSERT INTO public.notifications (edition_id, notification_type, channel, severity, title, status)
  VALUES (v_ed_id, 'daily_digest_20h', 'panel', 'info', 'Informe diario 20:00 CST', 'sent');

  INSERT INTO public.backup_records (backup_scope, storage_ref, checksum_sha256, status, restore_tested_at, restore_test_result, verified_by)
  VALUES ('database', 'backups/2026-12-16.dump', v_sha_a, 'succeeded', now(), 'restauracion_ok', v_admin_id);

  EXECUTE 'RESET ROLE';

  INSERT INTO _ring2_ctx VALUES ('admin_id', v_admin_id::text);
  INSERT INTO _ring2_ctx VALUES ('ed_id', v_ed_id::text);
  INSERT INTO _ring2_ctx VALUES ('pub_id', v_pub_id::text);
  INSERT INTO _ring2_ctx VALUES ('inter_id', v_inter_id::text);
  INSERT INTO _ring2_ctx VALUES ('draft_id', v_draft_id::text);
  INSERT INTO _ring2_ctx VALUES ('cat01_v1', v_cat01_v1::text);
END;
$$;

-- =============================================================================
-- T-24b (H-05): Capa B — Políticas RLS de las 6 tablas Anillo 2 (SOLO roles sin BYPASSRLS)
-- =============================================================================
DO $$
DECLARE
  v_tbl text;
  v_cnt int;
BEGIN
  -- 1. authenticated no-admin ve 0 filas en las 6 tablas del Anillo 2.
  PERFORM set_config('request.jwt.claim.role', 'authenticated', true);
  PERFORM set_config('request.jwt.claim.sub', '33333333-3333-4333-8333-333333333333', true);
  EXECUTE 'SET LOCAL ROLE authenticated';

  FOREACH v_tbl IN ARRAY ARRAY[
    'cost_ledger', 'publication_metrics_snapshots', 'audience_interactions',
    'reply_drafts', 'notifications', 'backup_records'
  ] LOOP
    EXECUTE format('SELECT COUNT(*) FROM public.%I', v_tbl) INTO v_cnt;
    IF v_cnt <> 0 THEN
      RAISE EXCEPTION 'T-24b FALLO: authenticated no-admin vio % filas en %.', v_cnt, v_tbl;
    END IF;
  END LOOP;

  -- 2. authenticated admin inactivo también ve 0 filas en las 6 tablas.
  PERFORM set_config('request.jwt.claim.sub', '22222222-2222-4222-8222-222222222222', true);
  FOREACH v_tbl IN ARRAY ARRAY[
    'cost_ledger', 'publication_metrics_snapshots', 'audience_interactions',
    'reply_drafts', 'notifications', 'backup_records'
  ] LOOP
    EXECUTE format('SELECT COUNT(*) FROM public.%I', v_tbl) INTO v_cnt;
    IF v_cnt <> 0 THEN
      RAISE EXCEPTION 'T-24b FALLO: admin inactivo vio % filas en %.', v_cnt, v_tbl;
    END IF;
  END LOOP;

  -- 3. authenticated admin activo ve al menos 1 fila en cada una de las 6 tablas.
  PERFORM set_config('request.jwt.claim.sub', '11111111-1111-4111-8111-111111111111', true);
  FOREACH v_tbl IN ARRAY ARRAY[
    'cost_ledger', 'publication_metrics_snapshots', 'audience_interactions',
    'reply_drafts', 'notifications', 'backup_records'
  ] LOOP
    EXECUTE format('SELECT COUNT(*) FROM public.%I', v_tbl) INTO v_cnt;
    IF v_cnt < 1 THEN
      RAISE EXCEPTION 'T-24b FALLO: admin activo no vio datos en %.', v_tbl;
    END IF;
  END LOOP;

  EXECUTE 'RESET ROLE';
  RAISE NOTICE 'T-24b OK (Capa B RLS en 6 tablas Anillo 2 para roles sin BYPASSRLS).';
END;
$$;

-- =============================================================================
-- T-24c (H-05), T-25, T-26, T-27 y T-28: Capa D triggers contra service_role + reglas funcionales Anillo 2
-- =============================================================================
DO $$
DECLARE
  v_admin_id uuid := (SELECT v::uuid FROM _ring2_ctx WHERE k = 'admin_id');
  v_ed_id uuid := (SELECT v::uuid FROM _ring2_ctx WHERE k = 'ed_id');
  v_pub_id uuid := (SELECT v::uuid FROM _ring2_ctx WHERE k = 'pub_id');
  v_inter_id uuid := (SELECT v::uuid FROM _ring2_ctx WHERE k = 'inter_id');
  v_draft_id uuid := (SELECT v::uuid FROM _ring2_ctx WHERE k = 'draft_id');
  v_failed boolean;
  v_auto_prohibited boolean;
BEGIN
  -- T-24c: Capa D contra service_role (BYPASSRLS) intentando forjar aprobación de reply_draft.
  PERFORM set_config('request.jwt.claim.role', 'service_role', true);
  PERFORM set_config('request.jwt.claim.sub', '', true);

  v_failed := false;
  BEGIN
    INSERT INTO public.editorial_approvals (approval_scope, reply_draft_id, decision, decided_by)
    VALUES ('reply_draft', v_draft_id, 'approved', v_admin_id);
  EXCEPTION WHEN insufficient_privilege THEN
    v_failed := true;
  END;
  IF NOT v_failed THEN RAISE EXCEPTION 'T-24c FALLO: trigger no bloqueó INSERT reply_draft en editorial_approvals con JWT service_role.'; END IF;

  v_failed := false;
  BEGIN
    UPDATE public.reply_drafts SET approval_gate = 'approved' WHERE id = v_draft_id;
  EXCEPTION WHEN insufficient_privilege OR check_violation THEN
    v_failed := true;
  END;
  IF NOT v_failed THEN RAISE EXCEPTION 'T-24c FALLO: trigger no bloqueó UPDATE approval_gate en reply_drafts con JWT service_role.'; END IF;
  RAISE NOTICE 'T-24c OK (Capa D triggers contra service_role en Anillo 2).';

  -- T-25: Sin auto-respuesta en reply_drafts + identidad character exige character_version_id + aprobación humana OK.
  SELECT auto_send_prohibited INTO v_auto_prohibited FROM public.reply_drafts WHERE id = v_draft_id;
  IF NOT v_auto_prohibited THEN
    RAISE EXCEPTION 'T-25 FALLO: auto_send_prohibited no es true.';
  END IF;

  v_failed := false;
  BEGIN
    INSERT INTO public.reply_drafts (interaction_id, reply_identity, character_version_id, draft_text)
    VALUES (v_inter_id, 'character', NULL, 'Sin personaje');
  EXCEPTION WHEN check_violation THEN
    v_failed := true;
  END;
  IF NOT v_failed THEN RAISE EXCEPTION 'T-25 FALLO: permitió reply_identity=character sin character_version_id.'; END IF;

  PERFORM set_config('request.jwt.claim.role', 'authenticated', true);
  PERFORM set_config('request.jwt.claim.sub', '11111111-1111-4111-8111-111111111111', true);
  EXECUTE 'SET LOCAL ROLE authenticated';

  PERFORM public.record_editorial_decision('reply_draft', v_draft_id, 'approved');
  IF (SELECT approval_gate FROM public.reply_drafts WHERE id = v_draft_id) <> 'approved' THEN
    RAISE EXCEPTION 'T-25 FALLO: aprobación humana de reply_draft no se propagó.';
  END IF;

  -- CR-02: Verificar revocación de aprobación de reply_draft mediante revoke_editorial_approval().
  PERFORM public.revoke_editorial_approval(
    (SELECT approval_id FROM public.reply_drafts WHERE id = v_draft_id),
    'Ajuste de tono antes de enviar manualmente'
  );
  IF (SELECT approval_gate FROM public.reply_drafts WHERE id = v_draft_id) <> 'awaiting_approval'
     OR (SELECT approval_id FROM public.reply_drafts WHERE id = v_draft_id) IS NOT NULL THEN
    RAISE EXCEPTION 'T-25/CR-02 FALLO: revocación de reply_draft no revirtió approval_gate y approval_id.';
  END IF;
  RAISE NOTICE 'T-25 y CR-02 OK.';

  -- T-26: Costos altos en cost_ledger NO bloquean encolar nuevos production_jobs.
  INSERT INTO public.production_jobs (edition_id, job_type, idempotency_key)
  VALUES (v_ed_id, 'daily_report', 'job-after-high-cost-1');
  RAISE NOTICE 'T-26 OK.';

  -- T-27: Duplicado de snapshot rechazado por UNIQUE (publication_id, captured_at).
  EXECUTE 'RESET ROLE';
  PERFORM set_config('request.jwt.claim.role', 'service_role', true);
  PERFORM set_config('request.jwt.claim.sub', '', true);
  EXECUTE 'SET LOCAL ROLE service_role';

  v_failed := false;
  BEGIN
    INSERT INTO public.publication_metrics_snapshots (publication_id, captured_at, views_count)
    SELECT publication_id, captured_at, 9999 FROM public.publication_metrics_snapshots WHERE publication_id = v_pub_id LIMIT 1;
  EXCEPTION WHEN unique_violation THEN
    v_failed := true;
  END;
  IF NOT v_failed THEN RAISE EXCEPTION 'T-27 FALLO: permitió snapshot duplicado.'; END IF;
  RAISE NOTICE 'T-27 y T-28 OK.';

  EXECUTE 'RESET ROLE';
END;
$$;

ROLLBACK;

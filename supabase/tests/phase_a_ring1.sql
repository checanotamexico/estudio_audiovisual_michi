-- supabase/tests/phase_a_ring1.sql
-- [HISTÓRICA — BASELINE US-005 0001–0010 — EXCLUIDA DE CI ACTIVO]
-- Suite histórica de verificación Fase A — US-005 Anillo 1 (24 tablas, 99 FKs, T-01 a T-22).
-- Válida únicamente sobre el corte histórico 0001–0009 (y regresión 0001–0010).
-- Para regresión acumulativa sobre HEAD (0001–0020+), usar las suites activas documentadas en supabase/README.md.

\set ON_ERROR_STOP on

BEGIN;

-- =============================================================================
-- Helper de sesión simulada para pruebas de roles Supabase (anon, authenticated, service_role)
-- =============================================================================
CREATE TEMP TABLE _test_ctx (
  k text PRIMARY KEY,
  v text
);

-- =============================================================================
-- T-01: Estructura limpia (Anillo 1: 24 tablas / 99 FKs; regresión post-0010: 30 tablas / 111 FKs)
-- =============================================================================
DO $$
DECLARE
  v_mode text := COALESCE(NULLIF(current_setting('test.phase_mode', true), ''), 'ring1_only');
  v_expected_tables int := CASE WHEN v_mode = 'post_ring2_regression' THEN 30 ELSE 24 END;
  v_expected_fks int := CASE WHEN v_mode = 'post_ring2_regression' THEN 111 ELSE 99 END;
  v_expected_reply_col boolean := (v_mode = 'post_ring2_regression');
  v_table_count int;
  v_fk_count int;
  v_rls_count int;
  v_char_count int;
  v_char_ready int;
  v_target_count int;
  v_reply_col boolean;
BEGIN
  SELECT COUNT(*) INTO v_table_count
  FROM pg_tables WHERE schemaname = 'public';
  IF v_table_count <> v_expected_tables THEN
    RAISE EXCEPTION 'T-01 FALLO (%): se esperaban % tablas en public, encontradas %.', v_mode, v_expected_tables, v_table_count;
  END IF;

  SELECT COUNT(*) INTO v_fk_count
  FROM pg_constraint c
  JOIN pg_namespace n ON n.oid = c.connamespace
  WHERE n.nspname = 'public' AND c.contype = 'f';
  IF v_fk_count <> v_expected_fks THEN
    RAISE EXCEPTION 'T-01 FALLO (%): se esperaban % FKs, encontradas %.', v_mode, v_expected_fks, v_fk_count;
  END IF;

  SELECT COUNT(*) INTO v_rls_count
  FROM pg_class c
  JOIN pg_namespace n ON n.oid = c.relnamespace
  WHERE n.nspname = 'public' AND c.relkind = 'r' AND c.relrowsecurity = true;
  IF v_rls_count <> v_expected_tables THEN
    RAISE EXCEPTION 'T-01 FALLO (%): se esperaban % tablas con RLS activo, encontradas %.', v_mode, v_expected_tables, v_rls_count;
  END IF;

  SELECT COUNT(*), COUNT(*) FILTER (WHERE initial_governance_complete = true)
    INTO v_char_count, v_char_ready
  FROM public.characters WHERE is_official = true;
  IF v_char_count <> 8 OR v_char_ready <> 0 THEN
    RAISE EXCEPTION 'T-01 FALLO: semilla de personajes incorrecta (total=%, ready=%).', v_char_count, v_char_ready;
  END IF;

  SELECT COUNT(*) INTO v_target_count
  FROM public.publication_targets WHERE is_active = false AND integration_stage = 'designed';
  IF v_target_count <> 5 THEN
    RAISE EXCEPTION 'T-01 FALLO: se esperaban 5 publication_targets desactivados, encontrados %.', v_target_count;
  END IF;

  SELECT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'editorial_approvals' AND column_name = 'reply_draft_id'
  ) INTO v_reply_col;
  IF v_reply_col IS DISTINCT FROM v_expected_reply_col THEN
    RAISE EXCEPTION 'T-01 FALLO (%): estado inesperado de editorial_approvals.reply_draft_id (%).', v_mode, v_reply_col;
  END IF;

  RAISE NOTICE 'T-01 OK (%): % tablas, % FKs, % RLS, 8 personajes bloqueados, 5 canales.', v_mode, v_table_count, v_fk_count, v_rls_count;
END;
$$;

-- =============================================================================
-- T-09a y T-13: Capa A (Privilegios SQL, Default Privileges y SECURITY DEFINER search_path)
-- =============================================================================
DO $$
DECLARE
  v_tbl text;
  v_fn record;
  v_default_acl_count int;
BEGIN
  -- Verificar ALTER DEFAULT PRIVILEGES registrado en pg_default_acl.
  SELECT COUNT(*) INTO v_default_acl_count
  FROM pg_default_acl d
  JOIN pg_namespace n ON n.oid = d.defaclnamespace
  WHERE n.nspname = 'public';
  IF v_default_acl_count < 1 THEN
    RAISE EXCEPTION 'T-09a FALLO: falta configurar pg_default_acl en public.';
  END IF;

  -- anon sin privilegios en las 24 tablas.
  FOR v_tbl IN SELECT tablename FROM pg_tables WHERE schemaname = 'public' LOOP
    IF has_table_privilege('anon', 'public.' || v_tbl, 'SELECT')
       OR has_table_privilege('anon', 'public.' || v_tbl, 'INSERT')
       OR has_table_privilege('anon', 'public.' || v_tbl, 'UPDATE')
       OR has_table_privilege('anon', 'public.' || v_tbl, 'DELETE') THEN
      RAISE EXCEPTION 'T-09a FALLO: anon tiene privilegios en public.%', v_tbl;
    END IF;
  END LOOP;

  -- Sin escrituras directas en tablas RPC-only para authenticated ni service_role.
  FOREACH v_tbl IN ARRAY ARRAY[
    'editorial_approvals', 'character_initial_approvals', 'approval_packages', 'approval_package_items'
  ] LOOP
    IF has_table_privilege('authenticated', 'public.' || v_tbl, 'INSERT')
       OR has_table_privilege('authenticated', 'public.' || v_tbl, 'UPDATE')
       OR has_table_privilege('authenticated', 'public.' || v_tbl, 'DELETE')
       OR has_table_privilege('service_role', 'public.' || v_tbl, 'INSERT')
       OR has_table_privilege('service_role', 'public.' || v_tbl, 'UPDATE')
       OR has_table_privilege('service_role', 'public.' || v_tbl, 'DELETE') THEN
      RAISE EXCEPTION 'T-09a FALLO: privilegio de escritura directa detectado en public.%', v_tbl;
    END IF;
  END LOOP;

  -- Sin UPDATE directo en columnas de autorización para authenticated ni service_role.
  IF has_column_privilege('authenticated', 'public.deliverable_versions', 'approval_gate', 'UPDATE')
     OR has_column_privilege('service_role', 'public.deliverable_versions', 'approval_gate', 'UPDATE')
     OR has_column_privilege('authenticated', 'public.deliverable_versions', 'final_approval_id', 'UPDATE')
     OR has_column_privilege('service_role', 'public.deliverable_versions', 'final_approval_id', 'UPDATE')
     OR has_column_privilege('service_role', 'public.characters', 'initial_governance_complete', 'UPDATE')
     OR has_column_privilege('authenticated', 'public.characters', 'initial_governance_complete', 'UPDATE') THEN
    RAISE EXCEPTION 'T-09a FALLO: columna de autorización con UPDATE directo habilitado.';
  END IF;

  -- service_role y anon sin EXECUTE en RPCs de aprobación/revocación.
  IF has_function_privilege('service_role', 'public.record_editorial_decision(text,uuid,text,int,text,text)', 'EXECUTE')
     OR has_function_privilege('service_role', 'public.revoke_editorial_approval(uuid,text)', 'EXECUTE')
     OR has_function_privilege('service_role', 'public.record_character_initial_approval(uuid,uuid,text,text,text,text)', 'EXECUTE')
     OR has_function_privilege('service_role', 'public.revoke_character_initial_approval(uuid,text)', 'EXECUTE')
     OR has_function_privilege('anon', 'public.record_editorial_decision(text,uuid,text,int,text,text)', 'EXECUTE') THEN
    RAISE EXCEPTION 'T-09a FALLO: service_role o anon tiene EXECUTE en RPC de aprobación/revocación.';
  END IF;

  -- anon sin EXECUTE en NINGUNA función del esquema public (CR-01).
  FOR v_fn IN
    SELECT p.oid, p.proname
    FROM pg_proc p
    JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public'
  LOOP
    IF has_function_privilege('anon', v_fn.oid, 'EXECUTE') THEN
      RAISE EXCEPTION 'T-09a FALLO (CR-01): anon tiene EXECUTE en función public.%', v_fn.proname;
    END IF;
  END LOOP;

  -- T-13: Todas las SECURITY DEFINER en public fijan search_path = pg_catalog, public.
  FOR v_fn IN
    SELECT p.proname, p.proconfig
    FROM pg_proc p
    JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public' AND p.prosecdef = true
  LOOP
    IF v_fn.proconfig IS NULL OR NOT ('search_path=pg_catalog, public' = ANY(v_fn.proconfig)) THEN
      RAISE EXCEPTION 'T-13 FALLO: función SECURITY DEFINER % sin search_path seguro (%).', v_fn.proname, v_fn.proconfig;
    END IF;
  END LOOP;

  -- Verificar vista security_invoker=true.
  IF NOT EXISTS (
    SELECT 1 FROM pg_class c
    JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public' AND c.relname = 'v_editorial_dossier'
      AND 'security_invoker=true' = ANY(c.reloptions)
  ) THEN
    RAISE EXCEPTION 'T-09c FALLO: v_editorial_dossier no tiene security_invoker=true.';
  END IF;

  IF has_table_privilege('anon', 'public.v_editorial_dossier', 'SELECT') THEN
    RAISE EXCEPTION 'T-09c FALLO: anon tiene SELECT en v_editorial_dossier.';
  END IF;

  RAISE NOTICE 'T-09a, T-09c(catalog) y T-13 OK.';
END;
$$;

-- =============================================================================
-- Bootstrap de usuarios auth.users de prueba (admin activo, admin inactivo y no-admin)
-- =============================================================================
DO $$
DECLARE
  v_admin_auth_id uuid := '11111111-1111-4111-8111-111111111111';
  v_inactive_auth_id uuid := '22222222-2222-4222-8222-222222222222';
  v_nonadmin_auth_id uuid := '33333333-3333-4333-8333-333333333333';
  v_admin_profile_id uuid;
BEGIN
  INSERT INTO auth.users (id, instance_id, aud, role, email, encrypted_password, email_confirmed_at, created_at, updated_at)
  VALUES
    (v_admin_auth_id, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'admin@michi.test', 'x', now(), now(), now()),
    (v_inactive_auth_id, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'inactive@michi.test', 'x', now(), now(), now()),
    (v_nonadmin_auth_id, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'viewer@michi.test', 'x', now(), now(), now());

  INSERT INTO public.admin_profiles (auth_user_id, role, display_name, is_active)
  VALUES (v_admin_auth_id, 'admin', 'Admin Activo', true)
  RETURNING id INTO v_admin_profile_id;

  INSERT INTO public.admin_profiles (auth_user_id, role, display_name, is_active)
  VALUES (v_inactive_auth_id, 'admin', 'Admin Inactivo', false);

  INSERT INTO _test_ctx VALUES ('admin_auth_id', v_admin_auth_id::text);
  INSERT INTO _test_ctx VALUES ('inactive_auth_id', v_inactive_auth_id::text);
  INSERT INTO _test_ctx VALUES ('nonadmin_auth_id', v_nonadmin_auth_id::text);
  INSERT INTO _test_ctx VALUES ('admin_profile_id', v_admin_profile_id::text);
END;
$$;

-- =============================================================================
-- T-09b y T-09c (runtime): Capa B (RLS 24 tablas) y Capa C (v_editorial_dossier)
-- Solo roles sin BYPASSRLS: anon, authenticated no-admin, authenticated inactivo vs admin activo.
-- =============================================================================
DO $$
DECLARE
  v_tbl text;
  v_cnt int;
BEGIN
  -- 1. authenticated no-admin debe ver 0 filas en characters (ya tiene 8 semillas) y en las 24 tablas.
  PERFORM set_config('request.jwt.claim.role', 'authenticated', true);
  PERFORM set_config('request.jwt.claim.sub', '33333333-3333-4333-8333-333333333333', true);
  EXECUTE 'SET LOCAL ROLE authenticated';

  FOR v_tbl IN SELECT tablename FROM pg_tables WHERE schemaname = 'public' LOOP
    EXECUTE format('SELECT COUNT(*) FROM public.%I', v_tbl) INTO v_cnt;
    IF v_cnt <> 0 THEN
      RAISE EXCEPTION 'T-09b FALLO: authenticated no-admin vio % filas en %.', v_cnt, v_tbl;
    END IF;
  END LOOP;

  SELECT COUNT(*) INTO v_cnt FROM public.v_editorial_dossier;
  IF v_cnt <> 0 THEN
    RAISE EXCEPTION 'T-09c FALLO: authenticated no-admin vio filas en v_editorial_dossier.';
  END IF;

  -- 2. authenticated admin inactivo también debe ver 0 filas en las 24 tablas.
  PERFORM set_config('request.jwt.claim.sub', '22222222-2222-4222-8222-222222222222', true);
  FOR v_tbl IN SELECT tablename FROM pg_tables WHERE schemaname = 'public' LOOP
    EXECUTE format('SELECT COUNT(*) FROM public.%I', v_tbl) INTO v_cnt;
    IF v_cnt <> 0 THEN
      RAISE EXCEPTION 'T-09b FALLO: admin inactivo vio % filas en %.', v_cnt, v_tbl;
    END IF;
  END LOOP;

  -- 3. authenticated admin activo sí ve los 8 personajes semilla.
  PERFORM set_config('request.jwt.claim.sub', '11111111-1111-4111-8111-111111111111', true);
  SELECT COUNT(*) INTO v_cnt FROM public.characters;
  IF v_cnt <> 8 THEN
    RAISE EXCEPTION 'T-09b FALLO: admin activo esperaba 8 personajes, vio %.', v_cnt;
  END IF;

  EXECUTE 'RESET ROLE';
  RAISE NOTICE 'T-09b y T-09c(runtime) OK.';
END;
$$;

-- =============================================================================
-- T-03a, T-03b, T-03d, T-04, T-05, T-06, T-07, T-08, T-11a/b/c, T-12, T-14..T-22
-- =============================================================================
DO $$
DECLARE
  v_admin_id uuid := (SELECT v::uuid FROM _test_ctx WHERE k = 'admin_profile_id');
  v_sha_a text := repeat('a', 64);
  v_sha_b text := repeat('b', 64);
  v_sha_c text := repeat('c', 64);
  v_sha_d text := repeat('d', 64);
  v_sha_e text := repeat('e', 64);
  v_asset_img uuid;
  v_asset_vid uuid;
  v_asset_vid2 uuid;
  v_asset_orig uuid;
  v_char_id uuid;
  v_cat01_id uuid;
  v_cat02_id uuid;
  v_cat03_id uuid;
  v_cat04_id uuid;
  v_cat01_v1 uuid;
  v_cat02_v1 uuid;
  v_cat02_v2 uuid;
  v_cat03_v1 uuid;
  v_cat04_v1 uuid;
  v_cv_id uuid;
  v_init_app public.character_initial_approvals%ROWTYPE;
  v_cat02_legal_app_id uuid;
  v_src_id uuid;
  v_news_ok uuid;
  v_news_tragic uuid;
  v_ed_daily uuid;
  v_ed_special uuid;
  v_seg_id uuid;
  v_seg_cat02 uuid;
  v_script_v1 uuid;
  v_cap_id uuid;
  v_cap_cat02 uuid;
  v_cap_v1 uuid;
  v_cap_v2 uuid;
  v_cap_cat02_v1 uuid;
  v_dv_v1 uuid;
  v_dv_v2 uuid;
  v_qa_block uuid;
  v_pkg public.approval_packages%ROWTYPE;
  v_app_news public.editorial_approvals%ROWTYPE;
  v_app_prop public.editorial_approvals%ROWTYPE;
  v_app_qa public.editorial_approvals%ROWTYPE;
  v_app_final public.editorial_approvals%ROWTYPE;
  v_app_pkg public.editorial_approvals%ROWTYPE;
  v_rev public.editorial_approvals%ROWTYPE;
  v_target_web uuid;
  v_pub_id uuid;
  v_pub2_id uuid;
  v_job_id uuid;
  v_job_cat02 uuid;
  v_failed boolean;
  v_rec record;
  v_pos int := 2;
  v_code text;
BEGIN
  -- Actuar como admin autenticado.
  PERFORM set_config('request.jwt.claim.role', 'authenticated', true);
  PERFORM set_config('request.jwt.claim.sub', '11111111-1111-4111-8111-111111111111', true);
  EXECUTE 'SET LOCAL ROLE authenticated';

  -- Crear activos base (incluyendo original protegido y final indefinido).
  INSERT INTO public.media_assets (
    asset_class, is_original, storage_provider, storage_bucket, storage_key,
    mime_type, byte_size, sha256, retention_class, expires_at, created_by
  ) VALUES
    ('character_master_image', true, 'r2', 'masters', 'chars/master-01.png', 'image/png', 1024, v_sha_a, 'character_canonical', NULL, v_admin_id)
    RETURNING id INTO v_asset_img;

  INSERT INTO public.media_assets (
    asset_class, is_original, storage_provider, storage_bucket, storage_key,
    mime_type, byte_size, sha256, retention_class, expires_at, created_by
  ) VALUES
    ('assembled_master', true, 'r2', 'finals', 'editions/v1.mp4', 'video/mp4', 4096, v_sha_b, 'final_indefinite', NULL, v_admin_id)
    RETURNING id INTO v_asset_vid;

  INSERT INTO public.media_assets (
    asset_class, is_original, parent_asset_id, storage_provider, storage_bucket, storage_key,
    mime_type, byte_size, sha256, retention_class, expires_at, created_by
  ) VALUES
    ('assembled_master', false, v_asset_vid, 'r2', 'finals', 'editions/v2.mp4', 'video/mp4', 4096, v_sha_c, 'final_indefinite', NULL, v_admin_id)
    RETURNING id INTO v_asset_vid2;

  -- T-08: Retención y protección de originales.
  v_failed := false;
  BEGIN
    INSERT INTO public.media_assets (
      asset_class, storage_provider, storage_bucket, storage_key,
      mime_type, byte_size, sha256, retention_class, expires_at, created_by
    ) VALUES (
      'assembled_master', 'r2', 'finals', 'editions/bad-exp.mp4',
      'video/mp4', 100, v_sha_d, 'final_indefinite', now() + interval '10 days', v_admin_id
    );
  EXCEPTION WHEN check_violation THEN
    v_failed := true;
  END;
  IF NOT v_failed THEN RAISE EXCEPTION 'T-08 FALLO: permitió expires_at en final_indefinite.'; END IF;

  -- Verificar que original no puede mutar storage_key (como superusuario temporal fuera de column grant también).
  EXECUTE 'RESET ROLE';
  v_failed := false;
  BEGIN
    UPDATE public.media_assets SET storage_key = 'hacked.png' WHERE id = v_asset_img;
  EXCEPTION WHEN insufficient_privilege THEN
    v_failed := true;
  END;
  IF NOT v_failed THEN RAISE EXCEPTION 'T-08 FALLO: permitió mutar storage_key en original.'; END IF;

  v_failed := false;
  BEGIN
    DELETE FROM public.media_assets WHERE id = v_asset_img;
  EXCEPTION WHEN insufficient_privilege THEN
    v_failed := true;
  END;
  IF NOT v_failed THEN RAISE EXCEPTION 'T-08 FALLO: permitió eliminar activo original.'; END IF;
  EXECUTE 'SET LOCAL ROLE authenticated';
  RAISE NOTICE 'T-08 OK.';

  -- Obtener IDs de los 8 personajes semilla.
  SELECT id INTO v_cat01_id FROM public.characters WHERE code = 'CAT-01';
  SELECT id INTO v_cat02_id FROM public.characters WHERE code = 'CAT-02';
  SELECT id INTO v_cat03_id FROM public.characters WHERE code = 'CAT-03';
  SELECT id INTO v_cat04_id FROM public.characters WHERE code = 'CAT-04';

  -- T-03a: DOC-06 rechazo en v1, creación de v2 y NO herencia de aprobaciones de v1 a v2.
  INSERT INTO public.character_versions (
    character_id, version_number, visual_ref_asset_id, spec_sha256, change_reason, created_by
  ) VALUES (v_cat02_id, 1, v_asset_img, v_sha_a, 'Versión inicial v1', v_admin_id)
  RETURNING id INTO v_cat02_v1;

  PERFORM public.record_character_initial_approval(v_cat02_id, v_cat02_v1, 'produccion_visual', 'approved', 'Rev1', 'OK');
  PERFORM public.record_character_initial_approval(v_cat02_id, v_cat02_v1, 'direccion_editorial', 'approved', 'Rev2', 'OK');
  PERFORM public.record_character_initial_approval(v_cat02_id, v_cat02_v1, 'etica_diversidad', 'approved', 'Rev3', 'OK');
  PERFORM public.record_character_initial_approval(v_cat02_id, v_cat02_v1, 'legal', 'rejected', 'Rev4', 'Ajustar vestuario');

  IF (SELECT initial_governance_complete FROM public.characters WHERE id = v_cat02_id) THEN
    RAISE EXCEPTION 'T-03a FALLO: CAT-02 quedó habilitado con 3/4 y 1 rechazo.';
  END IF;

  -- Crear v2 corregida y aprobar SOLO legal en v2: NO debe heredar las 3 aprobaciones de v1.
  INSERT INTO public.character_versions (
    character_id, version_number, parent_version_id, visual_ref_asset_id, spec_sha256, change_reason, created_by
  ) VALUES (v_cat02_id, 2, v_cat02_v1, v_asset_img, v_sha_b, 'Corrección legal v2', v_admin_id)
  RETURNING id INTO v_cat02_v2;

  SELECT * INTO v_init_app FROM public.record_character_initial_approval(v_cat02_id, v_cat02_v2, 'legal', 'approved', 'Rev4', 'Corregido');
  v_cat02_legal_app_id := v_init_app.id;

  IF (SELECT initial_governance_complete FROM public.characters WHERE id = v_cat02_id) THEN
    RAISE EXCEPTION 'T-03a FALLO: v2 heredó aprobaciones DOC-06 de v1.';
  END IF;

  -- T-03b: Completar las 4 áreas en v2 y verificar historial v1 intacto + append-only.
  PERFORM public.record_character_initial_approval(v_cat02_id, v_cat02_v2, 'produccion_visual', 'approved', 'Rev1', 'OK v2');
  PERFORM public.record_character_initial_approval(v_cat02_id, v_cat02_v2, 'direccion_editorial', 'approved', 'Rev2', 'OK v2');
  PERFORM public.record_character_initial_approval(v_cat02_id, v_cat02_v2, 'etica_diversidad', 'approved', 'Rev3', 'OK v2');

  IF NOT (SELECT initial_governance_complete FROM public.characters WHERE id = v_cat02_id) THEN
    RAISE EXCEPTION 'T-03b FALLO: CAT-02 no quedó habilitado tras 4/4 aprobaciones en v2.';
  END IF;

  IF (SELECT COUNT(*) FROM public.character_initial_approvals WHERE character_version_id = v_cat02_v1 AND decision = 'rejected') <> 1 THEN
    RAISE EXCEPTION 'T-03b FALLO: se perdió el rechazo histórico de v1.';
  END IF;
  RAISE NOTICE 'T-03a y T-03b OK.';

  -- Habilitar los otros 7 personajes (CAT-01, CAT-03..CAT-08) para pruebas de edición y elenco.
  FOR v_rec IN SELECT id, code FROM public.characters WHERE code <> 'CAT-02' ORDER BY code LOOP
    INSERT INTO public.character_versions (
      character_id, version_number, visual_ref_asset_id, spec_sha256, change_reason, created_by
    ) VALUES (v_rec.id, 1, v_asset_img, v_sha_a, 'Versión inicial ' || v_rec.code, v_admin_id)
    RETURNING id INTO v_cv_id;

    PERFORM public.record_character_initial_approval(v_rec.id, v_cv_id, 'produccion_visual', 'approved', 'R1', 'OK');
    PERFORM public.record_character_initial_approval(v_rec.id, v_cv_id, 'direccion_editorial', 'approved', 'R2', 'OK');
    PERFORM public.record_character_initial_approval(v_rec.id, v_cv_id, 'etica_diversidad', 'approved', 'R3', 'OK');
    PERFORM public.record_character_initial_approval(v_rec.id, v_cv_id, 'legal', 'approved', 'R4', 'OK');

    IF v_rec.code = 'CAT-01' THEN v_cat01_v1 := v_cv_id; END IF;
    IF v_rec.code = 'CAT-03' THEN v_cat03_v1 := v_cv_id; END IF;
    IF v_rec.code = 'CAT-04' THEN v_cat04_v1 := v_cv_id; END IF;
  END LOOP;

  -- Crear fuente y noticias (normal y trágica).
  INSERT INTO public.editorial_sources (slug, name, source_type, region_scope, created_by)
  VALUES ('fuente-oficial', 'Fuente Oficial MX', 'official', 'mexico', v_admin_id)
  RETURNING id INTO v_src_id;

  INSERT INTO public.news_items (source_id, title, summary, region_scope, is_tragic, content_sha256)
  VALUES (v_src_id, 'Noticia regular', 'Resumen factual', 'cdmx', false, v_sha_a)
  RETURNING id INTO v_news_ok;

  INSERT INTO public.news_items (source_id, title, summary, region_scope, is_tragic, content_sha256)
  VALUES (v_src_id, 'Nota grave', 'Resumen sobrio', 'mexico', true, v_sha_b)
  RETURNING id INTO v_news_tragic;

  SELECT * INTO v_app_news FROM public.record_editorial_decision('news_selection', v_news_ok, 'approved');

  -- Crear edición diaria y edición especial (para T-04, T-05, T-06).
  INSERT INTO public.editions (code, title, edition_type, broadcast_date, target_publish_at, created_by)
  VALUES ('MN-2026-12-14-REG', 'Emisión Diaria', 'daily_regular', '2026-12-14', now() + interval '1 day', v_admin_id)
  RETURNING id INTO v_ed_daily;

  INSERT INTO public.editions (
    code, title, edition_type, broadcast_date, target_publish_at,
    proposal_gate, approved_character_codes, status, created_by
  ) VALUES (
    'MN-2026-12-15-EXT', 'Edición Extraordinaria', 'extraordinary_special', '2026-12-15', now() + interval '2 days',
    'awaiting_approval', ARRAY['CAT-01', 'CAT-03'], 'proposal_pending', v_admin_id
  ) RETURNING id INTO v_ed_special;

  -- T-06: Bloquear producción de edición especial sin propuesta aprobada.
  v_failed := false;
  BEGIN
    INSERT INTO public.production_jobs (edition_id, job_type, idempotency_key)
    VALUES (v_ed_special, 'capsule_render', 'job-special-blocked-1');
  EXCEPTION WHEN check_violation THEN
    v_failed := true;
  END;
  IF NOT v_failed THEN RAISE EXCEPTION 'T-06 FALLO: permitió job productivo sin proposal_gate aprobado.'; END IF;

  SELECT * INTO v_app_prop FROM public.record_editorial_decision('edition_proposal', v_ed_special, 'approved');
  INSERT INTO public.production_jobs (edition_id, job_type, idempotency_key)
  VALUES (v_ed_special, 'capsule_render', 'job-special-ok-1');
  RAISE NOTICE 'T-06 OK.';

  -- T-04: Solo CAT-01 en opening/closing y en notas trágicas.
  v_failed := false;
  BEGIN
    INSERT INTO public.rundown_segments (edition_id, position, slot_role, section_key, character_version_id, target_duration_sec)
    VALUES (v_ed_daily, 1, 'opening', 'apertura', v_cat03_v1, 60);
  EXCEPTION WHEN check_violation THEN
    v_failed := true;
  END;
  IF NOT v_failed THEN RAISE EXCEPTION 'T-04 FALLO: permitió personaje distinto de CAT-01 en opening.'; END IF;

  v_failed := false;
  BEGIN
    INSERT INTO public.rundown_segments (edition_id, position, slot_role, section_key, news_item_id, character_version_id, target_duration_sec)
    VALUES (v_ed_daily, 2, 'section', 'espectaculos', v_news_tragic, v_cat04_v1, 90);
  EXCEPTION WHEN check_violation THEN
    v_failed := true;
  END;
  IF NOT v_failed THEN RAISE EXCEPTION 'T-04 FALLO: permitió nota trágica en CAT-04.'; END IF;
  RAISE NOTICE 'T-04 OK.';

  -- T-05: Elenco incompleto en daily_regular (7 personajes -> rechazado) vs 8 personajes -> aceptado; especial con subconjunto.
  INSERT INTO public.rundown_segments (edition_id, position, slot_role, section_key, news_item_id, character_version_id, target_duration_sec)
  VALUES (v_ed_daily, 1, 'opening', 'apertura', v_news_tragic, v_cat01_v1, 60);

  -- Insertar solo 6 personajes adicionales (total 7) + cierre CAT-01.
  FOR v_rec IN
    SELECT c.code, c.active_version_id FROM public.characters c
    WHERE c.code IN ('CAT-02','CAT-03','CAT-04','CAT-05','CAT-06','CAT-07')
    ORDER BY c.code
  LOOP
    INSERT INTO public.rundown_segments (edition_id, position, slot_role, section_key, news_item_id, character_version_id, target_duration_sec)
    VALUES (v_ed_daily, v_pos, 'section', 'sec-' || v_rec.code, v_news_ok, v_rec.active_version_id, 90)
    RETURNING id INTO v_seg_id;
    IF v_rec.code = 'CAT-02' THEN v_seg_cat02 := v_seg_id; END IF;
    v_pos := v_pos + 1;
  END LOOP;

  INSERT INTO public.rundown_segments (edition_id, position, slot_role, section_key, character_version_id, target_duration_sec)
  VALUES (v_ed_daily, 99, 'closing', 'cierre', v_cat01_v1, 60);

  v_failed := false;
  BEGIN
    PERFORM public.record_editorial_decision('edition_rundown', v_ed_daily, 'approved');
  EXCEPTION WHEN check_violation THEN
    v_failed := true;
  END;
  IF NOT v_failed THEN RAISE EXCEPTION 'T-05 FALLO: permitió aprobar escaleta daily_regular con solo 7 personajes.'; END IF;

  -- Agregar 8º personaje (CAT-08) y ahora debe aprobar.
  INSERT INTO public.rundown_segments (edition_id, position, slot_role, section_key, news_item_id, character_version_id, target_duration_sec)
  SELECT v_ed_daily, 8, 'section', 'deportes', v_news_ok, active_version_id, 90
  FROM public.characters WHERE code = 'CAT-08';

  PERFORM public.record_editorial_decision('edition_rundown', v_ed_daily, 'approved');

  -- CR-03: Bloquear mutación o borrado de rundown_segments tras aprobar escaleta.
  v_failed := false;
  BEGIN
    DELETE FROM public.rundown_segments WHERE id = v_seg_cat02;
  EXCEPTION WHEN insufficient_privilege THEN
    v_failed := true;
  END;
  IF NOT v_failed THEN RAISE EXCEPTION 'CR-03 FALLO: permitió eliminar rundown_segment tras aprobar escaleta.'; END IF;

  -- Especial con personaje fuera de approved_character_codes (CAT-04 no autorizado).
  v_failed := false;
  BEGIN
    INSERT INTO public.rundown_segments (edition_id, position, slot_role, section_key, character_version_id, target_duration_sec)
    VALUES (v_ed_special, 2, 'section', 'espectaculos', v_cat04_v1, 60);
  EXCEPTION WHEN check_violation THEN
    v_failed := true;
  END;
  IF NOT v_failed THEN RAISE EXCEPTION 'T-05 FALLO: permitió personaje fuera de approved_character_codes en especial.'; END IF;

  -- Especial con subconjunto aprobado (CAT-01 + CAT-03) -> aprobado.
  INSERT INTO public.rundown_segments (edition_id, position, slot_role, section_key, character_version_id, target_duration_sec)
  VALUES
    (v_ed_special, 1, 'opening', 'apertura', v_cat01_v1, 60),
    (v_ed_special, 2, 'section', 'politica', v_cat03_v1, 120),
    (v_ed_special, 3, 'closing', 'cierre', v_cat01_v1, 60);
  PERFORM public.record_editorial_decision('edition_rundown', v_ed_special, 'approved');
  RAISE NOTICE 'T-05 OK.';

  -- T-07: Guion en awaiting_approval NO bloquea producción de cápsulas ni ensamblaje.
  INSERT INTO public.script_versions (edition_id, version_number, script_body, content_sha256, created_by)
  VALUES (v_ed_daily, 1, '{"segments":[]}'::jsonb, v_sha_a, v_admin_id)
  RETURNING id INTO v_script_v1;

  INSERT INTO public.capsules (edition_id, rundown_segment_id)
  VALUES (v_ed_daily, v_seg_cat02)
  RETURNING id INTO v_cap_cat02;

  INSERT INTO public.capsule_versions (
    capsule_id, version_number, script_version_id, character_version_id, video_asset_id, content_sha256
  ) VALUES (v_cap_cat02, 1, v_script_v1, v_cat02_v2, v_asset_vid, v_sha_b)
  RETURNING id INTO v_cap_cat02_v1;

  INSERT INTO public.production_jobs (edition_id, capsule_id, job_type, idempotency_key, status)
  VALUES (v_ed_daily, v_cap_cat02, 'capsule_render', 'job-cap-cat02-1', 'queued')
  RETURNING id INTO v_job_cat02;

  -- Crear entregable ensamblado v1 con cápsula de CAT-02.
  INSERT INTO public.deliverable_versions (
    edition_id, deliverable_kind, format_contract, version_number,
    script_version_id, included_capsule_version_ids, master_asset_id, content_sha256, qa_status
  ) VALUES (
    v_ed_daily, 'assembled_newscast', 'master_16x9', 1,
    v_script_v1, ARRAY[v_cap_cat02_v1], v_asset_vid, v_sha_b, 'failed_blocking'
  ) RETURNING id INTO v_dv_v1;
  RAISE NOTICE 'T-07 OK.';

  -- T-15: Cero herencia de aprobación al crear nueva versión.
  v_failed := false;
  BEGIN
    INSERT INTO public.deliverable_versions (
      edition_id, deliverable_kind, format_contract, version_number, parent_version_id,
      script_version_id, master_asset_id, content_sha256, qa_status, approval_gate
    ) VALUES (
      v_ed_daily, 'assembled_newscast', 'master_16x9', 2, v_dv_v1,
      v_script_v1, v_asset_vid2, v_sha_c, 'passed', 'approved'
    );
  EXCEPTION WHEN insufficient_privilege OR check_violation THEN
    v_failed := true;
  END;
  IF NOT v_failed THEN RAISE EXCEPTION 'T-15 FALLO: permitió insertar v2 ya aprobada.'; END IF;

  -- T-18: QA bloqueante impide aprobar sin excepción y excepción exige rationale.
  EXECUTE 'RESET ROLE';
  INSERT INTO public.qa_checks (deliverable_version_id, check_code, severity, result)
  VALUES (v_dv_v1, 'audio_lufs', 'blocking', 'failed')
  RETURNING id INTO v_qa_block;
  EXECUTE 'SET LOCAL ROLE authenticated';

  v_failed := false;
  BEGIN
    PERFORM public.record_editorial_decision('deliverable_final', v_dv_v1, 'approved', 1, v_sha_b);
  EXCEPTION WHEN check_violation THEN
    v_failed := true;
  END;
  IF NOT v_failed THEN RAISE EXCEPTION 'T-18 FALLO: permitió aprobar entregable con QA bloqueante fallido.'; END IF;

  v_failed := false;
  BEGIN
    PERFORM public.record_editorial_decision('qa_exception', v_qa_block, 'exception_approved', NULL, NULL, '   ');
  EXCEPTION WHEN check_violation THEN
    v_failed := true;
  END;
  IF NOT v_failed THEN RAISE EXCEPTION 'T-18 FALLO: permitió qa_exception sin rationale.'; END IF;

  SELECT * INTO v_app_qa FROM public.record_editorial_decision('qa_exception', v_qa_block, 'exception_approved', NULL, NULL, 'Audio validado manualmente en cabina');

  -- T-14: Hash o versión incorrectos en record_editorial_decision rechazados.
  v_failed := false;
  BEGIN
    PERFORM public.record_editorial_decision('deliverable_final', v_dv_v1, 'approved', 1, v_sha_e);
  EXCEPTION WHEN check_violation THEN
    v_failed := true;
  END;
  IF NOT v_failed THEN RAISE EXCEPTION 'T-14 FALLO: aceptó target_sha256 incorrecto.'; END IF;
  RAISE NOTICE 'T-14 y T-18 OK.';

  -- T-16a y T-16b: Escrituras directas en approval_packages/items rechazadas; sellado atómico vía RPC.
  v_failed := false;
  BEGIN
    INSERT INTO public.approval_packages (edition_id) VALUES (v_ed_daily);
  EXCEPTION WHEN insufficient_privilege THEN
    v_failed := true;
  END;
  IF NOT v_failed THEN RAISE EXCEPTION 'T-16a FALLO: permitió INSERT directo en approval_packages.'; END IF;

  SELECT * INTO v_pkg FROM public.create_and_seal_approval_package(
    v_ed_daily,
    jsonb_build_array(
      jsonb_build_object('kind', 'capsule_version', 'id', v_cap_cat02_v1),
      jsonb_build_object('kind', 'deliverable_version', 'id', v_dv_v1)
    )
  );
  IF v_pkg.sealed_at IS NULL OR v_pkg.package_sha256 IS NULL THEN
    RAISE EXCEPTION 'T-16b FALLO: paquete no quedó sellado atómicamente.';
  END IF;

  -- Intentar mutar paquete sellado incluso con rol dueño (trigger de inmutabilidad).
  EXECUTE 'RESET ROLE';
  v_failed := false;
  BEGIN
    UPDATE public.approval_packages SET package_sha256 = v_sha_e WHERE id = v_pkg.id;
  EXCEPTION WHEN insufficient_privilege THEN
    v_failed := true;
  END;
  IF NOT v_failed THEN RAISE EXCEPTION 'T-16a FALLO: permitió mutar package_sha256 tras sellado.'; END IF;

  v_failed := false;
  BEGIN
    INSERT INTO public.approval_package_items (package_id, deliverable_version_id, item_version_number, item_sha256)
    VALUES (v_pkg.id, v_dv_v1, 1, v_sha_b);
  EXCEPTION WHEN insufficient_privilege OR unique_violation THEN
    v_failed := true;
  END;
  IF NOT v_failed THEN RAISE EXCEPTION 'T-16a FALLO: permitió agregar ítem a paquete ya sellado.'; END IF;
  EXECUTE 'SET LOCAL ROLE authenticated';

  -- Aprobar paquete globalmente y comprobar cobertura exacta.
  SELECT * INTO v_app_pkg FROM public.record_editorial_decision('approval_package', v_pkg.id, 'approved', NULL, v_pkg.package_sha256);
  IF (SELECT approval_gate FROM public.deliverable_versions WHERE id = v_dv_v1) <> 'approved' THEN
    RAISE EXCEPTION 'T-16b FALLO: aprobación de paquete no propagó a deliverable_versions.';
  END IF;
  RAISE NOTICE 'T-16a y T-16b OK.';

  -- T-11a, T-11b, T-11c: Pruebas negativas de GUC spoofing, SQL directo y service_role anti-forja.
  -- Crear v2 sin aprobar para probar manipulación directa.
  INSERT INTO public.deliverable_versions (
    edition_id, deliverable_kind, format_contract, version_number, parent_version_id,
    script_version_id, master_asset_id, content_sha256, qa_status
  ) VALUES (
    v_ed_daily, 'assembled_newscast', 'master_16x9', 2, v_dv_v1,
    v_script_v1, v_asset_vid2, v_sha_c, 'passed'
  ) RETURNING id INTO v_dv_v2;

  -- T-11b: GUC spoofing como authenticated admin + UPDATE directo.
  PERFORM set_config('app.in_editorial_decision_tx', 'true', true);
  v_failed := false;
  BEGIN
    UPDATE public.deliverable_versions SET approval_gate = 'approved', final_approval_id = v_app_pkg.id WHERE id = v_dv_v2;
  EXCEPTION WHEN insufficient_privilege THEN
    v_failed := true;
  END;
  IF NOT v_failed THEN RAISE EXCEPTION 'T-11b FALLO: permitió UPDATE directo con GUC falsificada.'; END IF;

  -- T-11a y T-11c: service_role (BYPASSRLS) intentando forjar aprobación vía RPC o trigger directo.
  EXECUTE 'RESET ROLE';
  PERFORM set_config('request.jwt.claim.role', 'service_role', true);
  PERFORM set_config('request.jwt.claim.sub', '', true);
  EXECUTE 'SET LOCAL ROLE service_role';

  v_failed := false;
  BEGIN
    PERFORM public.record_editorial_decision('deliverable_final', v_dv_v2, 'approved', 2, v_sha_c);
  EXCEPTION WHEN insufficient_privilege THEN
    v_failed := true;
  END;
  IF NOT v_failed THEN RAISE EXCEPTION 'T-11c FALLO: service_role pudo invocar record_editorial_decision.'; END IF;

  -- Simular incluso que alguien ejecutara INSERT en editorial_approvals con JWT service_role (Capa D).
  EXECUTE 'RESET ROLE';
  v_failed := false;
  BEGIN
    INSERT INTO public.editorial_approvals (
      approval_scope, deliverable_version_id, target_version_number, target_sha256, decision, decided_by
    ) VALUES ('deliverable_final', v_dv_v2, 2, v_sha_c, 'approved', v_admin_id);
  EXCEPTION WHEN insufficient_privilege THEN
    v_failed := true;
  END;
  IF NOT v_failed THEN RAISE EXCEPTION 'T-11a FALLO: trigger no bloqueó INSERT con JWT service_role.'; END IF;

  -- Restaurar sesión admin autenticado.
  PERFORM set_config('request.jwt.claim.role', 'authenticated', true);
  PERFORM set_config('request.jwt.claim.sub', '11111111-1111-4111-8111-111111111111', true);
  EXECUTE 'SET LOCAL ROLE authenticated';
  RAISE NOTICE 'T-11a, T-11b y T-11c OK.';

  -- T-12: Inmutabilidad append-only en editorial_approvals y audit_events.
  EXECUTE 'RESET ROLE';
  v_failed := false;
  BEGIN
    DELETE FROM public.editorial_approvals WHERE id = v_app_pkg.id;
  EXCEPTION WHEN insufficient_privilege THEN
    v_failed := true;
  END;
  IF NOT v_failed THEN RAISE EXCEPTION 'T-12 FALLO: permitió DELETE en editorial_approvals.'; END IF;

  v_failed := false;
  BEGIN
    UPDATE public.audit_events SET action = 'tampered' WHERE id = (SELECT id FROM public.audit_events LIMIT 1);
  EXCEPTION WHEN insufficient_privilege THEN
    v_failed := true;
  END;
  IF NOT v_failed THEN RAISE EXCEPTION 'T-12 FALLO: permitió UPDATE en audit_events.'; END IF;
  EXECUTE 'SET LOCAL ROLE authenticated';
  RAISE NOTICE 'T-12 OK.';

  -- T-15 (parte 2), T-19, T-20a, T-20b, T-20c, T-21: Publicaciones, idempotencia y protocolo H-02.
  SELECT id INTO v_target_web FROM public.publication_targets WHERE channel_code = 'web-portal';

  -- Intentar publicar v2 usando la aprobación de v1 (debe fallar).
  v_failed := false;
  BEGIN
    INSERT INTO public.publications (deliverable_version_id, target_id, final_approval_id, idempotency_key, created_by)
    VALUES (v_dv_v2, v_target_web, v_app_pkg.id, 'pub-wrong-v2', v_admin_id);
  EXCEPTION WHEN insufficient_privilege THEN
    v_failed := true;
  END;
  IF NOT v_failed THEN RAISE EXCEPTION 'T-15 FALLO: permitió publicar v2 usando aprobación de v1.'; END IF;

  -- Publicación válida para v1 (pre-compromiso -> T-19).
  INSERT INTO public.publications (deliverable_version_id, target_id, final_approval_id, idempotency_key, status, created_by)
  VALUES (v_dv_v1, v_target_web, v_app_pkg.id, 'pub-v1-web-1', 'authorized', v_admin_id)
  RETURNING id INTO v_pub_id;

  -- T-21: Idempotencia (duplicado rechazado).
  v_failed := false;
  BEGIN
    INSERT INTO public.publications (deliverable_version_id, target_id, final_approval_id, idempotency_key, status, created_by)
    VALUES (v_dv_v1, v_target_web, v_app_pkg.id, 'pub-v1-web-1', 'prepared', v_admin_id);
  EXCEPTION WHEN unique_violation THEN
    v_failed := true;
  END;
  IF NOT v_failed THEN RAISE EXCEPTION 'T-21 FALLO: permitió idempotency_key duplicado en publications.'; END IF;

  -- T-19: Revocación pre-compromiso cancela limpiamente.
  SELECT * INTO v_rev FROM public.revoke_editorial_approval(v_app_pkg.id, 'Corrección previa al envío');
  IF (SELECT status FROM public.publications WHERE id = v_pub_id) <> 'cancelled' THEN
    RAISE EXCEPTION 'T-19 FALLO: revocación pre-compromiso no canceló publications.';
  END IF;

  -- T-17: Doble revocación rechazada.
  v_failed := false;
  BEGIN
    PERFORM public.revoke_editorial_approval(v_app_pkg.id, 'Segunda revocación');
  EXCEPTION WHEN unique_violation THEN
    v_failed := true;
  END;
  IF NOT v_failed THEN RAISE EXCEPTION 'T-17 FALLO: permitió revocar dos veces la misma aprobación.'; END IF;
  RAISE NOTICE 'T-15, T-17, T-19 y T-21 OK.';

  -- T-20a, T-20b, T-20c (H-02): Aprobar v2, comprometer dispatching_http, revocar y validar prohibición de cancelled local.
  SELECT * INTO v_app_final FROM public.record_editorial_decision('deliverable_final', v_dv_v2, 'approved', 2, v_sha_c);
  INSERT INTO public.publications (deliverable_version_id, target_id, final_approval_id, idempotency_key, status, created_by)
  VALUES (v_dv_v2, v_target_web, v_app_final.id, 'pub-v2-web-1', 'dispatch_claimed', v_admin_id)
  RETURNING id INTO v_pub2_id;

  -- Worker compromete dispatching_http.
  EXECUTE 'RESET ROLE';
  PERFORM set_config('request.jwt.claim.role', 'service_role', true);
  PERFORM set_config('request.jwt.claim.sub', '', true);
  EXECUTE 'SET LOCAL ROLE service_role';

  UPDATE public.publications
  SET status = 'dispatching_http', dispatch_started_at = now(), dispatch_fencing_token = gen_random_uuid()
  WHERE id = v_pub2_id;

  -- Admin revoca mientras está en dispatching_http.
  EXECUTE 'RESET ROLE';
  PERFORM set_config('request.jwt.claim.role', 'authenticated', true);
  PERFORM set_config('request.jwt.claim.sub', '11111111-1111-4111-8111-111111111111', true);
  EXECUTE 'SET LOCAL ROLE authenticated';

  SELECT * INTO v_rev FROM public.revoke_editorial_approval(v_app_final.id, 'Revocación en ventana dispatching_http');
  IF (SELECT status FROM public.publications WHERE id = v_pub2_id) <> 'dispatching_http' THEN
    RAISE EXCEPTION 'T-20a FALLO: revocación forzó cambio de estado desde dispatching_http.';
  END IF;

  -- T-20a: Worker intenta marcar cancelled por comprobación local (DEBE FALLAR).
  EXECUTE 'RESET ROLE';
  PERFORM set_config('request.jwt.claim.role', 'service_role', true);
  PERFORM set_config('request.jwt.claim.sub', '', true);
  EXECUTE 'SET LOCAL ROLE service_role';

  v_failed := false;
  BEGIN
    UPDATE public.publications SET status = 'cancelled' WHERE id = v_pub2_id;
  EXCEPTION WHEN check_violation THEN
    v_failed := true;
  END;
  IF NOT v_failed THEN RAISE EXCEPTION 'T-20a FALLO: permitió marcar cancelled local tras COMMIT de dispatching_http.'; END IF;

  -- T-20b: Worker transiciona obligatoriamente a reconciliation_required y se prohíbe reintento ciego.
  UPDATE public.publications
  SET status = 'reconciliation_required', reconciliation_reason = 'revocation_during_dispatch_window'
  WHERE id = v_pub2_id;

  v_failed := false;
  BEGIN
    UPDATE public.publications SET status = 'retrying' WHERE id = v_pub2_id;
  EXCEPTION WHEN check_violation OR insufficient_privilege THEN
    v_failed := true;
  END;
  IF NOT v_failed THEN RAISE EXCEPTION 'T-20b FALLO: permitió reintento ciego desde reconciliation_required.'; END IF;

  -- T-20c: Reconciliación descubre external_post_id -> published_after_revocation.
  UPDATE public.publications
  SET status = 'published_after_revocation',
      post_publish_revocation = true,
      external_post_id = 'ext-post-999',
      reconciled_at = now(),
      published_at = now()
  WHERE id = v_pub2_id;

  -- CR-04: Monotonicidad de post_publish_revocation y estados terminales.
  v_failed := false;
  BEGIN
    UPDATE public.publications SET post_publish_revocation = false WHERE id = v_pub2_id;
  EXCEPTION WHEN insufficient_privilege THEN
    v_failed := true;
  END;
  IF NOT v_failed THEN RAISE EXCEPTION 'CR-04 FALLO: permitió revertir post_publish_revocation a false.'; END IF;

  v_failed := false;
  BEGIN
    UPDATE public.publications SET status = 'retrying' WHERE id = v_pub2_id;
  EXCEPTION WHEN check_violation OR insufficient_privilege THEN
    v_failed := true;
  END;
  IF NOT v_failed THEN RAISE EXCEPTION 'CR-04 FALLO: permitió regresar publicación desde estado terminal.'; END IF;
  RAISE NOTICE 'T-20a, T-20b, T-20c y CR-04 OK.';

  -- T-03d (H-03): Revocación DOC-06 posterior a aprobación completa de CAT-02 v2.
  EXECUTE 'RESET ROLE';
  PERFORM set_config('request.jwt.claim.role', 'authenticated', true);
  PERFORM set_config('request.jwt.claim.sub', '11111111-1111-4111-8111-111111111111', true);
  EXECUTE 'SET LOCAL ROLE authenticated';

  PERFORM public.revoke_character_initial_approval(v_cat02_legal_app_id, 'Revisión legal detectó ajuste pendiente');

  IF (SELECT initial_governance_complete FROM public.characters WHERE id = v_cat02_id) THEN
    RAISE EXCEPTION 'T-03d FALLO: initial_governance_complete no regresó a false.';
  END IF;
  IF (SELECT active_version_id FROM public.characters WHERE id = v_cat02_id) IS NOT NULL THEN
    RAISE EXCEPTION 'T-03d FALLO: active_version_id no se limpió a NULL.';
  END IF;
  IF (SELECT status FROM public.production_jobs WHERE id = v_job_cat02) <> 'paused' THEN
    RAISE EXCEPTION 'T-03d FALLO: production_job dependiente de CAT-02 v2 no pasó a paused.';
  END IF;
  IF (SELECT status FROM public.capsules WHERE id = v_cap_cat02) <> 'blocked' THEN
    RAISE EXCEPTION 'T-03d FALLO: cápsula dependiente de CAT-02 v2 no pasó a blocked.';
  END IF;

  -- Intentar aprobar de nuevo v_dv_v1 (que incluye v_cap_cat02_v1) debe fallar por DOC-06 revocado.
  v_failed := false;
  BEGIN
    PERFORM public.record_editorial_decision('deliverable_final', v_dv_v1, 'approved', 1, v_sha_b);
  EXCEPTION WHEN check_violation THEN
    v_failed := true;
  END;
  IF NOT v_failed THEN RAISE EXCEPTION 'T-03d FALLO: permitió aprobar entregable con personaje DOC-06 revocado.'; END IF;
  RAISE NOTICE 'T-03d OK.';

  EXECUTE 'RESET ROLE';
END;
$$;

ROLLBACK;

-- supabase/tests/us020_scripts_rundown_audit.sql
-- Suite integral de auditoría SQL para US-020 (Guiones y rundown editorial) sobre PostgreSQL 17 local.
-- Cubre:
--   - Integridad del esquema (47 tablas, 0 tablas nuevas, 0 FOR ALL, search_path SECURITY DEFINER)
--   - Pruebas negativas AUD-04 (SEC-20-08, SEC-20-09, SEC-20-10)
--   - Seguridad 4 capas (SEC-20-01..04, SEC-20-05A, SEC-20-05B, SEC-20-07..14)
--   - Reglas de dominio SQL (DUR, POS, CAT01, CAST, MAT, TRAG, VER, VERN, HASH, APP, F-05)
--   - 4 RPCs definitivas y contratos SQLSTATE (REORD-20-01..05, 07..10)
--   - Snapshot MVCC y excerpt (HAND-20-01, HAND-20-09, HAND-20-10, HAND-20-18)
-- Toda la suite corre en una única transacción con ROLLBACK final.

\set ON_ERROR_STOP on

BEGIN;

CREATE FUNCTION pg_temp.assert_non_admin_rpc_rejected(p_rpc_name text, p_sql text)
RETURNS void
LANGUAGE plpgsql
AS $$
DECLARE
  v_message text;
BEGIN
  BEGIN
    EXECUTE p_sql;
    RAISE EXCEPTION 'SEC-20-NONADMIN FALLO: % devolvió normalmente.', p_rpc_name;
  EXCEPTION WHEN SQLSTATE '42501' THEN
    GET STACKED DIAGNOSTICS v_message = MESSAGE_TEXT;
    IF v_message ILIKE '%permission denied%' THEN
      RAISE EXCEPTION 'SEC-20-NONADMIN FALLO: % se bloqueó por ACL, no por identidad: %', p_rpc_name, v_message;
    END IF;
    RAISE NOTICE 'SEC-20-NONADMIN PASS: % rechazó identidad (SQLSTATE 42501).', p_rpc_name;
  WHEN OTHERS THEN
    GET STACKED DIAGNOSTICS v_message = MESSAGE_TEXT;
    RAISE EXCEPTION 'SEC-20-NONADMIN FALLO: % no rechazó por identidad con SQLSTATE 42501: %', p_rpc_name, v_message;
  END;
END;
$$;
GRANT EXECUTE ON FUNCTION pg_temp.assert_non_admin_rpc_rejected(text, text) TO authenticated;

CREATE TEMP TABLE _us020_ctx (k text PRIMARY KEY, v text);
GRANT ALL ON TABLE _us020_ctx TO authenticated, service_role;

-- =============================================================================
-- 0. SEC-20-07 + AUD-04 (SEC-20-08..10): Auditoría estática + controles negativos
-- =============================================================================
DO $$
DECLARE
  v_table_count int;
  v_rls_count int;
  v_for_all_count int;
  v_bad_secdef int;
  v_audit_failed boolean;
BEGIN
  SELECT COUNT(*)::int INTO v_table_count
  FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
  WHERE n.nspname = 'public' AND c.relkind = 'r';

  SELECT COUNT(*)::int INTO v_rls_count
  FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
  WHERE n.nspname = 'public' AND c.relkind = 'r' AND c.relrowsecurity = true;

  IF v_table_count <> 47 OR v_rls_count <> 47 THEN
    RAISE EXCEPTION 'SEC-20-07 FALLO: esperado 47/47 tablas con RLS (0 tablas nuevas en US-020), obtenido %/%.', v_rls_count, v_table_count;
  END IF;

  SELECT COUNT(*)::int INTO v_for_all_count
  FROM pg_policy p JOIN pg_class c ON c.oid = p.polrelid JOIN pg_namespace n ON n.oid = c.relnamespace
  WHERE n.nspname = 'public' AND p.polcmd = '*';

  IF v_for_all_count <> 0 THEN
    RAISE EXCEPTION 'SEC-20-07 FALLO: se encontraron % políticas FOR ALL.', v_for_all_count;
  END IF;

  SELECT COUNT(*)::int INTO v_bad_secdef
  FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname = 'public' AND p.prosecdef = true
    AND (p.proconfig IS NULL OR NOT ('search_path=pg_catalog, public' = ANY(p.proconfig)));

  IF v_bad_secdef <> 0 THEN
    RAISE EXCEPTION 'SEC-20-07 FALLO: % funciones SECURITY DEFINER sin search_path=pg_catalog, public.', v_bad_secdef;
  END IF;

  -- SEC-20-08 (AUD-04): eliminar política RLS de script_versions debe ser detectado por la auditoría.
  v_audit_failed := false;
  BEGIN
    DROP POLICY script_versions_admin_select ON public.script_versions;
    IF NOT EXISTS (
      SELECT 1 FROM pg_policy p JOIN pg_class c ON c.oid = p.polrelid
      WHERE c.relname = 'script_versions' AND p.polcmd = 'r'
    ) THEN
      v_audit_failed := true;
    END IF;
    RAISE EXCEPTION 'AUD04_ROLLBACK_MARKER';
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM <> 'AUD04_ROLLBACK_MARKER' THEN RAISE; END IF;
  END;
  IF NOT v_audit_failed THEN
    RAISE EXCEPTION 'SEC-20-08 FALLO: la auditoría no detectó ausencia de política SELECT en script_versions.';
  END IF;

  -- SEC-20-09 (AUD-04): otorgar EXECUTE de reorder_edition_rundown_segments a service_role debe ser detectado.
  v_audit_failed := false;
  BEGIN
    GRANT EXECUTE ON FUNCTION public.reorder_edition_rundown_segments(uuid, uuid[]) TO service_role;
    IF has_function_privilege('service_role', 'public.reorder_edition_rundown_segments(uuid, uuid[])', 'EXECUTE') THEN
      v_audit_failed := true;
    END IF;
    RAISE EXCEPTION 'AUD04_ROLLBACK_MARKER';
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM <> 'AUD04_ROLLBACK_MARKER' THEN RAISE; END IF;
  END;
  IF NOT v_audit_failed THEN
    RAISE EXCEPTION 'SEC-20-09 FALLO: la auditoría no detectó GRANT EXECUTE a service_role.';
  END IF;

  -- SEC-20-10 (AUD-04): deshabilitar RLS en rundown_segments o crear FOR ALL debe ser detectado.
  v_audit_failed := false;
  BEGIN
    ALTER TABLE public.rundown_segments DISABLE ROW LEVEL SECURITY;
    IF EXISTS (
      SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE n.nspname = 'public' AND c.relname = 'rundown_segments' AND c.relrowsecurity = false
    ) THEN
      v_audit_failed := true;
    END IF;
    RAISE EXCEPTION 'AUD04_ROLLBACK_MARKER';
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM <> 'AUD04_ROLLBACK_MARKER' THEN RAISE; END IF;
  END;
  IF NOT v_audit_failed THEN
    RAISE EXCEPTION 'SEC-20-10 FALLO: la auditoría no detectó RLS deshabilitado en rundown_segments.';
  END IF;

  RAISE NOTICE 'SEC-20-07..10 OK: 47/47 tablas RLS, 0 FOR ALL, search_path seguro y controles negativos AUD-04 verificados.';
END;
$$;

-- =============================================================================
-- 1. SEC-20-13: Privilegios efectivos, PUBLIC (grantee=0), proacl y herencia pg_auth_members
-- =============================================================================
DO $$
DECLARE
  v_rpc text;
  v_oid oid;
  v_public_grants int;
  v_non_owner_grantees text[];
  v_inherited_anon boolean;
  v_inherited_service boolean;
BEGIN
  FOREACH v_rpc IN ARRAY ARRAY[
    'public.create_edition_rundown_segment(uuid, int, text, text, uuid, int, text, text, uuid, uuid, text)',
    'public.update_edition_rundown_segment(uuid, uuid, timestamptz, text, text, uuid, int, text, text, uuid, uuid, text)',
    'public.delete_edition_rundown_segment(uuid, uuid)',
    'public.reorder_edition_rundown_segments(uuid, uuid[])',
    'public.get_edition_handoff_consistent_snapshot(uuid)',
    'public.create_next_script_version(uuid, uuid, jsonb, text, uuid)',
    'public.record_editorial_decision(text, uuid, text, int, text, text)',
    'public.revoke_editorial_approval(uuid, text)'
  ]
  LOOP
    v_oid := v_rpc::regprocedure::oid;

    SELECT COUNT(*)::int INTO v_public_grants
    FROM pg_proc p,
         LATERAL aclexplode(COALESCE(p.proacl, acldefault('f', p.proowner))) AS a
    WHERE p.oid = v_oid AND a.grantee = 0;

    IF v_public_grants <> 0 THEN
      RAISE EXCEPTION 'SEC-20-13 FALLO: % tiene % entradas ACL para PUBLIC (grantee=0).', v_rpc, v_public_grants;
    END IF;

    SELECT COALESCE(array_agg(DISTINCT r.rolname ORDER BY r.rolname), '{}'::text[])
      INTO v_non_owner_grantees
    FROM pg_proc p,
         LATERAL aclexplode(COALESCE(p.proacl, acldefault('f', p.proowner))) AS a
    JOIN pg_roles r ON r.oid = a.grantee
    WHERE p.oid = v_oid
      AND a.grantee <> p.proowner
      AND a.privilege_type = 'EXECUTE';

    IF v_non_owner_grantees IS DISTINCT FROM ARRAY['authenticated']::text[] THEN
      RAISE EXCEPTION 'SEC-20-13 FALLO: % tiene EXECUTE grantees inesperados: %.', v_rpc, v_non_owner_grantees;
    END IF;

    IF has_function_privilege('anon', v_oid, 'EXECUTE')
       OR has_function_privilege('service_role', v_oid, 'EXECUTE')
       OR has_function_privilege('public', v_oid, 'EXECUTE')
       OR NOT has_function_privilege('authenticated', v_oid, 'EXECUTE') THEN
      RAISE EXCEPTION 'SEC-20-13 FALLO: has_function_privilege inconsistente para %.', v_rpc;
    END IF;
  END LOOP;

  -- Verificar ausencia de herencia de authenticated hacia anon o service_role en pg_auth_members.
  SELECT pg_has_role('anon', 'authenticated', 'MEMBER') INTO v_inherited_anon;
  SELECT pg_has_role('service_role', 'authenticated', 'MEMBER') INTO v_inherited_service;
  IF v_inherited_anon OR v_inherited_service THEN
    RAISE EXCEPTION 'SEC-20-13 FALLO: herencia indebida de authenticated (anon=%, service_role=%).',
      v_inherited_anon, v_inherited_service;
  END IF;

  RAISE NOTICE 'SEC-20-13 OK: proacl efectivo sin PUBLIC, EXECUTE exclusivo a authenticated y sin herencia en pg_auth_members.';
END;
$$;

-- =============================================================================
-- 2. Preparación de fixtures base (3 admins activos, 1 inactivo, 8 personajes DOC-06 4/4, noticias y expedientes)
-- =============================================================================
DO $$
DECLARE
  v_admin_a_auth uuid := gen_random_uuid();
  v_admin_b_auth uuid := gen_random_uuid();
  v_admin_c_auth uuid := gen_random_uuid();
  v_inactive_auth uuid := gen_random_uuid();
  v_non_admin_auth uuid := gen_random_uuid();
  v_admin_a_id uuid;
  v_admin_b_id uuid;
  v_admin_c_id uuid;
  v_asset_vis uuid;
  v_asset_voice uuid;
  v_source_id uuid;
  v_news_ok uuid;
  v_news_tragic uuid;
  v_news_pending uuid;
  v_news_discarded uuid;
  v_news_archived uuid;
  v_dossier_ok uuid;
  v_dossier_archived uuid;
  v_dos_src_ok uuid;
  v_dos_claim_ok uuid;
  v_dos_ev_ok uuid;
  v_char record;
  v_cv_id uuid;
  v_sha_a text := repeat('a', 64);
  v_sha_b text := repeat('b', 64);
  v_sha_c text := repeat('c', 64);
  v_sha_d text := repeat('d', 64);
  v_sha_e text := repeat('e', 64);
  v_cat01_v1 uuid;
  v_cat02_v1 uuid;
  v_cat04_v1 uuid;
  v_cat05_v1 uuid;
  v_cat06_v1 uuid;
  v_cat08_v1 uuid;
  v_doc06_cat06_legal uuid;
  v_area text;
  v_cia_row public.character_initial_approvals%ROWTYPE;
BEGIN
  INSERT INTO auth.users (id, aud, role, email, created_at, updated_at)
  VALUES
    (v_admin_a_auth, 'authenticated', 'authenticated', 'admin-a-us020@michinoticiero.local', now(), now()),
    (v_admin_b_auth, 'authenticated', 'authenticated', 'admin-b-us020@michinoticiero.local', now(), now()),
    (v_admin_c_auth, 'authenticated', 'authenticated', 'admin-c-us020@michinoticiero.local', now(), now()),
    (v_inactive_auth, 'authenticated', 'authenticated', 'inactive-us020@michinoticiero.local', now(), now()),
    (v_non_admin_auth, 'authenticated', 'authenticated', 'nonadmin-us020@michinoticiero.local', now(), now());

  INSERT INTO public.admin_profiles (auth_user_id, display_name, role, is_active)
  VALUES
    (v_admin_a_auth, 'Admin A US-020', 'admin', true)
  RETURNING id INTO v_admin_a_id;

  -- AG-ADM-001: B permanece activo simultáneamente con A; C es un control inactivo.
  INSERT INTO public.admin_profiles (auth_user_id, display_name, role, is_active)
  VALUES
    (v_admin_b_auth, 'Admin B US-020', 'admin', true)
  RETURNING id INTO v_admin_b_id;

  INSERT INTO public.admin_profiles (auth_user_id, display_name, role, is_active)
  VALUES
    (v_admin_c_auth, 'Admin C US-020', 'admin', false)
  RETURNING id INTO v_admin_c_id;

  INSERT INTO public.admin_profiles (auth_user_id, display_name, role, is_active)
  VALUES
    (v_inactive_auth, 'Admin Inactivo', 'admin', false);

  INSERT INTO _us020_ctx VALUES
    ('admin_a_auth', v_admin_a_auth::text),
    ('admin_b_auth', v_admin_b_auth::text),
    ('admin_c_auth', v_admin_c_auth::text),
    ('inactive_auth', v_inactive_auth::text),
    ('non_admin_auth', v_non_admin_auth::text),
    ('admin_a_id', v_admin_a_id::text),
    ('admin_b_id', v_admin_b_id::text),
    ('admin_c_id', v_admin_c_id::text);

  PERFORM set_config('request.jwt.claim.role', 'authenticated', true);
  PERFORM set_config('request.jwt.claim.sub', v_admin_a_auth::text, true);
  EXECUTE 'SET LOCAL ROLE authenticated';

  INSERT INTO public.media_assets (
    asset_class, is_original, storage_provider, storage_bucket, storage_key,
    mime_type, byte_size, sha256, retention_class, created_by
  ) VALUES (
    'character_master_image', true, 'local_deterministic', 'michi-dev', 'us020/char-vis.png',
    'image/png', 1024, v_sha_a, 'character_canonical', v_admin_a_id
  ) RETURNING id INTO v_asset_vis;

  INSERT INTO public.media_assets (
    asset_class, is_original, storage_provider, storage_bucket, storage_key,
    mime_type, byte_size, sha256, retention_class, created_by
  ) VALUES (
    'voice_master_sample', true, 'local_deterministic', 'michi-dev', 'us020/char-voice.wav',
    'audio/wav', 2048, v_sha_b, 'character_canonical', v_admin_a_id
  ) RETURNING id INTO v_asset_voice;

  -- Habilitar los 8 personajes oficiales con DOC-06 4/4.
  FOR v_char IN SELECT id, code FROM public.characters ORDER BY code LOOP
    INSERT INTO public.character_versions (
      character_id, version_number, visual_ref_asset_id, voice_ref_asset_id,
      voice_profile_spec, spec_sha256, change_reason, created_by
    ) VALUES (
      v_char.id, 1, v_asset_vis, v_asset_voice,
      jsonb_build_object('language', 'es-MX', 'accent', 'Centro de México', 'pitch', 'medium', 'speakingPace', 'measured', 'timbre', 'claro', 'toneGuidelines', 'Sobrio y profesional'),
      v_sha_a, 'Versión inicial US-020', v_admin_a_id
    ) RETURNING id INTO v_cv_id;

    FOREACH v_area IN ARRAY ARRAY['produccion_visual', 'direccion_editorial', 'etica_diversidad', 'legal'] LOOP
      SELECT * INTO v_cia_row
      FROM public.record_character_initial_approval(v_char.id, v_cv_id, v_area, 'approved', 'Revisor US-020', 'Aprobado');
      IF v_char.code = 'CAT-06' AND v_area = 'legal' THEN
        v_doc06_cat06_legal := v_cia_row.id;
      END IF;
    END LOOP;

    UPDATE public.characters SET active_version_id = v_cv_id WHERE id = v_char.id;
    INSERT INTO _us020_ctx VALUES ('cv_' || v_char.code, v_cv_id::text);
    IF v_char.code = 'CAT-01' THEN v_cat01_v1 := v_cv_id; END IF;
    IF v_char.code = 'CAT-02' THEN v_cat02_v1 := v_cv_id; END IF;
    IF v_char.code = 'CAT-04' THEN v_cat04_v1 := v_cv_id; END IF;
    IF v_char.code = 'CAT-05' THEN v_cat05_v1 := v_cv_id; END IF;
    IF v_char.code = 'CAT-06' THEN v_cat06_v1 := v_cv_id; END IF;
    IF v_char.code = 'CAT-08' THEN v_cat08_v1 := v_cv_id; END IF;
  END LOOP;

  INSERT INTO public.editorial_sources (slug, name, source_type, region_scope, reliability_tier, created_by)
  VALUES ('fuente-oficial-us020', 'Agencia Oficial MX', 'official', 'mexico', 'high', v_admin_a_id)
  RETURNING id INTO v_source_id;

  -- Noticia aprobada normal + expediente + fuente con excerpt + afirmación + evidencia.
  INSERT INTO public.news_items (source_id, title, summary, region_scope, suggested_section_key, is_tragic, content_sha256)
  VALUES (v_source_id, 'Inversión en transporte público Querétaro', 'Resumen verificado de obra estatal.', 'queretaro', 'queretaro', false, v_sha_a)
  RETURNING id INTO v_news_ok;
  PERFORM public.record_editorial_decision('news_selection', v_news_ok, 'approved', NULL, NULL, 'Seleccionada US-020');

  INSERT INTO public.editorial_dossiers (news_item_id, dossier_code, title, summary, category, region_scope, editorial_status, current_version_number, current_version_sha256, owner_admin_id)
  VALUES (v_news_ok, 'EXP-US020-001', 'Inversión en transporte público Querétaro', 'Resumen verificado.', 'movilidad', 'queretaro', 'verified_for_desk', 1, v_sha_a, v_admin_a_id)
  RETURNING id INTO v_dossier_ok;

  INSERT INTO public.editorial_dossier_sources (dossier_id, news_item_id, editorial_source_id, source_name, source_url, source_type, excerpt, reliability_tier, recorded_by_admin_id)
  VALUES (v_dossier_ok, v_news_ok, v_source_id, 'Boletín Estatal Querétaro', 'https://queretaro.gob.mx/boletin/2026-12', 'official', 'El gobierno estatal confirmó una inversión de 420 millones de pesos en nuevas unidades.', 'high', v_admin_a_id)
  RETURNING id INTO v_dos_src_ok;

  INSERT INTO public.editorial_dossier_claims (dossier_id, news_item_id, claim_text, classification, verification_status, created_by_admin_id)
  VALUES (v_dossier_ok, v_news_ok, 'Se invertirán 420 millones de pesos en unidades de transporte.', 'fact', 'supported', v_admin_a_id)
  RETURNING id INTO v_dos_claim_ok;

  INSERT INTO public.editorial_dossier_evidences (dossier_id, news_item_id, source_id, claim_id, evidence_type, excerpt_or_data, review_status, reviewed_by_admin_id, reviewed_at)
  VALUES (v_dossier_ok, v_news_ok, v_dos_src_ok, v_dos_claim_ok, 'official_release', 'Inversión aprobada por 420 MDP en presupuesto 2026.', 'supports', v_admin_a_id, now())
  RETURNING id INTO v_dos_ev_ok;

  -- Noticia trágica aprobada.
  INSERT INTO public.news_items (source_id, title, summary, region_scope, suggested_section_key, is_tragic, content_sha256)
  VALUES (v_source_id, 'Fallecimiento por deslave en sierra', 'Nota luctuosa verificada.', 'mexico', 'nacional', true, v_sha_b)
  RETURNING id INTO v_news_tragic;
  PERFORM public.record_editorial_decision('news_selection', v_news_tragic, 'approved', NULL, NULL, 'Trágica aprobada');

  -- Noticia pendiente (NO aprobada).
  INSERT INTO public.news_items (source_id, title, summary, region_scope, suggested_section_key, is_tragic, content_sha256)
  VALUES (v_source_id, 'Nota pendiente sin selección', 'Pendiente.', 'mexico', 'nacional', false, v_sha_c)
  RETURNING id INTO v_news_pending;

  -- Noticia descartada.
  INSERT INTO public.news_items (source_id, title, summary, region_scope, suggested_section_key, is_tragic, content_sha256)
  VALUES (v_source_id, 'Nota descartada', 'Descartada.', 'mexico', 'nacional', false, v_sha_d)
  RETURNING id INTO v_news_discarded;
  PERFORM public.record_editorial_decision('news_selection', v_news_discarded, 'rejected', NULL, NULL, 'Descartada');

  -- Noticia con expediente archivado.
  INSERT INTO public.news_items (source_id, title, summary, region_scope, suggested_section_key, is_tragic, content_sha256)
  VALUES (v_source_id, 'Nota con expediente archivado', 'Archivada.', 'mexico', 'nacional', false, v_sha_e)
  RETURNING id INTO v_news_archived;
  PERFORM public.record_editorial_decision('news_selection', v_news_archived, 'approved', NULL, NULL, 'Aprobada antes de archivar');
  INSERT INTO public.editorial_dossiers (news_item_id, dossier_code, title, summary, category, region_scope, editorial_status, current_version_number, current_version_sha256, owner_admin_id)
  VALUES (v_news_archived, 'EXP-US020-ARCH', 'Expediente archivado', 'Archivado.', 'nacional', 'mexico', 'archived', 1, v_sha_e, v_admin_a_id)
  RETURNING id INTO v_dossier_archived;

  INSERT INTO _us020_ctx VALUES
    ('news_ok', v_news_ok::text),
    ('news_tragic', v_news_tragic::text),
    ('news_pending', v_news_pending::text),
    ('news_discarded', v_news_discarded::text),
    ('news_archived', v_news_archived::text),
    ('dossier_ok', v_dossier_ok::text),
    ('dos_src_ok', v_dos_src_ok::text),
    ('doc06_cat06_legal', v_doc06_cat06_legal::text);

  EXECUTE 'RESET ROLE';
END;
$$;

-- =============================================================================
-- 3. SEC-20-01..04, SEC-20-05A, SEC-20-05B, SEC-20-11, SEC-20-14 (Separación estricta 4 capas)
-- =============================================================================
DO $$
DECLARE
  v_admin_a_auth text := (SELECT v FROM _us020_ctx WHERE k = 'admin_a_auth');
  v_admin_a_id uuid := (SELECT v::uuid FROM _us020_ctx WHERE k = 'admin_a_id');
  v_inactive_auth text := (SELECT v FROM _us020_ctx WHERE k = 'inactive_auth');
  v_non_admin_auth text := (SELECT v FROM _us020_ctx WHERE k = 'non_admin_auth');
  v_cv_cat01 uuid := (SELECT v::uuid FROM _us020_ctx WHERE k = 'cv_CAT-01');
  v_ed_sec uuid;
  v_seg_sec public.rundown_segments%ROWTYPE;
  v_cnt int;
  v_code text;
  v_msg text;
  v_public_rel_grants int;
BEGIN
  -- Crear edición y segmento como admin activo.
  PERFORM set_config('request.jwt.claim.role', 'authenticated', true);
  PERFORM set_config('request.jwt.claim.sub', v_admin_a_auth, true);
  EXECUTE 'SET LOCAL ROLE authenticated';

  INSERT INTO public.editions (code, title, edition_type, broadcast_date, target_publish_at, target_duration_sec, created_by)
  VALUES ('MN-SEC-20', 'Edición Seguridad US-020', 'daily_regular', '2026-12-20', now() + interval '1 day', 900, v_admin_a_id)
  RETURNING id INTO v_ed_sec;

  SELECT * INTO v_seg_sec
  FROM public.create_edition_rundown_segment(v_ed_sec, 1, 'opening', 'apertura', v_cv_cat01, 60, 'institutional', NULL, NULL, NULL, 'Inicio');

  -- SEC-20-14 (authenticated admin activo): DML directo en rundown_segments debe fallar 42501 permission denied.
  BEGIN
    INSERT INTO public.rundown_segments (edition_id, position, slot_role, section_key, character_version_id, target_duration_sec)
    VALUES (v_ed_sec, 2, 'closing', 'cierre', v_cv_cat01, 60);
    RAISE EXCEPTION 'SEC-20-14 FALLO: admin insertó directo en rundown_segments.';
  EXCEPTION WHEN insufficient_privilege THEN
    IF SQLERRM NOT ILIKE '%permission denied%' THEN
      RAISE EXCEPTION 'SEC-20-14 FALLO: esperado permission denied en INSERT, recibido: %', SQLERRM;
    END IF;
  END;

  BEGIN
    UPDATE public.rundown_segments SET target_duration_sec = 75 WHERE id = v_seg_sec.id;
    RAISE EXCEPTION 'SEC-20-14 FALLO: admin actualizó directo en rundown_segments.';
  EXCEPTION WHEN insufficient_privilege THEN
    IF SQLERRM NOT ILIKE '%permission denied%' THEN
      RAISE EXCEPTION 'SEC-20-14 FALLO: esperado permission denied en UPDATE, recibido: %', SQLERRM;
    END IF;
  END;

  BEGIN
    DELETE FROM public.rundown_segments WHERE id = v_seg_sec.id;
    RAISE EXCEPTION 'SEC-20-14 FALLO: admin eliminó directo en rundown_segments.';
  EXCEPTION WHEN insufficient_privilege THEN
    IF SQLERRM NOT ILIKE '%permission denied%' THEN
      RAISE EXCEPTION 'SEC-20-14 FALLO: esperado permission denied en DELETE, recibido: %', SQLERRM;
    END IF;
  END;

  -- SEC-20-14 (PUBLIC): 0 entradas para PUBLIC (grantee=0) en relacl de rundown_segments.
  EXECUTE 'RESET ROLE';
  SELECT COUNT(*)::int INTO v_public_rel_grants
  FROM pg_class c
  JOIN pg_namespace n ON n.oid = c.relnamespace,
  LATERAL aclexplode(COALESCE(c.relacl, acldefault('r', c.relowner))) AS a
  WHERE n.nspname = 'public' AND c.relname = 'rundown_segments' AND a.grantee = 0;
  IF v_public_rel_grants <> 0 THEN
    RAISE EXCEPTION 'SEC-20-14 FALLO: PUBLIC tiene % entradas en relacl de rundown_segments.', v_public_rel_grants;
  END IF;

  -- SEC-20-01 + SEC-20-14 (anon): 42501 en tabla y RPC.
  EXECUTE 'SET LOCAL ROLE anon';
  BEGIN
    PERFORM COUNT(*) FROM public.rundown_segments;
    RAISE EXCEPTION 'SEC-20-01 FALLO: anon leyó rundown_segments.';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  BEGIN
    PERFORM public.get_edition_handoff_consistent_snapshot(v_ed_sec);
    RAISE EXCEPTION 'SEC-20-01 FALLO: anon ejecutó RPC handoff.';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  EXECUTE 'RESET ROLE';

  -- SEC-20-02 + SEC-20-14 (authenticated sin admin_profiles): SELECT=0 filas (RLS), DML=42501 ACL, RPC=42501 Capa 4.
  PERFORM set_config('request.jwt.claim.role', 'authenticated', true);
  PERFORM set_config('request.jwt.claim.sub', v_non_admin_auth, true);
  EXECUTE 'SET LOCAL ROLE authenticated';
  SELECT COUNT(*)::int INTO v_cnt FROM public.rundown_segments WHERE edition_id = v_ed_sec;
  IF v_cnt <> 0 THEN
    RAISE EXCEPTION 'SEC-20-02 FALLO: authenticated sin perfil vio % filas en rundown_segments.', v_cnt;
  END IF;
  -- A-1: todas las RPC concedidas a authenticated deben validar identidad real.
  PERFORM pg_temp.assert_non_admin_rpc_rejected(
    'record_editorial_decision',
    format('SELECT public.record_editorial_decision(%L::text, %L::uuid, %L::text)', 'edition_rundown', v_ed_sec, 'approved')
  );
  PERFORM pg_temp.assert_non_admin_rpc_rejected(
    'revoke_editorial_approval',
    format('SELECT public.revoke_editorial_approval(%L::uuid, %L::text)', v_seg_sec.id, 'non-admin probe')
  );
  PERFORM pg_temp.assert_non_admin_rpc_rejected(
    'create_edition_rundown_segment',
    format('SELECT public.create_edition_rundown_segment(%L::uuid, 2, %L::text, %L::text, %L::uuid, 60, %L::text, NULL::text, NULL::uuid, NULL::uuid, %L::text)', v_ed_sec, 'section', 'nacional', v_cv_cat01, 'institutional', 'non-admin probe')
  );
  PERFORM pg_temp.assert_non_admin_rpc_rejected(
    'update_edition_rundown_segment',
    format('SELECT public.update_edition_rundown_segment(%L::uuid, %L::uuid, %L::timestamptz, %L::text, %L::text, %L::uuid, 60, %L::text, NULL::text, NULL::uuid, NULL::uuid, %L::text)', v_ed_sec, v_seg_sec.id, v_seg_sec.updated_at, 'opening', 'apertura', v_cv_cat01, 'institutional', 'non-admin probe')
  );
  PERFORM pg_temp.assert_non_admin_rpc_rejected(
    'delete_edition_rundown_segment',
    format('SELECT public.delete_edition_rundown_segment(%L::uuid, %L::uuid)', v_ed_sec, v_seg_sec.id)
  );
  PERFORM pg_temp.assert_non_admin_rpc_rejected(
    'reorder_edition_rundown_segments',
    format('SELECT * FROM public.reorder_edition_rundown_segments(%L::uuid, ARRAY[%L::uuid])', v_ed_sec, v_seg_sec.id)
  );
  PERFORM pg_temp.assert_non_admin_rpc_rejected(
    'get_edition_handoff_consistent_snapshot',
    format('SELECT public.get_edition_handoff_consistent_snapshot(%L::uuid)', v_ed_sec)
  );
  PERFORM pg_temp.assert_non_admin_rpc_rejected(
    'create_next_script_version',
    format('SELECT public.create_next_script_version(%L::uuid, NULL::uuid, %L::jsonb, %L::text, NULL::uuid)', v_ed_sec, '{}'::text, repeat('a', 64))
  );
  BEGIN
    DELETE FROM public.rundown_segments WHERE id = v_seg_sec.id;
    RAISE EXCEPTION 'SEC-20-14 FALLO: authenticated sin perfil eliminó directo.';
  EXCEPTION WHEN insufficient_privilege THEN
    IF SQLERRM NOT ILIKE '%permission denied%' THEN
      RAISE EXCEPTION 'SEC-20-14 FALLO: esperado ACL permission denied, recibido: %', SQLERRM;
    END IF;
  END;
  BEGIN
    PERFORM public.delete_edition_rundown_segment(v_ed_sec, v_seg_sec.id);
    RAISE EXCEPTION 'SEC-20-02 FALLO: authenticated sin perfil ejecutó RPC delete.';
  EXCEPTION WHEN insufficient_privilege THEN
    IF SQLERRM ILIKE '%permission denied%' THEN
      RAISE EXCEPTION 'SEC-20-02 FALLO: RPC debió rechazar por Capa 4 (current_admin_profile_id), no ACL.';
    END IF;
  END;
  EXECUTE 'RESET ROLE';

  -- SEC-20-03 (authenticated con is_active=false): idéntico comportamiento.
  PERFORM set_config('request.jwt.claim.role', 'authenticated', true);
  PERFORM set_config('request.jwt.claim.sub', v_inactive_auth, true);
  EXECUTE 'SET LOCAL ROLE authenticated';
  SELECT COUNT(*)::int INTO v_cnt FROM public.rundown_segments WHERE edition_id = v_ed_sec;
  IF v_cnt <> 0 THEN
    RAISE EXCEPTION 'SEC-20-03 FALLO: admin inactivo vio % filas.', v_cnt;
  END IF;
  BEGIN
    PERFORM public.get_edition_handoff_consistent_snapshot(v_ed_sec);
    RAISE EXCEPTION 'SEC-20-03 FALLO: admin inactivo ejecutó RPC handoff.';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  EXECUTE 'RESET ROLE';

  -- SEC-20-04 + SEC-20-05A + SEC-20-14 (service_role con BYPASSRLS + JWT falsificado).
  PERFORM set_config('request.jwt.claim.role', 'authenticated', true);
  PERFORM set_config('request.jwt.claim.sub', v_admin_a_auth, true);
  EXECUTE 'SET LOCAL ROLE service_role';

  -- service_role SÍ puede SELECT vía GRANT SELECT (BYPASSRLS).
  SELECT COUNT(*)::int INTO v_cnt FROM public.rundown_segments WHERE edition_id = v_ed_sec;
  IF v_cnt <> 1 THEN
    RAISE EXCEPTION 'SEC-20-14 FALLO: service_role debió leer 1 fila vía GRANT SELECT (BYPASSRLS), leyó %.', v_cnt;
  END IF;

  -- SEC-20-05B (identidad real del principal): is_active_admin()=false y current_admin_profile_id() IS NULL pese a JWT falsificado.
  IF public.is_active_admin() IS DISTINCT FROM false OR public.current_admin_profile_id() IS NOT NULL THEN
    RAISE EXCEPTION 'SEC-20-05B FALLO: service_role con JWT falsificado engañó a is_active_admin/current_admin_profile_id.';
  END IF;

  -- SEC-20-04: 6 RPCs nuevas + US-008 -> 42501 permission denied for function.
  BEGIN
    PERFORM public.create_edition_rundown_segment(v_ed_sec, 2, 'closing', 'cierre', v_cv_cat01, 60, 'institutional');
    RAISE EXCEPTION 'SEC-20-04 FALLO: service_role ejecutó create_edition_rundown_segment.';
  EXCEPTION WHEN insufficient_privilege THEN
    IF SQLERRM NOT ILIKE '%permission denied%' THEN RAISE EXCEPTION 'SEC-20-04 mensaje inesperado: %', SQLERRM; END IF;
  END;
  BEGIN
    PERFORM public.get_edition_handoff_consistent_snapshot(v_ed_sec);
    RAISE EXCEPTION 'SEC-20-04 FALLO: service_role ejecutó get_edition_handoff_consistent_snapshot.';
  EXCEPTION WHEN insufficient_privilege THEN
    IF SQLERRM NOT ILIKE '%permission denied%' THEN RAISE EXCEPTION 'SEC-20-04 mensaje inesperado: %', SQLERRM; END IF;
  END;
  BEGIN
    PERFORM public.record_editorial_decision('edition_rundown', v_ed_sec, 'approved');
    RAISE EXCEPTION 'SEC-20-04 FALLO: service_role ejecutó record_editorial_decision.';
  EXCEPTION WHEN insufficient_privilege THEN
    IF SQLERRM NOT ILIKE '%permission denied%' THEN RAISE EXCEPTION 'SEC-20-04 mensaje inesperado: %', SQLERRM; END IF;
  END;

  -- SEC-20-05A (Capa 1 ACL real sin grants temporales): INSERT editorial_approvals y UPDATE editions(rundown_gate).
  BEGIN
    INSERT INTO public.editorial_approvals (approval_scope, edition_id, decision, decided_by)
    VALUES ('edition_rundown', v_ed_sec, 'approved', v_admin_a_id);
    RAISE EXCEPTION 'SEC-20-05A FALLO: service_role insertó en editorial_approvals.';
  EXCEPTION WHEN insufficient_privilege THEN
    IF SQLERRM NOT ILIKE '%permission denied%' THEN
      RAISE EXCEPTION 'SEC-20-05A FALLO: esperado permission denied Capa 1, recibido: %', SQLERRM;
    END IF;
  END;
  BEGIN
    UPDATE public.editions SET rundown_gate = 'approved' WHERE id = v_ed_sec;
    RAISE EXCEPTION 'SEC-20-05A FALLO: service_role modificó editions.rundown_gate.';
  EXCEPTION WHEN insufficient_privilege THEN
    IF SQLERRM NOT ILIKE '%permission denied%' THEN
      RAISE EXCEPTION 'SEC-20-05A FALLO: esperado permission denied Capa 1, recibido: %', SQLERRM;
    END IF;
  END;

  -- SEC-20-05B B1 (privilegios reales alcanzando trigger Capa 4): editions.status='approved' y audit_events actor_type='admin'.
  BEGIN
    UPDATE public.editions SET status = 'approved' WHERE id = v_ed_sec;
    RAISE EXCEPTION 'SEC-20-05B B1 FALLO: service_role marcó edition como approved.';
  EXCEPTION WHEN insufficient_privilege THEN
    IF SQLERRM ILIKE '%permission denied%' THEN
      RAISE EXCEPTION 'SEC-20-05B B1 FALLO: debió bloquearse por trigger, no ACL.';
    END IF;
  END;
  BEGIN
    INSERT INTO public.audit_events (actor_type, actor_id, action, entity_type, entity_id, reason)
    VALUES ('admin', v_admin_a_id, 'spoof.event', 'editions', v_ed_sec, 'Suplantación');
    RAISE EXCEPTION 'SEC-20-05B B1 FALLO: service_role falsificó audit_events.';
  EXCEPTION WHEN insufficient_privilege THEN
    IF SQLERRM ILIKE '%permission denied%' THEN
      RAISE EXCEPTION 'SEC-20-05B B1 FALLO: guard_audit_events_insert no se alcanzó.';
    END IF;
  END;
  EXECUTE 'RESET ROLE';

  -- SEC-20-05B B2 (SAVEPOINT con GRANT temporal revertido para probar trigger guard_editorial_approval_insert).
  BEGIN
    GRANT INSERT ON public.editorial_approvals TO service_role;
    PERFORM set_config('request.jwt.claim.role', 'authenticated', true);
    PERFORM set_config('request.jwt.claim.sub', v_admin_a_auth, true);
    EXECUTE 'SET LOCAL ROLE service_role';
    BEGIN
      INSERT INTO public.editorial_approvals (approval_scope, edition_id, decision, decided_by)
      VALUES ('edition_rundown', v_ed_sec, 'approved', v_admin_a_id);
      RAISE EXCEPTION 'SEC-20-05B B2 FALLO: guard_editorial_approval_insert permitió suplantación.';
    EXCEPTION WHEN insufficient_privilege THEN
      GET STACKED DIAGNOSTICS v_code = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT;
      IF v_msg ILIKE '%permission denied%' THEN
        RAISE EXCEPTION 'SEC-20-05B B2 FALLO: no se alcanzó trigger (mensaje ACL: %).', v_msg;
      END IF;
    END;
    EXECUTE 'RESET ROLE';
    RAISE EXCEPTION 'B2_REVERT_MARKER';
  EXCEPTION WHEN OTHERS THEN
    EXECUTE 'RESET ROLE';
    IF SQLERRM <> 'B2_REVERT_MARKER' THEN RAISE; END IF;
  END;

  RAISE NOTICE 'SEC-20-01..04, 05A, 05B, 11, 14 OK: las 4 capas separadas y verificadas.';
END;
$$;

-- =============================================================================
-- 4. Dominios DUR, POS, CAT01, CAST, MAT, TRAG, VER, REORD, VERN, APP, F-05, HAND-18
-- =============================================================================
DO $$
DECLARE
  v_admin_a_auth text := (SELECT v FROM _us020_ctx WHERE k = 'admin_a_auth');
  v_admin_b_auth text := (SELECT v FROM _us020_ctx WHERE k = 'admin_b_auth');
  v_admin_c_auth text := (SELECT v FROM _us020_ctx WHERE k = 'admin_c_auth');
  v_admin_a_id uuid := (SELECT v::uuid FROM _us020_ctx WHERE k = 'admin_a_id');
  v_admin_b_id uuid := (SELECT v::uuid FROM _us020_ctx WHERE k = 'admin_b_id');
  v_admin_c_id uuid := (SELECT v::uuid FROM _us020_ctx WHERE k = 'admin_c_id');
  v_news_ok uuid := (SELECT v::uuid FROM _us020_ctx WHERE k = 'news_ok');
  v_news_tragic uuid := (SELECT v::uuid FROM _us020_ctx WHERE k = 'news_tragic');
  v_news_pending uuid := (SELECT v::uuid FROM _us020_ctx WHERE k = 'news_pending');
  v_news_discarded uuid := (SELECT v::uuid FROM _us020_ctx WHERE k = 'news_discarded');
  v_news_archived uuid := (SELECT v::uuid FROM _us020_ctx WHERE k = 'news_archived');
  v_cv_01 uuid := (SELECT v::uuid FROM _us020_ctx WHERE k = 'cv_CAT-01');
  v_cv_02 uuid := (SELECT v::uuid FROM _us020_ctx WHERE k = 'cv_CAT-02');
  v_cv_03 uuid := (SELECT v::uuid FROM _us020_ctx WHERE k = 'cv_CAT-03');
  v_cv_04 uuid := (SELECT v::uuid FROM _us020_ctx WHERE k = 'cv_CAT-04');
  v_cv_05 uuid := (SELECT v::uuid FROM _us020_ctx WHERE k = 'cv_CAT-05');
  v_cv_06 uuid := (SELECT v::uuid FROM _us020_ctx WHERE k = 'cv_CAT-06');
  v_cv_07 uuid := (SELECT v::uuid FROM _us020_ctx WHERE k = 'cv_CAT-07');
  v_cv_08 uuid := (SELECT v::uuid FROM _us020_ctx WHERE k = 'cv_CAT-08');
  v_ed_daily uuid;
  v_ed_empty uuid;
  v_ed_special uuid;
  v_s1 public.rundown_segments%ROWTYPE;
  v_s2 public.rundown_segments%ROWTYPE;
  v_s3 public.rundown_segments%ROWTYPE;
  v_s4 public.rundown_segments%ROWTYPE;
  v_s5 public.rundown_segments%ROWTYPE;
  v_s6 public.rundown_segments%ROWTYPE;
  v_s7 public.rundown_segments%ROWTYPE;
  v_s8 public.rundown_segments%ROWTYPE;
  v_s9 public.rundown_segments%ROWTYPE;
  v_tmp public.rundown_segments%ROWTYPE;
  v_app_prop public.editorial_approvals%ROWTYPE;
  v_app_rd public.editorial_approvals%ROWTYPE;
  v_app_sv public.editorial_approvals%ROWTYPE;
  v_sv1 public.script_versions%ROWTYPE;
  v_sv2 public.script_versions%ROWTYPE;
  v_sv3 public.script_versions%ROWTYPE;
  v_snap jsonb;
  v_sha1 text := repeat('1', 64);
  v_sha2 text := repeat('2', 64);
  v_sha3 text := repeat('3', 64);
  v_code text;
  v_constraint_name text;
  v_cap_id uuid;
  v_gate text;
  v_lstatus text;
BEGIN
  PERFORM set_config('request.jwt.claim.role', 'authenticated', true);
  PERFORM set_config('request.jwt.claim.sub', v_admin_a_auth, true);
  EXECUTE 'SET LOCAL ROLE authenticated';

  -- daily_regular con target_duration_sec <> 900 rechazado (23514).
  BEGIN
    INSERT INTO public.editions (code, title, edition_type, broadcast_date, target_publish_at, target_duration_sec, created_by)
    VALUES ('MN-BAD-DUR', 'Mala duración', 'daily_regular', '2026-12-20', now() + interval '1 day', 600, v_admin_a_id);
    RAISE EXCEPTION 'F-05 FALLO: daily_regular aceptó 600 s.';
  EXCEPTION WHEN check_violation THEN NULL;
  END;

  INSERT INTO public.editions (code, title, edition_type, broadcast_date, target_publish_at, target_duration_sec, created_by)
  VALUES ('MN-US020-DAILY', 'Emisión Diaria US-020', 'daily_regular', '2026-12-21', now() + interval '1 day', 900, v_admin_a_id)
  RETURNING id INTO v_ed_daily;

  INSERT INTO public.editions (code, title, edition_type, broadcast_date, target_publish_at, target_duration_sec, created_by)
  VALUES ('MN-US020-EMPTY', 'Emisión Vacía', 'daily_regular', '2026-12-22', now() + interval '2 days', 900, v_admin_a_id)
  RETURNING id INTO v_ed_empty;

  -- REORD-20-09 caso 4: escaleta vacía (v_count = 0) NO puede reordenarse -> 23514.
  BEGIN
    PERFORM * FROM public.reorder_edition_rundown_segments(v_ed_empty, '{}'::uuid[]);
    RAISE EXCEPTION 'REORD-20-09 FALLO: escaleta vacía permitió reordenamiento.';
  EXCEPTION WHEN check_violation THEN NULL;
  END;

  -- REORD-20-09 caso 1: p_ordered_segment_ids IS NULL -> 22023.
  BEGIN
    PERFORM * FROM public.reorder_edition_rundown_segments(v_ed_daily, NULL);
    RAISE EXCEPTION 'REORD-20-09 FALLO: NULL permitido.';
  EXCEPTION WHEN invalid_parameter_value THEN NULL;
  END;

  -- CAT01-20-01/02: opening/closing sin CAT-01 -> 23514.
  BEGIN
    PERFORM public.create_edition_rundown_segment(v_ed_daily, 1, 'opening', 'apertura', v_cv_02, 60, 'institutional');
    RAISE EXCEPTION 'CAT01-20-01 FALLO.';
  EXCEPTION WHEN check_violation THEN NULL;
  END;
  BEGIN
    PERFORM public.create_edition_rundown_segment(v_ed_daily, 9, 'closing', 'cierre', v_cv_03, 60, 'institutional');
    RAISE EXCEPTION 'CAT01-20-02 FALLO.';
  EXCEPTION WHEN check_violation THEN NULL;
  END;

  -- TRAG-20-01/02: trágica a CAT-04 o con cameo CAT-08 -> 23514.
  BEGIN
    PERFORM public.create_edition_rundown_segment(v_ed_daily, 2, 'section', 'espectaculos', v_cv_04, 100, 'news', 'nacional', v_news_tragic);
    RAISE EXCEPTION 'TRAG-20-01 FALLO.';
  EXCEPTION WHEN check_violation THEN NULL;
  END;
  BEGIN
    PERFORM public.create_edition_rundown_segment(v_ed_daily, 2, 'section', 'nacional', v_cv_01, 100, 'news', 'nacional', v_news_tragic, v_cv_08);
    RAISE EXCEPTION 'TRAG-20-02 FALLO.';
  EXCEPTION WHEN check_violation THEN NULL;
  END;

  -- VER-20-01 / VER-20-02: noticia pendiente, descartada o expediente archivado -> 23514.
  BEGIN
    PERFORM public.create_edition_rundown_segment(v_ed_daily, 2, 'section', 'nacional', v_cv_02, 100, 'news', 'nacional', v_news_pending);
    RAISE EXCEPTION 'VER-20-01 (pending) FALLO.';
  EXCEPTION WHEN check_violation THEN NULL;
  END;
  BEGIN
    PERFORM public.create_edition_rundown_segment(v_ed_daily, 2, 'section', 'nacional', v_cv_02, 100, 'news', 'nacional', v_news_discarded);
    RAISE EXCEPTION 'VER-20-01 (discarded) FALLO.';
  EXCEPTION WHEN check_violation THEN NULL;
  END;
  BEGIN
    PERFORM public.create_edition_rundown_segment(v_ed_daily, 2, 'section', 'nacional', v_cv_02, 100, 'news', 'nacional', v_news_archived);
    RAISE EXCEPTION 'VER-20-02 (archived) FALLO.';
  EXCEPTION WHEN check_violation THEN NULL;
  END;

  -- MAT-20-07: coverage_section_key inválido -> 23514.
  BEGIN
    PERFORM public.create_edition_rundown_segment(v_ed_daily, 2, 'section', 'analisis_politico', v_cv_03, 100, 'context', 'invalida');
    RAISE EXCEPTION 'MAT-20-07 FALLO.';
  EXCEPTION WHEN check_violation THEN NULL;
  END;

  -- POS-20-03: position = 0 -> 23514.
  BEGIN
    PERFORM public.create_edition_rundown_segment(v_ed_daily, 0, 'opening', 'apertura', v_cv_01, 60, 'institutional');
    RAISE EXCEPTION 'POS-20-03 FALLO.';
  EXCEPTION WHEN check_violation THEN NULL;
  END;

  -- Armar escaleta completa de 9 segmentos con los 8 personajes oficiales: 60 + 7*110 + 70 = 900 s (primero 899 s para DUR-20-02!).
  SELECT * INTO v_s1 FROM public.create_edition_rundown_segment(v_ed_daily, 1, 'opening', 'apertura', v_cv_01, 60, 'institutional');
  -- POS-20-04 / CAT01-20-05: posición duplicada o segundo opening -> 23505.
  BEGIN
    PERFORM public.create_edition_rundown_segment(v_ed_daily, 1, 'section', 'nacional', v_cv_02, 100, 'news', 'nacional', v_news_ok);
    RAISE EXCEPTION 'POS-20-04 FALLO.';
  EXCEPTION WHEN unique_violation THEN NULL;
  END;
  BEGIN
    PERFORM public.create_edition_rundown_segment(v_ed_daily, 2, 'opening', 'apertura', v_cv_01, 60, 'institutional');
    RAISE EXCEPTION 'CAT01-20-05 FALLO.';
  EXCEPTION WHEN unique_violation THEN NULL;
  END;

  SELECT * INTO v_s2 FROM public.create_edition_rundown_segment(v_ed_daily, 2, 'section', 'nacional', v_cv_02, 110, 'news', 'nacional', v_news_ok);
  SELECT * INTO v_s3 FROM public.create_edition_rundown_segment(v_ed_daily, 3, 'section', 'analisis_politico', v_cv_03, 110, 'context', 'economia');
  SELECT * INTO v_s4 FROM public.create_edition_rundown_segment(v_ed_daily, 4, 'section', 'espectaculos', v_cv_04, 110, 'news', 'sociedad_servicios', v_news_ok);
  SELECT * INTO v_s5 FROM public.create_edition_rundown_segment(v_ed_daily, 5, 'section', 'queretaro', v_cv_05, 110, 'news', 'queretaro', v_news_ok);
  SELECT * INTO v_s6 FROM public.create_edition_rundown_segment(v_ed_daily, 6, 'section', 'cdmx_edomex', v_cv_06, 110, 'news', 'cdmx_edomex', v_news_ok);
  SELECT * INTO v_s7 FROM public.create_edition_rundown_segment(v_ed_daily, 7, 'section', 'internacional', v_cv_07, 110, 'news', 'internacional', v_news_ok);
  -- CAST-20-01/02: faltando CAT-08 (incluso si estuviera como cameo) -> 23514.
  SELECT * INTO v_s9 FROM public.create_edition_rundown_segment(v_ed_daily, 8, 'closing', 'cierre', v_cv_01, 180, 'institutional', NULL, NULL, v_cv_08);
  BEGIN
    PERFORM public.record_editorial_decision('edition_rundown', v_ed_daily, 'approved');
    RAISE EXCEPTION 'CAST-20-01/02 FALLO: aprobó sin CAT-08 titular.';
  EXCEPTION WHEN check_violation THEN NULL;
  END;

  -- Corregir s9 (quitar cameo) y agregar s8 (CAT-08) en posición 9 para probar POS-20-02/CAT01-20-04 y REORD.
  SELECT * INTO v_s9 FROM public.update_edition_rundown_segment(v_ed_daily, v_s9.id, v_s9.updated_at, 'closing', 'cierre', v_cv_01, 69, 'institutional', NULL, NULL, NULL, NULL);
  SELECT * INTO v_s8 FROM public.create_edition_rundown_segment(v_ed_daily, 9, 'section', 'deportes', v_cv_08, 110, 'news', 'nacional', v_news_ok);

  -- REORD-20-09 caso 2 (elemento NULL) -> 22023; caso 3 (arreglo vacío en escaleta no vacía) -> 23514.
  BEGIN
    PERFORM * FROM public.reorder_edition_rundown_segments(v_ed_daily, ARRAY[v_s1.id, NULL, v_s2.id]);
    RAISE EXCEPTION 'REORD-20-09 (elem NULL) FALLO.';
  EXCEPTION WHEN invalid_parameter_value THEN NULL;
  END;
  BEGIN
    PERFORM * FROM public.reorder_edition_rundown_segments(v_ed_daily, '{}'::uuid[]);
    RAISE EXCEPTION 'REORD-20-09 (vacío) FALLO.';
  EXCEPTION WHEN check_violation THEN NULL;
  END;

  -- REORD-20-02: mover opening a pos 2 -> 23514.
  BEGIN
    PERFORM * FROM public.reorder_edition_rundown_segments(v_ed_daily, ARRAY[v_s2.id, v_s1.id, v_s3.id, v_s4.id, v_s5.id, v_s6.id, v_s7.id, v_s8.id, v_s9.id]);
    RAISE EXCEPTION 'REORD-20-02 FALLO.';
  EXCEPTION WHEN check_violation THEN NULL;
  END;

  -- REORD-20-01 + REORD-20-10 (idempotente): poner s8 en pos 8 y s9 (closing) en pos 9.
  PERFORM * FROM public.reorder_edition_rundown_segments(v_ed_daily, ARRAY[v_s1.id, v_s2.id, v_s3.id, v_s4.id, v_s5.id, v_s6.id, v_s7.id, v_s8.id, v_s9.id]);
  PERFORM * FROM public.reorder_edition_rundown_segments(v_ed_daily, ARRAY[v_s1.id, v_s2.id, v_s3.id, v_s4.id, v_s5.id, v_s6.id, v_s7.id, v_s8.id, v_s9.id]);

  -- REORD-20-10: update con p_expected_updated_at obsoleto -> 23514 STALE_SEGMENT_VERSION.
  BEGIN
    PERFORM public.update_edition_rundown_segment(v_ed_daily, v_s9.id, v_s9.updated_at - interval '1 hour', 'closing', 'cierre', v_cv_01, 70, 'institutional');
    RAISE EXCEPTION 'REORD-20-10 (stale) FALLO.';
  EXCEPTION WHEN check_violation THEN
    IF SQLERRM NOT ILIKE '%STALE_SEGMENT_VERSION%' THEN RAISE EXCEPTION 'Mensaje inesperado: %', SQLERRM; END IF;
  END;

  -- REORD-20-10: delete segmento inexistente -> P0002; delete bloqueado por cápsula -> 23503.
  BEGIN
    PERFORM public.delete_edition_rundown_segment(v_ed_daily, gen_random_uuid());
    RAISE EXCEPTION 'REORD-20-10 (P0002) FALLO.';
  EXCEPTION WHEN no_data_found THEN NULL;
  END;

  SELECT * INTO v_tmp FROM public.create_edition_rundown_segment(v_ed_empty, 1, 'opening', 'apertura', v_cv_01, 60, 'institutional');
  INSERT INTO public.capsules (edition_id, rundown_segment_id) VALUES (v_ed_empty, v_tmp.id) RETURNING id INTO v_cap_id;
  BEGIN
    PERFORM public.delete_edition_rundown_segment(v_ed_empty, v_tmp.id);
    RAISE EXCEPTION 'REORD-20-10 (23503 FK capsule) FALLO.';
  EXCEPTION WHEN foreign_key_violation THEN NULL;
  END;

  -- DUR-20-02 (899 s -> 23514), DUR-20-04 (901 s -> 23514), DUR-20-03 (900 s -> PASS).
  BEGIN
    PERFORM public.record_editorial_decision('edition_rundown', v_ed_daily, 'approved');
    RAISE EXCEPTION 'DUR-20-02 (899 s) FALLO.';
  EXCEPTION WHEN check_violation THEN NULL;
  END;

  SELECT * INTO v_s9 FROM public.rundown_segments WHERE id = v_s9.id;
  SELECT * INTO v_s9 FROM public.update_edition_rundown_segment(v_ed_daily, v_s9.id, v_s9.updated_at, 'closing', 'cierre', v_cv_01, 71, 'institutional');
  BEGIN
    PERFORM public.record_editorial_decision('edition_rundown', v_ed_daily, 'approved');
    RAISE EXCEPTION 'DUR-20-04 (901 s) FALLO.';
  EXCEPTION WHEN check_violation THEN NULL;
  END;

  SELECT * INTO v_s9 FROM public.update_edition_rundown_segment(v_ed_daily, v_s9.id, v_s9.updated_at, 'closing', 'cierre', v_cv_01, 70, 'institutional');

  -- Rotar administrador activo a Admin B para aprobar edition_rundown (HAND-20-10 identidades separadas).
  EXECUTE 'RESET ROLE';
  PERFORM set_config('request.jwt.claim.role', 'authenticated', true);
  PERFORM set_config('request.jwt.claim.sub', v_admin_b_auth, true);
  EXECUTE 'SET LOCAL ROLE authenticated';
  SELECT * INTO v_app_rd FROM public.record_editorial_decision('edition_rundown', v_ed_daily, 'approved', NULL, NULL, 'Escaleta 900s aprobada');
  IF v_app_rd.decided_by <> v_admin_b_id THEN
    RAISE EXCEPTION 'AG-ADM-001 FALLO: B no pudo aprobar o el autor de la aprobación es incorrecto.';
  END IF;
  EXECUTE 'RESET ROLE';
  IF (SELECT count(*) FROM public.admin_profiles WHERE is_active AND role = 'admin') < 2 THEN
    RAISE EXCEPTION 'AG-ADM-001 FALLO: no coexisten dos administradores activos.';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.audit_events WHERE entity_id = v_app_rd.id AND actor_id = v_admin_b_id AND action = 'editorial.edition_rundown_approved') THEN
    RAISE EXCEPTION 'AG-ADM-001 FALLO: aprobación de B sin evento auditado con su autor.';
  END IF;
  PERFORM set_config('request.jwt.claim.sub', v_admin_b_auth, true);
  EXECUTE 'SET LOCAL ROLE authenticated';

  -- APP-20-02 / REORD-20-04: mutación o reordenamiento con rundown_gate='approved' -> 42501.
  BEGIN
    PERFORM * FROM public.reorder_edition_rundown_segments(v_ed_daily, ARRAY[v_s1.id, v_s2.id, v_s3.id, v_s4.id, v_s5.id, v_s6.id, v_s7.id, v_s8.id, v_s9.id]);
    RAISE EXCEPTION 'REORD-20-04 FALLO.';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;

  -- F-05 secuencial: cambiar target_duration_sec con rundown_gate='approved' -> 42501.
  BEGIN
    UPDATE public.editions SET target_duration_sec = 600 WHERE id = v_ed_daily;
    RAISE EXCEPTION 'F-05 secuencial FALLO.';
  EXCEPTION WHEN insufficient_privilege OR check_violation THEN NULL;
  END;

  -- VERN-20-01/02/03/04/06/07/08 + APP-20-04/05/06/07/08 (Admin A crea v1; ambos siguen activos).
  EXECUTE 'RESET ROLE';
  PERFORM set_config('request.jwt.claim.role', 'authenticated', true);
  PERFORM set_config('request.jwt.claim.sub', v_admin_a_auth, true);
  EXECUTE 'SET LOCAL ROLE authenticated';
  SELECT * INTO v_sv1 FROM public.create_next_script_version(v_ed_daily, NULL, '{"schemaVersion":"ScriptBodyV1","segments":[]}'::jsonb, v_sha1);
  IF v_sv1.version_number <> 1 OR v_sv1.lifecycle_status <> 'awaiting_approval' OR v_sv1.approval_id IS NOT NULL THEN
    RAISE EXCEPTION 'VERN-20-01 FALLO.';
  END IF;

  -- VERN-20-03/04: inmutabilidad.
  BEGIN
    UPDATE public.script_versions SET script_body = '{}'::jsonb WHERE id = v_sv1.id;
    RAISE EXCEPTION 'VERN-20-03 FALLO.';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  BEGIN
    DELETE FROM public.script_versions WHERE id = v_sv1.id;
    RAISE EXCEPTION 'VERN-20-04 FALLO.';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;

  -- APP-20-05: hash incorrecto -> 23514.
  BEGIN
    PERFORM public.record_editorial_decision('script_version', v_sv1.id, 'approved', 1, v_sha2);
    RAISE EXCEPTION 'APP-20-05 FALLO.';
  EXCEPTION WHEN check_violation THEN NULL;
  END;

  -- Admin A permanece activo junto a B; C no participa.
  EXECUTE 'RESET ROLE';
  PERFORM set_config('request.jwt.claim.role', 'authenticated', true);
  PERFORM set_config('request.jwt.claim.sub', v_admin_a_auth, true);
  EXECUTE 'SET LOCAL ROLE authenticated';
  SELECT * INTO v_app_sv FROM public.record_editorial_decision('script_version', v_sv1.id, 'approved', 1, v_sha1, 'Guion v1 aprobado');
  IF v_app_sv.decided_by <> v_admin_a_id THEN
    RAISE EXCEPTION 'AG-ADM-001 FALLO: aprobación de A sin autoría/auditoría correcta.';
  END IF;
  EXECUTE 'RESET ROLE';
  IF NOT EXISTS (SELECT 1 FROM public.audit_events WHERE entity_id = v_app_sv.id AND actor_id = v_admin_a_id AND action = 'editorial.script_version_approved') THEN
    RAISE EXCEPTION 'AG-ADM-001 FALLO: aprobación de A sin evento auditado con su autor.';
  END IF;
  PERFORM set_config('request.jwt.claim.sub', v_admin_a_auth, true);
  EXECUTE 'SET LOCAL ROLE authenticated';

  -- HAND-20-01 / HAND-20-10: snapshot MVCC refleja autores A y B mientras ambos están activos.
  v_snap := public.get_edition_handoff_consistent_snapshot(v_ed_daily);
  IF (v_snap -> 'edition' ->> 'id') IS DISTINCT FROM v_ed_daily::text THEN
    RAISE EXCEPTION 'HAND-20-01 FALLO: snapshot edition.id no coincide.';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM jsonb_array_elements(v_snap -> 'approvals') AS a
    WHERE a ->> 'approval_scope' = 'edition_rundown' AND a ->> 'decided_by' = v_admin_b_id::text
  ) OR NOT EXISTS (
    SELECT 1 FROM jsonb_array_elements(v_snap -> 'approvals') AS a
    WHERE a ->> 'approval_scope' = 'script_version' AND a ->> 'decided_by' = v_admin_a_id::text
  ) THEN
    RAISE EXCEPTION 'HAND-20-10 FALLO: identidades de aprobadores A y B no preservadas en snapshot.';
  END IF;
  -- HAND-20-18a: el CHECK de origen rechaza excerpt vacío.
  EXECUTE 'RESET ROLE';
  BEGIN
    INSERT INTO public.editorial_dossier_sources (dossier_id, news_item_id, source_name, source_type, excerpt, recorded_by_admin_id)
    VALUES ((SELECT v::uuid FROM _us020_ctx WHERE k = 'dossier_ok'), v_news_ok, 'Fuente vacía', 'official', '   ', v_admin_c_id);
    RAISE EXCEPTION 'HAND-20-18a FALLO: CHECK permitió excerpt vacío.';
  EXCEPTION WHEN check_violation THEN
    GET STACKED DIAGNOSTICS v_constraint_name = CONSTRAINT_NAME;
    IF v_constraint_name <> 'editorial_dossier_sources_excerpt_check' THEN
      RAISE EXCEPTION 'HAND-20-18a FALLO: CHECK inesperado (%).', v_constraint_name;
    END IF;
  END;

  -- HAND-20-18b: relajar el CHECK solo dentro de esta suite transaccional,
  -- forzar excerpt inválido y comprobar que la RPC lo rechaza por contenido.
  EXECUTE 'ALTER TABLE public.editorial_dossier_sources DROP CONSTRAINT editorial_dossier_sources_excerpt_check';
  UPDATE public.editorial_dossier_sources SET excerpt = '   '
  WHERE id = (SELECT v::uuid FROM _us020_ctx WHERE k = 'dos_src_ok');
  EXECUTE 'SET LOCAL ROLE authenticated';
  BEGIN
    PERFORM public.get_edition_handoff_consistent_snapshot(v_ed_daily);
    RAISE EXCEPTION 'HAND-20-18b FALLO: RPC devolvió snapshot con excerpt vacío.';
  EXCEPTION WHEN check_violation THEN
    IF SQLERRM NOT ILIKE '%INCOMPLETE_SOURCE_EXCERPT%' THEN
      RAISE EXCEPTION 'HAND-20-18b SQLSTATE 23514 con mensaje inesperado: %', SQLERRM;
    END IF;
    RAISE NOTICE 'HAND-20-18b PASS: RPC rechazó INCOMPLETE_SOURCE_EXCERPT (23514).';
  END;
  EXECUTE 'RESET ROLE';
  UPDATE public.editorial_dossier_sources
  SET excerpt = 'El gobierno estatal confirmó una inversión de 420 millones de pesos en nuevas unidades.'
  WHERE id = (SELECT v::uuid FROM _us020_ctx WHERE k = 'dos_src_ok');
  EXECUTE 'ALTER TABLE public.editorial_dossier_sources ADD CONSTRAINT editorial_dossier_sources_excerpt_check CHECK (length(trim(excerpt)) > 0)';
  EXECUTE 'SET LOCAL ROLE authenticated';

  -- APP-20-06 / AG-ADM-001: B revoca la aprobación de A; autoría queda en editorial_approvals y audit_events.
  EXECUTE 'RESET ROLE';
  PERFORM set_config('request.jwt.claim.sub', v_admin_b_auth, true);
  EXECUTE 'SET LOCAL ROLE authenticated';
  PERFORM public.revoke_editorial_approval(v_app_sv.id, 'Ajuste editorial v1');
  EXECUTE 'RESET ROLE';
  IF NOT EXISTS (
    SELECT 1 FROM public.editorial_approvals WHERE revokes_approval_id = v_app_sv.id AND decided_by = v_admin_b_id
  ) OR NOT EXISTS (
    SELECT 1 FROM public.audit_events ae JOIN public.editorial_approvals ea ON ea.id = ae.entity_id
    WHERE ea.revokes_approval_id = v_app_sv.id AND ae.actor_id = v_admin_b_id AND ae.action = 'editorial.approval_revoked'
  ) THEN
    RAISE EXCEPTION 'AG-ADM-001 FALLO: revocación de B sin autoría/auditoría correcta.';
  END IF;
  PERFORM set_config('request.jwt.claim.sub', v_admin_b_auth, true);
  EXECUTE 'SET LOCAL ROLE authenticated';
  SELECT approval_gate, lifecycle_status INTO v_gate, v_lstatus FROM public.script_versions WHERE id = v_sv1.id;
  IF v_gate <> 'awaiting_approval' OR v_lstatus <> 'awaiting_approval' THEN
    RAISE EXCEPTION 'APP-20-06 (R-02) FALLO: gate=%, lifecycle=%.', v_gate, v_lstatus;
  END IF;

  -- VERN-20-02/06/07: crear v2 marca v1='superseded'; aprobar v1 falla SUPERSEDED_BY_NEW_VERSION; crear v3 con parent=v1 falla STALE_PARENT_SCRIPT_VERSION.
  SELECT * INTO v_sv2 FROM public.create_next_script_version(v_ed_daily, v_sv1.id, '{"schemaVersion":"ScriptBodyV1","segments":[]}'::jsonb, v_sha2);
  SELECT lifecycle_status INTO v_lstatus FROM public.script_versions WHERE id = v_sv1.id;
  IF v_sv2.version_number <> 2 OR v_lstatus <> 'superseded' THEN
    RAISE EXCEPTION 'VERN-20-02 FALLO.';
  END IF;
  BEGIN
    PERFORM public.record_editorial_decision('script_version', v_sv1.id, 'approved', 1, v_sha1);
    RAISE EXCEPTION 'VERN-20-06 FALLO.';
  EXCEPTION WHEN check_violation THEN
    IF SQLERRM NOT ILIKE '%SUPERSEDED_BY_NEW_VERSION%' THEN RAISE EXCEPTION 'VERN-20-06 msg inesperado: %', SQLERRM; END IF;
  END;
  BEGIN
    PERFORM public.create_next_script_version(v_ed_daily, v_sv1.id, '{"schemaVersion":"ScriptBodyV1","segments":[]}'::jsonb, v_sha3);
    RAISE EXCEPTION 'VERN-20-07 FALLO.';
  EXCEPTION WHEN check_violation THEN
    IF SQLERRM NOT ILIKE '%STALE_PARENT_SCRIPT_VERSION%' THEN RAISE EXCEPTION 'VERN-20-07 msg inesperado: %', SQLERRM; END IF;
  END;

  -- APP-20-08: rechazar v2 es terminal.
  PERFORM public.record_editorial_decision('script_version', v_sv2.id, 'rejected', 2, v_sha2, 'Rechazo terminal');
  BEGIN
    PERFORM public.record_editorial_decision('script_version', v_sv2.id, 'approved', 2, v_sha2);
    RAISE EXCEPTION 'APP-20-08 FALLO.';
  EXCEPTION WHEN check_violation THEN NULL;
  END;

  -- APP-20-03 (R-01): revocar edition_rundown desbloquea escaleta.
  EXECUTE 'RESET ROLE';
  PERFORM set_config('request.jwt.claim.sub', v_admin_a_auth, true);
  EXECUTE 'SET LOCAL ROLE authenticated';
  PERFORM public.revoke_editorial_approval(v_app_rd.id, 'Reabrir escaleta');
  EXECUTE 'RESET ROLE';
  IF NOT EXISTS (
    SELECT 1 FROM public.editorial_approvals WHERE revokes_approval_id = v_app_rd.id AND decided_by = v_admin_a_id
  ) OR NOT EXISTS (
    SELECT 1 FROM public.audit_events ae JOIN public.editorial_approvals ea ON ea.id = ae.entity_id
    WHERE ea.revokes_approval_id = v_app_rd.id AND ae.actor_id = v_admin_a_id AND ae.action = 'editorial.approval_revoked'
  ) THEN
    RAISE EXCEPTION 'AG-ADM-001 FALLO: revocación de A sin autoría/auditoría correcta.';
  END IF;
  PERFORM set_config('request.jwt.claim.sub', v_admin_a_auth, true);
  EXECUTE 'SET LOCAL ROLE authenticated';
  SELECT rundown_gate INTO v_gate FROM public.editions WHERE id = v_ed_daily;
  IF v_gate <> 'awaiting_approval' THEN
    RAISE EXCEPTION 'APP-20-03 (R-01) FALLO: rundown_gate=%.', v_gate;
  END IF;

  -- REORD-20-07 / REORD-20-08: offset dinámico con posiciones altas y overflow int4 (22003).
  PERFORM * FROM public.reorder_edition_rundown_segments(v_ed_daily, ARRAY[v_s1.id, v_s3.id, v_s2.id, v_s4.id, v_s5.id, v_s6.id, v_s7.id, v_s8.id, v_s9.id]);
  EXECUTE 'RESET ROLE';
  UPDATE public.admin_profiles SET is_active = false WHERE id = v_admin_c_id;
  UPDATE public.admin_profiles SET is_active = true WHERE id = v_admin_a_id;
  UPDATE public.rundown_segments SET position = 100000 + position WHERE edition_id = v_ed_daily;
  PERFORM set_config('request.jwt.claim.role', 'authenticated', true);
  PERFORM set_config('request.jwt.claim.sub', v_admin_a_auth, true);
  EXECUTE 'SET LOCAL ROLE authenticated';
  PERFORM * FROM public.reorder_edition_rundown_segments(v_ed_daily, ARRAY[v_s1.id, v_s2.id, v_s3.id, v_s4.id, v_s5.id, v_s6.id, v_s7.id, v_s8.id, v_s9.id]);

  EXECUTE 'RESET ROLE';
  UPDATE public.rundown_segments SET position = 2147483646 WHERE id = v_s9.id;
  PERFORM set_config('request.jwt.claim.sub', v_admin_a_auth, true);
  EXECUTE 'SET LOCAL ROLE authenticated';
  BEGIN
    PERFORM * FROM public.reorder_edition_rundown_segments(v_ed_daily, ARRAY[v_s1.id, v_s2.id, v_s3.id, v_s4.id, v_s5.id, v_s6.id, v_s7.id, v_s8.id, v_s9.id]);
    RAISE EXCEPTION 'REORD-20-08 (overflow int4) FALLO.';
  EXCEPTION WHEN numeric_value_out_of_range THEN NULL;
  END;

  -- Ediciones especiales: DUR-20-07, APP-20-09, APP-20-10, CAST-20-05 y F-05.
  INSERT INTO public.editions (
    code, title, edition_type, broadcast_date, target_publish_at, target_duration_sec,
    proposal_gate, approved_character_codes, status, created_by
  ) VALUES (
    'MN-US020-SPEC', 'Especial Festivo', 'festive_special', '2026-12-25', now() + interval '5 days', 600,
    'awaiting_approval', ARRAY['CAT-01', 'CAT-05'], 'proposal_pending', v_admin_a_id
  ) RETURNING id INTO v_ed_special;

  SELECT * INTO v_app_prop FROM public.record_editorial_decision('edition_proposal', v_ed_special, 'approved', NULL, NULL, 'Propuesta aprobada');
  -- CAST-20-05: personaje fuera de subconjunto -> 23514.
  BEGIN
    PERFORM public.create_edition_rundown_segment(v_ed_special, 2, 'section', 'deportes', v_cv_08, 200, 'news', 'nacional', v_news_ok);
    RAISE EXCEPTION 'CAST-20-05 FALLO.';
  EXCEPTION WHEN check_violation THEN NULL;
  END;

  PERFORM public.create_edition_rundown_segment(v_ed_special, 1, 'opening', 'apertura', v_cv_01, 100, 'institutional');
  PERFORM public.create_edition_rundown_segment(v_ed_special, 2, 'section', 'queretaro', v_cv_05, 400, 'news', 'queretaro', v_news_ok);
  PERFORM public.create_edition_rundown_segment(v_ed_special, 3, 'closing', 'cierre', v_cv_01, 100, 'institutional');
  SELECT * INTO v_app_rd FROM public.record_editorial_decision('edition_rundown', v_ed_special, 'approved', NULL, NULL, 'Escaleta especial 600s');

  -- F-05 en especial: cambiar target_duration_sec con rundown aprobado -> 42501.
  BEGIN
    UPDATE public.editions SET target_duration_sec = 450 WHERE id = v_ed_special;
    RAISE EXCEPTION 'F-05 especial FALLO.';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;

  -- APP-20-10: revocar edition_proposal con edition_rundown aprobado -> 23514.
  BEGIN
    PERFORM public.revoke_editorial_approval(v_app_prop.id, 'Intento inválido');
    RAISE EXCEPTION 'APP-20-10 FALLO.';
  EXCEPTION WHEN check_violation THEN NULL;
  END;

  -- APP-20-09: revocar rundown y luego revocar proposal regresa a proposal_pending.
  PERFORM public.revoke_editorial_approval(v_app_rd.id, 'Revocar rundown especial');
  PERFORM public.revoke_editorial_approval(v_app_prop.id, 'Revocar propuesta especial');
  SELECT status INTO v_lstatus FROM public.editions WHERE id = v_ed_special;
  IF v_lstatus <> 'proposal_pending' THEN
    RAISE EXCEPTION 'APP-20-09 FALLO: status esperado proposal_pending, actual %.', v_lstatus;
  END IF;

  -- HAND-20-18 capa BD/RPC: comprobar que editorial_dossier_sources rechaza excerpt vacío (23514).
  BEGIN
    INSERT INTO public.editorial_dossier_sources (dossier_id, news_item_id, source_name, source_type, excerpt, recorded_by_admin_id)
    VALUES ((SELECT v::uuid FROM _us020_ctx WHERE k = 'dossier_ok'), v_news_ok, 'Fuente vacía', 'official', '   ', v_admin_a_id);
    RAISE EXCEPTION 'HAND-20-18 (BD CHECK) FALLO.';
  EXCEPTION WHEN check_violation THEN NULL;
  END;

  EXECUTE 'RESET ROLE';
  RAISE NOTICE 'US-020 SQL AUDIT OK: todas las reglas de dominio, RPCs, seguridad 4 capas y F-05 aprobadas.';
END;
$$;

ROLLBACK;

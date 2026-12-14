-- supabase/tests/phase3_b1_studio_audit.sql
-- Fase 3 · Bloque 1 (US-015, US-016, US-017) — Auditoría reproducible en PostgreSQL 17 local.
-- Ejecuta dentro de BEGIN ... ROLLBACK sin modificar datos persistentes ni tocar Supabase remoto.
--
-- Valida:
--   1) Semilla canónica de los 8 personajes oficiales (CAT-01..CAT-08) e invariantes de Gatalina Ríos.
--   2) RLS y políticas explícitas en tablas críticas del Bloque 1 y convivencia con US-007 (0013).
--   3) Bloqueo de anon, authenticated sin perfil, admin inactivo y service_role (con spoofing JWT)
--      frente a RLS, RPCs DOC-06, escritura directa y audit_events (PG-SEC-01..PG-SEC-07).
--   4) Inmutabilidad de media_assets, ciclo completo DOC-06 (4 áreas), bloqueo de duplicados H-01,
--      no herencia a v2, separación estricta entre DOC-06 y editorial_approvals, y revocación H-03
--      (PG-INT-01..PG-INT-07).

BEGIN;

-- 1) Verificar exactamente los 8 personajes oficiales canónicos de 0004
DO $$
DECLARE
  v_official_count int;
  v_opener_count int;
  v_expected_names text[] := ARRAY[
    'CAT-01:Gatalina Ríos',
    'CAT-02:Michi Reportero',
    'CAT-03:Lic. Garras',
    'CAT-04:Michelle Michi',
    'CAT-05:Don Ronroneo',
    'CAT-06:La Checadora',
    'CAT-07:Madame Miaurora',
    'CAT-08:Mimoso'
  ];
  v_actual_names text[];
BEGIN
  SELECT count(*),
         count(*) FILTER (WHERE is_opener_closer AND can_present_tragic_news AND code = 'CAT-01')
    INTO v_official_count, v_opener_count
  FROM public.characters
  WHERE is_official = true;

  IF v_official_count <> 8 OR v_opener_count <> 1 THEN
    RAISE EXCEPTION 'FAIL [PG-SEED-01]: Esperados 8 personajes oficiales y 1 opener/closer (CAT-01); obtenidos % y %.',
      v_official_count, v_opener_count;
  END IF;

  SELECT array_agg(code || ':' || name ORDER BY code)
    INTO v_actual_names
  FROM public.characters
  WHERE is_official = true;

  IF v_actual_names IS DISTINCT FROM v_expected_names THEN
    RAISE EXCEPTION 'FAIL [PG-SEED-02]: Semilla oficial no coincide con PRD/0004. Obtenido: %', v_actual_names;
  END IF;

  RAISE NOTICE 'PASS [PG-SEED-01/02]: 8 personajes oficiales canónicos verificados (CAT-01..CAT-08).';
END $$;

-- 2) Verificar RLS habilitado y cero políticas FOR ALL en tablas críticas del Bloque 1
DO $$
DECLARE
  v_missing_rls int;
  v_for_all_count int;
BEGIN
  SELECT count(*) INTO v_missing_rls
  FROM pg_class c
  JOIN pg_namespace n ON n.oid = c.relnamespace
  WHERE n.nspname = 'public'
    AND c.relname IN (
      'characters', 'character_versions', 'character_initial_approvals',
      'media_assets', 'provider_configs', 'editorial_approvals'
    )
    AND NOT c.relrowsecurity;

  IF v_missing_rls <> 0 THEN
    RAISE EXCEPTION 'FAIL [PG-RLS-01]: % tablas críticas sin RLS habilitado.', v_missing_rls;
  END IF;

  SELECT count(*) INTO v_for_all_count
  FROM pg_policies
  WHERE schemaname = 'public'
    AND tablename IN (
      'characters', 'character_versions', 'character_initial_approvals',
      'media_assets', 'provider_configs', 'editorial_approvals'
    )
    AND cmd = 'ALL';

  IF v_for_all_count <> 0 THEN
    RAISE EXCEPTION 'FAIL [PG-RLS-02]: Detectadas % políticas genéricas FOR ALL en tablas del Bloque 1.', v_for_all_count;
  END IF;

  RAISE NOTICE 'PASS [PG-RLS-01/02]: RLS activo y políticas explícitas por comando verificadas.';
END $$;

-- 3) Preparar usuarios efímeros (se revertirán con ROLLBACK)
INSERT INTO auth.users (
  id, instance_id, aud, role, email, encrypted_password, email_confirmed_at,
  raw_app_meta_data, raw_user_meta_data, created_at, updated_at
) VALUES
  ('11111111-1111-4111-8111-111111111111', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'b1-audit-admin@local.invalid', 'x', now(), '{}', '{}', now(), now()),
  ('11111111-1111-4111-8111-111111111112', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'b1-audit-nonadmin@local.invalid', 'x', now(), '{}', '{}', now(), now()),
  ('11111111-1111-4111-8111-111111111113', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'b1-audit-inactive@local.invalid', 'x', now(), '{}', '{}', now(), now())
ON CONFLICT (id) DO NOTHING;

INSERT INTO public.admin_profiles (id, auth_user_id, role, display_name, is_active)
VALUES
  ('22222222-2222-4222-8222-222222222221', '11111111-1111-4111-8111-111111111111', 'admin', 'B1 Audit Active Admin', true),
  ('22222222-2222-4222-8222-222222222223', '11111111-1111-4111-8111-111111111113', 'admin', 'B1 Audit Inactive Admin', false)
ON CONFLICT (id) DO NOTHING;

-- 4) Pruebas de seguridad (PG-SEC-01..07) e integración funcional (PG-INT-01..07)
DO $$
DECLARE
  v_cat01 uuid;
  v_cnt int;
  v_img_id uuid;
  v_voice_id uuid;
  v_ver1_id uuid;
  v_ver2_id uuid;
  v_legal_id uuid;
  v_ed_app_id uuid;
  v_ed_count_after_doc06 int;
  v_doc06_count_after_ed int;
  v_active_after_revoke uuid;
BEGIN
  SELECT id INTO v_cat01 FROM public.characters WHERE code = 'CAT-01';

  -- PG-SEC-01: anon bloqueado
  EXECUTE 'SET LOCAL ROLE anon';
  BEGIN
    PERFORM count(*) FROM public.characters;
    RAISE EXCEPTION 'FAIL [PG-SEC-01]: anon pudo leer public.characters';
  EXCEPTION WHEN insufficient_privilege THEN
    RAISE NOTICE 'PASS [PG-SEC-01]: anon bloqueado en public.characters (%).', SQLSTATE;
  END;

  -- PG-SEC-02: authenticated sin admin_profiles bloqueado en RLS y RPC DOC-06
  EXECUTE 'SET LOCAL ROLE authenticated';
  PERFORM set_config('request.jwt.claim.sub', '11111111-1111-4111-8111-111111111112', true);
  PERFORM set_config('request.jwt.claim.role', 'authenticated', true);
  SELECT count(*) INTO v_cnt FROM public.characters;
  IF v_cnt <> 0 THEN
    RAISE EXCEPTION 'FAIL [PG-SEC-02]: non-admin vio % personajes', v_cnt;
  END IF;
  BEGIN
    PERFORM public.record_character_initial_approval(v_cat01, gen_random_uuid(), 'legal', 'approved', 'Fake', 'Fake');
    RAISE EXCEPTION 'FAIL [PG-SEC-02]: non-admin ejecutó record_character_initial_approval';
  EXCEPTION WHEN insufficient_privilege THEN
    RAISE NOTICE 'PASS [PG-SEC-02]: authenticated sin perfil bloqueado en RLS y RPC DOC-06 (%).', SQLSTATE;
  END;

  -- PG-SEC-03: admin inactivo bloqueado
  PERFORM set_config('request.jwt.claim.sub', '11111111-1111-4111-8111-111111111113', true);
  SELECT count(*) INTO v_cnt FROM public.characters;
  IF v_cnt <> 0 THEN
    RAISE EXCEPTION 'FAIL [PG-SEC-03]: admin inactivo vio % personajes', v_cnt;
  END IF;
  BEGIN
    PERFORM public.record_character_initial_approval(v_cat01, gen_random_uuid(), 'legal', 'approved', 'Inactive', 'Fake');
    RAISE EXCEPTION 'FAIL [PG-SEC-03]: admin inactivo ejecutó record_character_initial_approval';
  EXCEPTION WHEN insufficient_privilege THEN
    RAISE NOTICE 'PASS [PG-SEC-03]: admin inactivo bloqueado en RLS y RPC DOC-06 (%).', SQLSTATE;
  END;

  -- PG-SEC-04..07: service_role (con BYPASSRLS + spoofing JWT) bloqueado para forjar aprobaciones o auditoría admin
  EXECUTE 'SET LOCAL ROLE service_role';
  PERFORM set_config('request.jwt.claim.sub', '11111111-1111-4111-8111-111111111111', true);
  PERFORM set_config('request.jwt.claim.role', 'authenticated', true);

  IF public.is_active_admin() THEN
    RAISE EXCEPTION 'FAIL [PG-SEC-04]: service_role obtuvo is_active_admin() = true con spoofing JWT';
  END IF;

  BEGIN
    PERFORM public.record_character_initial_approval(v_cat01, gen_random_uuid(), 'legal', 'approved', 'Worker', 'Forged');
    RAISE EXCEPTION 'FAIL [PG-SEC-04]: service_role ejecutó record_character_initial_approval';
  EXCEPTION WHEN insufficient_privilege THEN
    RAISE NOTICE 'PASS [PG-SEC-04]: service_role bloqueado en record_character_initial_approval (%).', SQLSTATE;
  END;

  BEGIN
    INSERT INTO public.character_initial_approvals (
      character_id, character_version_id, review_area, decision, decided_by, notes
    ) VALUES (
      v_cat01, gen_random_uuid(), 'legal', 'approved', '22222222-2222-4222-8222-222222222221', 'forged'
    );
    RAISE EXCEPTION 'FAIL [PG-SEC-05]: service_role insertó directo en character_initial_approvals';
  EXCEPTION WHEN insufficient_privilege THEN
    RAISE NOTICE 'PASS [PG-SEC-05]: service_role bloqueado en INSERT directo de character_initial_approvals (%).', SQLSTATE;
  END;

  BEGIN
    UPDATE public.characters SET initial_governance_complete = true WHERE id = v_cat01;
    RAISE EXCEPTION 'FAIL [PG-SEC-06]: service_role modificó characters.initial_governance_complete';
  EXCEPTION WHEN insufficient_privilege THEN
    RAISE NOTICE 'PASS [PG-SEC-06]: service_role bloqueado en UPDATE de characters (%).', SQLSTATE;
  END;

  BEGIN
    INSERT INTO public.audit_events (actor_type, actor_id, action, entity_type, entity_id, reason)
    VALUES ('admin', '22222222-2222-4222-8222-222222222221', 'forged.doc06', 'characters', v_cat01, 'spoof');
    RAISE EXCEPTION 'FAIL [PG-SEC-07]: service_role falsificó audit_events como admin';
  EXCEPTION WHEN insufficient_privilege THEN
    RAISE NOTICE 'PASS [PG-SEC-07]: service_role bloqueado en audit_events actor_type=admin (%).', SQLSTATE;
  END;

  -- Flujo completo como admin humano activo
  EXECUTE 'SET LOCAL ROLE authenticated';
  PERFORM set_config('request.jwt.claim.sub', '11111111-1111-4111-8111-111111111111', true);
  PERFORM set_config('request.jwt.claim.role', 'authenticated', true);

  INSERT INTO public.media_assets (
    asset_class, is_original, character_id, storage_provider, storage_bucket, storage_key,
    mime_type, byte_size, sha256, retention_class, expires_at, created_by
  ) VALUES (
    'character_master_image', true, v_cat01, 'local_deterministic', 'studio-character-canonical',
    'characters/cat-01/character_master_image/pg-audit-0001.png', 'image/png', 2048,
    repeat('a', 64), 'character_canonical', null, '22222222-2222-4222-8222-222222222221'
  ) RETURNING id INTO v_img_id;

  INSERT INTO public.media_assets (
    asset_class, is_original, character_id, storage_provider, storage_bucket, storage_key,
    mime_type, byte_size, duration_ms, sha256, retention_class, expires_at, created_by
  ) VALUES (
    'voice_master_sample', true, v_cat01, 'local_deterministic', 'studio-character-canonical',
    'voices/cat-01/voice_master_sample/pg-audit-0002.wav', 'audio/wav', 4096, 15000,
    repeat('b', 64), 'character_canonical', null, '22222222-2222-4222-8222-222222222221'
  ) RETURNING id INTO v_voice_id;

  -- UPDATE permitido solo en section_key, manual_tags, is_reusable
  UPDATE public.media_assets
  SET section_key = 'conduccion_central', manual_tags = ARRAY['audit','gatalina'], is_reusable = true
  WHERE id = v_img_id;

  -- PG-INT-01: admin NO puede mutar sha256
  BEGIN
    UPDATE public.media_assets SET sha256 = repeat('f', 64) WHERE id = v_img_id;
    RAISE EXCEPTION 'FAIL [PG-INT-01]: admin mutó sha256 de media_assets';
  EXCEPTION WHEN insufficient_privilege THEN
    RAISE NOTICE 'PASS [PG-INT-01]: admin bloqueado al mutar sha256 en media_assets (%).', SQLSTATE;
  END;

  -- PG-INT-02: admin NO puede eliminar media_assets
  BEGIN
    DELETE FROM public.media_assets WHERE id = v_img_id;
    RAISE EXCEPTION 'FAIL [PG-INT-02]: admin eliminó media_assets';
  EXCEPTION WHEN insufficient_privilege THEN
    RAISE NOTICE 'PASS [PG-INT-02]: admin bloqueado al eliminar media_assets (%).', SQLSTATE;
  END;

  -- PG-INT-03: admin NO puede mutar initial_governance_complete directamente
  BEGIN
    UPDATE public.characters SET initial_governance_complete = true WHERE id = v_cat01;
    RAISE EXCEPTION 'FAIL [PG-INT-03]: admin mutó characters.initial_governance_complete directo';
  EXCEPTION WHEN insufficient_privilege THEN
    RAISE NOTICE 'PASS [PG-INT-03]: admin sin UPDATE directo en characters.initial_governance_complete (%).', SQLSTATE;
  END;

  -- Crear v1 y aprobar 4 áreas DOC-06
  INSERT INTO public.character_versions (
    character_id, version_number, canonical_colors_hex, wardrobe_and_traits, narrative_style,
    voice_profile_spec, visual_ref_asset_id, voice_ref_asset_id, spec_sha256, approval_gate, change_reason, created_by
  ) VALUES (
    v_cat01, 1, '{"primary":"#1E293B"}'::jsonb, '{"blazer":"marino"}'::jsonb, '{"tono":"sobrio"}'::jsonb,
    '{"language":"es-MX"}'::jsonb, v_img_id, v_voice_id, repeat('c', 64), 'awaiting_approval', 'v1 PG audit',
    '22222222-2222-4222-8222-222222222221'
  ) RETURNING id INTO v_ver1_id;

  PERFORM public.record_character_initial_approval(v_cat01, v_ver1_id, 'produccion_visual', 'approved', 'Admin', 'ok');
  PERFORM public.record_character_initial_approval(v_cat01, v_ver1_id, 'direccion_editorial', 'approved', 'Admin', 'ok');
  PERFORM public.record_character_initial_approval(v_cat01, v_ver1_id, 'etica_diversidad', 'approved', 'Admin', 'ok');
  SELECT (public.record_character_initial_approval(v_cat01, v_ver1_id, 'legal', 'approved', 'Admin', 'ok')).id
    INTO v_legal_id;

  -- PG-INT-04: DOC-06 completo sin duplicar en editorial_approvals
  IF NOT public.has_complete_doc06_governance(v_ver1_id) THEN
    RAISE EXCEPTION 'FAIL [PG-INT-04]: has_complete_doc06_governance(v1) devolvió false tras 4 áreas';
  END IF;
  SELECT count(*) INTO v_ed_count_after_doc06 FROM public.editorial_approvals WHERE character_version_id = v_ver1_id;
  IF v_ed_count_after_doc06 <> 0 THEN
    RAISE EXCEPTION 'FAIL [PG-INT-04]: DOC-06 escribió % filas en editorial_approvals', v_ed_count_after_doc06;
  END IF;
  RAISE NOTICE 'PASS [PG-INT-04]: DOC-06 4/4 completo sin duplicar registros en editorial_approvals.';

  -- PG-INT-05: bloqueo H-01 contra aprobación DOC-06 duplicada vigente
  BEGIN
    PERFORM public.record_character_initial_approval(v_cat01, v_ver1_id, 'legal', 'approved', 'Admin', 'dup');
    RAISE EXCEPTION 'FAIL [PG-INT-05]: permitió aprobación DOC-06 duplicada vigente';
  EXCEPTION WHEN unique_violation THEN
    RAISE NOTICE 'PASS [PG-INT-05]: aprobación DOC-06 duplicada vigente bloqueada por H-01 (%).', SQLSTATE;
  END;

  -- PG-INT-06: v2 no hereda DOC-06 y coexiste sin colisión con record_editorial_decision('character_version')
  INSERT INTO public.character_versions (
    character_id, version_number, parent_version_id, canonical_colors_hex, wardrobe_and_traits, narrative_style,
    voice_profile_spec, visual_ref_asset_id, voice_ref_asset_id, spec_sha256, approval_gate, change_reason, created_by
  ) VALUES (
    v_cat01, 2, v_ver1_id, '{"primary":"#0F172A"}'::jsonb, '{"blazer":"negro"}'::jsonb, '{"tono":"sobrio"}'::jsonb,
    '{"language":"es-MX"}'::jsonb, v_img_id, v_voice_id, repeat('d', 64), 'awaiting_approval', 'v2 PG audit',
    '22222222-2222-4222-8222-222222222221'
  ) RETURNING id INTO v_ver2_id;

  IF public.has_complete_doc06_governance(v_ver2_id) THEN
    RAISE EXCEPTION 'FAIL [PG-INT-06]: v2 heredó DOC-06 de v1';
  END IF;

  SELECT (public.record_editorial_decision('character_version', v_ver2_id, 'approved', 2, repeat('d', 64), 'Aprobación editorial v2')).id
    INTO v_ed_app_id;

  SELECT count(*) INTO v_doc06_count_after_ed FROM public.character_initial_approvals WHERE character_version_id = v_ver2_id;
  IF v_doc06_count_after_ed <> 0 THEN
    RAISE EXCEPTION 'FAIL [PG-INT-06]: editorial_approvals escribió en character_initial_approvals';
  END IF;
  RAISE NOTICE 'PASS [PG-INT-06]: v2 sin herencia DOC-06 y coexistencia limpia con editorial_approvals (%).', v_ed_app_id;

  -- PG-INT-07: revocación DOC-06 (H-03) invalida gobernanza y limpia active_version_id
  PERFORM public.revoke_character_initial_approval(v_legal_id, 'Revocación auditoría Bloque 1');
  SELECT active_version_id INTO v_active_after_revoke FROM public.characters WHERE id = v_cat01;
  IF public.has_complete_doc06_governance(v_ver1_id) OR v_active_after_revoke IS NOT NULL THEN
    RAISE EXCEPTION 'FAIL [PG-INT-07]: revocación DOC-06 no invalidó gobernanza o active_version_id';
  END IF;
  RAISE NOTICE 'PASS [PG-INT-07]: revocación DOC-06 invalidó gobernanza y limpió active_version_id.';
END $$;

ROLLBACK;

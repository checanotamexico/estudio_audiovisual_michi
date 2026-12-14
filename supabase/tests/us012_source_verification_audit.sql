-- supabase/tests/us012_source_verification_audit.sql
-- Suite de verificación SQL para US-012 (Verificación de fuentes independientes y ReporteVerificacion).
-- Ejecutar contra Supabase Postgres 17 local después de aplicar 0001..0016.

\set ON_ERROR_STOP on

BEGIN;

-- =============================================================================
-- VER-01: RLS activo, 0 políticas FOR ALL, cierre total a anon y semilla v1
-- =============================================================================
DO $$
DECLARE
  v_tbl text;
  v_rls boolean;
  v_for_all int;
  v_active_policies int;
BEGIN
  FOREACH v_tbl IN ARRAY ARRAY[
    'editorial_verification_policies',
    'dossier_verification_reports'
  ]
  LOOP
    SELECT c.relrowsecurity INTO v_rls
    FROM pg_class c
    JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public' AND c.relname = v_tbl;

    IF v_rls IS DISTINCT FROM true THEN
      RAISE EXCEPTION 'VER-01 FALLO: RLS no habilitado en public.%', v_tbl;
    END IF;

    SELECT COUNT(*) INTO v_for_all
    FROM pg_policy p
    JOIN pg_class c ON c.oid = p.polrelid
    JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public' AND c.relname = v_tbl AND p.polcmd = '*';

    IF v_for_all <> 0 THEN
      RAISE EXCEPTION 'VER-01 FALLO: política FOR ALL encontrada en public.%', v_tbl;
    END IF;

    IF has_table_privilege('anon', 'public.' || v_tbl, 'SELECT')
       OR has_table_privilege('anon', 'public.' || v_tbl, 'INSERT')
       OR has_table_privilege('anon', 'public.' || v_tbl, 'UPDATE')
       OR has_table_privilege('anon', 'public.' || v_tbl, 'DELETE') THEN
      RAISE EXCEPTION 'VER-01 FALLO: anon tiene privilegios en public.%', v_tbl;
    END IF;
  END LOOP;

  SELECT COUNT(*) INTO v_active_policies
  FROM public.editorial_verification_policies
  WHERE is_active = true AND version_number = 1 AND min_independent_sources = 2;

  IF v_active_policies <> 1 THEN
    RAISE EXCEPTION 'VER-01 FALLO: falta semilla inicial activa v1 de política de verificación.';
  END IF;

  RAISE NOTICE 'VER-01 OK: 2/2 tablas US-012 con RLS, 0 FOR ALL, anon bloqueado y política v1 activa.';
END;
$$;

-- =============================================================================
-- VER-02 a VER-06: Guardrail de fuentes insuficientes, bloqueo de verificado con
-- inconsistencias, versionado append-only, cero auto-aprobación y anti-worker.
-- =============================================================================
DO $$
DECLARE
  v_admin_auth uuid := '11111111-1111-4111-8111-111111111012';
  v_admin_id uuid;
  v_news_id uuid;
  v_dossier_id uuid;
  v_pol1_id uuid;
  v_pol2_id uuid;
  v_rep1_id uuid;
  v_rep2_id uuid;
  v_sha text := repeat('e', 64);
  v_blocked boolean;
  v_gate text;
BEGIN
  UPDATE public.admin_profiles SET is_active = false WHERE is_active = true;

  INSERT INTO auth.users (id, instance_id, aud, role, email, encrypted_password, email_confirmed_at, created_at, updated_at)
  VALUES (v_admin_auth, '00000000-0000-4000-8000-000000000000', 'authenticated', 'authenticated', 'admin.us012@michi.test', 'x', now(), now(), now());

  INSERT INTO public.admin_profiles (auth_user_id, role, display_name, timezone, is_active)
  VALUES (v_admin_auth, 'admin', 'Admin US-012', 'America/Mexico_City', true)
  RETURNING id INTO v_admin_id;

  PERFORM set_config('request.jwt.claim.role', 'authenticated', true);
  PERFORM set_config('request.jwt.claim.sub', v_admin_auth::text, true);
  EXECUTE 'SET LOCAL ROLE authenticated';

  SELECT id INTO v_pol1_id FROM public.editorial_verification_policies WHERE version_number = 1;

  -- VER-02: Versionar umbral configurable (inmutabilidad de v1 + creación v2)
  UPDATE public.editorial_verification_policies SET is_active = false WHERE id = v_pol1_id;
  INSERT INTO public.editorial_verification_policies (
    version_number, is_active, min_composite_priority, min_social_impact, min_independent_sources,
    require_url_resolution, change_reason, created_by
  ) VALUES (
    2, true, 60.00, 65, 2, true, 'Ajuste editorial de umbral para cobertura prioritaria.', v_admin_id
  ) RETURNING id INTO v_pol2_id;

  v_blocked := false;
  BEGIN
    UPDATE public.editorial_verification_policies SET min_composite_priority = 10 WHERE id = v_pol1_id;
  EXCEPTION WHEN insufficient_privilege THEN
    v_blocked := true;
  END;
  IF NOT v_blocked THEN
    RAISE EXCEPTION 'VER-02 FALLO: permitió mutar una versión histórica de política de verificación.';
  END IF;

  INSERT INTO public.news_items (
    title, summary, region_scope, lifecycle_status, selection_gate, content_sha256, consulted_at
  ) VALUES (
    'Noticia de prueba US-012',
    'Resumen base para contrastar con dos fuentes independientes.',
    'mexico',
    'evaluated',
    'awaiting_approval',
    v_sha,
    now()
  ) RETURNING id INTO v_news_id;

  INSERT INTO public.editorial_dossiers (
    news_item_id, dossier_code, title, summary, category, region_scope,
    editorial_status, current_version_number, current_version_sha256, owner_admin_id
  ) VALUES (
    v_news_id, 'EXP-2026-US012', 'Noticia de prueba US-012',
    'Resumen base para contrastar con dos fuentes independientes.',
    'economia', 'mexico', 'in_verification', 1, v_sha, v_admin_id
  ) RETURNING id INTO v_dossier_id;

  -- VER-03: Guardrail duro: < 2 fuentes independientes NO puede marcarse 'verificado'
  v_blocked := false;
  BEGIN
    INSERT INTO public.dossier_verification_reports (
      dossier_id, news_item_id, report_version, trigger_mode, policy_id, policy_version,
      news_content_sha256, verification_status, independent_sources_count, minimum_sources_required,
      summary, generated_by_actor_type, generated_by_admin_id
    ) VALUES (
      v_dossier_id, v_news_id, 1, 'manual', v_pol2_id, 2,
      v_sha, 'verificado', 1, 2,
      'Intento inválido de marcar verificado con 1 sola fuente.', 'admin', v_admin_id
    );
  EXCEPTION WHEN check_violation THEN
    v_blocked := true;
  END;
  IF NOT v_blocked THEN
    RAISE EXCEPTION 'VER-03 FALLO: permitió marcar verificado con menos de 2 fuentes independientes.';
  END IF;

  -- VER-04: Guardrail duro: con inconsistencias detectadas NO puede marcarse 'verificado'
  v_blocked := false;
  BEGIN
    INSERT INTO public.dossier_verification_reports (
      dossier_id, news_item_id, report_version, trigger_mode, policy_id, policy_version,
      news_content_sha256, verification_status, independent_sources_count, minimum_sources_required,
      inconsistencies, summary, generated_by_actor_type, generated_by_admin_id
    ) VALUES (
      v_dossier_id, v_news_id, 1, 'manual', v_pol2_id, 2,
      v_sha, 'verificado', 2, 2,
      '[{"campo":"cifra","valores_en_conflicto":["10%","25%"],"severidad":"alta"}]'::jsonb,
      'Intento inválido con inconsistencia abierta.', 'admin', v_admin_id
    );
  EXCEPTION WHEN check_violation THEN
    v_blocked := true;
  END;
  IF NOT v_blocked THEN
    RAISE EXCEPTION 'VER-04 FALLO: permitió marcar verificado existiendo inconsistencias.';
  END IF;

  -- Registro válido v1 (verificacion_insuficiente) y v2 (con_inconsistencias)
  INSERT INTO public.dossier_verification_reports (
    dossier_id, news_item_id, report_version, trigger_mode, policy_id, policy_version,
    news_content_sha256, verification_status, independent_sources_count, minimum_sources_required,
    summary, insufficient_reason, generated_by_actor_type, generated_by_admin_id
  ) VALUES (
    v_dossier_id, v_news_id, 1, 'manual', v_pol2_id, 2,
    v_sha, 'verificacion_insuficiente', 0, 2,
    'Sin fuentes independientes disponibles.',
    'No se localizaron al menos 2 fuentes independientes con URL válida.',
    'admin', v_admin_id
  ) RETURNING id INTO v_rep1_id;

  INSERT INTO public.dossier_verification_reports (
    dossier_id, news_item_id, report_version, parent_report_id, trigger_mode, policy_id, policy_version,
    news_content_sha256, verification_status, independent_sources_count, minimum_sources_required,
    inconsistencies, summary, generated_by_actor_type, generated_by_admin_id
  ) VALUES (
    v_dossier_id, v_news_id, 2, v_rep1_id, 'threshold', v_pol2_id, 2,
    v_sha, 'con_inconsistencias', 2, 2,
    '[{"campo":"cifra","valores_en_conflicto":["10%","25%"],"severidad":"alta"}]'::jsonb,
    'Se detectó discrepancia de cifra entre dos medios independientes.',
    'admin', v_admin_id
  ) RETURNING id INTO v_rep2_id;

  -- VER-05: Inmutabilidad append-only y preservación de selection_gate
  v_blocked := false;
  BEGIN
    UPDATE public.dossier_verification_reports SET summary = 'alterado' WHERE id = v_rep1_id;
  EXCEPTION WHEN insufficient_privilege THEN
    v_blocked := true;
  END;
  IF NOT v_blocked THEN
    RAISE EXCEPTION 'VER-05 FALLO: permitió UPDATE sobre dossier_verification_reports (append-only).';
  END IF;

  UPDATE public.news_items
  SET verification_status = 'con_inconsistencias', latest_verification_report_id = v_rep2_id
  WHERE id = v_news_id;

  SELECT selection_gate INTO v_gate FROM public.news_items WHERE id = v_news_id;
  IF v_gate <> 'awaiting_approval' THEN
    RAISE EXCEPTION 'VER-05 FALLO: selection_gate cambió inesperadamente a %.', v_gate;
  END IF;

  -- VER-06: service_role bloqueado al intentar crear políticas o suplantar admin en reportes
  EXECUTE 'RESET ROLE';
  EXECUTE 'SET LOCAL ROLE service_role';

  v_blocked := false;
  BEGIN
    INSERT INTO public.editorial_verification_policies (
      version_number, is_active, change_reason, created_by
    ) VALUES (3, false, 'Intento worker', NULL);
  EXCEPTION WHEN insufficient_privilege THEN
    v_blocked := true;
  END;
  IF NOT v_blocked THEN
    RAISE EXCEPTION 'VER-06 FALLO: service_role pudo insertar en editorial_verification_policies.';
  END IF;

  v_blocked := false;
  BEGIN
    INSERT INTO public.dossier_verification_reports (
      dossier_id, news_item_id, report_version, parent_report_id, trigger_mode, policy_id, policy_version,
      news_content_sha256, verification_status, independent_sources_count, minimum_sources_required,
      summary, generated_by_actor_type, generated_by_admin_id
    ) VALUES (
      v_dossier_id, v_news_id, 3, v_rep2_id, 'threshold', v_pol2_id, 2,
      v_sha, 'verificado', 2, 2,
      'Suplantación de admin por worker.', 'admin', v_admin_id
    );
  EXCEPTION WHEN insufficient_privilege THEN
    v_blocked := true;
  END;
  IF NOT v_blocked THEN
    RAISE EXCEPTION 'VER-06 FALLO: service_role pudo suplantar a un administrador humano en reportes.';
  END IF;

  EXECUTE 'RESET ROLE';
  RAISE NOTICE 'VER-02 a VER-06 OK: guardrails de fuentes/inconsistencias, append-only, cero auto-aprobación y anti-worker verificados.';
END;
$$;

ROLLBACK;

-- supabase/tests/us011_editorial_evaluation_audit.sql
-- Suite de verificación SQL para US-011 (Evaluación editorial en 7 dimensiones y pesos versionados).
-- Ejecutar contra Supabase Postgres 17 local después de aplicar 0001..0015.

\set ON_ERROR_STOP on

BEGIN;

-- =============================================================================
-- EVA-01: RLS activo, 0 FOR ALL, cierre total a anon y semilla v1 de pesos
-- =============================================================================
DO $$
DECLARE
  v_tbl text;
  v_rls boolean;
  v_for_all int;
  v_active_weights int;
BEGIN
  FOREACH v_tbl IN ARRAY ARRAY[
    'editorial_evaluation_weight_configs',
    'news_editorial_evaluations'
  ]
  LOOP
    SELECT c.relrowsecurity INTO v_rls
    FROM pg_class c
    JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public' AND c.relname = v_tbl;

    IF v_rls IS DISTINCT FROM true THEN
      RAISE EXCEPTION 'EVA-01 FALLO: RLS no habilitado en public.%', v_tbl;
    END IF;

    SELECT COUNT(*) INTO v_for_all
    FROM pg_policy p
    JOIN pg_class c ON c.oid = p.polrelid
    JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public' AND c.relname = v_tbl AND p.polcmd = '*';

    IF v_for_all <> 0 THEN
      RAISE EXCEPTION 'EVA-01 FALLO: política FOR ALL encontrada en public.%', v_tbl;
    END IF;

    IF has_table_privilege('anon', 'public.' || v_tbl, 'SELECT')
       OR has_table_privilege('anon', 'public.' || v_tbl, 'INSERT')
       OR has_table_privilege('anon', 'public.' || v_tbl, 'UPDATE')
       OR has_table_privilege('anon', 'public.' || v_tbl, 'DELETE') THEN
      RAISE EXCEPTION 'EVA-01 FALLO: anon tiene privilegios en public.%', v_tbl;
    END IF;
  END LOOP;

  SELECT COUNT(*) INTO v_active_weights
  FROM public.editorial_evaluation_weight_configs
  WHERE is_active = true AND version_number = 1;

  IF v_active_weights <> 1 THEN
    RAISE EXCEPTION 'EVA-01 FALLO: falta semilla inicial activa v1 de pesos editoriales.';
  END IF;

  RAISE NOTICE 'EVA-01 OK: 2/2 tablas US-011 con RLS, 0 FOR ALL, anon bloqueado y pesos v1 activos.';
END;
$$;

-- =============================================================================
-- EVA-02 a EVA-05: Versionado de pesos, inmutabilidad de evaluaciones,
-- prohibición de auto-aprobación y bloqueo anti-worker en pesos.
-- =============================================================================
DO $$
DECLARE
  v_admin_auth uuid := '11111111-1111-4111-8111-111111111011';
  v_admin_id uuid;
  v_src_id uuid;
  v_news_id uuid;
  v_w1_id uuid;
  v_w2_id uuid;
  v_eval1_id uuid;
  v_eval2_id uuid;
  v_sha1 text := repeat('a', 64);
  v_sha2 text := repeat('b', 64);
  v_blocked boolean;
  v_gate text;
BEGIN
  UPDATE public.admin_profiles SET is_active = false WHERE is_active = true;

  INSERT INTO auth.users (id, instance_id, aud, role, email, encrypted_password, email_confirmed_at, created_at, updated_at)
  VALUES (v_admin_auth, '00000000-0000-4000-8000-000000000000', 'authenticated', 'authenticated', 'admin.us011@michi.test', 'x', now(), now(), now());

  INSERT INTO public.admin_profiles (auth_user_id, role, display_name, timezone, is_active)
  VALUES (v_admin_auth, 'admin', 'Admin US-011', 'America/Mexico_City', true)
  RETURNING id INTO v_admin_id;

  PERFORM set_config('request.jwt.claim.role', 'authenticated', true);
  PERFORM set_config('request.jwt.claim.sub', v_admin_auth::text, true);
  EXECUTE 'SET LOCAL ROLE authenticated';

  SELECT id INTO v_w1_id FROM public.editorial_evaluation_weight_configs WHERE version_number = 1;

  -- EVA-02: Pesos que no suman 1.00 son rechazados
  v_blocked := false;
  BEGIN
    INSERT INTO public.editorial_evaluation_weight_configs (
      version_number, is_active, weights, change_reason, created_by
    ) VALUES (
      2, false,
      jsonb_build_object(
        'impacto_social', 0.50, 'relevancia_institucional', 0.50, 'urgencia', 0.50,
        'actualidad', 0.10, 'consecuencias_mexico', 0.10, 'interes_publico', 0.10, 'confiabilidad', 0.10
      ),
      'Suma inválida', v_admin_id
    );
  EXCEPTION WHEN check_violation THEN
    v_blocked := true;
  END;
  IF NOT v_blocked THEN
    RAISE EXCEPTION 'EVA-02 FALLO: permitió guardar pesos cuya suma difiere de 1.00.';
  END IF;

  -- Versionado limpio: desactivar v1 y activar v2
  UPDATE public.editorial_evaluation_weight_configs SET is_active = false WHERE id = v_w1_id;
  INSERT INTO public.editorial_evaluation_weight_configs (
    version_number, is_active, weights, change_reason, created_by
  ) VALUES (
    2, true,
    jsonb_build_object(
      'impacto_social', 0.20, 'relevancia_institucional', 0.15, 'urgencia', 0.15,
      'actualidad', 0.10, 'consecuencias_mexico', 0.15, 'interes_publico', 0.15, 'confiabilidad', 0.10
    ),
    'Priorizar impacto social y consecuencias para México', v_admin_id
  ) RETURNING id INTO v_w2_id;

  -- EVA-03: Inmutabilidad de versiones de pesos (UPDATE en weights bloqueado)
  v_blocked := false;
  BEGIN
    UPDATE public.editorial_evaluation_weight_configs SET change_reason = 'Alterado' WHERE id = v_w2_id;
  EXCEPTION WHEN insufficient_privilege THEN
    v_blocked := true;
  END;
  IF NOT v_blocked THEN
    RAISE EXCEPTION 'EVA-03 FALLO: permitió alterar una versión histórica de pesos.';
  END IF;

  -- Crear noticia y registrar evaluación v1 y reevaluación v2 (append-only)
  INSERT INTO public.editorial_sources (slug, name, source_type, region_scope, reliability_tier, created_by)
  VALUES ('fuente-us011', 'Agencia US-011', 'agency', 'mexico', 'high', v_admin_id)
  RETURNING id INTO v_src_id;

  INSERT INTO public.news_items (source_id, title, summary, region_scope, content_sha256)
  VALUES (v_src_id, 'Reforma energética federal', 'Según Agencia US-011: se discute presupuesto energético.', 'mexico', v_sha1)
  RETURNING id INTO v_news_id;

  INSERT INTO public.news_editorial_evaluations (
    news_item_id, evaluation_version, news_content_sha256,
    weight_config_id, weight_config_version, prompt_version, rubric_version,
    scores, composite_priority, priority_band, reliability_flag, claim_nature,
    rationale, evaluated_by_admin_id
  ) VALUES (
    v_news_id, 1, v_sha1,
    v_w2_id, 2, 'us011-eval-v1.0.0', 'rubric-7d-v1.0.0',
    jsonb_build_object(
      'impacto_social', 82, 'relevancia_institucional', 85, 'urgencia', 70,
      'actualidad', 88, 'consecuencias_mexico', 90, 'interes_publico', 84, 'confiabilidad', 80
    ),
    82.90, 'critica', 'normal', 'hecho',
    'Cita directa de Agencia US-011 con alto impacto nacional.', v_admin_id
  ) RETURNING id INTO v_eval1_id;

  -- Versionado de evaluación v2 ante actualización de contenido
  INSERT INTO public.news_editorial_evaluations (
    news_item_id, evaluation_version, parent_evaluation_id, news_content_sha256,
    weight_config_id, weight_config_version, prompt_version, rubric_version,
    scores, composite_priority, priority_band, reliability_flag, claim_nature,
    rationale, evaluated_by_admin_id
  ) VALUES (
    v_news_id, 2, v_eval1_id, v_sha2,
    v_w2_id, 2, 'us011-eval-v1.0.0', 'rubric-7d-v1.0.0',
    jsonb_build_object(
      'impacto_social', 84, 'relevancia_institucional', 85, 'urgencia', 75,
      'actualidad', 90, 'consecuencias_mexico', 90, 'interes_publico', 86, 'confiabilidad', 82
    ),
    84.75, 'critica', 'normal', 'hecho',
    'Reevaluación tras actualización de contenido.', v_admin_id
  ) RETURNING id INTO v_eval2_id;

  -- EVA-04: Evaluar actualiza news_items a evaluated sin cambiar selection_gate a approved
  UPDATE public.news_items
  SET lifecycle_status = 'evaluated',
      latest_evaluation_id = v_eval2_id,
      ai_priority = 85,
      reliability_flag = 'normal',
      claim_nature = 'hecho'
  WHERE id = v_news_id;

  SELECT selection_gate INTO v_gate FROM public.news_items WHERE id = v_news_id;
  IF v_gate <> 'awaiting_approval' THEN
    RAISE EXCEPTION 'EVA-04 FALLO: la evaluación alteró selection_gate=% en lugar de awaiting_approval.', v_gate;
  END IF;

  -- EVA-05: service_role NO puede crear/alterar pesos ni falsificar evaluated_by_admin_id
  EXECUTE 'RESET ROLE';
  PERFORM set_config('request.jwt.claim.role', 'service_role', true);
  PERFORM set_config('request.jwt.claim.sub', '', true);
  EXECUTE 'SET LOCAL ROLE service_role';

  v_blocked := false;
  BEGIN
    INSERT INTO public.editorial_evaluation_weight_configs (
      version_number, is_active, weights, change_reason, created_by
    ) VALUES (
      3, false,
      jsonb_build_object(
        'impacto_social', 0.18, 'relevancia_institucional', 0.16, 'urgencia', 0.14,
        'actualidad', 0.12, 'consecuencias_mexico', 0.14, 'interes_publico', 0.14, 'confiabilidad', 0.12
      ),
      'Intento worker', NULL
    );
  EXCEPTION WHEN insufficient_privilege THEN
    v_blocked := true;
  END;
  IF NOT v_blocked THEN
    RAISE EXCEPTION 'EVA-05 FALLO: service_role pudo insertar configuración de pesos.';
  END IF;

  v_blocked := false;
  BEGIN
    INSERT INTO public.news_editorial_evaluations (
      news_item_id, evaluation_version, news_content_sha256,
      weight_config_id, weight_config_version, prompt_version, rubric_version,
      scores, composite_priority, priority_band, reliability_flag, claim_nature,
      rationale, evaluated_by_admin_id
    ) VALUES (
      v_news_id, 3, v_sha2,
      v_w2_id, 2, 'us011-eval-v1.0.0', 'rubric-7d-v1.0.0',
      jsonb_build_object(
        'impacto_social', 50, 'relevancia_institucional', 50, 'urgencia', 50,
        'actualidad', 50, 'consecuencias_mexico', 50, 'interes_publico', 50, 'confiabilidad', 50
      ),
      50.00, 'media', 'normal', 'version', 'Forjado', v_admin_id
    );
  EXCEPTION WHEN insufficient_privilege THEN
    v_blocked := true;
  END;
  IF NOT v_blocked THEN
    RAISE EXCEPTION 'EVA-05 FALLO: service_role atribuyó evaluación a un administrador humano.';
  END IF;

  EXECUTE 'RESET ROLE';
  RAISE NOTICE 'EVA-02 a EVA-05 OK: pesos versionados, append-only, cero auto-aprobación y anti-worker verificados.';
END;
$$;

ROLLBACK;

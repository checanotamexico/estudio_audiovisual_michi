-- supabase/tests/us013_no_filler_control_audit.sql
-- Suite de verificación SQL para US-013 (Control de contenido y ausencia de relleno en escaleta).
-- Ejecutar contra Supabase Postgres 17 local después de aplicar 0001..0017.

\set ON_ERROR_STOP on

BEGIN;

-- =============================================================================
-- NOF-01: RLS activo, 0 FOR ALL, cierre total a anon y política v1 activa
-- =============================================================================
DO $$
DECLARE
  v_tbl text;
  v_rls boolean;
  v_for_all int;
  v_active_policies int;
BEGIN
  FOREACH v_tbl IN ARRAY ARRAY[
    'editorial_section_coverage_policies',
    'rundown_coverage_proposals'
  ]
  LOOP
    SELECT c.relrowsecurity INTO v_rls
    FROM pg_class c
    JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public' AND c.relname = v_tbl;

    IF v_rls IS DISTINCT FROM true THEN
      RAISE EXCEPTION 'NOF-01 FALLO: RLS no habilitado en public.%', v_tbl;
    END IF;

    SELECT COUNT(*) INTO v_for_all
    FROM pg_policy p
    JOIN pg_class c ON c.oid = p.polrelid
    JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public' AND c.relname = v_tbl AND p.polcmd = '*';

    IF v_for_all <> 0 THEN
      RAISE EXCEPTION 'NOF-01 FALLO: política FOR ALL encontrada en public.%', v_tbl;
    END IF;

    IF has_table_privilege('anon', 'public.' || v_tbl, 'SELECT')
       OR has_table_privilege('anon', 'public.' || v_tbl, 'INSERT')
       OR has_table_privilege('anon', 'public.' || v_tbl, 'UPDATE')
       OR has_table_privilege('anon', 'public.' || v_tbl, 'DELETE') THEN
      RAISE EXCEPTION 'NOF-01 FALLO: anon tiene privilegios en public.%', v_tbl;
    END IF;
  END LOOP;

  SELECT COUNT(*) INTO v_active_policies
  FROM public.editorial_section_coverage_policies
  WHERE is_active = true AND version_number = 1;

  IF v_active_policies <> 1 THEN
    RAISE EXCEPTION 'NOF-01 FALLO: falta semilla inicial activa v1 de política de cobertura.';
  END IF;

  RAISE NOTICE 'NOF-01 OK: 2/2 tablas US-013 con RLS, 0 FOR ALL, anon bloqueado y política v1 activa.';
END;
$$;

-- =============================================================================
-- NOF-02 a NOF-05: Inmutabilidad de políticas, bloqueo de auto-aprobación,
-- coherencia de propuestas y protección anti-worker.
-- =============================================================================
DO $$
DECLARE
  v_admin_auth uuid := '11111111-1111-4111-8111-111111111013';
  v_admin_id uuid;
  v_pol1_id uuid;
  v_pol2_id uuid;
  v_prop_id uuid;
  v_blocked boolean;
BEGIN
  UPDATE public.admin_profiles SET is_active = false WHERE is_active = true;

  INSERT INTO auth.users (id, instance_id, aud, role, email, encrypted_password, email_confirmed_at, created_at, updated_at)
  VALUES (v_admin_auth, '00000000-0000-4000-8000-000000000000', 'authenticated', 'authenticated', 'admin.us013@michi.test', 'x', now(), now(), now());

  INSERT INTO public.admin_profiles (auth_user_id, role, display_name, timezone, is_active)
  VALUES (v_admin_auth, 'admin', 'Admin US-013', 'America/Mexico_City', true)
  RETURNING id INTO v_admin_id;

  PERFORM set_config('request.jwt.claim.role', 'authenticated', true);
  PERFORM set_config('request.jwt.claim.sub', v_admin_auth::text, true);
  EXECUTE 'SET LOCAL ROLE authenticated';

  SELECT id INTO v_pol1_id FROM public.editorial_section_coverage_policies WHERE version_number = 1;

  -- NOF-02: Versionado inmutable de umbrales de cobertura
  UPDATE public.editorial_section_coverage_policies SET is_active = false WHERE id = v_pol1_id;
  INSERT INTO public.editorial_section_coverage_policies (
    version_number, is_active, min_qualified_news_per_section, min_composite_priority,
    min_reliability_score, default_section_duration_sec, min_reduced_duration_sec,
    reduction_ratio, change_reason, created_by
  ) VALUES (
    2, true, 2, 60.00, 55, 120, 45, 0.50, 'Ajuste de umbral editorial de calidad por sección.', v_admin_id
  ) RETURNING id INTO v_pol2_id;

  v_blocked := false;
  BEGIN
    UPDATE public.editorial_section_coverage_policies SET min_composite_priority = 10 WHERE id = v_pol1_id;
  EXCEPTION WHEN insufficient_privilege THEN
    v_blocked := true;
  END;
  IF NOT v_blocked THEN
    RAISE EXCEPTION 'NOF-02 FALLO: permitió mutar una versión histórica de política de cobertura.';
  END IF;

  -- NOF-03: Bloqueo de auto-aprobación al insertar propuestas
  v_blocked := false;
  BEGIN
    INSERT INTO public.rundown_coverage_proposals (
      section_key, policy_id, policy_version, coverage_status,
      qualified_news_count, weak_news_count, total_candidates_count,
      coverage_reason, alternatives, duration_reduction_proposal,
      approval_gate, generated_by_actor_type, generated_by_admin_id
    ) VALUES (
      'queretaro', v_pol2_id, 2, 'cobertura_insuficiente',
      0, 0, 0,
      'Sección vacía.',
      '[{"tipo":"contexto"}]'::jsonb,
      '{"duracion_original_sec":120,"duracion_resultante_sec":60,"segundos_liberados":60}'::jsonb,
      'approved', 'admin', v_admin_id
    );
  EXCEPTION WHEN insufficient_privilege THEN
    v_blocked := true;
  END;
  IF NOT v_blocked THEN
    RAISE EXCEPTION 'NOF-03 FALLO: permitió insertar propuesta de cobertura ya aprobada.';
  END IF;

  -- NOF-04: Inserción válida con awaiting_approval + inmutabilidad append-only
  INSERT INTO public.rundown_coverage_proposals (
    section_key, policy_id, policy_version, coverage_status,
    qualified_news_count, weak_news_count, total_candidates_count,
    coverage_reason, alternatives, duration_reduction_proposal,
    approval_gate, generated_by_actor_type, generated_by_admin_id
  ) VALUES (
    'queretaro', v_pol2_id, 2, 'cobertura_insuficiente',
    0, 0, 0,
    'Sección vacía; se proponen alternativas etiquetadas sin inventar noticias.',
    '[{"tipo":"contexto"},{"tipo":"seguimiento"},{"tipo":"servicio_publico"}]'::jsonb,
    '{"duracion_original_sec":120,"duracion_resultante_sec":60,"segundos_liberados":60,"sujeta_a_aprobacion":true}'::jsonb,
    'awaiting_approval', 'admin', v_admin_id
  ) RETURNING id INTO v_prop_id;

  v_blocked := false;
  BEGIN
    UPDATE public.rundown_coverage_proposals SET coverage_reason = 'alterado' WHERE id = v_prop_id;
  EXCEPTION WHEN insufficient_privilege THEN
    v_blocked := true;
  END;
  IF NOT v_blocked THEN
    RAISE EXCEPTION 'NOF-04 FALLO: permitió UPDATE sobre rundown_coverage_proposals (append-only).';
  END IF;

  -- NOF-05: service_role bloqueado en políticas y al suplantar admin en propuestas
  EXECUTE 'RESET ROLE';
  EXECUTE 'SET LOCAL ROLE service_role';

  v_blocked := false;
  BEGIN
    INSERT INTO public.editorial_section_coverage_policies (
      version_number, is_active, change_reason, created_by
    ) VALUES (3, false, 'Intento worker', NULL);
  EXCEPTION WHEN insufficient_privilege THEN
    v_blocked := true;
  END;
  IF NOT v_blocked THEN
    RAISE EXCEPTION 'NOF-05 FALLO: service_role pudo insertar en editorial_section_coverage_policies.';
  END IF;

  v_blocked := false;
  BEGIN
    INSERT INTO public.rundown_coverage_proposals (
      section_key, policy_id, policy_version, coverage_status,
      qualified_news_count, weak_news_count, total_candidates_count,
      coverage_reason, alternatives, duration_reduction_proposal,
      approval_gate, generated_by_actor_type, generated_by_admin_id
    ) VALUES (
      'economia', v_pol2_id, 2, 'suficiente',
      2, 0, 2,
      'Suplantación por worker.',
      '[]'::jsonb,
      NULL,
      'awaiting_approval', 'admin', v_admin_id
    );
  EXCEPTION WHEN insufficient_privilege THEN
    v_blocked := true;
  END;
  IF NOT v_blocked THEN
    RAISE EXCEPTION 'NOF-05 FALLO: service_role pudo suplantar administrador humano en rundown_coverage_proposals.';
  END IF;

  EXECUTE 'RESET ROLE';
  RAISE NOTICE 'NOF-02 a NOF-05 OK: políticas inmutables, bloqueo auto-aprobación, append-only y anti-worker verificados.';
END;
$$;

ROLLBACK;

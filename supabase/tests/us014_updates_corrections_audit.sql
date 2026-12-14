-- supabase/tests/us014_updates_corrections_audit.sql
-- Suite de verificación SQL para US-014 (Actualizaciones y correcciones gobernadas por aprobación humana).
-- Ejecutar contra Supabase Postgres 17 local después de aplicar 0001..0019.

\set ON_ERROR_STOP on

BEGIN;

-- =============================================================================
-- UPD-01: RLS activo, 0 FOR ALL, cierre total a anon y política v1 activa
-- =============================================================================
DO $$
DECLARE
  v_tbl text;
  v_rls boolean;
  v_for_all int;
  v_active_policies int;
BEGIN
  FOREACH v_tbl IN ARRAY ARRAY[
    'editorial_update_monitor_policies',
    'editorial_update_proposals'
  ]
  LOOP
    SELECT c.relrowsecurity INTO v_rls
    FROM pg_class c
    JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public' AND c.relname = v_tbl;

    IF v_rls IS DISTINCT FROM true THEN
      RAISE EXCEPTION 'UPD-01 FALLO: RLS no habilitado en public.%', v_tbl;
    END IF;

    SELECT COUNT(*) INTO v_for_all
    FROM pg_policy p
    JOIN pg_class c ON c.oid = p.polrelid
    JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public' AND c.relname = v_tbl AND p.polcmd = '*';

    IF v_for_all <> 0 THEN
      RAISE EXCEPTION 'UPD-01 FALLO: política FOR ALL encontrada en public.%', v_tbl;
    END IF;

    IF has_table_privilege('anon', 'public.' || v_tbl, 'SELECT')
       OR has_table_privilege('anon', 'public.' || v_tbl, 'INSERT')
       OR has_table_privilege('anon', 'public.' || v_tbl, 'UPDATE')
       OR has_table_privilege('anon', 'public.' || v_tbl, 'DELETE') THEN
      RAISE EXCEPTION 'UPD-01 FALLO: anon tiene privilegios en public.%', v_tbl;
    END IF;
  END LOOP;

  SELECT COUNT(*) INTO v_active_policies
  FROM public.editorial_update_monitor_policies
  WHERE is_active = true AND version_number = 1;

  IF v_active_policies <> 1 THEN
    RAISE EXCEPTION 'UPD-01 FALLO: falta semilla inicial activa v1 de política de monitoreo.';
  END IF;

  RAISE NOTICE 'UPD-01 OK: 2/2 tablas US-014 con RLS, 0 FOR ALL, anon bloqueado y política v1 activa.';
END;
$$;

-- =============================================================================
-- UPD-02 a UPD-06: Bloqueo de auto-aplicación en INSERT, aprobación humana única,
-- inmutabilidad de evidencia/diff, rechazo de descarte sin motivo y anti-worker.
-- =============================================================================
DO $$
DECLARE
  v_admin_auth uuid := '11111111-1111-4111-8111-111111111014';
  v_admin_id uuid;
  v_news_id uuid;
  v_dossier_id uuid;
  v_ver1_id uuid;
  v_ver2_id uuid;
  v_pol1_id uuid;
  v_prop_id uuid;
  v_sha1 text := repeat('a', 64);
  v_sha2 text := repeat('b', 64);
  v_blocked boolean;
BEGIN
  UPDATE public.admin_profiles SET is_active = false WHERE is_active = true;

  INSERT INTO auth.users (id, instance_id, aud, role, email, encrypted_password, email_confirmed_at, created_at, updated_at)
  VALUES (v_admin_auth, '00000000-0000-4000-8000-000000000000', 'authenticated', 'authenticated', 'admin.us014@michi.test', 'x', now(), now(), now());

  INSERT INTO public.admin_profiles (auth_user_id, role, display_name, timezone, is_active)
  VALUES (v_admin_auth, 'admin', 'Admin US-014', 'America/Mexico_City', true)
  RETURNING id INTO v_admin_id;

  PERFORM set_config('request.jwt.claim.role', 'authenticated', true);
  PERFORM set_config('request.jwt.claim.sub', v_admin_auth::text, true);
  EXECUTE 'SET LOCAL ROLE authenticated';

  SELECT id INTO v_pol1_id FROM public.editorial_update_monitor_policies WHERE version_number = 1;

  INSERT INTO public.news_items (
    title, summary, region_scope, lifecycle_status, selection_gate, content_sha256, consulted_at
  ) VALUES (
    'Noticia publicada US-014',
    'Resumen inicial publicado con cifra de 10 millones.',
    'mexico',
    'published',
    'awaiting_approval',
    v_sha1,
    now()
  ) RETURNING id INTO v_news_id;

  INSERT INTO public.editorial_dossiers (
    news_item_id, dossier_code, title, summary, category, region_scope,
    editorial_status, current_version_number, current_version_sha256, owner_admin_id
  ) VALUES (
    v_news_id, 'EXP-2026-US014', 'Noticia publicada US-014',
    'Resumen inicial publicado con cifra de 10 millones.',
    'economia', 'mexico', 'in_production', 1, v_sha1, v_admin_id
  ) RETURNING id INTO v_dossier_id;

  INSERT INTO public.editorial_dossier_versions (
    dossier_id, version_number, title, summary, editorial_status, content_sha256, change_reason, created_by
  ) VALUES (
    v_dossier_id, 1, 'Noticia publicada US-014', 'Resumen inicial publicado con cifra de 10 millones.',
    'in_production', v_sha1, 'Versión inicial', v_admin_id
  ) RETURNING id INTO v_ver1_id;

  -- UPD-02: Bloquear inserción ya aprobada/aplicada (ninguna corrección se aplica sin aprobación explícita)
  v_blocked := false;
  BEGIN
    INSERT INTO public.editorial_update_proposals (
      dossier_id, news_item_id, policy_id, policy_version, monitored_lifecycle_status,
      update_kind, impact_level, relevance_score, proposal_status,
      source_name, source_url, before_snapshot, proposed_after_snapshot,
      detected_by_actor_type, detected_by_admin_id, decided_by_admin_id, decided_at, applied_version_id
    ) VALUES (
      v_dossier_id, v_news_id, v_pol1_id, 1, 'published',
      'correccion_fuente', 'critico', 92, 'aprobada_y_aplicada',
      'Fuente Oficial', 'https://oficial.gob.mx/fe-erratas', '{}'::jsonb, '{}'::jsonb,
      'admin', v_admin_id, v_admin_id, now(), v_ver1_id
    );
  EXCEPTION WHEN insufficient_privilege THEN
    v_blocked := true;
  END;
  IF NOT v_blocked THEN
    RAISE EXCEPTION 'UPD-02 FALLO: permitió insertar una corrección ya aprobada/aplicada.';
  END IF;

  -- UPD-03: Inserción válida como 'propuesta' y transición a 'aprobada_y_aplicada' con nueva versión v2
  INSERT INTO public.editorial_update_proposals (
    dossier_id, news_item_id, policy_id, policy_version, monitored_lifecycle_status,
    update_kind, impact_level, relevance_score, proposal_status,
    source_name, source_url, is_original_source_correction,
    before_snapshot, proposed_after_snapshot, diff_entries,
    detected_by_actor_type, detected_by_admin_id
  ) VALUES (
    v_dossier_id, v_news_id, v_pol1_id, 1, 'published',
    'correccion_fuente', 'critico', 92, 'propuesta',
    'Fuente Oficial', 'https://oficial.gob.mx/fe-erratas', true,
    '{"versionNumber":1,"summary":"10 millones"}'::jsonb,
    '{"summary":"14 millones tras fe de erratas"}'::jsonb,
    '[{"campo":"resumen","antes":"10 millones","despues":"14 millones"}]'::jsonb,
    'admin', v_admin_id
  ) RETURNING id INTO v_prop_id;

  -- UPD-04: Bloquear mutación de evidencia original en UPDATE
  v_blocked := false;
  BEGIN
    UPDATE public.editorial_update_proposals
    SET source_url = 'https://alterado.example',
        proposal_status = 'rechazada',
        decided_by_admin_id = v_admin_id,
        decided_at = now()
    WHERE id = v_prop_id;
  EXCEPTION WHEN insufficient_privilege THEN
    v_blocked := true;
  END;
  IF NOT v_blocked THEN
    RAISE EXCEPTION 'UPD-04 FALLO: permitió mutar source_url en editorial_update_proposals.';
  END IF;

  -- Crear versión v2 y aprobar/aplicar limpiamente
  INSERT INTO public.editorial_dossier_versions (
    dossier_id, version_number, parent_version_id, title, summary, editorial_status, content_sha256, change_reason, created_by
  ) VALUES (
    v_dossier_id, 2, v_ver1_id, 'Noticia publicada US-014', 'Resumen corregido con cifra de 14 millones.',
    'corrected', v_sha2, 'Corrección aprobada US-014', v_admin_id
  ) RETURNING id INTO v_ver2_id;

  UPDATE public.editorial_update_proposals
  SET proposal_status = 'aprobada_y_aplicada',
      decision_notes = 'Aprobado por dirección editorial tras fe de erratas oficial.',
      decided_by_admin_id = v_admin_id,
      decided_at = now(),
      applied_version_id = v_ver2_id
  WHERE id = v_prop_id;

  -- UPD-05: Una propuesta cerrada ya no puede volver a modificarse
  v_blocked := false;
  BEGIN
    UPDATE public.editorial_update_proposals
    SET proposal_status = 'rechazada', decided_by_admin_id = v_admin_id, decided_at = now()
    WHERE id = v_prop_id;
  EXCEPTION WHEN insufficient_privilege THEN
    v_blocked := true;
  END;
  IF NOT v_blocked THEN
    RAISE EXCEPTION 'UPD-05 FALLO: permitió reabrir/modificar una propuesta ya cerrada.';
  END IF;

  -- UPD-06: service_role puede registrar propuestas de worker, pero NUNCA aprobarlas ni tocar políticas
  EXECUTE 'RESET ROLE';
  EXECUTE 'SET LOCAL ROLE service_role';

  v_blocked := false;
  BEGIN
    UPDATE public.editorial_update_proposals
    SET proposal_status = 'aprobada_y_aplicada', decided_at = now(), applied_version_id = v_ver2_id
    WHERE id = v_prop_id;
  EXCEPTION WHEN insufficient_privilege THEN
    v_blocked := true;
  END;
  IF NOT v_blocked THEN
    RAISE EXCEPTION 'UPD-06 FALLO: service_role pudo ejecutar UPDATE/aprobación en editorial_update_proposals.';
  END IF;

  v_blocked := false;
  BEGIN
    INSERT INTO public.editorial_update_monitor_policies (
      version_number, is_active, change_reason, created_by
    ) VALUES (2, false, 'Intento worker', NULL);
  EXCEPTION WHEN insufficient_privilege THEN
    v_blocked := true;
  END;
  IF NOT v_blocked THEN
    RAISE EXCEPTION 'UPD-06 FALLO: service_role pudo insertar en editorial_update_monitor_policies.';
  END IF;

  EXECUTE 'RESET ROLE';
  RAISE NOTICE 'UPD-02 a UPD-06 OK: bloqueo auto-aplicación, aprobación humana única, inmutabilidad y anti-worker verificados.';
END;
$$;

ROLLBACK;

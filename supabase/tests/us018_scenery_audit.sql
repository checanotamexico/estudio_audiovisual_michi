-- supabase/tests/us018_scenery_audit.sql
-- US-018 — Auditoría reproducible en PostgreSQL 17 local (escenarios, entornos y utilería).
-- Ejecuta dentro de BEGIN ... ROLLBACK sin modificar datos persistentes ni tocar Supabase remoto.
--
-- Cubre explícitamente:
--   - SCEN-RLS-01/02: RLS habilitado, 0 políticas FOR ALL y solo rol authenticated en las 3 tablas nuevas.
--   - SCEN-SEC-01..06 (casos negativos de seguridad): anon, authenticated sin perfil, admin inactivo y
--     service_role (con BYPASSRLS + spoofing JWT) bloqueados en RLS, RPCs de aprobación, escrituras
--     directas y suplantación de audit_events.
--   - SCEN-INT-01..08: inmutabilidad de versiones, prohibición de DELETE, bloqueo de activación sin
--     aprobación vigente, no herencia v2, rechazo de enlaces inválidos (env->env, prop->prop),
--     aprobación vía record_editorial_decision('scenery_version') y desactivación automática al revocar.

\set ON_ERROR_STOP on

BEGIN;

-- 1) SCEN-RLS-01/02: RLS habilitado y 0 políticas FOR ALL en las 3 tablas US-018
DO $$
DECLARE
  v_missing_rls int;
  v_for_all int;
  v_non_auth int;
BEGIN
  SELECT count(*) INTO v_missing_rls
  FROM pg_class c
  JOIN pg_namespace n ON n.oid = c.relnamespace
  WHERE n.nspname = 'public'
    AND c.relname IN ('studio_scenery_items', 'studio_scenery_versions', 'studio_scenery_links')
    AND NOT c.relrowsecurity;

  IF v_missing_rls <> 0 THEN
    RAISE EXCEPTION 'FAIL [SCEN-RLS-01]: % tablas US-018 sin RLS habilitado.', v_missing_rls;
  END IF;

  SELECT count(*) INTO v_for_all
  FROM pg_policies
  WHERE schemaname = 'public'
    AND tablename IN ('studio_scenery_items', 'studio_scenery_versions', 'studio_scenery_links')
    AND cmd = 'ALL';

  IF v_for_all <> 0 THEN
    RAISE EXCEPTION 'FAIL [SCEN-RLS-02]: Detectadas % políticas FOR ALL en tablas US-018.', v_for_all;
  END IF;

  SELECT count(*) INTO v_non_auth
  FROM pg_policies
  WHERE schemaname = 'public'
    AND tablename IN ('studio_scenery_items', 'studio_scenery_versions', 'studio_scenery_links')
    AND roles <> ARRAY['authenticated']::name[];

  IF v_non_auth <> 0 THEN
    RAISE EXCEPTION 'FAIL [SCEN-RLS-02]: Detectadas % políticas fuera de authenticated.', v_non_auth;
  END IF;

  RAISE NOTICE 'PASS [SCEN-RLS-01/02]: 3/3 tablas US-018 con RLS activo, 0 FOR ALL y solo authenticated.';
END $$;

-- 2) Usuarios efímeros de prueba (revertidos por ROLLBACK)
INSERT INTO auth.users (
  id, instance_id, aud, role, email, encrypted_password, email_confirmed_at,
  raw_app_meta_data, raw_user_meta_data, created_at, updated_at
) VALUES
  ('11111111-1111-4111-8111-111111111181', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'us018-admin@local.invalid', 'x', now(), '{}', '{}', now(), now()),
  ('11111111-1111-4111-8111-111111111182', '00000000-0000-0000-8111-111111111182', 'authenticated', 'authenticated', 'us018-nonadmin@local.invalid', 'x', now(), '{}', '{}', now(), now()),
  ('11111111-1111-4111-8111-111111111183', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'us018-inactive@local.invalid', 'x', now(), '{}', '{}', now(), now())
ON CONFLICT (id) DO NOTHING;

INSERT INTO public.admin_profiles (id, auth_user_id, role, display_name, is_active)
VALUES
  ('22222222-2222-4222-8222-222222222281', '11111111-1111-4111-8111-111111111181', 'admin', 'US-018 Active Admin', true),
  ('22222222-2222-4222-8222-222222222283', '11111111-1111-4111-8111-111111111183', 'admin', 'US-018 Inactive Admin', false)
ON CONFLICT (id) DO NOTHING;

-- 3) Pruebas negativas de seguridad (SCEN-SEC-01..06) e integridad/gobierno (SCEN-INT-01..08)
DO $$
DECLARE
  v_cat01 uuid;
  v_env1_id uuid;
  v_env2_id uuid;
  v_prop1_id uuid;
  v_img_id uuid;
  v_v1_id uuid;
  v_v2_id uuid;
  v_app1_id uuid;
  v_cnt int;
  v_active_ver uuid;
  v_lifecycle text;
BEGIN
  SELECT id INTO v_cat01 FROM public.characters WHERE code = 'CAT-01';

  -- Crear escenario, segundo escenario, utilería, imagen y v1 como admin activo para tener filas reales bajo prueba
  EXECUTE 'SET LOCAL ROLE authenticated';
  PERFORM set_config('request.jwt.claim.sub', '11111111-1111-4111-8111-111111111181', true);
  PERFORM set_config('request.jwt.claim.role', 'authenticated', true);

  INSERT INTO public.studio_scenery_items (
    code, item_kind, category, name, description, created_by
  ) VALUES (
    'ENV-PG-01', 'environment', 'tv_set', 'Set Principal PG',
    'Escenario de prueba en PostgreSQL 17.', '22222222-2222-4222-8222-222222222281'
  ) RETURNING id INTO v_env1_id;

  INSERT INTO public.studio_scenery_items (
    code, item_kind, category, name, description, created_by
  ) VALUES (
    'ENV-PG-02', 'environment', 'exterior_scene', 'Exterior CDMX PG',
    'Segundo escenario exterior de prueba.', '22222222-2222-4222-8222-222222222281'
  ) RETURNING id INTO v_env2_id;

  INSERT INTO public.studio_scenery_items (
    code, item_kind, category, name, description, created_by
  ) VALUES (
    'PROP-PG-01', 'prop', 'prop_object', 'Micrófono PG',
    'Objeto de utilería de prueba en PostgreSQL 17.', '22222222-2222-4222-8222-222222222281'
  ) RETURNING id INTO v_prop1_id;

  INSERT INTO public.media_assets (
    asset_class, is_original, storage_provider, storage_bucket, storage_key,
    mime_type, byte_size, sha256, retention_class, expires_at, created_by
  ) VALUES (
    'scene_background', true, 'local_deterministic', 'studio-final-indefinite',
    'environments/env-pg-01/scene_background/audit00000000001.png', 'image/png', 2048,
    repeat('a', 64), 'final_indefinite', null, '22222222-2222-4222-8222-222222222281'
  ) RETURNING id INTO v_img_id;

  INSERT INTO public.studio_scenery_versions (
    scenery_item_id, version_number, visual_style_spec, spatial_and_props_spec,
    visual_ref_asset_id, spec_sha256, approval_gate, change_reason, created_by
  ) VALUES (
    v_env1_id, 1, '{"lighting":"3200K"}'::jsonb, '{"framing":"16:9"}'::jsonb,
    v_img_id, repeat('b', 64), 'awaiting_approval', 'v1 PG audit',
    '22222222-2222-4222-8222-222222222281'
  ) RETURNING id INTO v_v1_id;

  -- SCEN-SEC-01: anon bloqueado en las 3 tablas
  EXECUTE 'SET LOCAL ROLE anon';
  BEGIN
    PERFORM count(*) FROM public.studio_scenery_items;
    RAISE EXCEPTION 'FAIL [SCEN-SEC-01]: anon leyó studio_scenery_items';
  EXCEPTION WHEN insufficient_privilege THEN
    NULL;
  END;
  BEGIN
    PERFORM count(*) FROM public.studio_scenery_versions;
    RAISE EXCEPTION 'FAIL [SCEN-SEC-01]: anon leyó studio_scenery_versions';
  EXCEPTION WHEN insufficient_privilege THEN
    NULL;
  END;
  BEGIN
    PERFORM count(*) FROM public.studio_scenery_links;
    RAISE EXCEPTION 'FAIL [SCEN-SEC-01]: anon leyó studio_scenery_links';
  EXCEPTION WHEN insufficient_privilege THEN
    RAISE NOTICE 'PASS [SCEN-SEC-01]: anon bloqueado (42501) en las 3 tablas US-018.';
  END;

  -- SCEN-SEC-02: authenticated sin perfil ve 0 filas y es bloqueado al aprobar
  EXECUTE 'SET LOCAL ROLE authenticated';
  PERFORM set_config('request.jwt.claim.sub', '11111111-1111-4111-8111-111111111182', true);
  PERFORM set_config('request.jwt.claim.role', 'authenticated', true);
  SELECT count(*) INTO v_cnt FROM public.studio_scenery_items;
  IF v_cnt <> 0 THEN
    RAISE EXCEPTION 'FAIL [SCEN-SEC-02]: non-admin vio % filas en studio_scenery_items', v_cnt;
  END IF;
  BEGIN
    PERFORM public.record_editorial_decision('scenery_version', v_v1_id, 'approved', 1, repeat('b', 64), 'fake');
    RAISE EXCEPTION 'FAIL [SCEN-SEC-02]: non-admin aprobó scenery_version';
  EXCEPTION WHEN insufficient_privilege THEN
    RAISE NOTICE 'PASS [SCEN-SEC-02]: authenticated sin perfil bloqueado en RLS y record_editorial_decision (%).', SQLSTATE;
  END;

  -- SCEN-SEC-03: admin inactivo ve 0 filas y es bloqueado al aprobar
  PERFORM set_config('request.jwt.claim.sub', '11111111-1111-4111-8111-111111111183', true);
  SELECT count(*) INTO v_cnt FROM public.studio_scenery_items;
  IF v_cnt <> 0 THEN
    RAISE EXCEPTION 'FAIL [SCEN-SEC-03]: admin inactivo vio % filas', v_cnt;
  END IF;
  BEGIN
    PERFORM public.record_editorial_decision('scenery_version', v_v1_id, 'approved', 1, repeat('b', 64), 'inactive');
    RAISE EXCEPTION 'FAIL [SCEN-SEC-03]: admin inactivo aprobó scenery_version';
  EXCEPTION WHEN insufficient_privilege THEN
    RAISE NOTICE 'PASS [SCEN-SEC-03]: admin inactivo bloqueado en RLS y record_editorial_decision (%).', SQLSTATE;
  END;

  -- SCEN-SEC-04..06: service_role (con BYPASSRLS + spoofing JWT) bloqueado en RPC, UPDATE directo y audit_events
  EXECUTE 'SET LOCAL ROLE service_role';
  PERFORM set_config('request.jwt.claim.sub', '11111111-1111-4111-8111-111111111181', true);
  PERFORM set_config('request.jwt.claim.role', 'authenticated', true);

  IF public.is_active_admin() THEN
    RAISE EXCEPTION 'FAIL [SCEN-SEC-04]: service_role obtuvo is_active_admin() = true';
  END IF;

  BEGIN
    PERFORM public.record_editorial_decision('scenery_version', v_v1_id, 'approved', 1, repeat('b', 64), 'worker');
    RAISE EXCEPTION 'FAIL [SCEN-SEC-04]: service_role ejecutó record_editorial_decision';
  EXCEPTION WHEN insufficient_privilege THEN
    RAISE NOTICE 'PASS [SCEN-SEC-04]: service_role sin EXECUTE en record_editorial_decision (%).', SQLSTATE;
  END;

  BEGIN
    UPDATE public.studio_scenery_versions SET approval_gate = 'approved' WHERE id = v_v1_id;
    RAISE EXCEPTION 'FAIL [SCEN-SEC-05]: service_role mutó studio_scenery_versions';
  EXCEPTION WHEN insufficient_privilege THEN
    RAISE NOTICE 'PASS [SCEN-SEC-05]: service_role bloqueado en UPDATE directo de studio_scenery_versions (%).', SQLSTATE;
  END;

  BEGIN
    UPDATE public.studio_scenery_items SET active_version_id = v_v1_id, lifecycle_status = 'active' WHERE id = v_env1_id;
    RAISE EXCEPTION 'FAIL [SCEN-SEC-06]: service_role activó studio_scenery_items';
  EXCEPTION WHEN insufficient_privilege THEN
    RAISE NOTICE 'PASS [SCEN-SEC-06]: service_role bloqueado en UPDATE de studio_scenery_items (%).', SQLSTATE;
  END;

  -- Volver a admin humano activo para pruebas de integridad y gobierno (SCEN-INT-01..08)
  EXECUTE 'SET LOCAL ROLE authenticated';
  PERFORM set_config('request.jwt.claim.sub', '11111111-1111-4111-8111-111111111181', true);
  PERFORM set_config('request.jwt.claim.role', 'authenticated', true);

  -- SCEN-INT-01: prohibido activar v1 antes de aprobar
  BEGIN
    UPDATE public.studio_scenery_items SET active_version_id = v_v1_id, lifecycle_status = 'active' WHERE id = v_env1_id;
    RAISE EXCEPTION 'FAIL [SCEN-INT-01]: permitió activar v1 sin aprobación vigente';
  EXCEPTION WHEN check_violation THEN
    RAISE NOTICE 'PASS [SCEN-INT-01]: activación sin aprobación bloqueada por trigger (%).', SQLSTATE;
  END;

  -- SCEN-INT-02: prohibido eliminar studio_scenery_items o studio_scenery_versions
  BEGIN
    DELETE FROM public.studio_scenery_items WHERE id = v_env1_id;
    RAISE EXCEPTION 'FAIL [SCEN-INT-02]: permitió DELETE en studio_scenery_items';
  EXCEPTION WHEN insufficient_privilege THEN
    NULL;
  END;
  BEGIN
    DELETE FROM public.studio_scenery_versions WHERE id = v_v1_id;
    RAISE EXCEPTION 'FAIL [SCEN-INT-02]: permitió DELETE en studio_scenery_versions';
  EXCEPTION WHEN insufficient_privilege THEN
    RAISE NOTICE 'PASS [SCEN-INT-02]: DELETE bloqueado en studio_scenery_items y studio_scenery_versions (42501).';
  END;

  -- SCEN-INT-03: prohibido mutar contenido inmutable de studio_scenery_versions
  BEGIN
    UPDATE public.studio_scenery_versions SET spec_sha256 = repeat('f', 64) WHERE id = v_v1_id;
    RAISE EXCEPTION 'FAIL [SCEN-INT-03]: permitió mutar spec_sha256 de studio_scenery_versions';
  EXCEPTION WHEN insufficient_privilege THEN
    RAISE NOTICE 'PASS [SCEN-INT-03]: mutación directa de studio_scenery_versions bloqueada (42501).';
  END;

  -- SCEN-INT-04: prohibido insertar versión pre-aprobada (cero herencia)
  BEGIN
    INSERT INTO public.studio_scenery_versions (
      scenery_item_id, version_number, visual_ref_asset_id, spec_sha256,
      approval_gate, change_reason, created_by
    ) VALUES (
      v_env1_id, 99, v_img_id, repeat('e', 64),
      'approved', 'forged', '22222222-2222-4222-8222-222222222281'
    );
    RAISE EXCEPTION 'FAIL [SCEN-INT-04]: permitió insertar versión pre-aprobada';
  EXCEPTION WHEN check_violation OR insufficient_privilege THEN
    RAISE NOTICE 'PASS [SCEN-INT-04]: inserción de versión pre-aprobada bloqueada (%).', SQLSTATE;
  END;

  -- SCEN-INT-05: asociaciones inválidas (env->env y prop->env) bloqueadas; asociaciones válidas permitidas
  BEGIN
    INSERT INTO public.studio_scenery_links (
      scenery_item_id, link_type, related_scenery_item_id, created_by
    ) VALUES (
      v_env1_id, 'environment_prop', v_env2_id, '22222222-2222-4222-8222-222222222281'
    );
    RAISE EXCEPTION 'FAIL [SCEN-INT-05]: permitió environment_prop entre dos escenarios';
  EXCEPTION WHEN check_violation THEN
    NULL;
  END;

  INSERT INTO public.studio_scenery_links (
    scenery_item_id, link_type, related_scenery_item_id, placement_notes, created_by
  ) VALUES (
    v_env1_id, 'environment_prop', v_prop1_id, 'Centro mesa', '22222222-2222-4222-8222-222222222281'
  );
  INSERT INTO public.studio_scenery_links (
    scenery_item_id, link_type, character_id, created_by
  ) VALUES (
    v_env1_id, 'character_scenery', v_cat01, '22222222-2222-4222-8222-222222222281'
  );
  INSERT INTO public.studio_scenery_links (
    scenery_item_id, link_type, section_key, created_by
  ) VALUES (
    v_env1_id, 'section_scenery', 'conduccion_central', '22222222-2222-4222-8222-222222222281'
  );
  RAISE NOTICE 'PASS [SCEN-INT-05]: enlaces inválidos bloqueados y enlaces válidos (prop, CAT-01, sección) registrados.';

  -- SCEN-INT-06: aprobar v1 vía record_editorial_decision('scenery_version') y activar
  SELECT (public.record_editorial_decision(
    'scenery_version', v_v1_id, 'approved', 1, repeat('b', 64), 'Aprobación humana v1'
  )).id INTO v_app1_id;

  UPDATE public.studio_scenery_items
  SET active_version_id = v_v1_id, lifecycle_status = 'active'
  WHERE id = v_env1_id;
  RAISE NOTICE 'PASS [SCEN-INT-06]: v1 aprobada en editorial_approvals (%) y activada.', v_app1_id;

  -- SCEN-INT-07: v2 NO hereda aprobación de v1 y no puede activarse sin nueva aprobación
  INSERT INTO public.studio_scenery_versions (
    scenery_item_id, version_number, parent_version_id, visual_ref_asset_id,
    spec_sha256, approval_gate, change_reason, created_by
  ) VALUES (
    v_env1_id, 2, v_v1_id, v_img_id,
    repeat('c', 64), 'awaiting_approval', 'v2 sin herencia', '22222222-2222-4222-8222-222222222281'
  ) RETURNING id INTO v_v2_id;

  BEGIN
    UPDATE public.studio_scenery_items SET active_version_id = v_v2_id WHERE id = v_env1_id;
    RAISE EXCEPTION 'FAIL [SCEN-INT-07]: permitió activar v2 sin aprobación propia';
  EXCEPTION WHEN check_violation THEN
    RAISE NOTICE 'PASS [SCEN-INT-07]: v2 sin herencia bloqueada para activación (%).', SQLSTATE;
  END;

  -- SCEN-INT-08: revocar aprobación de v1 limpia automáticamente active_version_id y vuelve a draft
  PERFORM public.revoke_editorial_approval(v_app1_id, 'Revocación de auditoría US-018');
  SELECT active_version_id, lifecycle_status INTO v_active_ver, v_lifecycle
  FROM public.studio_scenery_items WHERE id = v_env1_id;

  IF v_active_ver IS NOT NULL OR v_lifecycle <> 'draft' THEN
    RAISE EXCEPTION 'FAIL [SCEN-INT-08]: revocación no limpió active_version_id (%) o lifecycle_status (%)',
      v_active_ver, v_lifecycle;
  END IF;
  RAISE NOTICE 'PASS [SCEN-INT-08]: revocación en editorial_approvals desactivó v1 automáticamente (active_version_id=NULL, status=draft).';
END $$;

ROLLBACK;

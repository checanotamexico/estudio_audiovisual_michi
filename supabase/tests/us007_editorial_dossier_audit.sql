-- supabase/tests/us007_editorial_dossier_audit.sql
-- Suite de verificación SQL para US-007 (Expediente editorial y trazabilidad de fuentes).
-- Ejecutar contra Supabase Postgres 17 local después de aplicar 0001..0013.
-- Toda la suite corre en una única transacción con ROLLBACK final.

\set ON_ERROR_STOP on

BEGIN;

CREATE TEMP TABLE _us007_ctx (
  k text PRIMARY KEY,
  v text
);

-- =============================================================================
-- DOS-01: Inventario RLS de las 5 tablas US-007 (cero FOR ALL, cero anon/PUBLIC)
-- =============================================================================
DO $$
DECLARE
  v_tbl text;
  v_rls boolean;
  v_for_all int;
  v_non_auth int;
BEGIN
  FOREACH v_tbl IN ARRAY ARRAY[
    'editorial_dossiers',
    'editorial_dossier_versions',
    'editorial_dossier_sources',
    'editorial_dossier_claims',
    'editorial_dossier_evidences'
  ]
  LOOP
    SELECT c.relrowsecurity INTO v_rls
    FROM pg_class c
    JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public' AND c.relname = v_tbl;

    IF v_rls IS DISTINCT FROM true THEN
      RAISE EXCEPTION 'DOS-01 FALLO: RLS no habilitado en public.%', v_tbl;
    END IF;

    SELECT COUNT(*) INTO v_for_all
    FROM pg_policy p
    JOIN pg_class c ON c.oid = p.polrelid
    JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public' AND c.relname = v_tbl AND p.polcmd = '*';

    IF v_for_all <> 0 THEN
      RAISE EXCEPTION 'DOS-01 FALLO: política FOR ALL encontrada en public.%', v_tbl;
    END IF;

    SELECT COUNT(*) INTO v_non_auth
    FROM pg_policy p
    JOIN pg_class c ON c.oid = p.polrelid
    JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public' AND c.relname = v_tbl
      AND EXISTS (
        SELECT 1
        FROM unnest(p.polroles) AS r(role_oid)
        LEFT JOIN pg_roles pr ON pr.oid = r.role_oid
        WHERE r.role_oid = 0 OR coalesce(pr.rolname, '') <> 'authenticated'
      );

    IF v_non_auth <> 0 THEN
      RAISE EXCEPTION 'DOS-01 FALLO: política fuera de authenticated en public.%', v_tbl;
    END IF;

    IF has_table_privilege('anon', 'public.' || v_tbl, 'SELECT')
       OR has_table_privilege('anon', 'public.' || v_tbl, 'INSERT')
       OR has_table_privilege('anon', 'public.' || v_tbl, 'UPDATE')
       OR has_table_privilege('anon', 'public.' || v_tbl, 'DELETE') THEN
      RAISE EXCEPTION 'DOS-01 FALLO: anon tiene privilegios en public.%', v_tbl;
    END IF;
  END LOOP;

  RAISE NOTICE 'DOS-01 OK: 5/5 tablas US-007 con RLS activo, 0 FOR ALL y cierre total a anon.';
END;
$$;

-- =============================================================================
-- Bootstrap de usuarios y datos base (admin activo, inactivo, no-admin)
-- =============================================================================
DO $$
DECLARE
  v_admin_auth uuid := '11111111-1111-4111-8111-111111111707';
  v_inactive_auth uuid := '22222222-2222-4222-8222-222222222707';
  v_nonadmin_auth uuid := '33333333-3333-4333-8333-333333333707';
  v_admin_id uuid;
  v_source_cat_id uuid;
  v_news_id uuid;
  v_news_other_id uuid;
  v_dossier_id uuid;
  v_ver1_id uuid;
  v_ver2_id uuid;
  v_src_id uuid;
  v_claim_id uuid;
  v_ev_id uuid;
  v_sha1 text := repeat('1', 64);
  v_sha2 text := repeat('2', 64);
  v_blocked boolean;
BEGIN
  UPDATE public.admin_profiles SET is_active = false WHERE is_active = true;

  INSERT INTO auth.users (id, instance_id, aud, role, email, encrypted_password, email_confirmed_at, created_at, updated_at)
  VALUES
    (v_admin_auth, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'admin.us007@michi.test', 'x', now(), now(), now()),
    (v_inactive_auth, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'inactive.us007@michi.test', 'x', now(), now(), now()),
    (v_nonadmin_auth, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'nonadmin.us007@michi.test', 'x', now(), now(), now());

  INSERT INTO public.admin_profiles (auth_user_id, role, display_name, timezone, is_active)
  VALUES (v_admin_auth, 'admin', 'Admin Activo US-007', 'America/Mexico_City', true)
  RETURNING id INTO v_admin_id;

  INSERT INTO public.admin_profiles (auth_user_id, role, display_name, timezone, is_active)
  VALUES (v_inactive_auth, 'admin', 'Admin Inactivo US-007', 'America/Mexico_City', false);

  PERFORM set_config('request.jwt.claim.role', 'authenticated', true);
  PERFORM set_config('request.jwt.claim.sub', v_admin_auth::text, true);
  EXECUTE 'SET LOCAL ROLE authenticated';

  INSERT INTO public.editorial_sources (slug, name, source_type, region_scope, reliability_tier, created_by)
  VALUES ('fuente-us007', 'Fuente Oficial US-007', 'official', 'mexico', 'high', v_admin_id)
  RETURNING id INTO v_source_cat_id;

  INSERT INTO public.news_items (source_id, title, summary, region_scope, suggested_section_key, content_sha256)
  VALUES
    (v_source_cat_id, 'Noticia US-007', 'Resumen inicial de noticia', 'mexico', 'economia', v_sha1)
  RETURNING id INTO v_news_id;

  INSERT INTO public.news_items (source_id, title, summary, region_scope, suggested_section_key, content_sha256)
  VALUES
    (v_source_cat_id, 'Otra Noticia US-007', 'Otra noticia distinta', 'queretaro', 'local', v_sha2)
  RETURNING id INTO v_news_other_id;

  -- DOS-02: Crear expediente único (duplicado por misma noticia debe fallar)
  INSERT INTO public.editorial_dossiers (
    news_item_id, dossier_code, title, summary, category, region_scope,
    editorial_status, current_version_number, current_version_sha256, owner_admin_id
  ) VALUES (
    v_news_id, 'EXP-US007-001', 'Expediente US-007', 'Resumen del expediente',
    'economia', 'mexico', 'open', 1, v_sha1, v_admin_id
  ) RETURNING id INTO v_dossier_id;

  v_blocked := false;
  BEGIN
    INSERT INTO public.editorial_dossiers (
      news_item_id, dossier_code, title, summary, category, region_scope,
      editorial_status, current_version_number, current_version_sha256, owner_admin_id
    ) VALUES (
      v_news_id, 'EXP-US007-DUP', 'Duplicado', 'No permitido',
      'economia', 'mexico', 'open', 1, v_sha1, v_admin_id
    );
  EXCEPTION WHEN unique_violation THEN
    v_blocked := true;
  END;
  IF NOT v_blocked THEN
    RAISE EXCEPTION 'DOS-02 FALLO: permitió crear expediente duplicado para la misma noticia.';
  END IF;

  -- DOS-03: Fuente con URL inmutable y validación de pertenencia a noticia
  INSERT INTO public.editorial_dossier_sources (
    dossier_id, news_item_id, editorial_source_id, source_name, source_url,
    source_type, author_or_entity, excerpt, reliability_tier, availability_status, recorded_by_admin_id
  ) VALUES (
    v_dossier_id, v_news_id, v_source_cat_id, 'Boletín Oficial', 'https://oficial.gob.mx/boletin-1',
    'official', 'Secretaría de Economía', 'Extracto oficial consultado', 'high', 'available', v_admin_id
  ) RETURNING id INTO v_src_id;

  -- Fuente con news_item_id distinto al del expediente debe fallar
  v_blocked := false;
  BEGIN
    INSERT INTO public.editorial_dossier_sources (
      dossier_id, news_item_id, source_name, source_url, source_type, excerpt, recorded_by_admin_id
    ) VALUES (
      v_dossier_id, v_news_other_id, 'Fuente cruzada', 'https://ejemplo.mx/x', 'web', 'Texto', v_admin_id
    );
  EXCEPTION WHEN check_violation THEN
    v_blocked := true;
  END;
  IF NOT v_blocked THEN
    RAISE EXCEPTION 'DOS-03 FALLO: permitió fuente con news_item_id inconsistente.';
  END IF;

  -- Alterar source_url original debe fallar (inmutable)
  v_blocked := false;
  BEGIN
    UPDATE public.editorial_dossier_sources SET source_url = 'https://alterada.mx' WHERE id = v_src_id;
  EXCEPTION WHEN insufficient_privilege THEN
    v_blocked := true;
  END;
  IF NOT v_blocked THEN
    RAISE EXCEPTION 'DOS-03 FALLO: permitió modificar source_url original.';
  END IF;

  -- DOS-04: Declaración sin atribución debe fallar; con atribución sí pasa
  v_blocked := false;
  BEGIN
    INSERT INTO public.editorial_dossier_claims (
      dossier_id, news_item_id, claim_text, classification, attribution, created_by_admin_id
    ) VALUES (
      v_dossier_id, v_news_id, 'Se anunció incremento de inversión', 'statement', NULL, v_admin_id
    );
  EXCEPTION WHEN check_violation THEN
    v_blocked := true;
  END;
  IF NOT v_blocked THEN
    RAISE EXCEPTION 'DOS-04 FALLO: permitió statement sin atribución.';
  END IF;

  INSERT INTO public.editorial_dossier_claims (
    dossier_id, news_item_id, claim_text, classification, attribution, verification_status, created_by_admin_id
  ) VALUES (
    v_dossier_id, v_news_id, 'Se anunció incremento de inversión del 12%', 'statement', 'Vocería oficial', 'supported', v_admin_id
  ) RETURNING id INTO v_claim_id;

  -- DOS-05: Evidencia ligada a fuente + afirmación, inmutable en contenido original
  INSERT INTO public.editorial_dossier_evidences (
    dossier_id, news_item_id, source_id, claim_id, evidence_type, excerpt_or_data,
    review_status, reviewed_by_admin_id, reviewed_at
  ) VALUES (
    v_dossier_id, v_news_id, v_src_id, v_claim_id, 'official_release', 'Comunicado #14 confirma 12%',
    'supports', v_admin_id, now()
  ) RETURNING id INTO v_ev_id;

  v_blocked := false;
  BEGIN
    UPDATE public.editorial_dossier_evidences SET excerpt_or_data = 'Alterado' WHERE id = v_ev_id;
  EXCEPTION WHEN insufficient_privilege THEN
    v_blocked := true;
  END;
  IF NOT v_blocked THEN
    RAISE EXCEPTION 'DOS-05 FALLO: permitió alterar excerpt_or_data original de evidencia.';
  END IF;

  -- DOS-06: Historial de versiones append-only y correcciones trazables
  INSERT INTO public.editorial_dossier_versions (
    dossier_id, version_number, title, summary, editorial_status, content_sha256, change_reason, created_by
  ) VALUES (
    v_dossier_id, 1, 'Expediente US-007', 'Resumen v1', 'open', v_sha1, 'Creación inicial', v_admin_id
  ) RETURNING id INTO v_ver1_id;

  INSERT INTO public.editorial_dossier_versions (
    dossier_id, version_number, parent_version_id, title, summary, editorial_status, content_sha256, change_reason, created_by
  ) VALUES (
    v_dossier_id, 2, v_ver1_id, 'Expediente US-007', 'Resumen corregido v2', 'corrected', v_sha2, 'Corrección de cifra', v_admin_id
  ) RETURNING id INTO v_ver2_id;

  v_blocked := false;
  BEGIN
    DELETE FROM public.editorial_dossier_versions WHERE id = v_ver1_id;
  EXCEPTION WHEN insufficient_privilege THEN
    v_blocked := true;
  END;
  IF NOT v_blocked THEN
    RAISE EXCEPTION 'DOS-06 FALLO: permitió eliminar versión histórica del expediente.';
  END IF;

  INSERT INTO public.editorial_corrections (
    news_item_id, dossier_id, corrected_field, previous_version_id, corrected_version_id,
    detected_update_summary, proposed_action, correction_reason, recorded_by
  ) VALUES (
    v_news_id, v_dossier_id, 'summary', v_ver1_id, v_ver2_id,
    'Ajuste en cifra de inversión', 'Actualizar mención en guion', 'Nueva fe de erratas oficial', v_admin_id
  );

  -- DOS-07: Verificación y contraste en news_verifications con claim_type pending_verification
  INSERT INTO public.news_verifications (
    news_item_id, dossier_id, claim_id, source_id, source_url, claim_type,
    excerpt_summary, verification_result, agreements_summary, contradictions_summary,
    editorial_criteria, pending_items, verified_by_admin_id
  ) VALUES (
    v_news_id, v_dossier_id, v_claim_id, v_source_cat_id, 'https://oficial.gob.mx/boletin-1', 'pending_verification',
    'Contraste entre boletín oficial y nota de agencia', 'contradicted', 'Coincide fecha',
    'Difiere porcentaje (12% vs 10%)', 'Priorizar comunicado oficial firmado', 'Esperar aclaración de agencia', v_admin_id
  );

  -- DOS-08: service_role NO puede crear expedientes, ni promover claims a fact/supported, ni suplantar admin
  EXECUTE 'RESET ROLE';
  PERFORM set_config('request.jwt.claim.role', 'service_role', true);
  PERFORM set_config('request.jwt.claim.sub', '', true);
  EXECUTE 'SET LOCAL ROLE service_role';

  v_blocked := false;
  BEGIN
    INSERT INTO public.editorial_dossier_claims (
      dossier_id, news_item_id, claim_text, classification, verification_status
    ) VALUES (
      v_dossier_id, v_news_id, 'Hecho forzado por IA', 'fact', 'supported'
    );
  EXCEPTION WHEN insufficient_privilege THEN
    v_blocked := true;
  END;
  IF NOT v_blocked THEN
    RAISE EXCEPTION 'DOS-08 FALLO: service_role promovió afirmación a fact/supported.';
  END IF;

  v_blocked := false;
  BEGIN
    INSERT INTO public.editorial_dossier_evidences (
      dossier_id, news_item_id, source_id, evidence_type, excerpt_or_data,
      review_status, reviewed_by_admin_id, reviewed_at
    ) VALUES (
      v_dossier_id, v_news_id, v_src_id, 'web_capture', 'Auto-verificado por IA',
      'supports', v_admin_id, now()
    );
  EXCEPTION WHEN insufficient_privilege THEN
    v_blocked := true;
  END;
  IF NOT v_blocked THEN
    RAISE EXCEPTION 'DOS-08 FALLO: service_role registró evidencia revisada como admin.';
  END IF;

  -- DOS-09: Usuario no-admin y admin inactivo ven 0 filas en las 5 tablas US-007
  EXECUTE 'RESET ROLE';
  PERFORM set_config('request.jwt.claim.role', 'authenticated', true);
  PERFORM set_config('request.jwt.claim.sub', v_inactive_auth::text, true);
  EXECUTE 'SET LOCAL ROLE authenticated';

  IF (SELECT COUNT(*) FROM public.editorial_dossiers) <> 0
     OR (SELECT COUNT(*) FROM public.editorial_dossier_sources) <> 0
     OR (SELECT COUNT(*) FROM public.editorial_dossier_claims) <> 0
     OR (SELECT COUNT(*) FROM public.editorial_dossier_evidences) <> 0
     OR (SELECT COUNT(*) FROM public.editorial_dossier_versions) <> 0 THEN
    RAISE EXCEPTION 'DOS-09 FALLO: admin inactivo vio filas en tablas US-007.';
  END IF;

  PERFORM set_config('request.jwt.claim.sub', v_nonadmin_auth::text, true);
  IF (SELECT COUNT(*) FROM public.editorial_dossiers) <> 0 THEN
    RAISE EXCEPTION 'DOS-09 FALLO: usuario no-admin vio filas en editorial_dossiers.';
  END IF;

  EXECUTE 'RESET ROLE';
  RAISE NOTICE 'DOS-02 a DOS-09 OK: integridad, inmutabilidad, anti-worker y RLS de US-007 verificados.';
END;
$$;

ROLLBACK;

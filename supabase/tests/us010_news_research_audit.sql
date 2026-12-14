-- supabase/tests/us010_news_research_audit.sql
-- Suite de verificación SQL para US-010 (Investigación y recopilación de noticias).
-- Ejecutar contra Supabase Postgres 17 local después de aplicar 0001..0014.

\set ON_ERROR_STOP on

BEGIN;

-- =============================================================================
-- NRS-01: RLS activo, 0 políticas FOR ALL y cierre total a anon en news_source_fetch_logs
-- =============================================================================
DO $$
DECLARE
  v_rls boolean;
  v_for_all int;
BEGIN
  SELECT c.relrowsecurity INTO v_rls
  FROM pg_class c
  JOIN pg_namespace n ON n.oid = c.relnamespace
  WHERE n.nspname = 'public' AND c.relname = 'news_source_fetch_logs';

  IF v_rls IS DISTINCT FROM true THEN
    RAISE EXCEPTION 'NRS-01 FALLO: RLS no activo en news_source_fetch_logs.';
  END IF;

  SELECT COUNT(*) INTO v_for_all
  FROM pg_policy p
  JOIN pg_class c ON c.oid = p.polrelid
  JOIN pg_namespace n ON n.oid = c.relnamespace
  WHERE n.nspname = 'public' AND c.relname = 'news_source_fetch_logs' AND p.polcmd = '*';

  IF v_for_all <> 0 THEN
    RAISE EXCEPTION 'NRS-01 FALLO: política FOR ALL encontrada en news_source_fetch_logs.';
  END IF;

  IF has_table_privilege('anon', 'public.news_source_fetch_logs', 'SELECT')
     OR has_table_privilege('anon', 'public.news_source_fetch_logs', 'INSERT')
     OR has_table_privilege('anon', 'public.news_source_fetch_logs', 'UPDATE')
     OR has_table_privilege('anon', 'public.news_source_fetch_logs', 'DELETE') THEN
    RAISE EXCEPTION 'NRS-01 FALLO: anon tiene privilegios en news_source_fetch_logs.';
  END IF;

  IF has_column_privilege('service_role', 'public.news_items', 'selection_gate', 'UPDATE')
     OR has_column_privilege('service_role', 'public.news_items', 'selection_approval_id', 'UPDATE') THEN
    RAISE EXCEPTION 'NRS-01 FALLO: service_role puede modificar columnas de aprobación en news_items.';
  END IF;

  IF has_column_privilege('service_role', 'public.editorial_sources', 'is_active', 'UPDATE') THEN
    RAISE EXCEPTION 'NRS-01 FALLO: service_role puede alterar editorial_sources.is_active.';
  END IF;

  RAISE NOTICE 'NRS-01 OK: RLS, cierre de anon y privilegios mínimos verificados para US-010.';
END;
$$;

-- =============================================================================
-- NRS-02 a NRS-05: Fuentes api/rss, deduplicación por URL canónica, hora_consulta obligatoria,
-- append-only en fetch_logs y prohibición de auto-aprobación al insertar noticias.
-- =============================================================================
DO $$
DECLARE
  v_admin_auth uuid := '11111111-1111-4111-8111-111111111010';
  v_admin_id uuid;
  v_src_id uuid;
  v_job_id uuid;
  v_news_primary uuid;
  v_log_id uuid;
  v_sha1 text := repeat('a', 64);
  v_sha2 text := repeat('b', 64);
  v_blocked boolean;
BEGIN
  UPDATE public.admin_profiles SET is_active = false WHERE is_active = true;

  INSERT INTO auth.users (id, instance_id, aud, role, email, encrypted_password, email_confirmed_at, created_at, updated_at)
  VALUES (v_admin_auth, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'admin.us010@michi.test', 'x', now(), now(), now());

  INSERT INTO public.admin_profiles (auth_user_id, role, display_name, timezone, is_active)
  VALUES (v_admin_auth, 'admin', 'Admin US-010', 'America/Mexico_City', true)
  RETURNING id INTO v_admin_id;

  PERFORM set_config('request.jwt.claim.role', 'authenticated', true);
  PERFORM set_config('request.jwt.claim.sub', v_admin_auth::text, true);
  EXECUTE 'SET LOCAL ROLE authenticated';

  -- Fuente API configurable
  INSERT INTO public.editorial_sources (
    slug, name, source_type, region_scope, base_url, reliability_tier, topics,
    schedule_cron, rate_limit_per_hour, created_by
  ) VALUES (
    'api-mx-us010', 'Agencia MX API', 'api', 'mexico', 'https://agencia.mx/api/news',
    'high', ARRAY['economia', 'politica'], '0 */2 * * *', 30, v_admin_id
  ) RETURNING id INTO v_src_id;

  INSERT INTO public.production_jobs (job_type, idempotency_key, status)
  VALUES ('news_research', 'us010-run-test-1', 'running')
  RETURNING id INTO v_job_id;

  -- NRS-02: Bloquear inserción de noticia ya aprobada
  v_blocked := false;
  BEGIN
    INSERT INTO public.news_items (
      source_id, title, summary, region_scope, content_sha256, selection_gate, consulted_at, collected_by_job_id
    ) VALUES (
      v_src_id, 'Intento autoaprobado', 'Resumen', 'mexico', v_sha1, 'approved', now(), v_job_id
    );
  EXCEPTION WHEN insufficient_privilege OR check_violation THEN
    v_blocked := true;
  END;
  IF NOT v_blocked THEN
    RAISE EXCEPTION 'NRS-02 FALLO: permitió insertar noticia con selection_gate=approved.';
  END IF;

  -- NRS-03: Bloquear noticia recopilada por job sin consulted_at
  v_blocked := false;
  BEGIN
    INSERT INTO public.news_items (
      source_id, title, summary, region_scope, content_sha256, collected_by_job_id, consulted_at
    ) VALUES (
      v_src_id, 'Sin hora consulta', 'Resumen', 'mexico', v_sha1, v_job_id, NULL
    );
  EXCEPTION WHEN check_violation THEN
    v_blocked := true;
  END;
  IF NOT v_blocked THEN
    RAISE EXCEPTION 'NRS-03 FALLO: permitió insertar noticia de job sin consulted_at.';
  END IF;

  -- NRS-04: Deduplicación por canonical_url primaria vs duplicado agrupado
  INSERT INTO public.news_items (
    source_id, title, summary, region_scope, content_sha256,
    canonical_url, media_outlet, author_name, language_code, regions, topic_key,
    consulted_at, collected_by_job_id, dedupe_cluster_key
  ) VALUES (
    v_src_id, 'Inversión energética en México', 'Según Agencia MX API: se anuncia inversión.',
    'mexico', v_sha1, 'https://agencia.mx/nota/100', 'Agencia MX API', 'no_disponible',
    'es', ARRAY['mexico'], 'economia', now(), v_job_id, 'cluster-100'
  ) RETURNING id INTO v_news_primary;

  -- Segundo primario con misma URL canónica -> rechazado por índice único parcial
  v_blocked := false;
  BEGIN
    INSERT INTO public.news_items (
      source_id, title, summary, region_scope, content_sha256,
      canonical_url, consulted_at, collected_by_job_id
    ) VALUES (
      v_src_id, 'Duplicado separado', 'No permitido', 'mexico', v_sha2,
      'https://agencia.mx/nota/100', now(), v_job_id
    );
  EXCEPTION WHEN unique_violation THEN
    v_blocked := true;
  END;
  IF NOT v_blocked THEN
    RAISE EXCEPTION 'NRS-04 FALLO: permitió duplicar canonical_url como propuesta primaria separada.';
  END IF;

  -- Duplicado agrupado apuntando a duplicate_of_news_item_id SÍ está permitido para trazabilidad
  INSERT INTO public.news_items (
    source_id, title, summary, region_scope, content_sha256,
    canonical_url, consulted_at, collected_by_job_id, dedupe_cluster_key,
    duplicate_of_news_item_id, similarity_score
  ) VALUES (
    v_src_id, 'Inversión energética en México (espejo)', 'Según Agencia MX API: nota espejo.',
    'mexico', v_sha2, 'https://agencia.mx/nota/100', now(), v_job_id, 'cluster-100',
    v_news_primary, 1.000
  );

  -- NRS-05: news_source_fetch_logs es append-only
  INSERT INTO public.news_source_fetch_logs (
    production_job_id, source_id, status, http_status, items_fetched, items_created, items_deduplicated, duration_ms
  ) VALUES (
    v_job_id, v_src_id, 'success', 200, 5, 4, 1, 320
  ) RETURNING id INTO v_log_id;

  EXECUTE 'RESET ROLE';
  v_blocked := false;
  BEGIN
    DELETE FROM public.news_source_fetch_logs WHERE id = v_log_id;
  EXCEPTION WHEN insufficient_privilege THEN
    v_blocked := true;
  END;
  IF NOT v_blocked THEN
    RAISE EXCEPTION 'NRS-05 FALLO: permitió eliminar registro de news_source_fetch_logs.';
  END IF;

  RAISE NOTICE 'NRS-02 a NRS-05 OK: auto-aprobación bloqueada, hora_consulta obligatoria, deduplicación y fetch_logs inmutables verificados.';
END;
$$;

ROLLBACK;

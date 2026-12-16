-- ============================================================================
-- Consulta canonica de hashes de catalogo (esquema public). Solo lectura.
-- Originada en AG-000-07 (remoto) y reutilizada sin cambios en AG-000-08 (local).
-- Requiere extensions.digest (pgcrypto). PostgreSQL 17.
-- NO modificar: cualquier cambio de orden, COALESCE o formato altera los hashes.
--
-- PARTE 1 (9 filas): ejecutar este bloque completo.
-- PARTE 2 (TSV por objeto): usar los mismos CTE y sustituir `cats` y el SELECT
--   final por el bloque que figura al final del archivo.
-- ============================================================================
WITH
q_tables AS (
  SELECT
    CASE c.relkind WHEN 'r' THEN 'table' WHEN 'p' THEN 'partitioned_table' WHEN 'v' THEN 'view' WHEN 'm' THEN 'materialized_view' END || ':' || n.nspname || '.' || c.relname AS k,
    encode(extensions.digest(convert_to(
      jsonb_build_object(
        'relkind', c.relkind,
        'rls_enabled', c.relrowsecurity,
        'rls_forced', c.relforcerowsecurity,
        'reloptions', coalesce(c.reloptions, ARRAY[]::text[]),
        'view_def', CASE WHEN c.relkind IN ('v','m') THEN pg_get_viewdef(c.oid, true) ELSE NULL END
      )::text, 'UTF8'), 'sha256'), 'hex') AS h
  FROM pg_class c
  JOIN pg_namespace n ON n.oid = c.relnamespace
  WHERE n.nspname = 'public' AND c.relkind IN ('r','p','v','m')
),
q_columns AS (
  SELECT
    n.nspname || '.' || c.relname || '.' || a.attname AS k,
    encode(extensions.digest(convert_to(
      jsonb_build_object(
        'attnum', a.attnum,
        'type', pg_catalog.format_type(a.atttypid, a.atttypmod),
        'notnull', a.attnotnull,
        'default', pg_get_expr(ad.adbin, ad.adrelid),
        'identity', a.attidentity,
        'generated', a.attgenerated,
        'collation', col.collname
      )::text, 'UTF8'), 'sha256'), 'hex') AS h
  FROM pg_attribute a
  JOIN pg_class c ON c.oid = a.attrelid
  JOIN pg_namespace n ON n.oid = c.relnamespace
  LEFT JOIN pg_attrdef ad ON ad.adrelid = a.attrelid AND ad.adnum = a.attnum
  LEFT JOIN pg_collation col ON col.oid = a.attcollation AND a.attcollation <> 0
  WHERE n.nspname = 'public' AND c.relkind IN ('r','p','v','m') AND a.attnum > 0 AND NOT a.attisdropped
),
q_constraints AS (
  SELECT
    n.nspname || '.' || c.relname || '.' || con.conname AS k,
    encode(extensions.digest(convert_to(
      jsonb_build_object(
        'contype', con.contype,
        'deferrable', con.condeferrable,
        'deferred', con.condeferred,
        'validated', con.convalidated,
        'def', pg_get_constraintdef(con.oid, true)
      )::text, 'UTF8'), 'sha256'), 'hex') AS h
  FROM pg_constraint con
  JOIN pg_class c ON c.oid = con.conrelid
  JOIN pg_namespace n ON n.oid = c.relnamespace
  WHERE n.nspname = 'public'
),
q_indexes AS (
  SELECT
    ns.nspname || '.' || t.relname || '.' || i.relname AS k,
    encode(extensions.digest(convert_to(
      jsonb_build_object(
        'isunique', ix.indisunique,
        'isprimary', ix.indisprimary,
        'isvalid', ix.indisvalid,
        'def', pg_get_indexdef(ix.indexrelid)
      )::text, 'UTF8'), 'sha256'), 'hex') AS h
  FROM pg_index ix
  JOIN pg_class i ON i.oid = ix.indexrelid
  JOIN pg_class t ON t.oid = ix.indrelid
  JOIN pg_namespace ns ON ns.oid = t.relnamespace
  WHERE ns.nspname = 'public'
),
q_functions AS (
  SELECT
    n.nspname || '.' || p.proname || '(' || pg_get_function_identity_arguments(p.oid) || ')' AS k,
    encode(extensions.digest(convert_to(
      jsonb_build_object(
        'signature', n.nspname || '.' || p.proname || '(' || pg_get_function_identity_arguments(p.oid) || ')',
        'prokind', p.prokind,
        'prosecdef', p.prosecdef,
        'proconfig', coalesce(p.proconfig, ARRAY[]::text[]),
        'def', replace(pg_get_functiondef(p.oid), E'\r\n', E'\n')
      )::text, 'UTF8'), 'sha256'), 'hex') AS h
  FROM pg_proc p
  JOIN pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname = 'public'
),
q_triggers AS (
  SELECT
    n.nspname || '.' || c.relname || '.' || t.tgname AS k,
    encode(extensions.digest(convert_to(
      jsonb_build_object(
        'tgenabled', t.tgenabled,
        'def', pg_get_triggerdef(t.oid, true)
      )::text, 'UTF8'), 'sha256'), 'hex') AS h
  FROM pg_trigger t
  JOIN pg_class c ON c.oid = t.tgrelid
  JOIN pg_namespace n ON n.oid = c.relnamespace
  WHERE n.nspname = 'public' AND NOT t.tgisinternal
),
q_policies AS (
  SELECT
    schemaname || '.' || tablename || '.' || policyname AS k,
    encode(extensions.digest(convert_to(
      jsonb_build_object(
        'permissive', permissive,
        'roles', (SELECT coalesce(array_agg(r ORDER BY r), ARRAY[]::text[]) FROM unnest(roles) AS r),
        'cmd', cmd,
        'qual', qual,
        'with_check', with_check
      )::text, 'UTF8'), 'sha256'), 'hex') AS h
  FROM pg_policies
  WHERE schemaname = 'public'
),
raw_grants AS (
  SELECT 'schema' AS gs, 'public' AS obj, coalesce(r.rolname, 'PUBLIC') AS grantee, a.privilege_type, a.is_grantable
  FROM pg_namespace n, LATERAL aclexplode(coalesce(n.nspacl, acldefault('n', n.nspowner))) a
  LEFT JOIN pg_roles r ON r.oid = a.grantee WHERE n.nspname = 'public'
  UNION ALL
  SELECT CASE c.relkind WHEN 'S' THEN 'sequence' WHEN 'v' THEN 'view' ELSE 'table' END, n.nspname || '.' || c.relname, coalesce(r.rolname, 'PUBLIC'), a.privilege_type, a.is_grantable
  FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace, LATERAL aclexplode(coalesce(c.relacl, acldefault(CASE WHEN c.relkind = 'S' THEN 's'::"char" ELSE 'r'::"char" END, c.relowner))) a
  LEFT JOIN pg_roles r ON r.oid = a.grantee WHERE n.nspname = 'public' AND c.relkind IN ('r','p','v','m','S')
  UNION ALL
  SELECT 'column', n.nspname || '.' || c.relname || '.' || att.attname, coalesce(r.rolname, 'PUBLIC'), a.privilege_type, a.is_grantable
  FROM pg_attribute att JOIN pg_class c ON c.oid = att.attrelid JOIN pg_namespace n ON n.oid = c.relnamespace, LATERAL aclexplode(att.attacl) a
  LEFT JOIN pg_roles r ON r.oid = a.grantee WHERE n.nspname = 'public' AND att.attnum > 0 AND NOT att.attisdropped AND att.attacl IS NOT NULL
  UNION ALL
  SELECT 'function', n.nspname || '.' || p.proname || '(' || pg_get_function_identity_arguments(p.oid) || ')', coalesce(r.rolname, 'PUBLIC'), a.privilege_type, a.is_grantable
  FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace, LATERAL aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a
  LEFT JOIN pg_roles r ON r.oid = a.grantee WHERE n.nspname = 'public'
  UNION ALL
  SELECT 'default_acl', coalesce(n.nspname, '<GLOBAL>') || ':' || d.defaclobjtype::text || ':' || pg_get_userbyid(d.defaclrole), coalesce(r.rolname, 'PUBLIC'), a.privilege_type, a.is_grantable
  FROM pg_default_acl d LEFT JOIN pg_namespace n ON n.oid = d.defaclnamespace, LATERAL aclexplode(d.defaclacl) a
  LEFT JOIN pg_roles r ON r.oid = a.grantee WHERE d.defaclnamespace = 0 OR n.nspname = 'public'
),
q_grants AS (
  SELECT
    gs || ':' || obj AS k,
    encode(extensions.digest(convert_to(
      string_agg(grantee || ':' || privilege_type || ':' || is_grantable::text, ',' ORDER BY grantee, privilege_type, is_grantable),
      'UTF8'), 'sha256'), 'hex') AS h
  FROM raw_grants
  WHERE grantee IN ('PUBLIC', 'anon', 'authenticated', 'service_role')
  GROUP BY gs, obj
),
cats AS (
  SELECT '1_tables_views' AS category, count(*) AS obj_count, encode(extensions.digest(convert_to(coalesce(string_agg(k || '=' || h, E'\n' ORDER BY k), ''), 'UTF8'), 'sha256'), 'hex') AS category_sha256 FROM q_tables
  UNION ALL
  SELECT '2_columns', count(*), encode(extensions.digest(convert_to(coalesce(string_agg(k || '=' || h, E'\n' ORDER BY k), ''), 'UTF8'), 'sha256'), 'hex') FROM q_columns
  UNION ALL
  SELECT '3_constraints', count(*), encode(extensions.digest(convert_to(coalesce(string_agg(k || '=' || h, E'\n' ORDER BY k), ''), 'UTF8'), 'sha256'), 'hex') FROM q_constraints
  UNION ALL
  SELECT '4_indexes', count(*), encode(extensions.digest(convert_to(coalesce(string_agg(k || '=' || h, E'\n' ORDER BY k), ''), 'UTF8'), 'sha256'), 'hex') FROM q_indexes
  UNION ALL
  SELECT '5_functions', count(*), encode(extensions.digest(convert_to(coalesce(string_agg(k || '=' || h, E'\n' ORDER BY k), ''), 'UTF8'), 'sha256'), 'hex') FROM q_functions
  UNION ALL
  SELECT '6_triggers', count(*), encode(extensions.digest(convert_to(coalesce(string_agg(k || '=' || h, E'\n' ORDER BY k), ''), 'UTF8'), 'sha256'), 'hex') FROM q_triggers
  UNION ALL
  SELECT '7_policies', count(*), encode(extensions.digest(convert_to(coalesce(string_agg(k || '=' || h, E'\n' ORDER BY k), ''), 'UTF8'), 'sha256'), 'hex') FROM q_policies
  UNION ALL
  SELECT '8_grants', count(*), encode(extensions.digest(convert_to(coalesce(string_agg(k || '=' || h, E'\n' ORDER BY k), ''), 'UTF8'), 'sha256'), 'hex') FROM q_grants
)
SELECT category, obj_count, category_sha256 FROM cats
UNION ALL
SELECT
  '9_GLOBAL_CATALOG' AS category,
  sum(obj_count) AS obj_count,
  encode(extensions.digest(convert_to(string_agg(category || '=' || category_sha256, E'\n' ORDER BY category), 'UTF8'), 'sha256'), 'hex') AS category_sha256
FROM cats
ORDER BY category;

-- ============================================================================
-- PARTE 2: TSV por objeto. Mismos CTE de arriba (q_* , raw_grants, q_grants);
-- reemplazar `cats` y el SELECT final por:
--
-- SELECT '1_tables_views' AS category, k, h FROM q_tables
-- UNION ALL SELECT '2_columns', k, h FROM q_columns
-- UNION ALL SELECT '3_constraints', k, h FROM q_constraints
-- UNION ALL SELECT '4_indexes', k, h FROM q_indexes
-- UNION ALL SELECT '5_functions', k, h FROM q_functions
-- UNION ALL SELECT '6_triggers', k, h FROM q_triggers
-- UNION ALL SELECT '7_policies', k, h FROM q_policies
-- UNION ALL SELECT '8_grants', k, h FROM q_grants
-- ORDER BY 1, 2;
-- ============================================================================

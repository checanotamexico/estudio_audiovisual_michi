BEGIN;

DO $$
DECLARE
  v_column record;
  v_expected record;
BEGIN
  FOR v_expected IN
    SELECT * FROM (VALUES
      ('min_duration_sec', 'integer', 'NO', '45'),
      ('max_duration_sec', 'integer', 'NO', '120'),
      ('target_duration_sec', 'integer', 'NO', '90'),
      ('elevenlabs_voice_id', 'text', 'YES', NULL),
      ('master_image_r2_key', 'text', 'YES', NULL),
      ('base_loop_r2_key', 'text', 'YES', NULL)
    ) AS expected(column_name, data_type, is_nullable, column_default)
  LOOP
    SELECT data_type, is_nullable, column_default
      INTO v_column
    FROM information_schema.columns
    WHERE table_schema = 'public'
      AND table_name = 'characters'
      AND column_name = v_expected.column_name;

    IF NOT FOUND
       OR v_column.data_type IS DISTINCT FROM v_expected.data_type
       OR v_column.is_nullable IS DISTINCT FROM v_expected.is_nullable
       OR v_column.column_default IS DISTINCT FROM v_expected.column_default THEN
      RAISE EXCEPTION 'AG-FIX-002 schema: characters.% definition mismatch', v_expected.column_name;
    END IF;
  END LOOP;

  IF NOT (SELECT relrowsecurity FROM pg_class WHERE oid = 'public.characters'::regclass) THEN
    RAISE EXCEPTION 'AG-FIX-002 schema: RLS is disabled on public.characters';
  END IF;

  IF NOT has_column_privilege('authenticated', 'public.characters', 'min_duration_sec', 'SELECT')
     OR NOT has_column_privilege('service_role', 'public.characters', 'master_image_r2_key', 'SELECT') THEN
    RAISE EXCEPTION 'AG-FIX-002 grants: expected read grants are missing';
  END IF;

  IF has_column_privilege('authenticated', 'public.characters', 'min_duration_sec', 'INSERT')
     OR has_column_privilege('authenticated', 'public.characters', 'elevenlabs_voice_id', 'UPDATE')
     OR has_column_privilege('service_role', 'public.characters', 'base_loop_r2_key', 'UPDATE') THEN
    RAISE EXCEPTION 'AG-FIX-002 grants: new configuration columns must not be written directly';
  END IF;

  IF to_regclass('public.episodes') IS NOT NULL
     OR to_regclass('public.administrators') IS NOT NULL
     OR to_regtype('public.episode_status') IS NOT NULL
     OR to_regtype('public.admin_role') IS NOT NULL THEN
    RAISE EXCEPTION 'AG-FIX-002 cleanup: legacy tables or types remain';
  END IF;
END;
$$;

ROLLBACK;

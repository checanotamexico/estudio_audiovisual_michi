BEGIN;

DO $$
DECLARE
  v_publication_trigger record;
BEGIN
  IF EXISTS (
    SELECT 1 FROM pg_catalog.pg_trigger t
    JOIN pg_catalog.pg_class c ON c.oid = t.tgrelid
    JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public' AND c.relname = 'publications'
      AND t.tgname = 'trg_enforce_publication_approval' AND NOT t.tgisinternal
  ) THEN
    RAISE EXCEPTION 'AG-FIX-003: legacy trigger remains on publications';
  END IF;

  IF to_regprocedure('public.enforce_final_approval_gate()') IS NOT NULL THEN
    RAISE EXCEPTION 'AG-FIX-003: legacy function remains';
  END IF;

  IF to_regtype('public.capsule_status') IS NOT NULL
     OR to_regtype('public.news_status') IS NOT NULL
     OR to_regtype('public.publication_status') IS NOT NULL
     OR to_regtype('public.script_status') IS NOT NULL THEN
    RAISE EXCEPTION 'AG-FIX-003: one or more legacy status types remain';
  END IF;

  SELECT t.tgenabled, t.tgfoid INTO v_publication_trigger
  FROM pg_catalog.pg_trigger t
  JOIN pg_catalog.pg_class c ON c.oid = t.tgrelid
  JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
  WHERE n.nspname = 'public' AND c.relname = 'publications'
    AND t.tgname = 'trg_publications_rules' AND NOT t.tgisinternal;

  IF NOT FOUND
     OR v_publication_trigger.tgenabled = 'D'
     OR v_publication_trigger.tgfoid <> 'public.guard_publications_rules()'::regprocedure THEN
    RAISE EXCEPTION 'AG-FIX-003: repository publication guard is missing or disabled';
  END IF;

  IF to_regclass('public.episodes') IS NOT NULL OR to_regtype('public.episode_status') IS NOT NULL THEN
    RAISE EXCEPTION 'AG-FIX-003: test must not depend on legacy episodes objects';
  END IF;
END;
$$;

ROLLBACK;

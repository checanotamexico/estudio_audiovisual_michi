-- AG-FIX-002: ampliar configuracion del elenco y retirar tablas/enum de legado.
-- Los nombres antiguos se eliminan sin CASCADE: cualquier dependencia aborta la migración.

ALTER TABLE public.characters
  ADD COLUMN IF NOT EXISTS min_duration_sec integer NOT NULL DEFAULT 45,
  ADD COLUMN IF NOT EXISTS max_duration_sec integer NOT NULL DEFAULT 120,
  ADD COLUMN IF NOT EXISTS target_duration_sec integer NOT NULL DEFAULT 90,
  ADD COLUMN IF NOT EXISTS elevenlabs_voice_id text,
  ADD COLUMN IF NOT EXISTS master_image_r2_key text,
  ADD COLUMN IF NOT EXISTS base_loop_r2_key text;

-- authenticated conserva SELECT según la política RLS de administrador activo,
-- pero estas propiedades de configuración no se escriben directamente.
-- El INSERT de characters tampoco es usado por la aplicación y permitiría fijar
-- valores iniciales en las columnas nuevas sin una operación de dominio/RPC.
REVOKE INSERT ON public.characters FROM authenticated;
REVOKE UPDATE (
  min_duration_sec,
  max_duration_sec,
  target_duration_sec,
  elevenlabs_voice_id,
  master_image_r2_key,
  base_loop_r2_key
) ON public.characters FROM PUBLIC, anon, authenticated, service_role;

-- Policies manuales fuera del historial de migraciones dependen de administrators.
-- Retirarlas explícitamente permite eliminar la tabla legado sin CASCADE.
DROP POLICY IF EXISTS "Admin acceso news_items" ON public.news_items;
DROP POLICY IF EXISTS "Admin acceso capsules" ON public.capsules;
DROP POLICY IF EXISTS "Admin acceso publications" ON public.publications;
DROP POLICY IF EXISTS "Admin acceso cost_ledger" ON public.cost_ledger;

DROP TABLE IF EXISTS public.episodes;
DROP TABLE IF EXISTS public.administrators;

-- Sin CASCADE: Postgres cancela la migración si cualquier otro objeto depende
-- de estos tipos. El script entero es transaccional durante db reset/up.
DROP TYPE IF EXISTS public.episode_status;
DROP TYPE IF EXISTS public.admin_role;

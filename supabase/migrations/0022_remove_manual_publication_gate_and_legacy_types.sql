-- AG-FIX-003: retirar trigger manual obsoleto y tipos de estados legacy.
-- Se eliminan dependencias explícitas; nunca usar CASCADE.

DROP TRIGGER IF EXISTS trg_enforce_publication_approval ON public.publications;
DROP FUNCTION IF EXISTS public.enforce_final_approval_gate();
DROP TYPE IF EXISTS public.capsule_status, public.news_status,
  public.publication_status, public.script_status;

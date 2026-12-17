-- AG-ADM-001: allow multiple independently authenticated active administrators.
-- auth_user_id remains unique per profile; authorization remains scoped to auth.uid().
DROP INDEX IF EXISTS public.uq_admin_profiles_single_active_admin;


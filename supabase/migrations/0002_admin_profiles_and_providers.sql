-- 0002_admin_profiles_and_providers.sql
-- US-005 Anillo 1: Identidad de administrador único MVP, helpers de autorización y proveedores (2 tablas).

CREATE TABLE public.admin_profiles (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  auth_user_id uuid NOT NULL UNIQUE REFERENCES auth.users(id) ON DELETE RESTRICT,
  role text NOT NULL DEFAULT 'admin' CHECK (role = 'admin'),
  display_name text NOT NULL CHECK (length(trim(display_name)) > 0),
  timezone text NOT NULL DEFAULT 'America/Mexico_City' CHECK (length(trim(timezone)) > 0),
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- En MVP se garantiza como máximo un administrador activo.
CREATE UNIQUE INDEX uq_admin_profiles_single_active_admin
  ON public.admin_profiles (role)
  WHERE role = 'admin' AND is_active = true;

CREATE TRIGGER trg_admin_profiles_updated_at
  BEFORE UPDATE ON public.admin_profiles
  FOR EACH ROW
  EXECUTE FUNCTION public.set_updated_at();

CREATE OR REPLACE FUNCTION public.guard_admin_profiles_delete()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public
AS $$
BEGIN
  RAISE EXCEPTION 'No se permite eliminar perfiles de administrador; desactívalo con is_active = false.'
    USING ERRCODE = '42501';
END;
$$;

CREATE TRIGGER trg_admin_profiles_no_delete
  BEFORE DELETE ON public.admin_profiles
  FOR EACH ROW
  EXECUTE FUNCTION public.guard_admin_profiles_delete();

CREATE OR REPLACE FUNCTION public.is_active_admin()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
  SELECT
    public.current_jwt_role() = 'authenticated'
    AND auth.uid() IS NOT NULL
    AND EXISTS (
      SELECT 1
      FROM public.admin_profiles ap
      WHERE ap.auth_user_id = auth.uid()
        AND ap.role = 'admin'
        AND ap.is_active = true
    );
$$;

CREATE OR REPLACE FUNCTION public.current_admin_profile_id()
RETURNS uuid
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_admin_id uuid;
BEGIN
  IF public.current_jwt_role() <> 'authenticated' OR auth.uid() IS NULL THEN
    RETURN NULL;
  END IF;

  SELECT ap.id
    INTO v_admin_id
  FROM public.admin_profiles ap
  WHERE ap.auth_user_id = auth.uid()
    AND ap.role = 'admin'
    AND ap.is_active = true;

  RETURN v_admin_id;
END;
$$;

CREATE TABLE public.provider_configs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  capability text NOT NULL CHECK (
    capability IN (
      'research', 'text', 'image', 'voice', 'animation',
      'video', 'audio', 'editing', 'email', 'whatsapp'
    )
  ),
  provider_code text NOT NULL CHECK (length(trim(provider_code)) > 0),
  display_name text NOT NULL CHECK (length(trim(display_name)) > 0),
  model_or_profile text,
  priority_order int NOT NULL DEFAULT 1 CHECK (priority_order >= 1),
  integration_stage text NOT NULL DEFAULT 'designed' CHECK (
    integration_stage IN ('designed', 'configured', 'tested', 'production')
  ),
  non_secret_config jsonb NOT NULL DEFAULT '{}'::jsonb,
  is_active boolean NOT NULL DEFAULT false,
  updated_by uuid REFERENCES public.admin_profiles(id) ON DELETE RESTRICT,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (capability, provider_code, priority_order)
);

CREATE TRIGGER trg_provider_configs_updated_at
  BEFORE UPDATE ON public.provider_configs
  FOR EACH ROW
  EXECUTE FUNCTION public.set_updated_at();

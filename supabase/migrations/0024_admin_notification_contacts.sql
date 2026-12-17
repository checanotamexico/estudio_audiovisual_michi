-- 0024_admin_notification_contacts.sql
-- AUDIT_REPORT P2 / PRD v1.0 (Notificaciones): destinatarios de alertas operativas para los
-- 2 administradores activos con paridad total: Propietario y Administradora Adjunta
-- (Tisbe Ximena Lomelín).
--   * WhatsApp (Meta Cloud API) · alerta crítica 06:45 AM America/Mexico_City.
--   * Correo (Resend) · reporte diario 20:00 PM America/Mexico_City.
--
-- Modelo de seguridad:
--   1. Sin datos personales en la migración: el repositorio es público (ADR-0004 §5). El alta de los
--      contactos reales la hace service_role desde un canal operativo N3 (plantilla al final, comentada).
--   2. Máximo 2 destinatarios activos: uno por rol ('propietario', 'administradora_adjunta').
--   3. Un contacto solo puede estar activo si su admin_profiles.is_active = true.
--   4. RLS: cada administrador activo solo lee/edita SU propio contacto; anon/PUBLIC sin acceso.
--      El rol de notificación y la vinculación con admin_profiles son inmutables para authenticated.
--   5. Sin DELETE: se desactiva con is_active = false (mismo criterio que admin_profiles).
--   6. WhatsApp exige opt-in registrado (whatsapp_opt_in_at) para habilitar alertas (política de Meta).
--   7. Lectura para el monitor (cron) solo vía service_role con list_active_notification_recipients().

CREATE TABLE public.admin_notification_contacts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  admin_profile_id uuid NOT NULL UNIQUE REFERENCES public.admin_profiles(id) ON DELETE RESTRICT,
  notification_role text NOT NULL CHECK (
    notification_role IN ('propietario', 'administradora_adjunta')
  ),
  email text NOT NULL CHECK (
    length(email) BETWEEN 6 AND 254
    AND email = lower(btrim(email))
    AND email ~ '^[a-z0-9._%+-]+@[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$'
  ),
  whatsapp_e164 text NOT NULL CHECK (whatsapp_e164 ~ '^\+[1-9][0-9]{7,14}$'),
  email_reports_enabled boolean NOT NULL DEFAULT true,
  whatsapp_alerts_enabled boolean NOT NULL DEFAULT true,
  whatsapp_opt_in_at timestamptz,
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT chk_admin_notification_contacts_whatsapp_opt_in
    CHECK (NOT whatsapp_alerts_enabled OR whatsapp_opt_in_at IS NOT NULL)
);

COMMENT ON TABLE public.admin_notification_contacts IS
  'Destinatarios de alertas WhatsApp (06:45) y reportes Resend (20:00) de los 2 administradores activos (Propietario y Administradora Adjunta). PII: sin seed en Git; alta vía service_role.';

-- Como máximo un contacto activo por rol ⇒ máximo 2 destinatarios activos.
CREATE UNIQUE INDEX uq_admin_notification_contacts_active_role
  ON public.admin_notification_contacts (notification_role)
  WHERE is_active = true;

CREATE TRIGGER trg_admin_notification_contacts_updated_at
  BEFORE UPDATE ON public.admin_notification_contacts
  FOR EACH ROW
  EXECUTE FUNCTION public.set_updated_at();

-- Integridad: vinculación/rol inmutables y contacto activo solo para administradores activos.
CREATE OR REPLACE FUNCTION public.guard_admin_notification_contacts()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public
AS $$
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF NEW.admin_profile_id IS DISTINCT FROM OLD.admin_profile_id
       OR NEW.notification_role IS DISTINCT FROM OLD.notification_role THEN
      RAISE EXCEPTION 'admin_profile_id y notification_role son inmutables; desactiva el contacto y registra uno nuevo.'
        USING ERRCODE = '42501';
    END IF;
  END IF;

  IF NEW.is_active AND NOT EXISTS (
    SELECT 1
    FROM public.admin_profiles ap
    WHERE ap.id = NEW.admin_profile_id
      AND ap.role = 'admin'
      AND ap.is_active = true
  ) THEN
    RAISE EXCEPTION 'Solo un administrador activo puede tener un contacto de notificación activo.'
      USING ERRCODE = '23514';
  END IF;

  RETURN NEW;
END;
$$;

CREATE TRIGGER trg_admin_notification_contacts_guard
  BEFORE INSERT OR UPDATE ON public.admin_notification_contacts
  FOR EACH ROW
  EXECUTE FUNCTION public.guard_admin_notification_contacts();

CREATE OR REPLACE FUNCTION public.guard_admin_notification_contacts_delete()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public
AS $$
BEGIN
  RAISE EXCEPTION 'No se permite eliminar contactos de notificación; desactívalo con is_active = false.'
    USING ERRCODE = '42501';
END;
$$;

CREATE TRIGGER trg_admin_notification_contacts_no_delete
  BEFORE DELETE ON public.admin_notification_contacts
  FOR EACH ROW
  EXECUTE FUNCTION public.guard_admin_notification_contacts_delete();

-- Destinatarios efectivos por canal para el monitor (solo service_role).
-- SECURITY INVOKER: service_role ya tiene SELECT explícito sobre ambas tablas.
CREATE OR REPLACE FUNCTION public.list_active_notification_recipients(p_channel text)
RETURNS TABLE (
  admin_profile_id uuid,
  notification_role text,
  display_name text,
  email text,
  whatsapp_e164 text
)
LANGUAGE sql
STABLE
SET search_path = pg_catalog, public
AS $$
  SELECT c.admin_profile_id, c.notification_role, ap.display_name, c.email, c.whatsapp_e164
  FROM public.admin_notification_contacts c
  JOIN public.admin_profiles ap ON ap.id = c.admin_profile_id
  WHERE c.is_active = true
    AND ap.is_active = true
    AND ap.role = 'admin'
    AND (
      (p_channel = 'email' AND c.email_reports_enabled = true)
      OR (p_channel = 'whatsapp' AND c.whatsapp_alerts_enabled = true AND c.whatsapp_opt_in_at IS NOT NULL)
    )
  ORDER BY c.notification_role;
$$;

-- =============================================================================
-- Capa A: privilegios mínimos (revoca los privilegios por defecto de Supabase)
-- =============================================================================

REVOKE ALL ON public.admin_notification_contacts FROM PUBLIC, anon, authenticated, service_role;

GRANT SELECT ON public.admin_notification_contacts TO authenticated;
GRANT UPDATE (email, whatsapp_e164, email_reports_enabled, whatsapp_alerts_enabled, whatsapp_opt_in_at)
  ON public.admin_notification_contacts TO authenticated;

GRANT SELECT, INSERT ON public.admin_notification_contacts TO service_role;
GRANT UPDATE (email, whatsapp_e164, email_reports_enabled, whatsapp_alerts_enabled, whatsapp_opt_in_at, is_active)
  ON public.admin_notification_contacts TO service_role;

REVOKE ALL ON FUNCTION
  public.guard_admin_notification_contacts(),
  public.guard_admin_notification_contacts_delete(),
  public.list_active_notification_recipients(text)
FROM PUBLIC, anon, authenticated, service_role;

GRANT EXECUTE ON FUNCTION public.list_active_notification_recipients(text) TO service_role;

-- =============================================================================
-- Capa B: RLS (authenticated solo sobre su propio contacto; service_role usa BYPASSRLS)
-- =============================================================================

ALTER TABLE public.admin_notification_contacts ENABLE ROW LEVEL SECURITY;

CREATE POLICY admin_notification_contacts_select_own ON public.admin_notification_contacts
  FOR SELECT TO authenticated
  USING (public.is_active_admin() AND admin_profile_id = public.current_admin_profile_id());

CREATE POLICY admin_notification_contacts_update_own ON public.admin_notification_contacts
  FOR UPDATE TO authenticated
  USING (public.is_active_admin() AND admin_profile_id = public.current_admin_profile_id())
  WITH CHECK (public.is_active_admin() AND admin_profile_id = public.current_admin_profile_id());

-- =============================================================================
-- Plantilla de alta operativa (N3 · ejecutar con service_role fuera de Git; NO descomentar aquí).
-- Sustituye los marcadores <...>; los teléfonos van en formato E.164 (ej. +52 + 10 dígitos).
-- =============================================================================
-- INSERT INTO public.admin_notification_contacts
--   (admin_profile_id, notification_role, email, whatsapp_e164, whatsapp_opt_in_at)
-- VALUES
--   ('<ADMIN_PROFILE_ID_PROPIETARIO>', 'propietario', '<correo-propietario>', '<+52XXXXXXXXXX>', now()),
--   ('<ADMIN_PROFILE_ID_TISBE>', 'administradora_adjunta', '<correo-tisbe>', '<+52XXXXXXXXXX>', now());
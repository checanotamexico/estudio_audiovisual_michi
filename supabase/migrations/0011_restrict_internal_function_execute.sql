-- 0011_restrict_internal_function_execute.sql
-- Security hardening: keep the approval-package hash helper private.
--
-- compute_approval_package_sha256() is called by the SECURITY DEFINER RPC
-- create_and_seal_approval_package(). It is not an application RPC and is not
-- referenced by trigger functions. The SECURITY DEFINER owner can still invoke it.
-- Other SECURITY DEFINER helpers remain executable by authenticated for now
-- because existing invoker-context trigger functions call them; revoking them
-- without redesigning those trigger paths would break editorial workflows.

REVOKE ALL ON FUNCTION public.compute_approval_package_sha256(uuid)
  FROM PUBLIC, anon, authenticated, service_role;

DO $$
BEGIN
  IF has_function_privilege('anon', 'public.compute_approval_package_sha256(uuid)', 'EXECUTE')
     OR has_function_privilege('authenticated', 'public.compute_approval_package_sha256(uuid)', 'EXECUTE')
     OR has_function_privilege('service_role', 'public.compute_approval_package_sha256(uuid)', 'EXECUTE') THEN
    RAISE EXCEPTION 'compute_approval_package_sha256(uuid) remains executable by an untrusted/client role';
  END IF;

  IF NOT has_function_privilege('authenticated', 'public.create_and_seal_approval_package(uuid,jsonb)', 'EXECUTE') THEN
    RAISE EXCEPTION 'The authenticated approval-package RPC lost its required EXECUTE privilege';
  END IF;
END;
$$;

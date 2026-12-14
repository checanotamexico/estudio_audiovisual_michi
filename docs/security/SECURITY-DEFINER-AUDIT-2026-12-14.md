# Auditoría de funciones SECURITY DEFINER — 2026-12-14

## Alcance

La revisión del catálogo remoto identificó 14 funciones SECURITY DEFINER con EXECUTE para `authenticated`. Ninguna de las 14 era ejecutable por `anon`. Todas tenían `search_path = pg_catalog, public`.

## Decisión técnica

No se revocan permisos en bloque. La inspección de las migraciones 0004, 0007 y 0008 mostró que seis helpers se invocan desde funciones de trigger que operan en contexto del invocador. Revocar EXECUTE a `authenticated` sin cambiar primero esos caminos rompería operaciones editoriales legítimas.

Se identifica un helper que sí puede quedar privado sin alterar esos flujos:

- `compute_approval_package_sha256(uuid)`: es invocado por la RPC `create_and_seal_approval_package(uuid,jsonb)`, que es SECURITY DEFINER. No se encontró dependencia desde triggers ni necesidad de llamada directa desde la aplicación. La migración 0011 retira EXECUTE de PUBLIC, anon, authenticated y service_role; el propietario de la función conserva su capacidad inherente de ejecución.

Se conservan temporalmente los permisos de los helpers usados por triggers, las dos funciones de identidad/RLS y las cinco RPC administrativas. Cada una requiere una revisión posterior de su cadena de llamadas y de sus políticas.

## Validaciones incluidas

La migración falla de forma explícita si:
- anon, authenticated o service_role conservan EXECUTE sobre el helper privado;
- authenticated pierde EXECUTE sobre la RPC pública de sellado de paquetes.

## Pendientes de seguridad

- Revisar individualmente las seis funciones helper invocadas desde triggers y documentar la cadena de privilegios.
- Confirmar el uso previsto de `create_and_seal_approval_package` y su autorización administrativa.
- Resolver la advertencia de Supabase Auth sobre protección contra contraseñas comprometidas desde la configuración del proyecto.
- Repetir Security Advisor después de aplicar la migración; no se espera que desaparezcan los avisos legítimos restantes.

## Seguridad operacional

Esta rama solo propone una migración versionada. No modifica el proyecto Supabase remoto, no altera `main` y no realiza despliegues.

# ADR-0002 — Mutaciones del rundown centralizadas en RPC `SECURITY DEFINER`

- **Estado:** Aceptado por el propietario · **Fecha de aprobación:** 2026-12-17 · **Fecha del ADR:** 2026-12-16
- **Relacionado:** DEC-020 (Alternativa A), PEND-20-01, `0020_scripts_and_rundown_editorial.sql`

## Contexto
La escaleta (`rundown_segments`) debe sumar exactamente 900 s y respetar reglas de apertura, cierre y bloqueo. Con escritura directa a tablas, esas reglas dependerían de cada cliente y serían propensas a carreras.

## Decisión
Toda mutación del rundown pasa por cuatro RPC `SECURITY DEFINER`: `create_edition_rundown_segment`, `update_edition_rundown_segment`, `delete_edition_rundown_segment` y `reorder_edition_rundown_segments`. `EXECUTE` solo para `postgres` y `authenticated` (no `PUBLIC`, `anon` ni `service_role`); `search_path` fijo; cada RPC valida identidad con `is_active_admin()` / `current_admin_profile_id()`; bloqueo por niveles (`editions` → `rundown_segments`).

## Consecuencias
- (+) Reglas editoriales e invariantes en un único punto; concurrencia serializada.
- (−) `FORCE RLS` está en `false`: las funciones se saltan la RLS, por lo que **la validación de identidad dentro de cada RPC es obligatoria** y debe cubrirse con pruebas negativas.
- (−) El linter de Supabase seguirá avisando de RPC `SECURITY DEFINER` expuestas a `authenticated` (aceptado).

## Alternativas descartadas
Escritura directa con políticas RLS por fila (no expresa bien las invariantes agregadas de 900 s).

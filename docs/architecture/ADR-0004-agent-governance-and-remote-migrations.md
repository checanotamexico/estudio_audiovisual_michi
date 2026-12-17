# ADR-0004 — Gobernanza de agentes (N0–N3) y migraciones remotas

- **Estado:** Aceptado por el propietario · **Fecha de aprobación:** 2026-12-17 · **Fecha del ADR:** 2026-12-16
- **Relacionado:** `AGENTS.md`, `docs/ops/migrations-log.md`, hallazgos G-1..G-7

## Contexto
Los agentes tuvieron capacidad técnica de fusionar a `main` (cada merge despliega a producción en Vercel) y de aplicar migraciones al remoto desde el CLI; la separación de niveles dependía de la convención. `main` exige PR y CI pero 0 aprobaciones; el repositorio es público.

## Decisión
1. Niveles N0 (lectura), N1 (local), N2 (push/PR sin fusionar) y N3 (merge a `main`, migraciones remotas, despliegue a producción, variables de entorno, publicaciones) definidos en `AGENTS.md`; N3 solo con aprobación humana explícita.
2. Toda migración remota se registra en `docs/ops/migrations-log.md` (fecha, ticket, quién, aprobación, SHA-256).
3. Los agentes son efímeros: al terminar su sesión se **revocan** sus credenciales (GitHub, Supabase, Vercel) y se rotan claves que hayan podido quedar en su entorno.
4. Evolución recomendada: workflow de migraciones con GitHub Environment `production-db` y revisor obligatorio; `Supabase Migration Validation` como check obligatorio; base de datos separada para previews.
5. El repositorio es público: prohibido commitear secretos, rutas locales con usuario o identificadores internos.

**Acción operativa pendiente:** el propietario indicó revocar las credenciales de los agentes que ya terminaron. La aceptación de este ADR no acredita la revocación: ejecutarla requiere acceso a los proveedores de GitHub, Supabase y Vercel (operación N3) y no se realiza en este PR N2. Registrar la fecha y resultado en el inventario operativo cuando el propietario la ejecute.

## Consecuencias
- (+) Superficie de riesgo explícita y revocable. (−) Mientras no exista el workflow del punto 4, N3 se sostiene por procedimiento, no por control técnico.

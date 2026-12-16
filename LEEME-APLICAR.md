# Paquete Etapa 0 + dictamen Etapa 1 — cómo aplicarlo

Contenido (rutas relativas a la raíz del repositorio):

| Archivo | Acción |
|---|---|
| `AGENTS.md` | **Reemplaza** el de `main` tras fusionar el PR #39 (versión ajustada: prohíbe leer `.env*`, reglas 6–8) |
| `docs/ops/migrations-log.md` | Nuevo |
| `docs/evidence/etapa-0/README.md`, `catalog-hash-query.sql` | Nuevos |
| `docs/governance/ETAPA-1-DICTAMEN.md`, `PLAN-MAESTRO-v1.1-CAMBIOS.md` | Nuevos |
| `docs/architecture/ADR-0002..0004-*.md` | Nuevos (estado "Propuesto") |

## Pasos (en tu equipo; requieren tu aprobación: merge a `main` = N3)
1. En GitHub, revisa y **fusiona el PR #39** (CI verde). Eso desplegará a producción y aplicará el cambio de variables de Vercel.
2. En `C:\estudio_audiovisual_michi`:
   ```
   git fetch origin && git checkout main && git pull
   git checkout -b docs/etapa-0-1-gobernanza
   ```
3. Descomprime este zip **sobre la raíz del repo** (sobrescribe `AGENTS.md`).
4. (Opcional) copia a `docs/evidence/etapa-0/` los TSV de hashes y logs de las carpetas locales de los agentes. **Revisa que no contengan rutas con tu usuario, secretos ni IDs de equipo** (repo público).
5. `git add -A && git commit -m "docs(governance): evidencia etapa 0, dictamen etapa 1, ADR propuestos y AGENTS.md ajustado"`
6. `git push -u origin docs/etapa-0-1-gobernanza`, abre el PR hacia `main`, espera `Quality & Build` en verde y fusiónalo tú.

## Antes de nada (urgente): salida de los agentes
- GitHub → Settings → Applications: revocar la autorización de Antigravity/Gemini y eliminar tokens personales que hayan creado.
- Supabase → Account → Access Tokens: revocar el token del MCP; rotar la contraseña de la base de datos y la `service_role` si estuvieron en su entorno; `supabase logout`.
- Vercel → Settings → Tokens/Integrations: revocar los del agente.
- Revisar `.env.local` y las carpetas locales de los agentes por claves copiadas.

## Después
Firmar el §6 del dictamen (decisiones del propietario) y obtener la auditoría independiente (Anexo A del dictamen) con un agente distinto del implementador.

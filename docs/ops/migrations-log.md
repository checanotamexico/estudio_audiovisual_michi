# Registro de migraciones remotas

> Proyecto Supabase remoto: `wfohhnghckeddzcmshbe`. Toda migración remota es **N3** (ver `AGENTS.md`, regla 7).

## Estado a 2026-12-15 (línea base de la Etapa 0)

- Las 20 migraciones `0001`–`0020` fueron aplicadas al remoto por el agente **Antigravity mediante el CLI de Supabase** (confirmado por el propietario del producto). La fecha exacta de aplicación **no quedó registrada**: la tabla `supabase_migrations.schema_migrations` no tiene columna de fecha y sus columnas `created_by`, `idempotency_key` y `rollback` están vacías.
- Verificación de contenido (tickets AG-000-03 y AG-000-08): el contenido remoto coincide con el repositorio en las 20 migraciones (SHA-256 normalizado) y el catálogo del esquema `public` coincide hash por hash (2.004 objetos, hash global en `docs/evidence/etapa-0/README.md`). El arquitecto recalculó los 20 hashes sobre el árbol de `main` (`0de2082`) y coinciden.

**Normalización del hash:** `\r\n`→`\n`; eliminar espacios al final de línea y líneas en blanco redundantes (`[ \t]*\n([ \t]*\n)*`→`\n`); `trim`; SHA-256 sobre UTF-8. Es una comparación con pérdida de formato (no detecta diferencias de solo espacios o líneas en blanco).

| Versión | Nombre | SHA-256 normalizado |
|---|---|---|
| `0001` | `extensions_and_core_functions` | `55038a61e25810752890d01dfe8b780933ec4ea3db2b35a6d5ea3284d7b0a3dd` |
| `0002` | `admin_profiles_and_providers` | `c8683a4405d2ccea8c5e515888aba4a68d2d1f3c0f558319b6d6ce6fe9f69428` |
| `0003` | `audit_events_and_media_assets_base` | `9368149b8c2546f2b0f6cf3be41cad618db93d3e75114db36bb5b10e892bdf43` |
| `0004` | `characters_and_doc06_governance` | `e209521207d04b27d16093cc91db327045168371670059e59e5f8634c3fffa99` |
| `0005` | `editorial_desk_and_verifications` | `f2bc6b55d1f29a59c3824c15e6f0f1dd2ad7aa7a20d5c853c86d0882f16c6596` |
| `0006` | `editions_rundown_jobs_and_scripts` | `415de025059450c1480e5783301cebc518503c5ca5ed6ff42f8f62210a83227c` |
| `0007` | `capsules_deliverables_and_qa` | `91be8206f60399e2c62c1f9b332ff2c452a0aefbe04ecd400823184bfd4b120a` |
| `0008` | `approvals_packages_and_publications` | `05a1c49405332f7fbf62b4f448a4ef8d455de89af3ac1f8a78d5e001a418085a` |
| `0009` | `security_privileges_rls_ring1_and_views` | `d31ba2fdf145286cb6a0026400d4cf532d35511aede749a71c2e9fb174d528d4` |
| `0010` | `intelligent_operations_ring2` | `6c6010ee8776b81a0c60de47a8f57e75a3f70b335ca248887c997b15db56349d` |
| `0011` | `restrict_internal_function_execute` | `9b11560a8a6630ef5a9df7edf33eae12ef7f6daa79e63ab0996fb0591d042bdb` |
| `0012` | `rls_security_hardening` | `7d1c9d1756cf289e455e4f86f813cbfdeff5736b0aea57cf18ee2eb3b7dba8ba` |
| `0013` | `editorial_dossier_traceability` | `413d68a3cbdaf0575d3472f88ccd88dbcccbd19ded21e7bcc28a9179942f795f` |
| `0014` | `news_research_collection` | `3d49b665243271ea9406fadd9e73d9fd3a3a4775b36a14ebed26c5b5ab8267e1` |
| `0015` | `editorial_evaluation` | `54fd22eb97fc2a89720e8e03c28052edeaa861998cb197a1e29ab1485376a93f` |
| `0016` | `source_verification_reports` | `fc53907c14e94e7ae27bc931cae8912d0437f57f83944403a13691027de5ce2e` |
| `0017` | `no_filler_rundown_control` | `53afedb8908b22fe9f9f3f78e8bb9ee60eac97450ab6c1b3fcb4d1a2fe8d5281` |
| `0018` | `studio_environments_and_props` | `e1bb2dd2919bef954a840b7e12d37d977c2f710839286ad62526dfddb6ca1a27` |
| `0019` | `editorial_updates_and_corrections` | `dc8aac6f13fcd95538cf13e82677c897c79d37048d09c99e56836cc1bcbee20f` |
| `0020` | `scripts_and_rundown_editorial` | `a9aa4723d001c567a090eea090a0755d31b05194bcdfcf671a4146172ed7aee8` |

## Registro de nuevas aplicaciones remotas

| Fecha (UTC) | Migración | Ticket | Aplicada por | Aprobada por | SHA-256 normalizado | Notas |
|---|---|---|---|---|---|---|
| 2026-12-17 UTC (fecha de calendario; hora exacta no registrada; 2026-12-16 en America/Mexico_City) | `0021` (`remove_legacy_episode_admin`) | AG-FIX-002 / AG-FIX-002c | Propietario del producto, desde su terminal; confirmó el aviso del CLI | Propietario del producto | `47b99a7eadc04ba0b6f2fb7f01c266f6bd75320ae5e98e0b244f77d831ff7bd1` | PR #51 y #52. Primer intento falló con `2BP01` al eliminar `administrators` por cuatro policies manuales; la transacción se revirtió y 0021 no quedó aplicada. Reintento posterior exitoso tras retirar explícitamente dichas policies, sin `CASCADE`. Verificación posterior por catálogos: migración `0021` presente; `episodes` y `administrators` ausentes; `authenticated` sin `INSERT` en `characters`; 0 policies con nombre `Admin acceso %`. Respaldo previo: no se hizo. Dry-run posterior: sin migraciones pendientes; salida literal a continuación. |
| 2026-12-17 (hora exacta no registrada) | `0022` (`remove_manual_publication_gate_and_legacy_types`) | AG-FIX-003 | Propietario del producto | No especificado en la evidencia recibida | `d36a10c97d729d5ad04d720f8d203c3600857994743e5b86ffff5088dbad7440` | Aplicación y verificación consignadas en `docs/governance/ETAPA-1-DICTAMEN.md` v3 §2. Se generó respaldo previo de esquema y datos, fuera del repositorio, antes de la aplicación; ubicación bajo resguardo del propietario. Tras 0022 se verificó que `trg_publications_rules` y `trg_publications_updated_at` siguen activos y que `trg_enforce_publication_approval`, `enforce_final_approval_gate()` y los tipos legacy retirados no existen. |

### Dry-run posterior de 0021

Comando ejecutado sin aplicar cambios ni actualizar Vault:

```text
npx supabase db push --dry-run --skip-vault --remote=wfohhnghckeddzcmshbe
```

Salida literal:

```text
Target: project wfohhnghckeddzcmshbe
Initialising login role...
DRY RUN: migrations will *not* be pushed to the database.
{"upToDate":true,"dryRun":true,"migrations":[],"seeds":[],"roles":[],"message":"Remote database is up to date.","target":{"kind":"linked","project_ref":"wfohhnghckeddzcmshbe","environment":"unverified"}}
```

# AG-FIX-002: alineación con el esquema versionado

## Migración 0021

`0021_remove_legacy_episode_admin.sql` añade los seis campos solicitados a `characters`, conserva la lectura según los grants existentes y RLS de administrador activo, y revoca el INSERT directo y el UPDATE de esas columnas para roles de aplicación. No hay RPC actual para editarlas; se mantienen de solo lectura desde la API hasta diseñar una operación de dominio. Elimina `episodes`, `administrators`, `episode_status` y `admin_role` sin `CASCADE`; cualquier dependencia bloquea la transacción.

## Código retirado o adaptado

- `/personajes` redirige al estudio versionado `/admin/personajes`. DOC-06 usa `record_character_initial_approval` con el `character_version_id` obligatorio. La carga legado está desactivada; se registran activos/versiones mediante la interfaz `/admin`.
- `/aprobacion` redirige a `/admin/aprobaciones`, cuyo flujo registra decisiones mediante RPC. La acción antigua que mutaba `episodes` se retiró.
- El publisher se desactiva: las migraciones no exponen una RPC para reclamar, despachar y reconciliar publicaciones con confirmación de canal. No cambia estados directamente.
- `worker/render-episode.js` se desactiva hasta adaptarlo a `editions`, `rundown_segments`, `capsule_versions`, `deliverable_versions` y los controles de jobs. El worker previo mutaba estados legado directamente.
- El cron `/api/cron/monitor` valida `CRON_SECRET` y devuelve 503. `admin_profiles` no contiene contactos de alerta y el modelo no tiene un sustituto aprobado para esos destinatarios. El workflow deja de invocar ese monitor.
- Los registros existentes de `cost_ledger` usan `provider_config_id`, `production_job_id`, `process_type`, `usage_units`, `unit_type` y `cost_usd`, vía cliente servidor privilegiado y best-effort. No escribe estados editoriales.

## Límites de verificación

La validación en Supabase local comprueba el esquema limpio y las dependencias definidas por migraciones. No se inspeccionan tablas manuales ni dependencias del proyecto remoto; los `DROP` sin `CASCADE` hacen que cualquier dependencia allí aborte la migración. La migración no se aplica en producción.

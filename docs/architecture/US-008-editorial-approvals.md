# US-008 · Aprobaciones Editoriales y Bloqueo de Versiones

- **Historia de usuario:** US-008 (Prioridad P0 · EP-01)
- **Rama:** `feature/us-008-editorial-approvals`
- **Regla de negocio innegociable:** si el administrador no está disponible, la producción puede continuar generando versiones en espera (`awaiting_approval`), pero **ningún contenido se publica sin aprobación final expresa** vinculada a la entidad, identificador de versión, número de versión y hash SHA-256 exactos.

---

## 1. Arquitectura de control en profundidad

El flujo editorial combina el modelo endurecido de PostgreSQL/Supabase (`0007`–`0012`) con controles de aplicación en servidor y UI:

1. **Interfaz administrativa de revisión (`/admin/aprobaciones`):**
   - Protegida por `src/proxy.ts`, `src/app/admin/layout.tsx` y `requireAdminSession()` en `src/app/admin/aprobaciones/page.tsx`.
   - Muestra entregables pendientes, aprobados vigentes, historial de versiones (incluidas versiones superadas/invalidadas y rechazadas), paquetes sellados (`approval_packages`), libro mayor inmutable (`editorial_approvals`) y bitácora de auditoría (`audit_events`).
   - Expone en cada tarjeta de entregable los 6 atributos de trazabilidad: entidad (`deliverable_versions`), identificador UUID de versión, número de versión (`vN`), hash SHA-256 exacto de 64 hex, administrador que decidió y fecha/hora exacta.

2. **Operaciones exclusivas mediante funciones autorizadas (RPCs):**
   - **Aprobar / Rechazar / Excepción QA:** `recordEditorialDecisionAction` y `POST /api/admin/approvals/decisions` invocan exclusivamente `public.record_editorial_decision(...)` usando el cliente SSR con RLS (`createSupabaseServerClient()`).
   - **Revocar:** `revokeEditorialApprovalAction` y `POST /api/admin/approvals/revoke` invocan exclusivamente `public.revoke_editorial_approval(...)` con motivo obligatorio.
   - Ningún archivo editorial importa `createSupabaseAdminClient` ni `SUPABASE_SERVICE_ROLE_KEY`.

3. **Bloqueo por versión, hash SHA-256 e invalidación ante nueva versión:**
   - `resolveDeliverableStreamStates()` agrupa cada flujo por `(edition_id, deliverable_kind, platform_channel ?? 'master', format_contract)` y determina la versión más reciente.
   - Al existir una versión `v(N+1)`, la versión anterior `vN` queda marcada como **superada/invalidada (`SUPERSEDED_BY_NEW_VERSION`)**: su aprobación previa deja de habilitar la publicación y no puede reutilizarse para `v(N+1)`.
   - `v(N+1)` inicia obligatoriamente en `awaiting_approval` sin `final_approval_id` (en DB y en aplicación) y requiere una nueva aprobación humana expresa sobre su propio ID, número de versión y SHA-256.

4. **Protección anti-worker / anti-IA:**
   - **Base de datos:** `service_role` y `anon` carecen de `EXECUTE` sobre `record_editorial_decision` y `revoke_editorial_approval`, no pueden escribir en `editorial_approvals` ni mutar columnas de aprobación, y `is_active_admin()` / `current_admin_profile_id()` rechazan explícitamente `service_role` incluso con spoofing de JWT (`SEC-05`).
   - **Aplicación:** `assertHumanAdminActor()` y `detectForbiddenAutomationActor()` bloquean actores `worker`, `ai`, `system`, `service_role`, anónimos y encabezados de automatización (`x-worker-id`, `x-ai-agent`, `x-service-role`, `x-actor-type`) con `403 WORKER_APPROVAL_FORBIDDEN`.

5. **Compuerta de publicación y auditoría (`POST /api/admin/publications/authorize`):**
   - `evaluatePublicationGate()` y `executeGuardedPublicationAuthorization()` verifican: actor humano activo, versión no rechazada, ausencia de nueva versión posterior, aprobación final expresa y no revocada, coincidencia exacta de versión y SHA-256, propuesta aprobada en ediciones especiales, QA sin bloqueantes sin excepción, y vigencia DOC-06.
   - Cada decisión editorial registra su evento en `public.audit_events` dentro de las RPCs; además, los intentos bloqueados de publicación se registran como `editorial.publication_blocked` y las autorizaciones válidas como `editorial.publication_authorized`.

---

## 2. Rutas y módulos principales

| Ruta / Archivo | Responsabilidad |
| --- | --- |
| `src/lib/editorial/types.ts` | Contratos tipados de entregables, aprobaciones, paquetes, auditoría y compuerta de publicación |
| `src/lib/editorial/approval.ts` | Reglas puras de negocio: `canPublish`, `assertHumanAdminActor`, `resolveDeliverableStreamStates`, `evaluatePublicationGate`, `evaluateDeliverableActionEligibility` |
| `src/lib/editorial/validation.ts` | Esquemas Zod (`recordEditorialDecisionSchema`, `revokeEditorialApprovalSchema`, `authorizePublicationSchema`), parsers de `FormData` y mapeo seguro de errores PostgreSQL |
| `src/lib/editorial/server.ts` | Servicio server-only (SSR + RLS) para consultar entregables, ejecutar RPCs autorizadas y aplicar la compuerta de publicación auditada |
| `src/lib/editorial/http.ts` | Guardia común de API administrativa y bloqueo de encabezados de worker/IA |
| `src/app/admin/aprobaciones/page.tsx` | Página SSR protegida de revisión de entregables pendientes |
| `src/app/admin/aprobaciones/actions.ts` | Server Actions para aprobar, rechazar y revocar decisiones |
| `src/app/api/admin/approvals/route.ts` | `GET` cola de entregables pendientes, libro mayor y auditoría |
| `src/app/api/admin/approvals/decisions/route.ts` | `POST` registro de decisiones vía `record_editorial_decision` |
| `src/app/api/admin/approvals/revoke/route.ts` | `POST` revocación vía `revoke_editorial_approval` |
| `src/app/api/admin/publications/authorize/route.ts` | `POST` compuerta estricta de autorización de publicación |
| `src/components/editorial/EditorialApprovalsBoard.tsx` | Tablero interactivo con filtros, paquetes sellados, libro mayor y bitácora |
| `src/components/editorial/DeliverableDecisionCard.tsx` | Tarjeta de revisión por versión con SHA-256, estado de bloqueo y controles |
| `src/lib/editorial/approval.test.ts` | Pruebas unitarias de reglas editoriales, SHA-256, superación de versiones y actores |
| `src/lib/editorial/editorial-workflow.test.ts` | Pruebas integrales de API, Server Actions, intentos de publicación bloqueados, anti-worker y contratos SQL |

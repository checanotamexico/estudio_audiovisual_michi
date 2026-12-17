# US-020 — matriz de ejecución de aceptación

Origen: sección 3 de `docs/product/US-020-ACCEPTANCE-TESTS.md` (158 IDs). Generado con `node scripts/generate-us020-test-matrix.mjs`.
`ejecutable` = ID mencionado explícitamente por un archivo ejecutable; `agrupado` = la aserción forma parte de una prueba agregada del dominio; `diferido` = implementación y prueba fuera de US-020.

| ID | Estado | Archivo / propietario | Aserción esperada del catálogo |
|---|---|---|---|
| DUR-20-01 | ejecutable | src/lib/scripts/scripts.test.ts | **200 OK**; totalDurationSec = 420, deltaSec = -480, isApprovalReady = false. |
| DUR-20-02 | ejecutable | supabase/tests/us020_scripts_rundown_audit.sql | **Rechazo (422 / 23514)** (899 != 900). |
| DUR-20-03 | ejecutable | supabase/tests/us020_scripts_rundown_audit.sql | **200 OK / PASS**; rundown_gate = 'approved', rundown_approval_id poblado. |
| DUR-20-04 | ejecutable | supabase/tests/us020_scripts_rundown_audit.sql | **Rechazo (422 / 23514)** (+1 s). |
| DUR-20-05 | ejecutable | src/lib/scripts/scripts.test.ts | **Rechazo 422 SPEECH_EXCEEDS_SEGMENT_DURATION**. |
| DUR-20-06 | ejecutable | src/lib/scripts/scripts.test.ts | Guardado con warning EXCESSIVE_VISUAL_BUFFER_WITHOUT_CUES. |
| DUR-20-07 | ejecutable | supabase/tests/us020_scripts_rundown_audit.sql | **PASS**. |
| POS-20-01 | ejecutable | src/lib/scripts/scripts.test.ts | startSec[1] = 0, endSec[10] = 900, hasGaps = false, hasOverlaps = false. |
| POS-20-02 | ejecutable | supabase/tests/us020_scripts_rundown_audit.sql | **Rechazo (422 / 23514)**. |
| POS-20-03 | ejecutable | supabase/tests/us020_scripts_rundown_audit.sql | **Rechazo 23514**. |
| POS-20-04 | ejecutable | supabase/tests/us020_scripts_rundown_audit.sql | **Rechazo 23505**. |
| POS-20-05 | ejecutable | src/lib/scripts/scripts.test.ts | **Rechazo 422 TIMING_MISMATCH**. |
| CAT01-20-01 | ejecutable | supabase/tests/us020_scripts_rundown_audit.sql | **Rechazo 23514**. |
| CAT01-20-02 | ejecutable | supabase/tests/us020_scripts_rundown_audit.sql | **Rechazo 23514**. |
| CAT01-20-03 | agrupado | src/lib/scripts/scripts.test.ts; supabase/tests/us020_scripts_rundown_audit.sql | **Rechazo (422 / 23514)**. |
| CAT01-20-04 | ejecutable | supabase/tests/us020_scripts_rundown_audit.sql | **Rechazo (422 / 23514)**. |
| CAT01-20-05 | ejecutable | supabase/tests/us020_scripts_rundown_audit.sql | **Rechazo 23505**. |
| CAST-20-01 | ejecutable | supabase/tests/us020_scripts_rundown_audit.sql | **Rechazo (422 / 23514)** listando ['CAT-08']. |
| CAST-20-02 | agrupado | supabase/tests/us020_scripts_rundown_audit.sql | **Rechazo 23514**. |
| CAST-20-03 | agrupado | supabase/tests/us020_scripts_rundown_audit.sql | **Rechazo 23514**. |
| CAST-20-04 | ejecutable | src/lib/scripts/scripts.test.ts | **409 CHARACTER_DOC06_INCOMPLETE**. |
| CAST-20-05 | ejecutable | supabase/tests/us020_scripts_rundown_audit.sql | **Rechazo 23514**. |
| CAST-20-06 | agrupado | supabase/tests/us020_scripts_rundown_audit.sql | **PASS**. |
| MAT-20-01 | ejecutable | src/lib/scripts/scripts.test.ts | **PASS** sin advertencia. |
| MAT-20-02 | agrupado | supabase/tests/us020_scripts_rundown_audit.sql | **422 OVERRIDE_REASON_REQUIRED**. |
| MAT-20-03 | agrupado | supabase/tests/us020_scripts_rundown_audit.sql | section_key = 'analisis_politico', coverage_section_key = 'economia'. |
| MAT-20-04 | ejecutable | src/lib/scripts/scripts.test.ts | **200 OK**. |
| MAT-20-05 | agrupado | supabase/tests/us020_scripts_rundown_audit.sql | **422 UNAPPROVED_COVERAGE_ALTERNATIVE / UNSOURCED_FACTUAL_CLAIM**. |
| MAT-20-06 | agrupado | supabase/tests/us020_scripts_rundown_audit.sql | Suma exacta = **900 s**. |
| MAT-20-07 | ejecutable | supabase/tests/us020_scripts_rundown_audit.sql | Persiste antes del guion; histórico NULL legible sin ruptura. |
| MAT-20-08 | agrupado | supabase/tests/us020_scripts_rundown_audit.sql | **PASS con advertencia informativa auditable**. |
| TRAG-20-01 | ejecutable | supabase/tests/us020_scripts_rundown_audit.sql | **Rechazo 23514**. |
| TRAG-20-02 | ejecutable | supabase/tests/us020_scripts_rundown_audit.sql | **Rechazo (422 / 23514)**. |
| TRAG-20-03 | ejecutable | src/lib/scripts/scripts.test.ts | **422 INVALID_TRAGIC_TONE_DIRECTIVE**. |
| TRAG-20-04 | agrupado | supabase/tests/us020_scripts_rundown_audit.sql | **422 OPINION_FORBIDDEN_IN_TRAGIC_SEGMENT**. |
| TRAG-20-05 | ejecutable | src/lib/scripts/scripts.test.ts | **PASS**. |
| TRAG-20-06 | ejecutable | src/lib/scripts/scripts.test.ts | **422 TRAGIC_FLAG_MISMATCH**. |
| VER-20-01 | ejecutable | supabase/tests/us020_scripts_rundown_audit.sql | **Rechazo (422 / 23514)**. |
| VER-20-02 | ejecutable | supabase/tests/us020_scripts_rundown_audit.sql | **422 ARCHIVED_DOSSIER_NOT_ELIGIBLE**. |
| VER-20-03 | ejecutable | src/lib/scripts/scripts.test.ts | **422 UNVERIFIED_NEWS_CANNOT_BE_FACT**. |
| VER-20-04 | agrupado | src/lib/scripts/scripts.test.ts; supabase/tests/us020_scripts_rundown_audit.sql | **422 UNSUPPORTED_CLAIM_IN_FACT_BLOCK**. |
| VER-20-05 | ejecutable | src/lib/scripts/scripts.test.ts | **409 PENDING_CRITICAL_UPDATE_PROPOSAL**. |
| VER-20-06 | agrupado | src/lib/scripts/scripts.test.ts; supabase/tests/us020_scripts_rundown_audit.sql | **409 STALE_DOSSIER_VERSION**. |
| VER-20-07 | agrupado | src/lib/scripts/scripts.test.ts; supabase/tests/us020_scripts_rundown_audit.sql | **Rechazo (409 / 23514)**. |
| VER-20-08 | agrupado | src/lib/scripts/scripts.test.ts; supabase/tests/us020_scripts_rundown_audit.sql | **Rechazo (409 / 23514)**. |
| VER-20-09 | agrupado | src/lib/scripts/scripts.test.ts; supabase/tests/us020_scripts_rundown_audit.sql | **409 EVIDENCE_INVALIDATED_OR_CORRECTION_OPEN**. |
| VER-20-10 | agrupado | src/lib/scripts/scripts.test.ts; supabase/tests/us020_scripts_rundown_audit.sql | **200 OK** sobre v2 saneada. |
| SEP-20-01 | ejecutable | src/lib/scripts/scripts.test.ts | **PASS**. |
| SEP-20-02 | ejecutable | src/lib/scripts/scripts.test.ts | **422 MISSING_STATEMENT_ATTRIBUTION**. |
| SEP-20-03 | agrupado | src/lib/scripts/scripts.test.ts | **422 MISSING_OPINION_ATTRIBUTION**. |
| SEP-20-04 | agrupado | src/lib/scripts/scripts.test.ts | **422 FACT_REQUIRES_CLAIM_SOURCE_AND_EVIDENCE**. |
| SEP-20-05 | ejecutable | src/lib/scripts/scripts.test.ts | **422 UNSOURCED_FACTUAL_CLAIM**. |
| SEP-20-06 | agrupado | src/lib/scripts/scripts.test.ts | **PASS**. |
| SEP-20-07 | ejecutable | src/lib/scripts/scripts.test.ts | **422 VALIDATION_ERROR**; nunca asigna 'fact' por defecto. |
| SEP-20-08 | ejecutable | src/lib/scripts/scripts.test.ts | Distinción inequívoca. |
| SRC-20-01 | ejecutable | src/lib/scripts/scripts.test.ts | **422 UNKNOWN_SOURCE_REFERENCE**. |
| SRC-20-02 | ejecutable | src/lib/scripts/scripts.test.ts | **422 CROSS_DOSSIER_SOURCE_MISMATCH**. |
| SRC-20-03 | agrupado | src/lib/scripts/scripts.test.ts | **422 CROSS_DOSSIER_CLAIM_OR_EVIDENCE_MISMATCH**. |
| SRC-20-04 | ejecutable | src/lib/scripts/scripts.test.ts | **422 SOURCE_EXCERPT_OR_URL_TAMPERED** (impide falsificar citas textuales en source_excerpt). |
| SRC-20-05 | ejecutable | src/lib/scripts/scripts.test.ts | Produce ScriptBodyV1 válido hidratando sources[].excerpt y evidencias reales de BD. |
| SRC-20-06 | ejecutable | src/lib/scripts/scripts.test.ts | **422 FACT_REQUIRES_SUPPORTED_EVIDENCE**. |
| SRC-20-07 | ejecutable | src/lib/scripts/scripts.test.ts | Coherencia exacta entre RF-20-09, ScriptBodyV1 y 0013:192. |
| SRC-20-08 | ejecutable | src/lib/scripts/scripts.test.ts | **422 EVIDENCE_SOURCE_OR_CLAIM_MISMATCH**. |
| VERN-20-01 | ejecutable | supabase/tests/us020_scripts_rundown_audit.sql | v1, awaiting_approval, approval_id = NULL. |
| VERN-20-02 | ejecutable | supabase/tests/us020_scripts_rundown_audit.sql | v2 en awaiting_approval; v1 pasa a 'superseded' inmutable. |
| VERN-20-03 | ejecutable | supabase/tests/us020_scripts_rundown_audit.sql | **42501**. |
| VERN-20-04 | ejecutable | supabase/tests/us020_scripts_rundown_audit.sql | **42501**. |
| VERN-20-05 | agrupado | supabase/tests/us020_scripts_rundown_audit.sql | **23514**. |
| VERN-20-06 | ejecutable | supabase/tests/us020_scripts_rundown_audit.sql | **409 / 23514 SUPERSEDED_BY_NEW_VERSION**. |
| VERN-20-07 | ejecutable | supabase/tests/us020_scripts_rundown_audit.sql | **409 / 23514 STALE_PARENT_SCRIPT_VERSION**. |
| VERN-20-08 | agrupado | supabase/tests/us020_scripts_rundown_audit.sql | v2.approval_id = NULL; handoff 409. |
| HASH-20-01 | ejecutable | src/lib/crypto/hash.test.ts | Hash 64 hex idéntico. |
| HASH-20-02 | ejecutable | src/lib/crypto/hash.test.ts | shaA !== shaB. |
| HASH-20-03 | ejecutable | src/lib/scripts/scripts.test.ts | Fingerprint cambia. |
| HASH-20-04 | ejecutable | src/lib/scripts/scripts.test.ts | 100 % idénticos. |
| HASH-20-05 | agrupado | src/lib/crypto/hash.test.ts | **23514**. |
| HASH-20-06 | ejecutable | src/lib/crypto/hash.test.ts | **0 imports** a src/lib/storage/local-adapter.ts. |
| HASH-20-07 | ejecutable | src/lib/crypto/hash.test.ts | Determinista; rechaza NaN/Infinity. |
| HASH-20-08 | agrupado | src/lib/crypto/hash.test.ts | rundownFingerprintSha256 igual; editorialStateFingerprintSha256 cambia. |
| APP-20-01 | agrupado | supabase/tests/us020_scripts_rundown_audit.sql | rundown_gate = 'approved', audit_events. |
| APP-20-02 | ejecutable | supabase/tests/us020_scripts_rundown_audit.sql | **42501**. |
| APP-20-03 | ejecutable | supabase/tests/us020_scripts_rundown_audit.sql | rundown_gate = 'awaiting_approval', rundown_approval_id = NULL, escaleta desbloqueada. |
| APP-20-04 | ejecutable | supabase/tests/us020_scripts_rundown_audit.sql | approval_gate = 'approved', lifecycle_status = 'approved'. |
| APP-20-05 | ejecutable | supabase/tests/us020_scripts_rundown_audit.sql | **409 / 23514**. |
| APP-20-06 | ejecutable | supabase/tests/us020_scripts_rundown_audit.sql | approval_gate = 'awaiting_approval', approval_id = NULL, **lifecycle_status = 'awaiting_approval'**. |
| APP-20-07 | agrupado | supabase/tests/us020_scripts_rundown_audit.sql | v2 en awaiting_approval; handoff 409. |
| APP-20-08 | ejecutable | supabase/tests/us020_scripts_rundown_audit.sql | **23514** (terminal). |
| APP-20-09 | ejecutable | supabase/tests/us020_scripts_rundown_audit.sql | Transiciones consistentes. |
| APP-20-10 | ejecutable | supabase/tests/us020_scripts_rundown_audit.sql | **23514**. |
| CONC-20-01 | ejecutable | supabase/tests/us020_concurrency_2session.mjs | A triunfa; B falla 23505; **1** fila activa y **1** audit_events. |
| CONC-20-02 | ejecutable | supabase/tests/us020_concurrency_2session.mjs | A triunfa; B falla 23514. |
| CONC-20-03 | ejecutable | supabase/tests/us020_concurrency_2session.mjs | B falla 42501; 0 deadlocks. |
| CONC-20-04 | ejecutable | supabase/tests/us020_concurrency_2session.mjs | B falla 23514; 0 deadlocks. |
| CONC-20-05 | ejecutable | supabase/tests/us020_concurrency_2session.mjs | Solo 1 triunfa; la otra falla 23505. |
| CONC-20-06 | ejecutable | supabase/tests/us020_concurrency_2session.mjs | Solo A triunfa; B falla 23505; **1** audit_events. |
| CONC-20-07 | ejecutable | supabase/tests/us020_concurrency_2session.mjs | A triunfa; B falla 23514. |
| CONC-20-08 | ejecutable | supabase/tests/us020_concurrency_2session.mjs | Serialización editions FOR UPDATE; 0 deadlocks. |
| CONC-20-09 | ejecutable | supabase/tests/us020_concurrency_2session.mjs | Transacción abortada escribe **0** editorial_approvals y **0** audit_events. |
| CONC-20-10 | ejecutable | supabase/tests/us020_concurrency_2session.mjs | 0 deadlocks 40P01; serialización limpia. |
| CONC-20-11 | ejecutable | supabase/tests/us020_concurrency_2session.mjs | B espera editions FOR UPDATE y falla **42501**. |
| CONC-20-12 | ejecutable | supabase/tests/us020_concurrency_2session.mjs | B falla **42501** sin deadlock. |
| CONC-20-13 | ejecutable | supabase/tests/us020_concurrency_2session.mjs | B falla **42501** sin deadlock. |
| CONC-20-14 | ejecutable | supabase/tests/us020_concurrency_2session.mjs | **Orden 1:** B despierta tras COMMIT de A, trigger guard_governable_approval_columns ve OLD.rundown_gate = 'approved' vía EPQ y **falla 42501** (target_duration_sec permanece 900). **Orden 2:** A lee 600 s, validate_edition_rundown_roster detecta 900 != 600 y **falla 23514** (rundown_gate permanece 'awaiting_approval'). **Secuencial:** rechazado 42501 hasta revocar edition_rundown vía US-008. Jamás queda aprobación incompatible. |
| CONC-20-15 | ejecutable | supabase/tests/us020_concurrency_2session.mjs | Serialización sobre editions FOR UPDATE; **0 deadlocks 40P01**, sin pérdida de cambios. |
| CONC-20-16 | ejecutable | supabase/tests/us020_concurrency_2session.mjs | A crea v2 y marca v1 'superseded'; B falla **23514 (STALE_PARENT_SCRIPT_VERSION)**. |
| CONC-20-17 | ejecutable | supabase/tests/us020_concurrency_2session.mjs | A elimina; B despierta y falla **23514** con rollback total; 0 deadlocks. |
| CONC-20-18 | ejecutable | supabase/tests/us020_concurrency_2session.mjs | Serialización editions FOR UPDATE; posiciones finales 1..N válidas, 0 deadlocks. |
| CONC-20-19 | ejecutable | src/lib/scripts/scripts.test.ts | Rollback completo; 409 CONCURRENT_MODIFICATION_RETRY; **jamás** reintento ciego en aprobaciones humanas. |
| CONC-20-20 | ejecutable | supabase/tests/us020_concurrency_2session.mjs | 0 cambios parciales; 0 posiciones en rango temporal (> N); UNIQUE y opening/closing intactos. |
| CONC-20-21 | ejecutable | supabase/tests/us020_concurrency_2session.mjs | Aprobaciones intactas; transacciones abortadas escriben **0** filas en audit_events. |
| SEC-20-01 | ejecutable | supabase/tests/us020_scripts_rundown_audit.sql | **42501 (permission denied)** por falta de privilegios/ACL. |
| SEC-20-02 | ejecutable | supabase/tests/us020_scripts_rundown_audit.sql | Separación exacta sin mezclar capas. |
| SEC-20-03 | ejecutable | supabase/tests/us020_scripts_rundown_audit.sql | Separación idéntica a SEC-20-02. |
| SEC-20-04 | ejecutable | supabase/tests/us020_scripts_rundown_audit.sql | **42501 (permission denied for function)** por falta de GRANT EXECUTE (Capa 2 ACL, independientemente de BYPASSRLS). |
| SEC-20-05A | ejecutable | supabase/tests/us020_scripts_rundown_audit.sql | **42501 Y SQLERRM ILIKE '%permission denied%'** (bloqueo ACL Capa 1 sin depender de RLS y sin invocar trigger). |
| SEC-20-05B | ejecutable | supabase/tests/us020_scripts_rundown_audit.sql | **42501 Y SQLERRM NOT ILIKE '%permission denied%'** con mensaje exacto del trigger; 0 cambios persistidos y 0 audit_events falsificados *(documentando que para authenticated la frontera de firma JWT corresponde a PostgREST/Supabase Auth, US-020-SQL-CHANGE-PROPOSAL.md §6.1)*. |
| SEC-20-06 | ejecutable | src/lib/scripts/scripts.test.ts | API **401/403** (no-store); página redirige a /login. |
| SEC-20-07 | ejecutable | supabase/tests/us020_scripts_rundown_audit.sql | **PASS**. |
| SEC-20-08 | ejecutable | supabase/tests/us020_scripts_rundown_audit.sql | Auditoría **DEBE fallar**. |
| SEC-20-09 | ejecutable | supabase/tests/us020_scripts_rundown_audit.sql | Auditoría **DEBE fallar**. |
| SEC-20-10 | ejecutable | supabase/tests/us020_scripts_rundown_audit.sql | Auditoría **DEBE fallar**. |
| SEC-20-11 | ejecutable | supabase/tests/us020_scripts_rundown_audit.sql | Valida rol autorizado y barreras de columna. |
| SEC-20-12 | agrupado | supabase/tests/us020_scripts_rundown_audit.sql | **100 % PASS**. |
| SEC-20-13 | ejecutable | supabase/tests/us020_scripts_rundown_audit.sql | Privilegio efectivo EXECUTE **exclusivo** de authenticated (sin fugas vía PUBLIC ni herencia de roles; US-020-SQL-CHANGE-PROPOSAL.md §6.1). |
| SEC-20-14 | ejecutable | supabase/tests/us020_scripts_rundown_audit.sql | Separación inequívoca de permisos y resultados por principal y por capa sin confundir RLS con ACL ni BYPASSRLS. |
| REORD-20-01 | ejecutable | supabase/tests/us020_scripts_rundown_audit.sql | **PASS**; posiciones [1..5]; audit_events. |
| REORD-20-02 | ejecutable | supabase/tests/us020_scripts_rundown_audit.sql | **23514** y rollback. |
| REORD-20-03 | agrupado | supabase/tests/us020_scripts_rundown_audit.sql | **23514** y rollback. |
| REORD-20-04 | ejecutable | supabase/tests/us020_scripts_rundown_audit.sql | **42501**. |
| REORD-20-05 | agrupado | supabase/tests/us020_scripts_rundown_audit.sql | **42501**. |
| REORD-20-06 | ejecutable | src/lib/scripts/scripts.test.ts | Compara explícitamente H1 = v1.script_body.rundownFingerprintSha256 contra H2 = currentRundownFingerprintSha256: **H2 !== H1** marca v1 obsoleta (requiresNewScriptVersion = true), mientras **E2 === E1** confirma que editorialStateFingerprintSha256 permanece sin cambio. |
| REORD-20-07 | ejecutable | supabase/tests/us020_scripts_rundown_audit.sql | v_base = 100002 completa [1..3] sin 23505. |
| REORD-20-08 | ejecutable | supabase/tests/us020_scripts_rundown_audit.sql | **22003 (numeric_value_out_of_range)** y rollback. |
| REORD-20-09 | ejecutable | supabase/tests/us020_scripts_rundown_audit.sql | (1) **22023** (invalid_parameter_value); (2) **22023** (invalid_parameter_value); (3) **23514** (check_violation por conteo distinto); (4) **23514** (RUNDOWN_EMPTY_CANNOT_REORDER, una escaleta vacía no puede reordenarse); rollback total en los 4 casos (US-020-SQL-CHANGE-PROPOSAL.md §3.4). |
| REORD-20-10 | ejecutable | src/lib/scripts/scripts.test.ts | Todas las firmas, retornos, idempotencia y SQLSTATE coinciden exactamente con US-020-SQL-CHANGE-PROPOSAL.md Secciones 3.1 a 3.4. |
| HAND-20-01 | ejecutable | src/lib/scripts/scripts.test.ts | **200 OK** (no-store), EditionScriptHandoffV1 completo, handoffSha256 válido. |
| HAND-20-02 | ejecutable | src/lib/scripts/scripts.test.ts | sceneryVersionId === SV_ID, sceneVisualMediaAssetId === MA_VISUAL, ambos separados. |
| HAND-20-03 | agrupado | supabase/tests/us020_scripts_rundown_audit.sql; supabase/tests/us020_concurrency_2session.mjs; src/lib/scripts/scripts.test.ts | Expone voiceReferenceAssetId + voiceProfileSpec; sin capsule_versions.voice_asset_id. |
| HAND-20-04 | ejecutable | src/lib/scripts/scripts.test.ts | **409 RUNDOWN_NOT_APPROVED**. |
| HAND-20-05 | ejecutable | src/lib/scripts/scripts.test.ts | **409 SCRIPT_NOT_APPROVED**. |
| HAND-20-06 | ejecutable | src/lib/scripts/scripts.test.ts | **409 SCENERY_APPROVAL_REVOKED**. |
| HAND-20-07 | ejecutable | src/lib/scripts/scripts.test.ts | **409 CHARACTER_DOC06_INCOMPLETE**. |
| HAND-20-08 | ejecutable | src/lib/scripts/scripts.test.ts | **409 PENDING_CRITICAL_UPDATE_PROPOSAL**. |
| HAND-20-09 | ejecutable | src/lib/scripts/scripts.test.ts | idempotencyKey y handoffSha256 idénticos; **0 filas** creadas por US-020. |
| HAND-20-10 | ejecutable | src/lib/scripts/scripts.test.ts | proposalApprovedByAdminId = A, rundownApprovedByAdminId = B, scriptApprovedByAdminId = C (de editorial_approvals.decided_by). |
| HAND-20-11 | ejecutable | src/lib/scripts/scripts.test.ts | US-020 demuestra determinismo reproducible del payload; US-021 valida la persistencia y el reintento durable sin reconstrucción. |
| HAND-20-12 | ejecutable | supabase/tests/us020_concurrency_2session.mjs | Devuelve un único punto MVCC coherente (o pre-revocación completo o rechazo post-revocación); **0** estados mezclados (US-020-SQL-CHANGE-PROPOSAL.md §8.1). |
| HAND-20-13 | ejecutable | src/lib/scripts/scripts.test.ts | Válido pasa; secreto/enum inválido falla **422**. |
| HAND-20-14 | ejecutable | src/lib/scripts/scripts.test.ts | **409 EDITORIAL_ELIGIBILITY_INVALIDATED**. |
| HAND-20-15 | diferido | US-021/US-022+ (sin prueba ejecutable en este alcance) | Todos consumen el mismo snapshot inmutable; UPDATE/DELETE falla 42501 (enforce_append_only). |
| HAND-20-16 | diferido | US-021/US-022+ (sin prueba ejecutable en este alcance) | S1 permanece intacto (sin UPDATE/DELETE), se registra fila append-only en edition_handoff_snapshot_invalidations, jobs queued/paused se cancelan (HANDOFF_SNAPSHOT_INVALIDATED), se bloquean nuevos jobs/targeted_fix sobre S1 y promoción de running, y la nueva aprobación permite persistir S2 con nuevo handoff_sha256. |
| HAND-20-17 | diferido | US-021/US-022+ (sin prueba ejecutable en este alcance) | Confirma modelo exacto ACL/BYPASSRLS/RLS/SECURITY DEFINER/SSR (US-020-SQL-CHANGE-PROPOSAL.md Secciones 6 y 9.3), idempotencia por tupla e integridad referencial de production_jobs. |
| HAND-20-18 | ejecutable | src/lib/scripts/scripts.test.ts | Demuestra en todas las capas de US-020 que jamás se emite un EditionScriptHandoffV1 con sources[].excerpt nulo, vacío o inconsistente. |
| HAND-20-19 | diferido | US-021/US-022+ (sin prueba ejecutable en este alcance) | Valida UNIQUE NULLS NOT DISTINCT PG 17, FK compuesta misma edición, prohibición de puntero a snapshot invalidado y nueva generación con igual hash tras nueva aprobación (US-020-SQL-CHANGE-PROPOSAL.md §9.1). |
| HAND-20-20 | diferido | US-021/US-022+ (sin prueba ejecutable en este alcance) | Verifica atomicidad real, jerarquía uniforme de 5 niveles y manejo de fallos (US-020-SQL-CHANGE-PROPOSAL.md §9.2). |
| HAND-20-21 | diferido | US-021/US-022+ (sin prueba ejecutable en este alcance) | Todo intento de promover, activar, ensamblar, aprobar o publicar artefactos de un snapshot invalidado es rechazado con **23514 / 42501** (US-020-SQL-CHANGE-PROPOSAL.md §9.4). |
| HAND-20-22 | ejecutable | supabase/tests/us020_concurrency_2session.mjs | La instantánea devuelta bajo READ COMMITTED en PostgreSQL 17 corresponde íntegramente al estado pre-commit O al estado post-commit (o falla limpiamente ante invalidación post-commit); **jamás** devuelve combinaciones mezcladas entre versiones, aprobaciones, personajes, fuentes y escaleta (US-020-SQL-CHANGE-PROPOSAL.md §8.1). |
| HAND-20-23 | diferido | US-021/US-022+ (sin prueba ejecutable en este alcance) | Cierra formalmente ambas direcciones de concurrencia de locks sin deadlocks y el protocolo completo de fencing token y lease. |

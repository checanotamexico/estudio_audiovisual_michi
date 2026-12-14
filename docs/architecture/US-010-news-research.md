# US-010 · Investigación y Recopilación de Noticias (Centro de Noticias)

- **Fase:** Fase 2 — Redacción digital semiautomatizada
- **Historia:** US-010 (Prioridad Alta · Referencias PRD: FR-07, FR-28, FR-29, FR-32, FR-33)
- **Rama:** `feature/us-010-news-research`
- **Principio rector:** la IA/agente recopila, normaliza y agrupa duplicados; **nunca aprueba ni publica noticias automáticamente** (`selection_gate = 'awaiting_approval'`, `lifecycle_status = 'detected'`).

---

## 1. Esquema de datos incremental (`0014_news_research_collection.sql`)

Se reutilizaron las tablas existentes sin duplicación (`editorial_sources`, `news_items`, `production_jobs`, `provider_configs`, `cost_ledger`, `audit_events`) y se aplicaron extensiones incrementales:

- **`public.editorial_sources` (columnas aditivas):** `topics`, `fetch_config`, `schedule_cron`, `rate_limit_per_hour`, `last_consulted_at`, `last_fetch_status`, `last_error`, y soporte de `source_type = 'api'`.
- **`public.news_items` (columnas aditivas):** `canonical_url`, `media_outlet`, `author_name` (default `'no_disponible'`), `language_code`, `regions`, `topic_key`, `consulted_at` (`hora_consulta`), `raw_payload` (`NoticiaRaw`), `dedupe_cluster_key`, `duplicate_of_news_item_id`, `similarity_score`, `collected_by_job_id`, índice único parcial `uq_news_items_canonical_primary` y trigger `trg_news_items_research_insert` que exige `selection_gate = 'awaiting_approval'` y `consulted_at IS NOT NULL`.
- **`public.news_source_fetch_logs` (nueva tabla inmutable append-only):** bitácora por fuente consultada (`status`, `http_status`, `items_fetched`, `items_created`, `items_deduplicated`, `duration_ms`, `cache_hit`, `cost_usd`, `error_code`, `error_message`) con RLS activo, cero políticas `FOR ALL` y cierre total para `anon`/`PUBLIC`.

---

## 2. Esquema JSON validado `NoticiaRaw`

Definido con Zod en `src/lib/news/schema.ts`:

```json
{
  "titulo": "string (min 4)",
  "medio": "string",
  "autor": "string | 'no_disponible'",
  "fecha_publicacion": "ISO-8601 | 'no_disponible'",
  "url_canonica": "https://...",
  "regiones": ["mexico | queretaro | cdmx | edomex | internacional"],
  "tema": "economia | politica | seguridad | movilidad | salud | ciencia_tecnologia | cultura | deportes | medio_ambiente | sociedad | internacional | general",
  "resumen": "Según <medio>: ...",
  "idioma": "es | en | 'no_disponible'",
  "hora_consulta": "ISO-8601",
  "estado_fuente": "success | cached",
  "fuente_id": "uuid",
  "fuente_slug": "string",
  "content_sha256": "64-hex"
}
```

- **Regla anti-alucinación:** ningún campo faltante se inventa; `autor`, `fecha_publicacion` e `idioma` se marcan explícitamente como `"no_disponible"`.
- **Cita obligatoria:** `NoticiaRawSchema` rechaza cualquier resumen que no cite explícitamente el `medio` de origen.

---

## 3. Fuentes configurables, resiliencia, deduplicación, caché y costos

| Mecanismo | Implementación |
| --- | --- |
| **Fuentes por cobertura** | 5 coberturas (`mexico`, `queretaro`, `cdmx`, `edomex`, `internacional`) y tipos `rss`, `api`, `web` (sitios permitidos), `official`, `agency`, `manual`. |
| **Captura programada y bajo demanda** | Bajo demanda: `POST /api/admin/news/runs` y UI `/admin/noticias` (SSR + RLS). Programada (FR-33): `POST /api/cron/news-research` protegida con `CRON_SECRET` (`timingSafeEqual`, fail-closed `503`). |
| **Deduplicación** | Normalización de URL canónica (`canonicalizeUrl`) + similitud Jaccard/bigramas (`computeNewsSimilarity`, umbral configurable `0.72`). Los duplicados se agrupan con `duplicate_of_news_item_id` y no se presentan como propuestas separadas. |
| **Aislamiento de fallos y reanudación** | Cada fuente corre en bloque aislado `try/catch`; los fallos/timeouts se registran en `news_source_fetch_logs` y `checkpoint_payload.failedSourceIds`. El job queda `paused` (`resumable: true`) y al reanudar (`resumeJobId`) reintenta únicamente las fuentes fallidas. |
| **Rate limit, caché y costos (FR-29)** | Caché por TTL (`cacheTtlMinutes`, default 15 min) con `cache_hit = true` y costo `$0`; límite horario por fuente (`rate_limit_per_hour`) con estado `rate_limited`; registro de costos en `cost_ledger` y `output_payload.totalCostUsd`. |

---

## 4. Evidencia de pruebas y corrida de demostración (5 coberturas)

- `src/lib/news/normalizer.test.ts`: normalización de URL canónica, parsers deterministas (RSS/Atom, JSON API, HTML), marcado `no_disponible`, cita obligatoria en resumen, deduplicación por URL y por similitud, e invariantes SQL `0014`.
- `src/lib/news/research-workflow.test.ts`: corrida de prueba integral sobre las **5 coberturas** (`>= 2` ítems normalizados por cobertura = 10 ítems iniciales + 1 al reanudar), inyección de `TimeoutError` en una fuente con continuación de las demás, reanudación sin duplicar completadas, agrupación de duplicados (URL canónica y similitud), hit de caché (`costUsd = 0`), `rate_limited`, registro en `cost_ledger`, filtros por región/tema/medio/fecha y pruebas de seguridad (`401`/`403`/`503` y cero `service_role` en capas UI/admin).
- `supabase/tests/us010_news_research_audit.sql`: verificación live en PostgreSQL 17 (`NRS-01` a `NRS-05`).

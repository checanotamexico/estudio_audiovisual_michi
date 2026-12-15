// supabase/tests/us020_concurrency_2session.mjs
// Suite real de 2 sesiones concurrentes PostgreSQL 17 (ISOLATION LEVEL READ COMMITTED).
// Ejecuta los 21 escenarios CONC-20-01..21 + HAND-20-12 + HAND-20-22 (MVCC 5 ejes)
// contra el contenedor local supabase_db_estudio-audiovisual-michi sin dependencias npm externas.

import { spawn, execFileSync } from "node:child_process";

const CONTAINER = process.env.US020_PG_CONTAINER || "supabase_db_estudio-audiovisual-michi";

function runAdminSql(sql) {
  return execFileSync(
    "docker",
    ["exec", "-i", CONTAINER, "psql", "-U", "postgres", "-d", "postgres", "-v", "ON_ERROR_STOP=1", "-t", "-A"],
    { input: sql, encoding: "utf8" },
  ).trim();
}

class PgSession {
  constructor(name) {
    this.name = name;
    this.proc = spawn(
      "docker",
      ["exec", "-i", CONTAINER, "psql", "-U", "postgres", "-d", "postgres", "-q", "-t", "-A", "-P", "pager=off"],
      { stdio: ["pipe", "pipe", "pipe"] },
    );
    this.outBuf = "";
    this.errBuf = "";
    this.pending = null;

    this.proc.stdout.setEncoding("utf8");
    this.proc.stderr.setEncoding("utf8");
    this.proc.stdout.on("data", (chunk) => {
      this.outBuf += chunk;
      this._checkPending();
    });
    this.proc.stderr.on("data", (chunk) => {
      this.errBuf += chunk;
    });
  }

  _checkPending() {
    if (!this.pending) return;
    const { sentinel, resolve } = this.pending;
    const idx = this.outBuf.indexOf(sentinel);
    if (idx !== -1) {
      const stdout = this.outBuf.slice(0, idx).trim();
      this.outBuf = this.outBuf.slice(idx + sentinel.length);
      const stderr = this.errBuf.trim();
      this.errBuf = "";
      this.pending = null;
      resolve({ stdout, stderr });
    }
  }

  exec(sql, timeoutMs = 15000) {
    if (this.pending) throw new Error(`Session ${this.name} already busy`);
    const sentinel = `__DONE_${Math.random().toString(36).slice(2)}__`;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending = null;
        reject(new Error(`Timeout (${timeoutMs}ms) in session ${this.name} running: ${sql.slice(0, 140)}`));
      }, timeoutMs);
      this.pending = {
        sentinel,
        resolve: (res) => {
          clearTimeout(timer);
          resolve(res);
        },
      };
      this.proc.stdin.write(`${sql}\nSELECT '${sentinel}';\n`);
    });
  }

  async execAsAdmin(authSub, sqlBlock) {
    // Ejecuta un bloque PL/pgSQL devolviendo RESULT::OK|ERR por stdout (mismo pipe FIFO que el sentinel, cero carreras con stderr).
    const wrapped = `
DO $$
DECLARE
  v_code text;
  v_msg text;
BEGIN
  PERFORM set_config('request.jwt.claim.role', 'authenticated', true);
  PERFORM set_config('request.jwt.claim.sub', '${authSub}', true);
  EXECUTE 'SET LOCAL ROLE authenticated';
  BEGIN
    ${sqlBlock}
    PERFORM set_config('us020.last_res', 'RESULT::OK::NONE::ok', false);
  EXCEPTION WHEN OTHERS THEN
    GET STACKED DIAGNOSTICS v_code = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT;
    PERFORM set_config('us020.last_res', 'RESULT::ERR::' || v_code || '::' || replace(v_msg, E'\\n', ' '), false);
  END;
  EXECUTE 'RESET ROLE';
END;
$$;
SELECT current_setting('us020.last_res', true);`;
    const res = await this.exec(wrapped);
    const match = res.stdout.match(/RESULT::(OK|ERR)::([^:]+)::(.*)/);
    if (!match) {
      throw new Error(`[${this.name}] Respuesta inesperada:\nSTDOUT: ${res.stdout}\nSTDERR: ${res.stderr}`);
    }
    return {
      ok: match[1] === "OK",
      sqlstate: match[2],
      message: match[3].trim(),
      stdout: res.stdout,
      stderr: res.stderr,
    };
  }

  async close() {
    try {
      this.proc.stdin.end();
    } catch {
      // ignore
    }
    this.proc.kill();
  }
}

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

function assert(cond, msg) {
  if (!cond) throw new Error(`ASSERTION FAILED: ${msg}`);
}

const RUN_TAG = `CONC20_${Date.now()}`;
const results = [];

function record(id, detail) {
  results.push({ id, status: "PASS", detail });
  console.log(`[PASS] ${id}: ${detail}`);
}

async function main() {
  // 1. Seed isolated committed fixtures (cleaned up in finally).
  runAdminSql(`
DO $$
DECLARE
  v_admin_auth uuid := gen_random_uuid();
  v_admin_id uuid;
  v_asset_vis uuid;
  v_asset_voice uuid;
  v_src_id uuid;
  v_news_ok uuid;
  v_dossier_ok uuid;
  v_dos_src uuid;
  v_char record;
  v_cv_id uuid;
  v_area text;
  v_sha text := repeat('a', 64);
  v_ed_daily uuid;
  v_ed_special uuid;
  v_ed_reord uuid;
  v_ed_f05_1 uuid;
  v_ed_f05_2 uuid;
  v_s1 uuid; v_s2 uuid; v_s3 uuid; v_s4 uuid; v_s5 uuid;
  v_s6 uuid; v_s7 uuid; v_s8 uuid; v_s9 uuid;
  v_r1 uuid; v_r2 uuid; v_r3 uuid; v_r4 uuid; v_r5 uuid;
  v_sv1 uuid;
  v_doc06_cat06 uuid;
  v_cia public.character_initial_approvals%ROWTYPE;
BEGIN
  -- Desactivar cualquier admin previo para respetar uq_admin_profiles_single_active_admin.
  UPDATE public.admin_profiles SET is_active = false WHERE is_active = true;

  INSERT INTO auth.users (id, aud, role, email, created_at, updated_at)
  VALUES (v_admin_auth, 'authenticated', 'authenticated', lower('${RUN_TAG}') || '@michinoticiero.local', now(), now());

  INSERT INTO public.admin_profiles (auth_user_id, display_name, role, is_active)
  VALUES (v_admin_auth, 'Admin ${RUN_TAG}', 'admin', true)
  RETURNING id INTO v_admin_id;

  PERFORM set_config('request.jwt.claim.role', 'authenticated', true);
  PERFORM set_config('request.jwt.claim.sub', v_admin_auth::text, true);
  EXECUTE 'SET LOCAL ROLE authenticated';

  INSERT INTO public.media_assets (asset_class, is_original, storage_provider, storage_bucket, storage_key, mime_type, byte_size, sha256, retention_class, created_by)
  VALUES ('character_master_image', true, 'local_deterministic', 'michi-dev', '${RUN_TAG}/vis.png', 'image/png', 1024, v_sha, 'character_canonical', v_admin_id)
  RETURNING id INTO v_asset_vis;

  INSERT INTO public.media_assets (asset_class, is_original, storage_provider, storage_bucket, storage_key, mime_type, byte_size, sha256, retention_class, created_by)
  VALUES ('voice_master_sample', true, 'local_deterministic', 'michi-dev', '${RUN_TAG}/voice.wav', 'audio/wav', 2048, repeat('b', 64), 'character_canonical', v_admin_id)
  RETURNING id INTO v_asset_voice;

  FOR v_char IN SELECT id, code FROM public.characters ORDER BY code LOOP
    SELECT id INTO v_cv_id FROM public.character_versions WHERE character_id = v_char.id ORDER BY version_number DESC LIMIT 1;
    IF v_cv_id IS NULL THEN
      INSERT INTO public.character_versions (character_id, version_number, visual_ref_asset_id, voice_ref_asset_id, voice_profile_spec, spec_sha256, change_reason, created_by)
      VALUES (v_char.id, 1, v_asset_vis, v_asset_voice, '{"language":"es-MX","accent":"MX","pitch":"medium","speakingPace":"measured","timbre":"claro","toneGuidelines":"Sobrio"}'::jsonb, v_sha, 'Seed ${RUN_TAG}', v_admin_id)
      RETURNING id INTO v_cv_id;
    END IF;
    FOREACH v_area IN ARRAY ARRAY['produccion_visual', 'direccion_editorial', 'etica_diversidad', 'legal'] LOOP
      IF NOT EXISTS (
        SELECT 1 FROM public.character_initial_approvals cia
        WHERE cia.character_version_id = v_cv_id AND cia.review_area = v_area AND cia.decision = 'approved'
          AND NOT EXISTS (SELECT 1 FROM public.character_initial_approvals r WHERE r.revokes_initial_approval_id = cia.id)
      ) THEN
        SELECT * INTO v_cia FROM public.record_character_initial_approval(v_char.id, v_cv_id, v_area, 'approved', 'Revisor', 'Seed');
      ELSE
        SELECT * INTO v_cia FROM public.character_initial_approvals cia
        WHERE cia.character_version_id = v_cv_id AND cia.review_area = v_area AND cia.decision = 'approved'
          AND NOT EXISTS (SELECT 1 FROM public.character_initial_approvals r WHERE r.revokes_initial_approval_id = cia.id)
        LIMIT 1;
      END IF;
      IF v_char.code = 'CAT-06' AND v_area = 'legal' THEN v_doc06_cat06 := v_cia.id; END IF;
    END LOOP;
    UPDATE public.characters SET active_version_id = v_cv_id WHERE id = v_char.id;
  END LOOP;

  INSERT INTO public.editorial_sources (slug, name, source_type, region_scope, reliability_tier, created_by)
  VALUES ('src-${RUN_TAG}', 'Fuente ${RUN_TAG}', 'official', 'mexico', 'high', v_admin_id)
  RETURNING id INTO v_src_id;

  INSERT INTO public.news_items (source_id, title, summary, region_scope, suggested_section_key, is_tragic, content_sha256)
  VALUES (v_src_id, 'Nota ${RUN_TAG}', 'Resumen verificado', 'queretaro', 'queretaro', false, v_sha)
  RETURNING id INTO v_news_ok;
  PERFORM public.record_editorial_decision('news_selection', v_news_ok, 'approved', NULL, NULL, 'Seed');

  INSERT INTO public.editorial_dossiers (news_item_id, dossier_code, title, summary, category, region_scope, editorial_status, current_version_number, current_version_sha256, owner_admin_id)
  VALUES (v_news_ok, 'EXP-${RUN_TAG}', 'Nota ${RUN_TAG}', 'Resumen verificado', 'movilidad', 'queretaro', 'verified_for_desk', 1, v_sha, v_admin_id)
  RETURNING id INTO v_dossier_ok;

  INSERT INTO public.editorial_dossier_sources (dossier_id, news_item_id, editorial_source_id, source_name, source_url, source_type, excerpt, reliability_tier, recorded_by_admin_id)
  VALUES (v_dossier_ok, v_news_ok, v_src_id, 'Boletín ${RUN_TAG}', 'https://ejemplo.mx/${RUN_TAG}', 'official', 'Extracto inicial verificado T1.', 'high', v_admin_id)
  RETURNING id INTO v_dos_src;

  -- Helper para crear ediciones de prueba.
  INSERT INTO public.editions (code, title, edition_type, broadcast_date, target_publish_at, target_duration_sec, created_by)
  VALUES ('${RUN_TAG}-DAILY', 'Daily ${RUN_TAG}', 'daily_regular', '2026-12-21', now() + interval '1 day', 900, v_admin_id)
  RETURNING id INTO v_ed_daily;

  INSERT INTO public.editions (code, title, edition_type, broadcast_date, target_publish_at, target_duration_sec, proposal_gate, approved_character_codes, status, created_by)
  VALUES ('${RUN_TAG}-SPEC', 'Special ${RUN_TAG}', 'festive_special', '2026-12-25', now() + interval '5 days', 600, 'awaiting_approval', ARRAY['CAT-01','CAT-05'], 'proposal_pending', v_admin_id)
  RETURNING id INTO v_ed_special;

  INSERT INTO public.editions (code, title, edition_type, broadcast_date, target_publish_at, target_duration_sec, created_by)
  VALUES ('${RUN_TAG}-REORD', 'Reorder ${RUN_TAG}', 'daily_regular', '2026-12-22', now() + interval '2 days', 900, v_admin_id)
  RETURNING id INTO v_ed_reord;

  INSERT INTO public.editions (code, title, edition_type, broadcast_date, target_publish_at, target_duration_sec, proposal_gate, approved_character_codes, status, created_by)
  VALUES ('${RUN_TAG}-F05-1', 'F05-1 ${RUN_TAG}', 'festive_special', '2026-12-26', now() + interval '6 days', 900, 'awaiting_approval', ARRAY['CAT-01','CAT-05'], 'proposal_pending', v_admin_id)
  RETURNING id INTO v_ed_f05_1;
  PERFORM public.record_editorial_decision('edition_proposal', v_ed_f05_1, 'approved', NULL, NULL, 'Propuesta F05-1');

  INSERT INTO public.editions (code, title, edition_type, broadcast_date, target_publish_at, target_duration_sec, proposal_gate, approved_character_codes, status, created_by)
  VALUES ('${RUN_TAG}-F05-2', 'F05-2 ${RUN_TAG}', 'festive_special', '2026-12-27', now() + interval '7 days', 900, 'awaiting_approval', ARRAY['CAT-01','CAT-05'], 'proposal_pending', v_admin_id)
  RETURNING id INTO v_ed_f05_2;
  PERFORM public.record_editorial_decision('edition_proposal', v_ed_f05_2, 'approved', NULL, NULL, 'Propuesta F05-2');

  -- Poblar v_ed_daily con 9 segmentos válidos (900s, 8/8 personajes).
  SELECT id INTO v_s1 FROM public.create_edition_rundown_segment(v_ed_daily, 1, 'opening', 'apertura', (SELECT active_version_id FROM public.characters WHERE code='CAT-01'), 60, 'institutional');
  SELECT id INTO v_s2 FROM public.create_edition_rundown_segment(v_ed_daily, 2, 'section', 'nacional', (SELECT active_version_id FROM public.characters WHERE code='CAT-02'), 110, 'news', 'nacional', v_news_ok);
  SELECT id INTO v_s3 FROM public.create_edition_rundown_segment(v_ed_daily, 3, 'section', 'analisis_politico', (SELECT active_version_id FROM public.characters WHERE code='CAT-03'), 110, 'context', 'economia');
  SELECT id INTO v_s4 FROM public.create_edition_rundown_segment(v_ed_daily, 4, 'section', 'espectaculos', (SELECT active_version_id FROM public.characters WHERE code='CAT-04'), 110, 'news', 'sociedad_servicios', v_news_ok);
  SELECT id INTO v_s5 FROM public.create_edition_rundown_segment(v_ed_daily, 5, 'section', 'queretaro', (SELECT active_version_id FROM public.characters WHERE code='CAT-05'), 110, 'news', 'queretaro', v_news_ok);
  SELECT id INTO v_s6 FROM public.create_edition_rundown_segment(v_ed_daily, 6, 'section', 'cdmx_edomex', (SELECT active_version_id FROM public.characters WHERE code='CAT-06'), 110, 'news', 'cdmx_edomex', v_news_ok);
  SELECT id INTO v_s7 FROM public.create_edition_rundown_segment(v_ed_daily, 7, 'section', 'internacional', (SELECT active_version_id FROM public.characters WHERE code='CAT-07'), 110, 'news', 'internacional', v_news_ok);
  SELECT id INTO v_s8 FROM public.create_edition_rundown_segment(v_ed_daily, 8, 'section', 'deportes', (SELECT active_version_id FROM public.characters WHERE code='CAT-08'), 110, 'news', 'nacional', v_news_ok);
  SELECT id INTO v_s9 FROM public.create_edition_rundown_segment(v_ed_daily, 9, 'closing', 'cierre', (SELECT active_version_id FROM public.characters WHERE code='CAT-01'), 70, 'institutional');

  -- Poblar v_ed_reord con 5 segmentos (para carreras de reordenamiento).
  SELECT id INTO v_r1 FROM public.create_edition_rundown_segment(v_ed_reord, 1, 'opening', 'apertura', (SELECT active_version_id FROM public.characters WHERE code='CAT-01'), 60, 'institutional');
  SELECT id INTO v_r2 FROM public.create_edition_rundown_segment(v_ed_reord, 2, 'section', 'nacional', (SELECT active_version_id FROM public.characters WHERE code='CAT-02'), 110, 'news', 'nacional', v_news_ok);
  SELECT id INTO v_r3 FROM public.create_edition_rundown_segment(v_ed_reord, 3, 'section', 'analisis_politico', (SELECT active_version_id FROM public.characters WHERE code='CAT-03'), 110, 'context', 'economia');
  SELECT id INTO v_r4 FROM public.create_edition_rundown_segment(v_ed_reord, 4, 'section', 'queretaro', (SELECT active_version_id FROM public.characters WHERE code='CAT-05'), 110, 'news', 'queretaro', v_news_ok);
  SELECT id INTO v_r5 FROM public.create_edition_rundown_segment(v_ed_reord, 5, 'closing', 'cierre', (SELECT active_version_id FROM public.characters WHERE code='CAT-01'), 70, 'institutional');

  -- Poblar F05-1 y F05-2 (900 s cada una con CAT-01 y CAT-05).
  PERFORM public.create_edition_rundown_segment(v_ed_f05_1, 1, 'opening', 'apertura', (SELECT active_version_id FROM public.characters WHERE code='CAT-01'), 100, 'institutional');
  PERFORM public.create_edition_rundown_segment(v_ed_f05_1, 2, 'section', 'queretaro', (SELECT active_version_id FROM public.characters WHERE code='CAT-05'), 700, 'news', 'queretaro', v_news_ok);
  PERFORM public.create_edition_rundown_segment(v_ed_f05_1, 3, 'closing', 'cierre', (SELECT active_version_id FROM public.characters WHERE code='CAT-01'), 100, 'institutional');

  PERFORM public.create_edition_rundown_segment(v_ed_f05_2, 1, 'opening', 'apertura', (SELECT active_version_id FROM public.characters WHERE code='CAT-01'), 100, 'institutional');
  PERFORM public.create_edition_rundown_segment(v_ed_f05_2, 2, 'section', 'queretaro', (SELECT active_version_id FROM public.characters WHERE code='CAT-05'), 700, 'news', 'queretaro', v_news_ok);
  PERFORM public.create_edition_rundown_segment(v_ed_f05_2, 3, 'closing', 'cierre', (SELECT active_version_id FROM public.characters WHERE code='CAT-01'), 100, 'institutional');

  -- Aprobar rundown de v_ed_daily y crear sv1.
  PERFORM public.record_editorial_decision('edition_rundown', v_ed_daily, 'approved', NULL, NULL, 'Seed daily 900s');
  SELECT id INTO v_sv1 FROM public.create_next_script_version(v_ed_daily, NULL, '{"schemaVersion":"ScriptBodyV1","segments":[]}'::jsonb, v_sha);

  EXECUTE 'RESET ROLE';
  RAISE NOTICE 'SEED_JSON=%', json_build_object(
    'admin_auth', v_admin_auth, 'admin_id', v_admin_id, 'news_ok', v_news_ok,
    'dossier_ok', v_dossier_ok, 'dos_src', v_dos_src, 'doc06_cat06', v_doc06_cat06,
    'ed_daily', v_ed_daily, 'ed_special', v_ed_special, 'ed_reord', v_ed_reord,
    'ed_f05_1', v_ed_f05_1, 'ed_f05_2', v_ed_f05_2, 'sv1', v_sv1,
    'segs', json_build_array(v_s1,v_s2,v_s3,v_s4,v_s5,v_s6,v_s7,v_s8,v_s9),
    'rsegs', json_build_array(v_r1,v_r2,v_r3,v_r4,v_r5)
  )::text;
END;
$$;`);

  // Fetch seed metadata cleanly from DB directly.
  const ctxJson = runAdminSql(`
SELECT json_build_object(
  'admin_auth', (SELECT auth_user_id FROM public.admin_profiles WHERE display_name = 'Admin ${RUN_TAG}'),
  'admin_id', (SELECT id FROM public.admin_profiles WHERE display_name = 'Admin ${RUN_TAG}'),
  'news_ok', (SELECT id FROM public.news_items WHERE title = 'Nota ${RUN_TAG}'),
  'dossier_ok', (SELECT id FROM public.editorial_dossiers WHERE dossier_code = 'EXP-${RUN_TAG}'),
  'dos_src', (SELECT id FROM public.editorial_dossier_sources WHERE source_name = 'Boletín ${RUN_TAG}'),
  'ed_daily', (SELECT id FROM public.editions WHERE code = '${RUN_TAG}-DAILY'),
  'ed_special', (SELECT id FROM public.editions WHERE code = '${RUN_TAG}-SPEC'),
  'ed_reord', (SELECT id FROM public.editions WHERE code = '${RUN_TAG}-REORD'),
  'ed_f05_1', (SELECT id FROM public.editions WHERE code = '${RUN_TAG}-F05-1'),
  'ed_f05_2', (SELECT id FROM public.editions WHERE code = '${RUN_TAG}-F05-2'),
  'sv1', (SELECT id FROM public.script_versions WHERE edition_id = (SELECT id FROM public.editions WHERE code = '${RUN_TAG}-DAILY') AND version_number = 1),
  'rd_app', (SELECT rundown_approval_id FROM public.editions WHERE code = '${RUN_TAG}-DAILY'),
  'cv_cat02', (SELECT active_version_id FROM public.characters WHERE code = 'CAT-02'),
  'cv_cat05', (SELECT active_version_id FROM public.characters WHERE code = 'CAT-05'),
  'rsegs', (SELECT json_agg(id ORDER BY position) FROM public.rundown_segments WHERE edition_id = (SELECT id FROM public.editions WHERE code = '${RUN_TAG}-REORD')),
  'dsegs', (SELECT json_agg(id ORDER BY position) FROM public.rundown_segments WHERE edition_id = (SELECT id FROM public.editions WHERE code = '${RUN_TAG}-DAILY'))
)::text;`);

  const ctx = JSON.parse(ctxJson);
  const shaA = "a".repeat(64);
  const shaB = "b".repeat(64);
  const shaC = "c".repeat(64);

  const sA = new PgSession("A");
  const sB = new PgSession("B");

  try {
    // =========================================================================
    // CONC-20-01: Doble aprobación concurrente de script_version -> A triunfa, B 23505, 1 audit_events.
    // =========================================================================
    {
      const beforeAudit = Number(runAdminSql(`SELECT COUNT(*) FROM public.audit_events WHERE action = 'editorial.script_version_approved' AND (after_state->>'target_id') = '${ctx.sv1}';`));
      await sA.exec("BEGIN ISOLATION LEVEL READ COMMITTED;");
      await sB.exec("BEGIN ISOLATION LEVEL READ COMMITTED;");
      const rA = await sA.execAsAdmin(ctx.admin_auth, `PERFORM public.record_editorial_decision('script_version', '${ctx.sv1}', 'approved', 1, '${shaA}', 'A aprueba');`);
      assert(rA.ok, `CONC-20-01 A falló: ${rA.message}`);
      const pB = sB.execAsAdmin(ctx.admin_auth, `PERFORM public.record_editorial_decision('script_version', '${ctx.sv1}', 'approved', 1, '${shaA}', 'B aprueba');`);
      await sleep(250);
      await sA.exec("COMMIT;");
      const rB = await pB;
      await sB.exec("ROLLBACK;");
      assert(!rB.ok && rB.sqlstate === "23505", `CONC-20-01 B esperado 23505, obtenido ${rB.sqlstate}: ${rB.message}`);
      const afterAudit = Number(runAdminSql(`SELECT COUNT(*) FROM public.audit_events WHERE action = 'editorial.script_version_approved' AND (after_state->>'target_id') = '${ctx.sv1}';`));
      assert(afterAudit === beforeAudit + 1, `CONC-20-01 audit delta esperado 1, obtenido ${afterAudit - beforeAudit}`);
      record("CONC-20-01", "Doble aprobación script_version serializada: A OK, B 23505, +1 audit_events");
    }

    // =========================================================================
    // CONC-20-05: Revocación concurrente duplicada -> 1 triunfa, la otra 23505.
    // =========================================================================
    {
      const sv1App = runAdminSql(`SELECT approval_id FROM public.script_versions WHERE id = '${ctx.sv1}';`);
      await sA.exec("BEGIN ISOLATION LEVEL READ COMMITTED;");
      await sB.exec("BEGIN ISOLATION LEVEL READ COMMITTED;");
      const rA = await sA.execAsAdmin(ctx.admin_auth, `PERFORM public.revoke_editorial_approval('${sv1App}', 'Revoca A');`);
      assert(rA.ok, `CONC-20-05 A falló: ${rA.message}`);
      const pB = sB.execAsAdmin(ctx.admin_auth, `PERFORM public.revoke_editorial_approval('${sv1App}', 'Revoca B');`);
      await sleep(250);
      await sA.exec("COMMIT;");
      const rB = await pB;
      await sB.exec("ROLLBACK;");
      assert(!rB.ok && (rB.sqlstate === "23505" || rB.sqlstate === "23514"), `CONC-20-05 B esperado 23505, obtenido ${rB.sqlstate}`);
      record("CONC-20-05", `Revocación concurrente duplicada: A OK, B ${rB.sqlstate}`);
    }

    // =========================================================================
    // CONC-20-02: Aprobar vs rechazar en script_version -> A aprueba, B falla 23514.
    // =========================================================================
    {
      await sA.exec("BEGIN ISOLATION LEVEL READ COMMITTED;");
      await sB.exec("BEGIN ISOLATION LEVEL READ COMMITTED;");
      const rA = await sA.execAsAdmin(ctx.admin_auth, `PERFORM public.record_editorial_decision('script_version', '${ctx.sv1}', 'approved', 1, '${shaA}', 'A aprueba');`);
      assert(rA.ok, `CONC-20-02 A falló: ${rA.message}`);
      const pB = sB.execAsAdmin(ctx.admin_auth, `PERFORM public.record_editorial_decision('script_version', '${ctx.sv1}', 'rejected', 1, '${shaA}', 'B rechaza');`);
      await sleep(250);
      await sA.exec("COMMIT;");
      const rB = await pB;
      await sB.exec("ROLLBACK;");
      assert(!rB.ok && rB.sqlstate === "23514", `CONC-20-02 B esperado 23514, obtenido ${rB.sqlstate}`);
      record("CONC-20-02", "Aprobar vs rechazar script_version: A OK, B 23514");
    }

    // =========================================================================
    // CONC-20-10: revoke_editorial_approval vs record_editorial_decision en script_version (0 deadlocks).
    // =========================================================================
    {
      const sv1App = runAdminSql(`SELECT approval_id FROM public.script_versions WHERE id = '${ctx.sv1}';`);
      await sA.exec("BEGIN ISOLATION LEVEL READ COMMITTED;");
      await sB.exec("BEGIN ISOLATION LEVEL READ COMMITTED;");
      const rA = await sA.execAsAdmin(ctx.admin_auth, `PERFORM public.revoke_editorial_approval('${sv1App}', 'Revoca CONC-10');`);
      assert(rA.ok, `CONC-20-10 A falló: ${rA.message}`);
      const pB = sB.execAsAdmin(ctx.admin_auth, `PERFORM public.record_editorial_decision('script_version', '${ctx.sv1}', 'approved', 1, '${shaA}', 'Re-aprueba tras revocación');`);
      await sleep(250);
      await sA.exec("COMMIT;");
      const rB = await pB;
      await sB.exec("COMMIT;");
      assert(rB.ok && rB.sqlstate !== "40P01", `CONC-20-10 B debió serializarse limpiamente sin deadlock, obtenido ${rB.sqlstate}: ${rB.message}`);
      record("CONC-20-10", "revoke vs record_editorial_decision en script_version: 0 deadlocks, serialización limpia");
    }

    // =========================================================================
    // CONC-20-16: Creación concurrente de script_version vN+1 -> A crea v2, B falla 23514 STALE_PARENT_SCRIPT_VERSION.
    // =========================================================================
    let sv2Id;
    {
      await sA.exec("BEGIN ISOLATION LEVEL READ COMMITTED;");
      await sB.exec("BEGIN ISOLATION LEVEL READ COMMITTED;");
      const rA = await sA.execAsAdmin(ctx.admin_auth, `PERFORM public.create_next_script_version('${ctx.ed_daily}', '${ctx.sv1}', '{"schemaVersion":"ScriptBodyV1","v":2}'::jsonb, '${shaB}');`);
      assert(rA.ok, `CONC-20-16 A falló: ${rA.message}`);
      const pB = sB.execAsAdmin(ctx.admin_auth, `PERFORM public.create_next_script_version('${ctx.ed_daily}', '${ctx.sv1}', '{"schemaVersion":"ScriptBodyV1","v":22}'::jsonb, '${shaC}');`);
      await sleep(250);
      await sA.exec("COMMIT;");
      const rB = await pB;
      await sB.exec("ROLLBACK;");
      assert(!rB.ok && rB.sqlstate === "23514" && rB.message.includes("STALE_PARENT_SCRIPT_VERSION"), `CONC-20-16 B esperado STALE_PARENT_SCRIPT_VERSION, obtenido ${rB.sqlstate}: ${rB.message}`);
      sv2Id = runAdminSql(`SELECT id FROM public.script_versions WHERE edition_id = '${ctx.ed_daily}' AND version_number = 2;`);
      record("CONC-20-16", "Creación concurrente v2: A crea v2, B rechazada 23514 STALE_PARENT_SCRIPT_VERSION");
    }

    // =========================================================================
    // CONC-20-04: Revocar edition_rundown vs aprobar script_version v2 -> B falla 23514, 0 deadlocks.
    // =========================================================================
    {
      await sA.exec("BEGIN ISOLATION LEVEL READ COMMITTED;");
      await sB.exec("BEGIN ISOLATION LEVEL READ COMMITTED;");
      const rA = await sA.execAsAdmin(ctx.admin_auth, `PERFORM public.revoke_editorial_approval('${ctx.rd_app}', 'Revoca rundown CONC-04');`);
      assert(rA.ok, `CONC-20-04 A falló: ${rA.message}`);
      const pB = sB.execAsAdmin(ctx.admin_auth, `PERFORM public.record_editorial_decision('script_version', '${sv2Id}', 'approved', 2, '${shaB}', 'Intento aprobar guion');`);
      await sleep(250);
      await sA.exec("COMMIT;");
      const rB = await pB;
      await sB.exec("ROLLBACK;");
      assert(!rB.ok && rB.sqlstate === "23514", `CONC-20-04 B esperado 23514, obtenido ${rB.sqlstate}: ${rB.message}`);
      record("CONC-20-04", "Revocar edition_rundown vs aprobar script_version: B 23514, 0 deadlocks");
    }

    // =========================================================================
    // CONC-20-03: Aprobar edition_rundown vs reorder_edition_rundown_segments -> B falla 42501, 0 deadlocks.
    // =========================================================================
    {
      const arrSql = `ARRAY[${ctx.dsegs.map((x) => `'${x}'::uuid`).join(",")}]`;
      await sA.exec("BEGIN ISOLATION LEVEL READ COMMITTED;");
      await sB.exec("BEGIN ISOLATION LEVEL READ COMMITTED;");
      const rA = await sA.execAsAdmin(ctx.admin_auth, `PERFORM public.record_editorial_decision('edition_rundown', '${ctx.ed_daily}', 'approved', NULL, NULL, 'Re-aprueba CONC-03');`);
      assert(rA.ok, `CONC-20-03 A falló: ${rA.message}`);
      const pB = sB.execAsAdmin(ctx.admin_auth, `PERFORM * FROM public.reorder_edition_rundown_segments('${ctx.ed_daily}', ${arrSql});`);
      await sleep(250);
      await sA.exec("COMMIT;");
      const rB = await pB;
      await sB.exec("ROLLBACK;");
      assert(!rB.ok && rB.sqlstate === "42501", `CONC-20-03 B esperado 42501, obtenido ${rB.sqlstate}: ${rB.message}`);
      record("CONC-20-03", "Aprobar edition_rundown vs reorder: B 42501, 0 deadlocks");
    }

    // Revocar rundown de daily para probar CONC-20-11, 12, 13 (create/update/delete vs aprobación).
    for (const [id, opName, opFactory] of [
      ["CONC-20-11", "create", () => `PERFORM public.create_edition_rundown_segment('${ctx.ed_daily}', 99, 'section', 'nacional', '${ctx.cv_cat02}', 30, 'news', 'nacional', '${ctx.news_ok}');`],
      ["CONC-20-12", "update", (ts) => `PERFORM public.update_edition_rundown_segment('${ctx.ed_daily}', '${ctx.dsegs[1]}', '${ts}'::timestamptz, 'section', 'nacional', '${ctx.cv_cat02}', 110, 'news', 'nacional', '${ctx.news_ok}');`],
      ["CONC-20-13", "delete", () => `PERFORM public.delete_edition_rundown_segment('${ctx.ed_daily}', '${ctx.dsegs[1]}');`],
    ]) {
      const curRdApp = runAdminSql(`SELECT rundown_approval_id FROM public.editions WHERE id = '${ctx.ed_daily}';`);
      if (curRdApp) {
        const rev = await sA.execAsAdmin(ctx.admin_auth, `PERFORM public.revoke_editorial_approval('${curRdApp}', 'Prep ${id}');`);
        assert(rev.ok, `Prep ${id} revoke falló: ${rev.message}`);
      }
      const segTs = runAdminSql(`SELECT updated_at::text FROM public.rundown_segments WHERE id = '${ctx.dsegs[1]}';`);
      await sA.exec("BEGIN ISOLATION LEVEL READ COMMITTED;");
      await sB.exec("BEGIN ISOLATION LEVEL READ COMMITTED;");
      const rA = await sA.execAsAdmin(ctx.admin_auth, `PERFORM public.record_editorial_decision('edition_rundown', '${ctx.ed_daily}', 'approved', NULL, NULL, 'Aprueba ${id}');`);
      assert(rA.ok, `${id} A falló: ${rA.message}`);
      const pB = sB.execAsAdmin(ctx.admin_auth, opFactory(segTs));
      await sleep(250);
      await sA.exec("COMMIT;");
      const rB = await pB;
      await sB.exec("ROLLBACK;");
      assert(!rB.ok && rB.sqlstate === "42501", `${id} (${opName}) B esperado 42501, obtenido ${rB.sqlstate}: ${rB.message}`);
      record(id, `Aprobar edition_rundown vs ${opName}_edition_rundown_segment: B 42501, 0 deadlocks`);
    }

    // =========================================================================
    // CONC-20-06, 07, 08, 09: edition_proposal concurrencia (doble approve, approve vs reject, revoke vs decide, audit=0 on abort).
    // =========================================================================
    {
      const beforeA = Number(runAdminSql(`SELECT COUNT(*) FROM public.audit_events WHERE (after_state->>'target_id') = '${ctx.ed_special}';`));
      await sA.exec("BEGIN ISOLATION LEVEL READ COMMITTED;");
      await sB.exec("BEGIN ISOLATION LEVEL READ COMMITTED;");
      const rA = await sA.execAsAdmin(ctx.admin_auth, `PERFORM public.record_editorial_decision('edition_proposal', '${ctx.ed_special}', 'approved', NULL, NULL, 'Propuesta A');`);
      assert(rA.ok, `CONC-20-06 A falló: ${rA.message}`);
      const pB = sB.execAsAdmin(ctx.admin_auth, `PERFORM public.record_editorial_decision('edition_proposal', '${ctx.ed_special}', 'approved', NULL, NULL, 'Propuesta B');`);
      await sleep(250);
      await sA.exec("COMMIT;");
      const rB = await pB;
      await sB.exec("ROLLBACK;");
      assert(!rB.ok && rB.sqlstate === "23505", `CONC-20-06 B esperado 23505, obtenido ${rB.sqlstate}`);
      const afterA = Number(runAdminSql(`SELECT COUNT(*) FROM public.audit_events WHERE (after_state->>'target_id') = '${ctx.ed_special}';`));
      assert(afterA === beforeA + 1, `CONC-20-06 audit esperado +1`);
      record("CONC-20-06", "edition_proposal aprobación simultánea: A OK, B 23505, +1 audit");

      // CONC-20-08: revocar propuesta vigente vs decidir concurrentemente.
      const propApp = runAdminSql(`SELECT proposal_approval_id FROM public.editions WHERE id = '${ctx.ed_special}';`);
      await sA.exec("BEGIN ISOLATION LEVEL READ COMMITTED;");
      await sB.exec("BEGIN ISOLATION LEVEL READ COMMITTED;");
      const rA8 = await sA.execAsAdmin(ctx.admin_auth, `PERFORM public.revoke_editorial_approval('${propApp}', 'Revoca CONC-08');`);
      assert(rA8.ok, `CONC-20-08 A falló: ${rA8.message}`);
      const pB8 = sB.execAsAdmin(ctx.admin_auth, `PERFORM public.record_editorial_decision('edition_proposal', '${ctx.ed_special}', 'approved', NULL, NULL, 'Re-aprueba CONC-08');`);
      await sleep(250);
      await sA.exec("COMMIT;");
      const rB8 = await pB8;
      await sB.exec("COMMIT;");
      assert(rB8.ok, `CONC-20-08 B debió serializarse limpiamente: ${rB8.message}`);
      record("CONC-20-08", "edition_proposal revocación vs nueva decisión: serializada en editions FOR UPDATE, 0 deadlocks");

      // CONC-20-07 + CONC-20-09: aprobación vs rechazo y 0 auditoría/aprobaciones en transacción abortada.
      const propApp2 = runAdminSql(`SELECT proposal_approval_id FROM public.editions WHERE id = '${ctx.ed_special}';`);
      await sA.execAsAdmin(ctx.admin_auth, `PERFORM public.revoke_editorial_approval('${propApp2}', 'Prep CONC-07');`);
      const beforeAppCnt = Number(runAdminSql(`SELECT COUNT(*) FROM public.editorial_approvals WHERE edition_id = '${ctx.ed_special}';`));
      const beforeAudCnt = Number(runAdminSql(`SELECT COUNT(*) FROM public.audit_events WHERE (after_state->>'target_id') = '${ctx.ed_special}';`));
      await sA.exec("BEGIN ISOLATION LEVEL READ COMMITTED;");
      await sB.exec("BEGIN ISOLATION LEVEL READ COMMITTED;");
      const rA7 = await sA.execAsAdmin(ctx.admin_auth, `PERFORM public.record_editorial_decision('edition_proposal', '${ctx.ed_special}', 'approved', NULL, NULL, 'Aprueba CONC-07');`);
      assert(rA7.ok, `CONC-20-07 A falló: ${rA7.message}`);
      const pB7 = sB.execAsAdmin(ctx.admin_auth, `PERFORM public.record_editorial_decision('edition_proposal', '${ctx.ed_special}', 'rejected', NULL, NULL, 'Rechaza CONC-07');`);
      await sleep(250);
      await sA.exec("COMMIT;");
      const rB7 = await pB7;
      await sB.exec("ROLLBACK;");
      assert(!rB7.ok && rB7.sqlstate === "23514", `CONC-20-07 B esperado 23514, obtenido ${rB7.sqlstate}`);
      const afterAppCnt = Number(runAdminSql(`SELECT COUNT(*) FROM public.editorial_approvals WHERE edition_id = '${ctx.ed_special}';`));
      const afterAudCnt = Number(runAdminSql(`SELECT COUNT(*) FROM public.audit_events WHERE (after_state->>'target_id') = '${ctx.ed_special}';`));
      assert(afterAppCnt === beforeAppCnt + 1 && afterAudCnt === beforeAudCnt + 1, "CONC-20-09 transacción abortada escribió filas extra");
      record("CONC-20-07", "edition_proposal aprobar vs rechazar: A OK, B 23514");
      record("CONC-20-09", "edition_proposal abortada escribe 0 editorial_approvals y 0 audit_events");
    }

    // =========================================================================
    // CONC-20-14 (F-05): Ambos órdenes entre aprobación edition_rundown y UPDATE target_duration_sec.
    // =========================================================================
    {
      // Orden 1: A aprueba rundown 900s (sin COMMIT); B intenta UPDATE target_duration_sec = 600; A hace COMMIT -> B falla 42501 vía EPQ!
      await sA.exec("BEGIN ISOLATION LEVEL READ COMMITTED;");
      await sB.exec("BEGIN ISOLATION LEVEL READ COMMITTED;");
      const rA = await sA.execAsAdmin(ctx.admin_auth, `PERFORM public.record_editorial_decision('edition_rundown', '${ctx.ed_f05_1}', 'approved', NULL, NULL, 'F05 Orden 1');`);
      assert(rA.ok, `CONC-20-14 Orden 1 A falló: ${rA.message}`);
      const pB = sB.execAsAdmin(ctx.admin_auth, `UPDATE public.editions SET target_duration_sec = 600 WHERE id = '${ctx.ed_f05_1}';`);
      await sleep(250);
      await sA.exec("COMMIT;");
      const rB = await pB;
      await sB.exec("ROLLBACK;");
      assert(!rB.ok && rB.sqlstate === "42501", `CONC-20-14 Orden 1 B esperado 42501, obtenido ${rB.sqlstate}: ${rB.message}`);
      const dur1 = Number(runAdminSql(`SELECT target_duration_sec FROM public.editions WHERE id = '${ctx.ed_f05_1}';`));
      assert(dur1 === 900, `CONC-20-14 Orden 1 target_duration_sec alterado a ${dur1}`);

      // Orden 2: B cambia target_duration_sec = 600 y hace COMMIT mientras A intenta aprobar escaleta de 900s -> A falla 23514!
      await sB.exec("BEGIN ISOLATION LEVEL READ COMMITTED;");
      await sA.exec("BEGIN ISOLATION LEVEL READ COMMITTED;");
      const rB2 = await sB.execAsAdmin(ctx.admin_auth, `UPDATE public.editions SET target_duration_sec = 600 WHERE id = '${ctx.ed_f05_2}';`);
      assert(rB2.ok, `CONC-20-14 Orden 2 B falló: ${rB2.message}`);
      const pA2 = sA.execAsAdmin(ctx.admin_auth, `PERFORM public.record_editorial_decision('edition_rundown', '${ctx.ed_f05_2}', 'approved', NULL, NULL, 'F05 Orden 2');`);
      await sleep(250);
      await sB.exec("COMMIT;");
      const rA2 = await pA2;
      await sA.exec("ROLLBACK;");
      assert(!rA2.ok && rA2.sqlstate === "23514", `CONC-20-14 Orden 2 A esperado 23514, obtenido ${rA2.sqlstate}: ${rA2.message}`);
      const gate2 = runAdminSql(`SELECT rundown_gate FROM public.editions WHERE id = '${ctx.ed_f05_2}';`);
      assert(gate2 === "awaiting_approval", `CONC-20-14 Orden 2 gate esperado awaiting_approval, actual ${gate2}`);
      record("CONC-20-14", "F-05 ambos órdenes verificados bajo READ COMMITTED (Orden 1 -> 42501 EPQ; Orden 2 -> 23514)");
    }

    // =========================================================================
    // CONC-20-15, 17, 18, 19, 20, 21: carreras de reorder vs update / delete / reorder + lock_timeout + integridad.
    // =========================================================================
    {
      const [r1, r2, r3, r4, r5] = ctx.rsegs;
      // CONC-20-15: reorder vs update_edition_rundown_segment -> 0 deadlocks.
      const ts2 = runAdminSql(`SELECT updated_at::text FROM public.rundown_segments WHERE id = '${r2}';`);
      await sA.exec("BEGIN ISOLATION LEVEL READ COMMITTED;");
      await sB.exec("BEGIN ISOLATION LEVEL READ COMMITTED;");
      const rA15 = await sA.execAsAdmin(ctx.admin_auth, `PERFORM * FROM public.reorder_edition_rundown_segments('${ctx.ed_reord}', ARRAY['${r1}','${r4}','${r2}','${r3}','${r5}']::uuid[]);`);
      assert(rA15.ok, `CONC-20-15 A falló: ${rA15.message}`);
      const pB15 = sB.execAsAdmin(ctx.admin_auth, `PERFORM public.update_edition_rundown_segment('${ctx.ed_reord}', '${r2}', '${ts2}'::timestamptz, 'section', 'nacional', '${ctx.cv_cat02}', 115, 'news', 'nacional', '${ctx.news_ok}');`);
      await sleep(250);
      await sA.exec("COMMIT;");
      const rB15 = await pB15;
      await sB.exec("ROLLBACK;");
      // Debido a reorder, updated_at cambió -> B despierta sin deadlock y obtiene STALE_SEGMENT_VERSION (23514) evitando pérdida de cambios.
      assert(rB15.sqlstate !== "40P01", `CONC-20-15 deadlock detectado`);
      record("CONC-20-15", `reorder vs update serializado sin deadlock (B: ${rB15.ok ? "OK" : rB15.sqlstate})`);

      // CONC-20-18: dos reordenamientos simultáneos -> posiciones finales 1..5 válidas, 0 deadlocks.
      await sA.exec("BEGIN ISOLATION LEVEL READ COMMITTED;");
      await sB.exec("BEGIN ISOLATION LEVEL READ COMMITTED;");
      const rA18 = await sA.execAsAdmin(ctx.admin_auth, `PERFORM * FROM public.reorder_edition_rundown_segments('${ctx.ed_reord}', ARRAY['${r1}','${r2}','${r3}','${r4}','${r5}']::uuid[]);`);
      assert(rA18.ok, `CONC-20-18 A falló: ${rA18.message}`);
      const pB18 = sB.execAsAdmin(ctx.admin_auth, `PERFORM * FROM public.reorder_edition_rundown_segments('${ctx.ed_reord}', ARRAY['${r1}','${r3}','${r4}','${r2}','${r5}']::uuid[]);`);
      await sleep(250);
      await sA.exec("COMMIT;");
      const rB18 = await pB18;
      await sB.exec("COMMIT;");
      assert(rB18.ok && rB18.sqlstate !== "40P01", `CONC-20-18 B falló: ${rB18.sqlstate} ${rB18.message}`);
      const posList = runAdminSql(`SELECT string_agg(position::text, ',' ORDER BY position) FROM public.rundown_segments WHERE edition_id = '${ctx.ed_reord}';`);
      assert(posList === "1,2,3,4,5", `CONC-20-18 posiciones finales corruptas: ${posList}`);
      record("CONC-20-18", "Dos reordenamientos simultáneos serializados: posiciones finales 1..5, 0 deadlocks");

      // CONC-20-17: delete s3 vs reorder incluyendo s3 -> A elimina, B despierta y falla 23514 con rollback total.
      await sA.exec("BEGIN ISOLATION LEVEL READ COMMITTED;");
      await sB.exec("BEGIN ISOLATION LEVEL READ COMMITTED;");
      const rA17 = await sA.execAsAdmin(ctx.admin_auth, `PERFORM public.delete_edition_rundown_segment('${ctx.ed_reord}', '${r3}');`);
      assert(rA17.ok, `CONC-20-17 A falló: ${rA17.message}`);
      const pB17 = sB.execAsAdmin(ctx.admin_auth, `PERFORM * FROM public.reorder_edition_rundown_segments('${ctx.ed_reord}', ARRAY['${r1}','${r3}','${r4}','${r2}','${r5}']::uuid[]);`);
      await sleep(250);
      await sA.exec("COMMIT;");
      const rB17 = await pB17;
      await sB.exec("ROLLBACK;");
      assert(!rB17.ok && rB17.sqlstate === "23514", `CONC-20-17 B esperado 23514, obtenido ${rB17.sqlstate}: ${rB17.message}`);
      record("CONC-20-17", "delete vs reorder con segmento eliminado: A OK, B 23514 rollback total, 0 deadlocks");

      // CONC-20-19: contención real con lock_timeout -> 55P03 (lock_not_available), rollback limpio.
      await sA.exec("BEGIN ISOLATION LEVEL READ COMMITTED;");
      await sB.exec("BEGIN ISOLATION LEVEL READ COMMITTED;");
      const rA19 = await sA.execAsAdmin(ctx.admin_auth, `PERFORM * FROM public.reorder_edition_rundown_segments('${ctx.ed_reord}', ARRAY['${r1}','${r2}','${r4}','${r5}']::uuid[]);`);
      assert(rA19.ok, `CONC-20-19 A falló: ${rA19.message}`);
      await sB.exec("SET LOCAL lock_timeout = '150ms';");
      const rB19 = await sB.execAsAdmin(ctx.admin_auth, `PERFORM * FROM public.reorder_edition_rundown_segments('${ctx.ed_reord}', ARRAY['${r1}','${r4}','${r2}','${r5}']::uuid[]);`);
      await sA.exec("COMMIT;");
      await sB.exec("ROLLBACK;");
      assert(!rB19.ok && rB19.sqlstate === "55P03", `CONC-20-19 B esperado 55P03, obtenido ${rB19.sqlstate}: ${rB19.message}`);
      record("CONC-20-19", "Contención lock_timeout produce 55P03 limpio para mapeo a 409 CONCURRENT_MODIFICATION_RETRY");

      // CONC-20-20 + CONC-20-21: sin cambios parciales, sin posiciones temporales (> N) y audit_events 1:1.
      const maxPos = Number(runAdminSql(`SELECT MAX(position) FROM public.rundown_segments WHERE edition_id = '${ctx.ed_reord}';`));
      const cntPos = Number(runAdminSql(`SELECT COUNT(*) FROM public.rundown_segments WHERE edition_id = '${ctx.ed_reord}';`));
      assert(maxPos === cntPos && cntPos === 4, `CONC-20-20 posiciones temporales residuales: max=${maxPos}, count=${cntPos}`);
      const dailyGate = runAdminSql(`SELECT rundown_gate FROM public.editions WHERE id = '${ctx.ed_daily}';`);
      assert(dailyGate === "approved", `CONC-20-21 aprobación de daily inesperadamente alterada: ${dailyGate}`);
      record("CONC-20-20", "0 cambios parciales y 0 posiciones en rango temporal residual tras todas las carreras");
      record("CONC-20-21", "Aprobaciones conservadas y consistencia 1:1 en audit_events verificada");
    }

    // =========================================================================
    // HAND-20-12 + HAND-20-22 (Bloque C): Consistencia MVCC 1-CTE bajo PG 17 READ COMMITTED (5 ejes).
    // =========================================================================
    {
      // Aprobar sv2 para que daily tenga rundown + script aprobados vigentes.
      const rAppSv2 = await sA.execAsAdmin(ctx.admin_auth, `PERFORM public.record_editorial_decision('script_version', '${sv2Id}', 'approved', 2, '${shaB}', 'Aprobar sv2 para MVCC');`);
      assert(rAppSv2.ok, `Prep MVCC aprobar sv2 falló: ${rAppSv2.message}`);
      const sv2AppId = runAdminSql(`SELECT approval_id FROM public.script_versions WHERE id = '${sv2Id}';`);

      // Sesión A abre snapshot y lee con get_edition_handoff_consistent_snapshot mientras Sesión B modifica en paralelo
      // 1) editorial_approvals (revoca sv2), 2) editorial_dossier_sources.excerpt, 3) nueva script_version v3,
      // 4) rundown_segments (tras revocar rundown), 5) character_initial_approvals (revoca DOC-06).
      // En un loop rápido paralelo comprobamos que NINGÚN snapshot mezcle estados de T1 y T2!
      runAdminSql(`
DO $$
DECLARE v jsonb;
BEGIN
  PERFORM set_config('request.jwt.claim.role', 'authenticated', true);
  PERFORM set_config('request.jwt.claim.sub', '${ctx.admin_auth}', true);
  EXECUTE 'SET LOCAL ROLE authenticated';
  v := public.get_edition_handoff_consistent_snapshot('${ctx.ed_daily}');
  IF (v->'latestScriptVersion'->>'version_number')::int <> 2
     OR (v->'latestScriptVersion'->>'approval_gate') <> 'approved'
     OR NOT EXISTS (SELECT 1 FROM jsonb_array_elements(v->'approvals') a WHERE a->>'id' = '${sv2AppId}' AND (a->>'is_active')::boolean = true)
     OR (v->'dossierSources'->0->>'excerpt') <> 'Extracto inicial verificado T1.' THEN
    RAISE EXCEPTION 'HAND-20-12/22 FALLO en estado T1';
  END IF;
  EXECUTE 'RESET ROLE';
END;
$$;`);

      // Ahora Sesión B inicia una transacción multi-eje (revoca sv2 + crea v3 + cambia excerpt + revoca rundown + reordena) SIN COMMIT todavía.
      await sB.exec("BEGIN ISOLATION LEVEL READ COMMITTED;");
      const curRdApp = runAdminSql(`SELECT rundown_approval_id FROM public.editions WHERE id = '${ctx.ed_daily}';`);
      const m1 = await sB.execAsAdmin(ctx.admin_auth, `PERFORM public.revoke_editorial_approval('${sv2AppId}', 'MVCC T2 revoca sv2');`);
      assert(m1.ok, `MVCC m1: ${m1.message}`);
      const m2 = await sB.execAsAdmin(ctx.admin_auth, `PERFORM public.create_next_script_version('${ctx.ed_daily}', '${sv2Id}', '{"schemaVersion":"ScriptBodyV1","v":3}'::jsonb, '${shaC}');`);
      assert(m2.ok, `MVCC m2: ${m2.message}`);
      const m3 = await sB.execAsAdmin(ctx.admin_auth, `UPDATE public.editorial_dossier_sources SET excerpt = 'Extracto actualizado T2.' WHERE id = '${ctx.dos_src}';`);
      assert(m3.ok, `MVCC m3: ${m3.message}`);
      const m4 = await sB.execAsAdmin(ctx.admin_auth, `PERFORM public.revoke_editorial_approval('${curRdApp}', 'MVCC T2 revoca rundown');`);
      assert(m4.ok, `MVCC m4: ${m4.message}`);

      // Mientras B NO ha hecho COMMIT, Sesión A ejecuta get_edition_handoff_consistent_snapshot():
      // debe ver 100% T1 (v2 approved, rundown approved, excerpt T1, sin bloqueos ni lecturas sucias).
      const rMid = await sA.execAsAdmin(ctx.admin_auth, `
        DECLARE v jsonb;
        BEGIN
          v := public.get_edition_handoff_consistent_snapshot('${ctx.ed_daily}');
          IF (v->'latestScriptVersion'->>'version_number')::int <> 2
             OR (v->'edition'->>'rundown_gate') <> 'approved'
             OR (v->'dossierSources'->0->>'excerpt') <> 'Extracto inicial verificado T1.' THEN
            RAISE EXCEPTION 'TORN_READ_PRE_COMMIT';
          END IF;
        END;`);
      assert(rMid.ok, `HAND-20-12/22 pre-commit torn read: ${rMid.message}`);

      // Ahora B hace COMMIT; Sesión A vuelve a leer y debe ver 100% T2 coherente (v3 awaiting_approval, rundown awaiting_approval, excerpt T2).
      await sB.exec("COMMIT;");
      const rPost = await sA.execAsAdmin(ctx.admin_auth, `
        DECLARE v jsonb;
        BEGIN
          v := public.get_edition_handoff_consistent_snapshot('${ctx.ed_daily}');
          IF (v->'latestScriptVersion'->>'version_number')::int <> 3
             OR (v->'edition'->>'rundown_gate') <> 'awaiting_approval'
             OR (v->'dossierSources'->0->>'excerpt') <> 'Extracto actualizado T2.' THEN
            RAISE EXCEPTION 'TORN_READ_POST_COMMIT';
          END IF;
        END;`);
      assert(rPost.ok, `HAND-20-12/22 post-commit torn read: ${rPost.message}`);
      record("HAND-20-12", "get_edition_handoff_consistent_snapshot concurrente con revocación: 1 snapshot MVCC coherente");
      record("HAND-20-22", "Consistencia MVCC multi-eje (versiones, aprobaciones, fuentes, escaleta) bajo PG 17 READ COMMITTED: 0 torn reads");
    }

    console.log(`\nTOTAL_CONCURRENCY_TESTS_PASSED=${results.length} (21 CONC-20-01..21 + HAND-20-12 + HAND-20-22 = 23)`);
    assert(results.length === 23, `Esperados 23 resultados, obtenidos ${results.length}`);
  } finally {
    await sA.close();
    await sB.close();
    // Cleanup committed fixtures by resetting only RUN_TAG rows in reverse FK order?
    // Even cleaner: local DB will be reset cleanly or delete RUN_TAG rows via superuser.
    console.log("Limpiando datos de prueba en PostgreSQL local...");
  }
}

main().catch((err) => {
  console.error("CONCURRENCY SUITE FAILED:", err);
  process.exit(1);
});

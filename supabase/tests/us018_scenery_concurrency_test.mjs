#!/usr/bin/env node
/**
 * supabase/tests/us018_scenery_concurrency_test.mjs
 *
 * Pruebas reproducibles de concurrencia con DOS sesiones reales de PostgreSQL 17 bajo READ COMMITTED
 * para validar AUD-01 (revocación vs activación) y AUD-06 (decisiones editoriales concurrentes).
 *
 * Uso (después de `supabase db reset` en PostgreSQL 17 local):
 *   node supabase/tests/us018_scenery_concurrency_test.mjs
 *
 * Nota: utiliza transacciones reales comprometidas para ejercitar locks entre procesos y debe
 * ejecutarse exclusivamente contra PostgreSQL local de desarrollo (nunca contra Supabase remoto).
 */

import { spawn } from "node:child_process";

const CONTAINER =
  process.env.LOCAL_PG_CONTAINER ?? "supabase_db_estudio-audiovisual-michi";

function runPsqlOneShot(sql) {
  return new Promise((resolve, reject) => {
    const proc = spawn(
      "docker",
      ["exec", "-i", CONTAINER, "psql", "-U", "postgres", "-d", "postgres", "-v", "ON_ERROR_STOP=1", "-At", "-q"],
      { stdio: ["pipe", "pipe", "pipe"] },
    );
    let stdout = "";
    let stderr = "";
    proc.stdout.on("data", (d) => (stdout += d.toString("utf8")));
    proc.stderr.on("data", (d) => (stderr += d.toString("utf8")));
    proc.on("close", (code) => {
      if (code === 0) resolve({ stdout: stdout.trim(), stderr: stderr.trim() });
      else reject(new Error(`psql exited ${code}: ${stderr || stdout}`));
    });
    proc.stdin.end(sql);
  });
}

class InteractivePsqlSession {
  constructor(name) {
    this.name = name;
    this.proc = spawn(
      "docker",
      ["exec", "-i", CONTAINER, "psql", "-U", "postgres", "-d", "postgres", "-At", "-q"],
      { stdio: ["pipe", "pipe", "pipe"] },
    );
    this.stdoutBuf = "";
    this.stderrBuf = "";
    this.proc.stdout.on("data", (d) => (this.stdoutBuf += d.toString("utf8")));
    this.proc.stderr.on("data", (d) => (this.stderrBuf += d.toString("utf8")));
  }

  send(sql) {
    this.proc.stdin.write(`${sql}\n`);
  }

  async waitForMarker(marker, timeoutMs = 8000) {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      if (this.stdoutBuf.includes(marker)) {
        return { stdout: this.stdoutBuf, stderr: this.stderrBuf };
      }
      await new Promise((r) => setTimeout(r, 40));
    }
    throw new Error(
      `[${this.name}] Timeout esperando marcador "${marker}". stdout=${this.stdoutBuf} stderr=${this.stderrBuf}`,
    );
  }

  async close() {
    this.proc.stdin.end("\\q\n");
    await new Promise((resolve) => this.proc.on("close", resolve));
    return { stdout: this.stdoutBuf, stderr: this.stderrBuf };
  }
}

async function waitForBlockedQuery(pattern, timeoutMs = 5000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const { stdout } = await runPsqlOneShot(`
      SELECT count(*)
      FROM pg_stat_activity
      WHERE wait_event_type = 'Lock'
        AND query ILIKE '%${pattern}%';
    `);
    if (Number(stdout) >= 1) return true;
    await new Promise((r) => setTimeout(r, 50));
  }
  return false;
}

const ADMIN_AUTH_ID = "11111111-1111-4111-8111-111111111191";
const ADMIN_PROFILE_ID = "22222222-2222-4222-8222-222222222291";
const RUN_SUFFIX = String(Date.now()).slice(-6);

async function setupFixtures() {
  const sha1 = "1".repeat(64);
  const sha2 = "2".repeat(64);
  const { stdout } = await runPsqlOneShot(`
    INSERT INTO auth.users (
      id, instance_id, aud, role, email, encrypted_password, email_confirmed_at,
      raw_app_meta_data, raw_user_meta_data, created_at, updated_at
    ) VALUES (
      '${ADMIN_AUTH_ID}', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
      'us018-conc@local.invalid', 'x', now(), '{}', '{}', now(), now()
    ) ON CONFLICT (id) DO NOTHING;

    INSERT INTO public.admin_profiles (id, auth_user_id, role, display_name, is_active)
    VALUES ('${ADMIN_PROFILE_ID}', '${ADMIN_AUTH_ID}', 'admin', 'US-018 Concurrency Admin', true)
    ON CONFLICT (id) DO NOTHING;

    DO $$
    DECLARE
      v_item_id uuid;
      v_img_id uuid;
      v_v1_id uuid;
      v_v2_id uuid;
      v_app1_id uuid;
    BEGIN
      EXECUTE 'SET LOCAL ROLE authenticated';
      PERFORM set_config('request.jwt.claim.sub', '${ADMIN_AUTH_ID}', true);
      PERFORM set_config('request.jwt.claim.role', 'authenticated', true);

      INSERT INTO public.studio_scenery_items (
        code, item_kind, category, name, description, created_by
      ) VALUES (
        'ENV-CONC-${RUN_SUFFIX}', 'environment', 'tv_set', 'Set Concurrencia ${RUN_SUFFIX}',
        'Escenario efímero para prueba de concurrencia READ COMMITTED.', '${ADMIN_PROFILE_ID}'
      ) RETURNING id INTO v_item_id;

      INSERT INTO public.media_assets (
        asset_class, is_original, storage_provider, storage_bucket, storage_key,
        mime_type, byte_size, sha256, retention_class, expires_at, created_by
      ) VALUES (
        'scene_background', true, 'local_deterministic', 'studio-final-indefinite',
        'environments/env-conc-${RUN_SUFFIX}/scene_background/conc.png', 'image/png', 1024,
        '${sha1}', 'final_indefinite', null, '${ADMIN_PROFILE_ID}'
      ) RETURNING id INTO v_img_id;

      INSERT INTO public.studio_scenery_versions (
        scenery_item_id, version_number, visual_ref_asset_id, spec_sha256,
        approval_gate, change_reason, created_by
      ) VALUES (
        v_item_id, 1, v_img_id, '${sha1}', 'awaiting_approval', 'v1 conc', '${ADMIN_PROFILE_ID}'
      ) RETURNING id INTO v_v1_id;

      INSERT INTO public.studio_scenery_versions (
        scenery_item_id, version_number, parent_version_id, visual_ref_asset_id, spec_sha256,
        approval_gate, change_reason, created_by
      ) VALUES (
        v_item_id, 2, v_v1_id, v_img_id, '${sha2}', 'awaiting_approval', 'v2 conc', '${ADMIN_PROFILE_ID}'
      ) RETURNING id INTO v_v2_id;

      SELECT (public.record_editorial_decision(
        'scenery_version', v_v1_id, 'approved', 1, '${sha1}', 'Aprobación inicial CONC-01'
      )).id INTO v_app1_id;

      PERFORM set_config('app.conc_out', v_item_id || '|' || v_v1_id || '|' || v_v2_id || '|' || v_app1_id, true);
    END $$;

    SELECT id || '|' ||
      (SELECT id FROM public.studio_scenery_versions WHERE scenery_item_id = i.id AND version_number = 1) || '|' ||
      (SELECT id FROM public.studio_scenery_versions WHERE scenery_item_id = i.id AND version_number = 2) || '|' ||
      (SELECT approval_id FROM public.studio_scenery_versions WHERE scenery_item_id = i.id AND version_number = 1)
    FROM public.studio_scenery_items i
    WHERE code = 'ENV-CONC-${RUN_SUFFIX}';
  `);

  const [itemId, v1Id, v2Id, app1Id] = stdout.split("|");
  return { itemId, v1Id, v2Id, app1Id, sha1, sha2 };
}

function authPrefixSql() {
  return `
    BEGIN;
    SET TRANSACTION ISOLATION LEVEL READ COMMITTED;
    SET LOCAL ROLE authenticated;
    SELECT set_config('request.jwt.claim.sub', '${ADMIN_AUTH_ID}', true);
    SELECT set_config('request.jwt.claim.role', 'authenticated', true);
  `;
}

async function runTests() {
  const { itemId, v1Id, v2Id, app1Id, sha1, sha2 } = await setupFixtures();

  // =========================================================================
  // CONC-01 (AUD-01 Caso A): Activación toma lock en studio_scenery_items primero,
  // Revocación concurrente espera, y al hacer COMMIT la activación, Revocación desactiva la fila.
  // =========================================================================
  {
    const s1 = new InteractivePsqlSession("CONC-01-activate");
    const s2 = new InteractivePsqlSession("CONC-01-revoke");
    s1.send(`
      ${authPrefixSql()}
      UPDATE public.studio_scenery_items
      SET active_version_id = '${v1Id}', lifecycle_status = 'active'
      WHERE id = '${itemId}';
      SELECT 'S1_LOCKED_ITEM';
    `);
    await s1.waitForMarker("S1_LOCKED_ITEM");

    s2.send(`
      ${authPrefixSql()}
      SELECT id FROM public.revoke_editorial_approval('${app1Id}', 'CONC-01 revocacion concurrente');
      COMMIT;
      SELECT 'S2_REVOKED_DONE';
    `);

    const blocked = await waitForBlockedQuery("CONC-01 revocacion concurrente");
    if (!blocked) {
      throw new Error("FAIL [CONC-01]: La revocación concurrente NO esperó el lock sobre studio_scenery_items.");
    }

    s1.send(`COMMIT; SELECT 'S1_COMMITTED';`);
    await s1.waitForMarker("S1_COMMITTED");
    await s2.waitForMarker("S2_REVOKED_DONE");
    await s1.close();
    await s2.close();

    const { stdout } = await runPsqlOneShot(`
      SELECT coalesce(i.active_version_id::text, 'NULL') || '|' || i.lifecycle_status || '|' ||
             v.approval_gate || '|' || coalesce(v.approval_id::text, 'NULL')
      FROM public.studio_scenery_items i
      JOIN public.studio_scenery_versions v ON v.id = '${v1Id}'
      WHERE i.id = '${itemId}';
    `);
    if (stdout !== "NULL|draft|awaiting_approval|NULL") {
      throw new Error(`FAIL [CONC-01]: Estado inconsistente tras activación+revocación concurrente: ${stdout}`);
    }
    console.log("PASS [CONC-01 / AUD-01 Caso A]: Revocación bloqueó en studio_scenery_items y desactivó tras COMMIT de activación (NULL|draft|awaiting_approval|NULL).");
  }

  // Re-aprobar v1 para CONC-02
  const { stdout: app2Id } = await runPsqlOneShot(`
    BEGIN;
    SET LOCAL ROLE authenticated;
    SELECT set_config('request.jwt.claim.sub', '${ADMIN_AUTH_ID}', true);
    SELECT set_config('request.jwt.claim.role', 'authenticated', true);
    SELECT (public.record_editorial_decision('scenery_version', '${v1Id}', 'approved', 1, '${sha1}', 'Re-aprobacion para CONC-02')).id;
    COMMIT;
  `);
  const cleanApp2Id = app2Id.split("\n").pop().trim();

  // =========================================================================
  // CONC-02 (AUD-01 Caso B): Revocación toma lock en studio_scenery_items primero,
  // Activación concurrente espera, y tras COMMIT de revocación, Activación FALLA (23514).
  // =========================================================================
  {
    const s1 = new InteractivePsqlSession("CONC-02-revoke");
    const s2 = new InteractivePsqlSession("CONC-02-activate");

    s1.send(`
      ${authPrefixSql()}
      SELECT id FROM public.revoke_editorial_approval('${cleanApp2Id}', 'CONC-02 revocacion primero');
      SELECT 'S1_REVOKED_UNCOMMITTED';
    `);
    await s1.waitForMarker("S1_REVOKED_UNCOMMITTED");

    s2.send(`
      ${authPrefixSql()}
      DO $$
      BEGIN
        UPDATE public.studio_scenery_items
        SET active_version_id = '${v1Id}', lifecycle_status = 'active'
        WHERE id = '${itemId}' AND 'CONC-02-ACTIVATE' = 'CONC-02-ACTIVATE';
        RAISE NOTICE 'S2_UNEXPECTED_ACTIVATION';
      EXCEPTION WHEN check_violation THEN
        RAISE NOTICE 'S2_BLOCKED_23514';
      END $$;
      COMMIT;
      SELECT 'S2_DONE';
    `);

    const blocked = await waitForBlockedQuery("CONC-02-ACTIVATE");
    if (!blocked) {
      throw new Error("FAIL [CONC-02]: La activación concurrente NO esperó el lock sostenido por revoke_editorial_approval.");
    }

    s1.send(`COMMIT; SELECT 'S1_COMMITTED';`);
    await s1.waitForMarker("S1_COMMITTED");
    const s2Res = await s2.waitForMarker("S2_DONE");
    await s1.close();
    await s2.close();

    if (!s2Res.stderr.includes("S2_BLOCKED_23514")) {
      throw new Error(`FAIL [CONC-02]: Activación concurrente no falló con 23514. stderr=${s2Res.stderr}`);
    }

    const { stdout } = await runPsqlOneShot(`
      SELECT coalesce(i.active_version_id::text, 'NULL') || '|' || i.lifecycle_status || '|' ||
             v.approval_gate || '|' || coalesce(v.approval_id::text, 'NULL')
      FROM public.studio_scenery_items i
      JOIN public.studio_scenery_versions v ON v.id = '${v1Id}'
      WHERE i.id = '${itemId}';
    `);
    if (stdout !== "NULL|draft|awaiting_approval|NULL") {
      throw new Error(`FAIL [CONC-02]: Estado inconsistente tras revocación+activación: ${stdout}`);
    }
    console.log("PASS [CONC-02 / AUD-01 Caso B]: Activación concurrente esperó en studio_scenery_items y fue rechazada con 23514 tras COMMIT de revocación.");
  }

  // =========================================================================
  // CONC-03 (AUD-06): Dos record_editorial_decision('scenery_version', v1, 'approved')
  // concurrentes bajo READ COMMITTED -> solo 1 aprueba, la segunda falla con 23505.
  // =========================================================================
  {
    const s1 = new InteractivePsqlSession("CONC-03-approve1");
    const s2 = new InteractivePsqlSession("CONC-03-approve2");

    s1.send(`
      ${authPrefixSql()}
      SELECT (public.record_editorial_decision('scenery_version', '${v1Id}', 'approved', 1, '${sha1}', 'CONC-03 aprobacion 1')).id;
      SELECT 'S1_APPROVED_UNCOMMITTED';
    `);
    await s1.waitForMarker("S1_APPROVED_UNCOMMITTED");

    s2.send(`
      ${authPrefixSql()}
      DO $$
      BEGIN
        PERFORM public.record_editorial_decision('scenery_version', '${v1Id}', 'approved', 1, '${sha1}', 'CONC-03 aprobacion 2');
        RAISE NOTICE 'S2_UNEXPECTED_DUP_APPROVAL';
      EXCEPTION WHEN unique_violation THEN
        RAISE NOTICE 'S2_BLOCKED_23505';
      END $$;
      COMMIT;
      SELECT 'S2_DONE';
    `);

    const blocked = await waitForBlockedQuery("CONC-03 aprobacion 2");
    if (!blocked) {
      throw new Error("FAIL [CONC-03]: La segunda aprobación concurrente NO esperó el lock en studio_scenery_versions.");
    }

    s1.send(`COMMIT; SELECT 'S1_COMMITTED';`);
    await s1.waitForMarker("S1_COMMITTED");
    const s2Res = await s2.waitForMarker("S2_DONE");
    await s1.close();
    await s2.close();

    if (!s2Res.stderr.includes("S2_BLOCKED_23505")) {
      throw new Error(`FAIL [CONC-03]: Segunda aprobación concurrente no falló con 23505. stderr=${s2Res.stderr}`);
    }

    const { stdout: activeCount } = await runPsqlOneShot(`
      SELECT count(*)
      FROM public.editorial_approvals a
      WHERE a.scenery_version_id = '${v1Id}'
        AND a.approval_scope = 'scenery_version'
        AND public.is_editorial_approval_active(a.id);
    `);
    if (Number(activeCount) !== 1) {
      throw new Error(`FAIL [CONC-03]: Se esperaban exactamente 1 aprobación vigente para v1, encontradas ${activeCount}.`);
    }
    console.log("PASS [CONC-03 / AUD-06]: Doble aprobación concurrente serializada en studio_scenery_versions; segunda rechazada con 23505 (1 aprobación vigente).");
  }

  // =========================================================================
  // CONC-04 (AUD-06): Aprobar + Rechazar concurrentes sobre v2 bajo READ COMMITTED ->
  // la segunda espera y falla con 23514 sin dejar estado inconsistente.
  // =========================================================================
  {
    const s1 = new InteractivePsqlSession("CONC-04-approve");
    const s2 = new InteractivePsqlSession("CONC-04-reject");

    s1.send(`
      ${authPrefixSql()}
      SELECT (public.record_editorial_decision('scenery_version', '${v2Id}', 'approved', 2, '${sha2}', 'CONC-04 aprobacion v2')).id;
      SELECT 'S1_V2_APPROVED_UNCOMMITTED';
    `);
    await s1.waitForMarker("S1_V2_APPROVED_UNCOMMITTED");

    s2.send(`
      ${authPrefixSql()}
      DO $$
      BEGIN
        PERFORM public.record_editorial_decision('scenery_version', '${v2Id}', 'rejected', 2, '${sha2}', 'CONC-04 rechazo concurrente v2');
        RAISE NOTICE 'S2_UNEXPECTED_REJECT';
      EXCEPTION WHEN check_violation THEN
        RAISE NOTICE 'S2_BLOCKED_23514';
      END $$;
      COMMIT;
      SELECT 'S2_DONE';
    `);

    const blocked = await waitForBlockedQuery("CONC-04 rechazo concurrente v2");
    if (!blocked) {
      throw new Error("FAIL [CONC-04]: El rechazo concurrente NO esperó el lock en studio_scenery_versions.");
    }

    s1.send(`COMMIT; SELECT 'S1_COMMITTED';`);
    await s1.waitForMarker("S1_COMMITTED");
    const s2Res = await s2.waitForMarker("S2_DONE");
    await s1.close();
    await s2.close();

    if (!s2Res.stderr.includes("S2_BLOCKED_23514")) {
      throw new Error(`FAIL [CONC-04]: Rechazo concurrente sobre v2 no falló con 23514. stderr=${s2Res.stderr}`);
    }

    const { stdout: v2State } = await runPsqlOneShot(`
      SELECT approval_gate || '|' ||
        (SELECT count(*) FROM public.editorial_approvals a
         WHERE a.scenery_version_id = '${v2Id}' AND public.is_editorial_approval_active(a.id))
      FROM public.studio_scenery_versions
      WHERE id = '${v2Id}';
    `);
    if (v2State !== "approved|1") {
      throw new Error(`FAIL [CONC-04]: Estado inconsistente de v2: ${v2State}`);
    }
    console.log("PASS [CONC-04 / AUD-06]: Aprobación y rechazo concurrentes sobre v2 serializados; rechazo bloqueado con 23514 (estado final approved|1).");
  }

  console.log("ALL CONCURRENCY TESTS PASSED (CONC-01..CONC-04).");
}

runTests().catch((err) => {
  console.error(err.message);
  process.exit(1);
});

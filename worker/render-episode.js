import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createClient } from "@supabase/supabase-js";
import {
  loadWorkerEnv,
  parseWorkerCliArgs,
  resolveResolutionPreset,
  SUPPORTED_JOB_TYPES,
} from "./lib/config.js";
import {
  resolveCharacterVoiceId,
  synthesizeSpeechWithElevenLabs,
} from "./lib/elevenlabs.js";
import { assembleNewscastMaster, renderSegmentClip } from "./lib/ffmpeg.js";
import { buildRenderFailureQaCheck, runTechnicalQa } from "./lib/qa.js";
import {
  buildFinalMasterKey,
  buildIntermediateClipKey,
  buildIntermediateVoiceKey,
  createR2Client,
  downloadBufferFromR2,
  sha256Hex,
  uploadBufferToR2,
} from "./lib/r2.js";

/**
 * Extrae el texto hablado de un segmento desde `script_versions.script_body`.
 */
export function extractSegmentSpeechText(scriptBody, rundownSegmentId, position) {
  const segments = Array.isArray(scriptBody?.segments) ? scriptBody.segments : [];
  const matched =
    segments.find((s) => s.rundownSegmentId === rundownSegmentId) ||
    segments.find((s) => Number(s.position) === Number(position));

  if (!matched) {
    throw new Error(
      `No se encontró el segmento ${rundownSegmentId} (posición ${position}) en script_body.`,
    );
  }

  const blocks = Array.isArray(matched.blocks)
    ? [...matched.blocks].sort((a, b) => Number(a.order) - Number(b.order))
    : [];
  const text = blocks
    .map((b) => String(b.text || "").trim())
    .filter(Boolean)
    .join(" ");

  if (!text) {
    throw new Error(
      `El segmento ${rundownSegmentId} (posición ${position}) no contiene bloques de texto para síntesis vocal.`,
    );
  }

  return text;
}

/**
 * Reclama atómicamente el siguiente job en cola para el worker.
 */
export async function claimNextProductionJob(supabase, workerId, editionIdFilter = null) {
  const nowIso = new Date().toISOString();
  let query = supabase
    .from("production_jobs")
    .select(
      "id, edition_id, capsule_id, provider_config_id, job_type, idempotency_key, status, priority, attempt_count, max_attempts, next_retry_at, input_payload, checkpoint_payload",
    )
    .eq("status", "queued")
    .in("job_type", SUPPORTED_JOB_TYPES)
    .or(`next_retry_at.is.null,next_retry_at.lte.${nowIso}`)
    .order("priority", { ascending: true })
    .order("created_at", { ascending: true })
    .limit(5);

  if (editionIdFilter) {
    query = query.eq("edition_id", editionIdFilter);
  }

  const { data: candidates, error } = await query;
  if (error) {
    throw new Error(`Error consultando production_jobs: ${error.message}`);
  }

  for (const candidate of candidates || []) {
    if (candidate.attempt_count >= candidate.max_attempts) {
      continue;
    }

    const { data: claimed, error: claimError } = await supabase
      .from("production_jobs")
      .update({
        status: "running",
        worker_id: workerId,
        locked_at: nowIso,
        started_at: nowIso,
        attempt_count: candidate.attempt_count + 1,
      })
      .eq("id", candidate.id)
      .eq("status", "queued")
      .select("id")
      .maybeSingle();

    if (!claimError && claimed) {
      return {
        ...candidate,
        attempt_count: candidate.attempt_count + 1,
        status: "running",
      };
    }
  }

  return null;
}

async function registerMediaAsset(supabase, asset) {
  const { data: existing } = await supabase
    .from("media_assets")
    .select("id, storage_key, sha256")
    .eq("storage_provider", asset.storageProvider)
    .eq("storage_bucket", asset.storageBucket)
    .eq("storage_key", asset.storageKey)
    .maybeSingle();

  if (existing) {
    return existing;
  }

  const { data, error } = await supabase
    .from("media_assets")
    .insert({
      edition_id: asset.editionId,
      character_id: asset.characterId ?? null,
      section_key: asset.sectionKey ?? null,
      asset_class: asset.assetClass,
      storage_provider: asset.storageProvider,
      storage_bucket: asset.storageBucket,
      storage_key: asset.storageKey,
      mime_type: asset.mimeType,
      byte_size: asset.byteSize,
      sha256: asset.sha256,
      is_original: asset.isOriginal,
      retention_class: asset.retentionClass,
      expires_at: asset.expiresAt,
      produced_by_job_id: asset.producedByJobId,
    })
    .select("id, storage_key, sha256")
    .single();

  if (error || !data) {
    throw new Error(`Error registrando media_assets (${asset.storageKey}): ${error?.message}`);
  }
  return data;
}

async function ensureCapsuleRecord(supabase, editionId, rundownSegmentId) {
  const { data: existing } = await supabase
    .from("capsules")
    .select("id, edition_id, rundown_segment_id, status, active_version_id")
    .eq("rundown_segment_id", rundownSegmentId)
    .maybeSingle();

  if (existing) {
    return existing;
  }

  const { data: created, error } = await supabase
    .from("capsules")
    .insert({
      edition_id: editionId,
      rundown_segment_id: rundownSegmentId,
      status: "in_production",
    })
    .select("id, edition_id, rundown_segment_id, status, active_version_id")
    .single();

  if (error || !created) {
    throw new Error(`Error creando cápsula para segmento ${rundownSegmentId}: ${error?.message}`);
  }
  return created;
}

/**
 * Ejecuta el pipeline completo para un job de `production_jobs`:
 * editions -> rundown_segments -> script_versions -> ElevenLabs -> R2 intermedios/
 * -> FFmpeg 720p/1080p -> capsule_versions -> master en R2 finales/
 * -> deliverable_versions -> QA Técnico (`ffprobe` + `silencedetect`) -> qa_checks.
 */
export async function processProductionJob({
  supabase,
  r2Client,
  r2Bucket,
  elevenLabsApiKey,
  job,
  resolutionOverride = null,
  synthesizeFn = synthesizeSpeechWithElevenLabs,
  renderSegmentFn = renderSegmentClip,
  assembleMasterFn = assembleNewscastMaster,
  runQaFn = runTechnicalQa,
}) {
  if (!job.edition_id) {
    throw new Error(`El job ${job.id} no tiene edition_id asignado.`);
  }

  const preset = resolveResolutionPreset(
    resolutionOverride || job.input_payload?.resolution,
  );

  const { data: edition, error: edError } = await supabase
    .from("editions")
    .select("id, code, title, edition_type, rundown_gate, proposal_gate, status")
    .eq("id", job.edition_id)
    .single();

  if (edError || !edition) {
    throw new Error(`Edición no encontrada (${job.edition_id}): ${edError?.message}`);
  }

  if (edition.rundown_gate !== "approved") {
    throw new Error(
      `La edición ${edition.code} no tiene escaleta aprobada (rundown_gate=${edition.rundown_gate}).`,
    );
  }

  const { data: segments, error: segError } = await supabase
    .from("rundown_segments")
    .select("id, edition_id, position, slot_role, section_key, character_version_id, target_duration_sec")
    .eq("edition_id", edition.id)
    .order("position", { ascending: true });

  if (segError || !segments || segments.length === 0) {
    throw new Error(`No hay segmentos en rundown_segments para ${edition.code}.`);
  }

  if (segments.length !== 5 && !job.input_payload?.allowNonFiveSegments) {
    throw new Error(
      `La edición ${edition.code} debe tener exactamente 5 segmentos para ensamblaje (actual: ${segments.length}).`,
    );
  }

  const { data: scriptVersion, error: svError } = await supabase
    .from("script_versions")
    .select("id, edition_id, version_number, script_body, content_sha256, approval_gate")
    .eq("edition_id", edition.id)
    .eq("approval_gate", "approved")
    .order("version_number", { ascending: false })
    .limit(1)
    .maybeSingle();

  if (svError || !scriptVersion) {
    throw new Error(`No existe script_version aprobada para la edición ${edition.code}.`);
  }

  const charVersionIds = [...new Set(segments.map((s) => s.character_version_id))];
  const { data: charVersions, error: cvError } = await supabase
    .from("character_versions")
    .select("id, character_id, voice_profile_spec, visual_ref_asset_id")
    .in("id", charVersionIds);

  if (cvError || !charVersions) {
    throw new Error(`Error cargando character_versions: ${cvError?.message}`);
  }

  const charIds = [...new Set(charVersions.map((cv) => cv.character_id))];
  const { data: characters, error: chError } = await supabase
    .from("characters")
    .select("id, code, name")
    .in("id", charIds);

  if (chError || !characters) {
    throw new Error(`Error cargando characters: ${chError?.message}`);
  }

  const visualAssetIds = [...new Set(charVersions.map((cv) => cv.visual_ref_asset_id).filter(Boolean))];
  const { data: visualAssets, error: vaError } = await supabase
    .from("media_assets")
    .select("id, storage_provider, storage_bucket, storage_key, mime_type")
    .in("id", visualAssetIds);

  if (vaError || !visualAssets) {
    throw new Error(`Error cargando visual_ref_asset_id en media_assets: ${vaError?.message}`);
  }

  const charVersionMap = new Map(charVersions.map((cv) => [cv.id, cv]));
  const characterMap = new Map(characters.map((c) => [c.id, c]));
  const visualAssetMap = new Map(visualAssets.map((a) => [a.id, a]));

  const workDir = await fs.mkdtemp(path.join(os.tmpdir(), `michi-render-${edition.code}-`));
  const capsuleVersionIds = [];
  const segmentClipPaths = [];
  let totalSynthesizedChars = 0;
  let lastCreatedCapsuleVersionId = null;

  try {
    for (const segment of segments) {
      const charVersion = charVersionMap.get(segment.character_version_id);
      if (!charVersion) {
        throw new Error(`Falta character_version ${segment.character_version_id}.`);
      }
      const character = characterMap.get(charVersion.character_id);
      if (!character) {
        throw new Error(`Falta personaje ${charVersion.character_id}.`);
      }
      const visualAsset = visualAssetMap.get(charVersion.visual_ref_asset_id);
      if (!visualAsset) {
        throw new Error(`Falta imagen maestra en R2 para ${character.code}.`);
      }

      const voiceId = resolveCharacterVoiceId(character.code, charVersion.voice_profile_spec);
      const speechText = extractSegmentSpeechText(
        scriptVersion.script_body,
        segment.id,
        segment.position,
      );

      // 1. Síntesis vocal con ElevenLabs (eleven_flash_v2_5)
      const tts = await synthesizeFn({
        apiKey: elevenLabsApiKey,
        voiceId,
        text: speechText,
      });
      totalSynthesizedChars += tts.characterCount;

      const voiceSha = sha256Hex(tts.audioBuffer);
      const voiceKey = buildIntermediateVoiceKey({
        editionCode: edition.code,
        characterCode: character.code,
        position: segment.position,
        sha256: voiceSha,
      });

      const voiceUpload = await uploadBufferToR2({
        client: r2Client,
        bucket: r2Bucket,
        key: voiceKey,
        body: tts.audioBuffer,
        contentType: "audio/mpeg",
        retentionClass: "intermediate_90d",
      });

      const voiceMediaAsset = await registerMediaAsset(supabase, {
        ...voiceUpload,
        editionId: edition.id,
        characterId: character.id,
        sectionKey: segment.section_key,
        assetClass: "voice_stem",
        isOriginal: false,
        producedByJobId: job.id,
      });

      // 2. Descarga imagen maestra y renderiza clip del segmento en FFmpeg
      const imageBytes = await downloadBufferFromR2({
        client: r2Client,
        bucket: visualAsset.storage_bucket || r2Bucket,
        key: visualAsset.storage_key,
      });

      const imageExt = visualAsset.mime_type === "image/jpeg" ? "jpg" : "png";
      const imagePath = path.join(workDir, `seg-${segment.position}-char.${imageExt}`);
      const audioPath = path.join(workDir, `seg-${segment.position}-voice.mp3`);
      const clipPath = path.join(workDir, `seg-${segment.position}-${preset.label}.mp4`);

      await fs.writeFile(imagePath, imageBytes);
      await fs.writeFile(audioPath, tts.audioBuffer);

      await renderSegmentFn({
        imagePath,
        audioPath,
        outputPath: clipPath,
        width: preset.width,
        height: preset.height,
        videoBitrate: preset.videoBitrate,
      });

      const clipBytes = await fs.readFile(clipPath);
      const clipSha = sha256Hex(clipBytes);
      const clipKey = buildIntermediateClipKey({
        editionCode: edition.code,
        characterCode: character.code,
        position: segment.position,
        resolution: preset.label,
        sha256: clipSha,
      });

      const clipUpload = await uploadBufferToR2({
        client: r2Client,
        bucket: r2Bucket,
        key: clipKey,
        body: clipBytes,
        contentType: "video/mp4",
        retentionClass: "intermediate_90d",
      });

      const clipMediaAsset = await registerMediaAsset(supabase, {
        ...clipUpload,
        editionId: edition.id,
        characterId: character.id,
        sectionKey: segment.section_key,
        assetClass: "capsule_video",
        isOriginal: false,
        producedByJobId: job.id,
      });

      // 3. Registrar capsule + capsule_version
      const capsule = await ensureCapsuleRecord(supabase, edition.id, segment.id);
      const { data: prevCapVer } = await supabase
        .from("capsule_versions")
        .select("id, version_number")
        .eq("capsule_id", capsule.id)
        .order("version_number", { ascending: false })
        .limit(1)
        .maybeSingle();

      const nextCapVerNum = prevCapVer ? prevCapVer.version_number + 1 : 1;
      const { data: capVer, error: capVerErr } = await supabase
        .from("capsule_versions")
        .insert({
          capsule_id: capsule.id,
          version_number: nextCapVerNum,
          parent_version_id: prevCapVer?.id ?? null,
          regeneration_mode: "initial",
          script_version_id: scriptVersion.id,
          character_version_id: segment.character_version_id,
          voice_asset_id: voiceMediaAsset.id,
          video_asset_id: clipMediaAsset.id,
          produced_by_job_id: job.id,
          content_sha256: clipUpload.sha256,
          qa_status: "pending",
          approval_gate: "awaiting_approval",
        })
        .select("id")
        .single();

      if (capVerErr || !capVer) {
        throw new Error(`Error insertando capsule_versions: ${capVerErr?.message}`);
      }

      lastCreatedCapsuleVersionId = capVer.id;
      capsuleVersionIds.push(capVer.id);
      segmentClipPaths.push(clipPath);

      await supabase
        .from("capsules")
        .update({
          status: "assembled",
          active_version_id: capVer.id,
        })
        .eq("id", capsule.id);
    }

    // 4. Ensamblar los 5 segmentos en master y subir a R2 finales/
    const masterPath = path.join(workDir, `master-${preset.label}.mp4`);
    await assembleMasterFn({
      segmentPaths: segmentClipPaths,
      outputPath: masterPath,
      width: preset.width,
      height: preset.height,
      videoBitrate: preset.videoBitrate,
      workDir,
    });

    const masterBytes = await fs.readFile(masterPath);
    const masterSha = sha256Hex(masterBytes);
    const masterKey = buildFinalMasterKey({
      editionCode: edition.code,
      resolution: preset.label,
      sha256: masterSha,
    });

    const masterUpload = await uploadBufferToR2({
      client: r2Client,
      bucket: r2Bucket,
      key: masterKey,
      body: masterBytes,
      contentType: "video/mp4",
      retentionClass: "final_indefinite",
    });

    const masterMediaAsset = await registerMediaAsset(supabase, {
      ...masterUpload,
      editionId: edition.id,
      assetClass: "assembled_master",
      isOriginal: true,
      producedByJobId: job.id,
    });

    // 5. Crear deliverable_version
    const { data: prevDeliv } = await supabase
      .from("deliverable_versions")
      .select("id, version_number")
      .eq("edition_id", edition.id)
      .eq("deliverable_kind", "assembled_newscast")
      .is("platform_channel", null)
      .eq("format_contract", preset.formatContract)
      .order("version_number", { ascending: false })
      .limit(1)
      .maybeSingle();

    const nextDelivVer = prevDeliv ? prevDeliv.version_number + 1 : 1;
    const { data: deliverable, error: delivErr } = await supabase
      .from("deliverable_versions")
      .insert({
        edition_id: edition.id,
        deliverable_kind: "assembled_newscast",
        platform_channel: null,
        format_contract: preset.formatContract,
        version_number: nextDelivVer,
        parent_version_id: prevDeliv?.id ?? null,
        script_version_id: scriptVersion.id,
        included_capsule_version_ids: capsuleVersionIds,
        master_asset_id: masterMediaAsset.id,
        produced_by_job_id: job.id,
        content_sha256: masterUpload.sha256,
        qa_status: "pending",
        approval_gate: "awaiting_approval",
      })
      .select("id")
      .single();

    if (delivErr || !deliverable) {
      throw new Error(`Error insertando deliverable_versions: ${delivErr?.message}`);
    }

    // 6. Ejecutar Runner de QA Técnico (ffprobe + silencedetect > 3s)
    const qaReport = await runQaFn({
      filePath: masterPath,
      expectedWidth: preset.width,
      expectedHeight: preset.height,
    });

    const qaRows = qaReport.checks.map((check) => ({
      deliverable_version_id: deliverable.id,
      production_job_id: job.id,
      check_code: check.check_code,
      severity: check.severity,
      result: check.result,
      measured_metrics: check.measured_metrics,
    }));

    const { error: qaInsertErr } = await supabase.from("qa_checks").insert(qaRows);
    if (qaInsertErr) {
      throw new Error(`Error insertando qa_checks: ${qaInsertErr.message}`);
    }

    const finalQaStatus = qaReport.hasBlockingFailure ? "failed_blocking" : "passed";
    await supabase
      .from("deliverable_versions")
      .update({ qa_status: finalQaStatus })
      .eq("id", deliverable.id);

    await supabase
      .from("capsule_versions")
      .update({ qa_status: finalQaStatus })
      .in("id", capsuleVersionIds);

    await supabase
      .from("editions")
      .update({ status: qaReport.hasBlockingFailure ? "qa" : "awaiting_final_approval" })
      .eq("id", edition.id);

    if (job.provider_config_id && totalSynthesizedChars > 0) {
      await supabase.from("cost_ledger").insert({
        provider_config_id: job.provider_config_id,
        edition_id: edition.id,
        production_job_id: job.id,
        process_type: "voice_synthesize_elevenlabs",
        usage_units: totalSynthesizedChars,
        unit_type: "characters",
        cost_usd: Number((totalSynthesizedChars * 0.000015).toFixed(6)),
      });
    }

    return {
      editionCode: edition.code,
      resolution: preset.label,
      deliverableVersionId: deliverable.id,
      masterKey: masterUpload.storageKey,
      masterSha256: masterUpload.sha256,
      capsuleVersionIds,
      qaPassed: qaReport.passed,
      qaStatus: finalQaStatus,
      synthesizedCharacters: totalSynthesizedChars,
    };
  } catch (error) {
    // Si ya existe una cápsula registrada y ocurrió un error de render, dejar bloqueo en qa_checks
    if (lastCreatedCapsuleVersionId) {
      await supabase.from("qa_checks").insert({
        capsule_version_id: lastCreatedCapsuleVersionId,
        production_job_id: job.id,
        ...buildRenderFailureQaCheck(error, "render_pipeline"),
      });
    }
    throw error;
  } finally {
    await fs.rm(workDir, { recursive: true, force: true }).catch(() => {});
  }
}

export async function runWorkerOnce({
  supabase,
  r2Client,
  r2Bucket,
  elevenLabsApiKey,
  workerId,
  resolutionOverride = null,
  editionIdFilter = null,
}) {
  const job = await claimNextProductionJob(supabase, workerId, editionIdFilter);
  if (!job) {
    return { processed: false, reason: "no_queued_jobs" };
  }

  try {
    const result = await processProductionJob({
      supabase,
      r2Client,
      r2Bucket,
      elevenLabsApiKey,
      job,
      resolutionOverride,
    });

    await supabase
      .from("production_jobs")
      .update({
        status: "succeeded",
        locked_at: null,
        finished_at: new Date().toISOString(),
        output_payload: result,
        error_code: null,
        error_message: null,
      })
      .eq("id", job.id);

    return { processed: true, jobId: job.id, status: "succeeded", result };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    const canRetry = job.attempt_count < job.max_attempts;
    const nextRetryAt = canRetry
      ? new Date(Date.now() + 60_000 * job.attempt_count).toISOString()
      : null;

    await supabase
      .from("production_jobs")
      .update({
        status: canRetry ? "queued" : "failed",
        locked_at: null,
        next_retry_at: nextRetryAt,
        finished_at: canRetry ? null : new Date().toISOString(),
        error_code: "RENDER_PIPELINE_ERROR",
        error_message: message.slice(0, 1000),
      })
      .eq("id", job.id);

    return {
      processed: true,
      jobId: job.id,
      status: canRetry ? "requeued" : "failed",
      error: message,
    };
  }
}

async function main() {
  const cli = parseWorkerCliArgs();
  const env = loadWorkerEnv();
  const supabase = createClient(env.supabaseUrl, env.supabaseServiceRoleKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const r2Client = createR2Client(env.r2);

  console.info(
    `[render-worker] Iniciado workerId=${cli.workerId} mode=${cli.once ? "once" : "daemon"}`,
  );

  do {
    const outcome = await runWorkerOnce({
      supabase,
      r2Client,
      r2Bucket: env.r2.bucket,
      elevenLabsApiKey: env.elevenLabsApiKey,
      workerId: cli.workerId,
      resolutionOverride: cli.resolution,
      editionIdFilter: cli.editionId,
    });

    if (outcome.processed) {
      console.info("[render-worker] Job procesado:", JSON.stringify(outcome));
      if (outcome.status === "failed" && cli.once) {
        process.exitCode = 1;
      }
    } else if (cli.once) {
      console.info("[render-worker] Sin trabajos en cola.");
    }

    if (!cli.once) {
      await new Promise((resolve) => setTimeout(resolve, cli.pollIntervalMs));
    }
  } while (!cli.once);
}

if (
  process.argv[1] &&
  path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url))
) {
  main().catch((err) => {
    console.error("[render-worker] Error fatal:", err);
    process.exitCode = 1;
  });
}

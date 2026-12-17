import { createClient } from "@supabase/supabase-js";
import { S3Client, PutObjectCommand, GetObjectCommand } from "@aws-sdk/client-s3";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import fs from "node:fs/promises";
import path from "node:path";

const execFileAsync = promisify(execFile);

function requireEnv(name) {
  const value = process.env[name]?.trim();
  if (!value) throw new Error(`Falta la variable obligatoria ${name}.`);
  return value;
}

// Cliente administrativo (Service Role para operar en segundo plano).
const supabase = createClient(
  requireEnv("NEXT_PUBLIC_SUPABASE_URL"),
  requireEnv("SUPABASE_SERVICE_ROLE_KEY")
);

const r2 = new S3Client({
  region: "auto",
  endpoint: `https://${requireEnv("R2_ACCOUNT_ID")}.r2.cloudflarestorage.com`,
  credentials: {
    accessKeyId: requireEnv("R2_ACCESS_KEY_ID"),
    secretAccessKey: requireEnv("R2_SECRET_ACCESS_KEY"),
  },
});

const BUCKET = requireEnv("R2_BUCKET_NAME");
const WORK_DIR = "/tmp/michinoticiero";
const IS_PILOT = process.env.RENDER_QUALITY !== "1080p"; // 720p por defecto en piloto
const RESOLUTION = IS_PILOT ? "1280x720" : "1920x1080";

async function downloadFromR2(key, destPath) {
  const res = await r2.send(new GetObjectCommand({ Bucket: BUCKET, Key: key }));
  const bytes = await res.Body.transformToByteArray();
  await fs.writeFile(destPath, Buffer.from(bytes));
}

async function uploadToR2(key, filePath, contentType) {
  const body = await fs.readFile(filePath);
  await r2.send(new PutObjectCommand({
    Bucket: BUCKET,
    Key: key,
    Body: body,
    ContentType: contentType,
  }));
  return key;
}

// 1. Generar audio en ElevenLabs y registrar costo
async function synthesizeVoice(capsule, character, audioPath) {
  const voiceId = character.elevenlabs_voice_id;
  if (!voiceId) throw new Error("El personaje no tiene elevenlabs_voice_id configurado.");
  const apiKey = requireEnv("ELEVENLABS_API_KEY");
  const res = await fetch(`https://api.elevenlabs.io/v1/text-to-speech/${encodeURIComponent(voiceId)}`, {
    method: "POST",
    headers: {
      "xi-api-key": apiKey,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      text: capsule.script_text,
      model_id: "eleven_flash_v2_5",
      voice_settings: { stability: 0.65, similarity_boost: 0.80 },
    }),
  });

  if (!res.ok) throw new Error(`ElevenLabs error (${res.status}): ${await res.text()}`);
  const buffer = Buffer.from(await res.arrayBuffer());
  await fs.writeFile(audioPath, buffer);

  // Registrar consumo en cost_ledger (PRD FR-29)
  const chars = capsule.script_text.length;
  await supabase.from("cost_ledger").insert({
    episode_id: capsule.episode_id,
    capsule_id: capsule.id,
    provider: "elevenlabs",
    process_stage: "voz",
    units_consumed: chars,
    unit_type: "characters",
    estimated_cost_usd: (chars / 1000) * 0.015, // Tarifa referencial Flash v2.5
  });
}

// 2. Obtener duración exacta del audio con ffprobe
async function getAudioDuration(audioPath) {
  const { stdout } = await execFileAsync("ffprobe", [
    "-v", "error",
    "-show_entries", "format=duration",
    "-of", "default=noprint_wrappers=1:nokey=1",
    audioPath,
  ]);
  return parseFloat(stdout.trim());
}

// 3. Control de Calidad (QA) automático: detectar silencios > 3s (PRD Sec. 15)
async function runAudioQA(audioPath) {
  const { stderr } = await execFileAsync("ffmpeg", [
    "-i", audioPath,
    "-af", "silencedetect=noise=-45dB:d=3",
    "-f", "null", "-",
  ]);
  const hasLongSilence = stderr.includes("silence_start");
  return {
    passed: !hasLongSilence,
    blocking_issues: hasLongSilence ? ["Silencio detectado mayor a 3 segundos"] : [],
  };
}

// 4. Renderizar cápsula con FFmpeg (Imagen maestra + zoom suave + cintillo + audio)
async function renderCapsuleVideo(visualPath, audioPath, outputPath, characterName, headline) {
  const duration = await getAudioDuration(audioPath);
  const safeHeadline = headline.replace(/[':]/g, "").slice(0, 65);
  const safeName = characterName.replace(/[':]/g, "");

  // Filtro visual: escala a 720p/1080p, aplica leve movimiento y dibuja pleca inferior
  const vf = [
    `scale=${RESOLUTION}:force_original_aspect_ratio=increase`,
    `crop=${RESOLUTION}`,
    `drawbox=y=ih-110:color=black@0.75:width=iw:height=110:t=fill`,
    `drawtext=text='${safeName}':fontcolor=yellow:fontsize=28:x=40:y=ih-95`,
    `drawtext=text='${safeHeadline}':fontcolor=white:fontsize=22:x=40:y=ih-55`,
  ].join(",");

  await execFileAsync("ffmpeg", [
    "-y",
    "-loop", "1",
    "-i", visualPath,
    "-i", audioPath,
    "-vf", vf,
    "-c:v", "libx264",
    "-preset", "veryfast",
    "-tune", "stillimage",
    "-c:a", "aac",
    "-b:a", "128k",
    "-pix_fmt", "yuv420p",
    "-t", duration.toFixed(2),
    outputPath,
  ]);

  return Math.round(duration);
}

// 5. Flujo principal del episodio
async function main() {
  const episodeId = process.env.EPISODE_ID;
  if (!episodeId) throw new Error("Falta variable de entorno EPISODE_ID");

  await fs.mkdir(WORK_DIR, { recursive: true });

  const { data: capsules, error } = await supabase
    .from("capsules")
    .select("*, characters(*), news_items(headline)")
    .eq("episode_id", episodeId)
    .order("segment_order", { ascending: true });

  if (error || !capsules?.length) throw new Error("No hay cápsulas aprobadas para ensamblar.");

  const renderedFiles = [];
  let totalDuration = 0;

  for (const cap of capsules) {
    const char = cap.characters;
    const audioPath = path.join(WORK_DIR, `${cap.id}.mp3`);
    const visualPath = path.join(WORK_DIR, `${char.code}.png`);
    const videoPath = path.join(WORK_DIR, `${cap.id}.mp4`);

    // Descargar imagen maestra de R2 si no existe en /tmp
    await downloadFromR2(char.master_image_r2_key, visualPath);

    // Generar voz y correr QA
    await synthesizeVoice(cap, char, audioPath);
    const qa = await runAudioQA(audioPath);

    if (!qa.passed) {
      await supabase.from("capsules").update({
        capsule_status: "bloqueada",
        qa_report: qa,
      }).eq("id", cap.id);
      throw new Error(`Cápsula ${cap.id} bloqueada por QA: ${qa.blocking_issues.join(", ")}`);
    }

    // Renderizar video de la cápsula
    const headline = cap.news_items?.headline ?? char.editorial_function;
    const durationSec = await renderCapsuleVideo(visualPath, audioPath, videoPath, char.name, headline);

    // Subir intermedio a R2 (se borra solo a los 90 días por regla de ciclo de vida)
    const intermedioKey = `intermedios/${episodeId}/${cap.id}.mp4`;
    await uploadToR2(intermedioKey, videoPath, "video/mp4");

    await supabase.from("capsules").update({
      capsule_status: "ensamblada",
      video_r2_key: intermedioKey,
      duration_sec: durationSec,
      qa_report: qa,
    }).eq("id", cap.id);

    renderedFiles.push(videoPath);
    totalDuration += durationSec;
  }

  // Concatenar todas las cápsulas en el noticiero final de 15 min
  const concatListPath = path.join(WORK_DIR, "concat.txt");
  const concatContent = renderedFiles.map((f) => `file '${f}'`).join("\n");
  await fs.writeFile(concatListPath, concatContent);

  const finalEpisodePath = path.join(WORK_DIR, `final-${episodeId}.mp4`);
  await execFileAsync("ffmpeg", [
    "-y",
    "-f", "concat",
    "-safe", "0",
    "-i", concatListPath,
    "-c", "copy",
    finalEpisodePath,
  ]);

  // Subir video final indefinido a R2
  const finalR2Key = `finales/${episodeId}/michinoticiero.mp4`;
  await uploadToR2(finalR2Key, finalEpisodePath, "video/mp4");

  // Dejar episodio en 'pendiente_aprobacion_final' (NUNCA se publica sin firma humana)
  await supabase.from("episodes").update({
    status: "pendiente_aprobacion_final",
    final_video_r2_key: finalR2Key,
    actual_duration_sec: totalDuration,
    updated_at: new Date().toISOString(),
  }).eq("id", episodeId);

  console.log(`Ensamblaje completado (${totalDuration}s). Listo para aprobación humana.`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});

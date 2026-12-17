import { execFile } from "node:child_process";
import { promisify } from "node:util";

const defaultExecFile = promisify(execFile);

export const MAX_SILENCE_SEC = 3;
export const MAX_AV_DURATION_DIFF_SEC = 0.5;
export const MAX_AV_START_OFFSET_SEC = 0.25;

/**
 * Parsea los intervalos reportados por el filtro `silencedetect` de FFmpeg en stderr.
 */
export function parseSilenceDetectOutput(stderr) {
  const text = String(stderr || "");
  const silences = [];
  let currentStart = null;

  for (const line of text.split(/\r?\n/)) {
    const startMatch = line.match(/silence_start:\s*(-?\d+(?:\.\d+)?)/);
    if (startMatch) {
      currentStart = Number(startMatch[1]);
      continue;
    }

    const endMatch = line.match(
      /silence_end:\s*(-?\d+(?:\.\d+)?)\s*\|\s*silence_duration:\s*(-?\d+(?:\.\d+)?)/,
    );
    if (endMatch) {
      silences.push({
        startSec: currentStart,
        endSec: Number(endMatch[1]),
        durationSec: Number(endMatch[2]),
      });
      currentStart = null;
    }
  }

  return silences;
}

/**
 * Evalúa integridad de streams y desfase A/V a partir de la salida JSON de `ffprobe`.
 */
export function evaluateProbeReport(probeJson, expectedWidth, expectedHeight) {
  const streams = Array.isArray(probeJson?.streams) ? probeJson.streams : [];
  const format = probeJson?.format || {};

  const videoStream = streams.find((s) => s.codec_type === "video") || null;
  const audioStream = streams.find((s) => s.codec_type === "audio") || null;

  const formatDuration = Number(format.duration || 0);
  const videoValid =
    Boolean(videoStream) &&
    Number(videoStream.width) === expectedWidth &&
    Number(videoStream.height) === expectedHeight &&
    formatDuration > 0;
  const audioValid = Boolean(audioStream) && formatDuration > 0;

  const integrityPassed = videoValid && audioValid;

  const integrityCheck = {
    check_code: "QA_RENDER_INTEGRITY",
    severity: "blocking",
    result: integrityPassed ? "passed" : "failed",
    measured_metrics: {
      expected_width: expectedWidth,
      expected_height: expectedHeight,
      actual_width: videoStream ? Number(videoStream.width) : null,
      actual_height: videoStream ? Number(videoStream.height) : null,
      has_video_stream: Boolean(videoStream),
      has_audio_stream: Boolean(audioStream),
      format_duration_sec: Number.isFinite(formatDuration) ? formatDuration : null,
    },
  };

  if (!videoStream || !audioStream) {
    return {
      integrityCheck,
      avSyncCheck: {
        check_code: "QA_AV_SYNC",
        severity: "blocking",
        result: "error",
        measured_metrics: {
          reason: "Falta stream de video o audio para calcular desfase A/V.",
          has_video_stream: Boolean(videoStream),
          has_audio_stream: Boolean(audioStream),
        },
      },
    };
  }

  const videoDuration = Number(videoStream.duration ?? formatDuration);
  const audioDuration = Number(audioStream.duration ?? formatDuration);
  const videoStart = Number(videoStream.start_time ?? 0);
  const audioStart = Number(audioStream.start_time ?? 0);

  const durationDiffSec = Math.abs(videoDuration - audioDuration);
  const startOffsetSec = Math.abs(videoStart - audioStart);
  const syncPassed =
    Number.isFinite(durationDiffSec) &&
    Number.isFinite(startOffsetSec) &&
    durationDiffSec <= MAX_AV_DURATION_DIFF_SEC &&
    startOffsetSec <= MAX_AV_START_OFFSET_SEC;

  const avSyncCheck = {
    check_code: "QA_AV_SYNC",
    severity: "blocking",
    result: syncPassed ? "passed" : "failed",
    measured_metrics: {
      video_duration_sec: Number(videoDuration.toFixed(4)),
      audio_duration_sec: Number(audioDuration.toFixed(4)),
      duration_diff_sec: Number(durationDiffSec.toFixed(4)),
      max_duration_diff_sec: MAX_AV_DURATION_DIFF_SEC,
      start_offset_sec: Number(startOffsetSec.toFixed(4)),
      max_start_offset_sec: MAX_AV_START_OFFSET_SEC,
    },
  };

  return { integrityCheck, avSyncCheck };
}

export function hasBlockingFailure(checks) {
  return checks.some(
    (c) => c.severity === "blocking" && (c.result === "failed" || c.result === "error"),
  );
}

export function buildRenderFailureQaCheck(error, stage = "render") {
  return {
    check_code: "QA_RENDER_EXECUTION",
    severity: "blocking",
    result: "error",
    measured_metrics: {
      stage,
      error_message: error instanceof Error ? error.message : String(error),
    },
  };
}

/**
 * Ejecuta el Runner de QA Técnico (`ffprobe` + `silencedetect` > 3s) sobre un archivo de video.
 */
export async function runTechnicalQa({
  filePath,
  expectedWidth,
  expectedHeight,
  silenceThresholdSec = MAX_SILENCE_SEC,
  execFileImpl = defaultExecFile,
}) {
  const checks = [];

  try {
    const { stdout: probeStdout } = await execFileImpl(
      "ffprobe",
      ["-v", "error", "-show_format", "-show_streams", "-of", "json", filePath],
      { maxBuffer: 10 * 1024 * 1024 },
    );
    const probeJson = JSON.parse(probeStdout || "{}");
    const { integrityCheck, avSyncCheck } = evaluateProbeReport(
      probeJson,
      expectedWidth,
      expectedHeight,
    );
    checks.push(integrityCheck, avSyncCheck);
  } catch (error) {
    checks.push({
      check_code: "QA_RENDER_INTEGRITY",
      severity: "blocking",
      result: "error",
      measured_metrics: {
        stage: "ffprobe",
        error_message: error instanceof Error ? error.message : String(error),
      },
    });
  }

  try {
    const { stderr } = await execFileImpl(
      "ffmpeg",
      [
        "-i",
        filePath,
        "-af",
        `silencedetect=noise=-40dB:d=${silenceThresholdSec}`,
        "-f",
        "null",
        "-",
      ],
      { maxBuffer: 10 * 1024 * 1024 },
    );

    const silences = parseSilenceDetectOutput(stderr);
    const longSilences = silences.filter((s) => s.durationSec > silenceThresholdSec);
    const maxSilenceSec = silences.reduce(
      (max, item) => Math.max(max, item.durationSec),
      0,
    );

    checks.push({
      check_code: "QA_SILENCE_DETECT",
      severity: "blocking",
      result: longSilences.length > 0 ? "failed" : "passed",
      measured_metrics: {
        threshold_sec: silenceThresholdSec,
        max_silence_sec: Number(maxSilenceSec.toFixed(3)),
        long_silence_count: longSilences.length,
        silences: longSilences,
      },
    });
  } catch (error) {
    checks.push({
      check_code: "QA_SILENCE_DETECT",
      severity: "blocking",
      result: "error",
      measured_metrics: {
        stage: "ffmpeg_silencedetect",
        error_message: error instanceof Error ? error.message : String(error),
      },
    });
  }

  return {
    passed: !hasBlockingFailure(checks),
    hasBlockingFailure: hasBlockingFailure(checks),
    checks,
  };
}

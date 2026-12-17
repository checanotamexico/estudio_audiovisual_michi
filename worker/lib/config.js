export const RESOLUTION_PRESETS = Object.freeze({
  "720p": Object.freeze({
    label: "720p",
    width: 1280,
    height: 720,
    formatContract: "16:9_720p",
    videoBitrate: "2500k",
  }),
  "1080p": Object.freeze({
    label: "1080p",
    width: 1920,
    height: 1080,
    formatContract: "16:9_1080p",
    videoBitrate: "5000k",
  }),
});

export const SUPPORTED_JOB_TYPES = Object.freeze([
  "voice_synthesize",
  "capsule_render",
  "newscast_assemble",
  "qa_evaluate",
]);

export function resolveResolutionPreset(value) {
  const normalized = String(value || process.env.RENDER_RESOLUTION || "720p")
    .trim()
    .toLowerCase();

  if (normalized === "720p" || normalized === "1080p") {
    return RESOLUTION_PRESETS[normalized];
  }

  throw new Error(
    `Resolución no soportada: "${value}". Usa "720p" (1280x720, piloto) o "1080p" (1920x1080, producción).`,
  );
}

export function parseWorkerCliArgs(argv = process.argv.slice(2)) {
  const options = {
    once: false,
    resolution: null,
    editionId: null,
    pollIntervalMs: Number(process.env.WORKER_POLL_INTERVAL_MS || 15000),
    workerId:
      process.env.WORKER_ID?.trim() ||
      `render-worker-${process.pid}-${Date.now().toString(36)}`,
  };

  for (const arg of argv) {
    if (arg === "--once") {
      options.once = true;
    } else if (arg.startsWith("--resolution=")) {
      options.resolution = arg.slice("--resolution=".length).trim();
    } else if (arg.startsWith("--edition-id=")) {
      options.editionId = arg.slice("--edition-id=".length).trim() || null;
    } else if (arg.startsWith("--poll-ms=")) {
      const parsed = Number(arg.slice("--poll-ms=".length));
      if (Number.isFinite(parsed) && parsed >= 1000) {
        options.pollIntervalMs = parsed;
      }
    }
  }

  return options;
}

function requireEnv(name, fallbackNames = []) {
  const candidates = [name, ...fallbackNames];
  for (const key of candidates) {
    const val = process.env[key]?.trim();
    if (val) return val;
  }
  throw new Error(
    `Falta variable de entorno obligatoria: ${candidates.join(" o ")}.`,
  );
}

export function loadWorkerEnv() {
  const supabaseUrl = requireEnv("NEXT_PUBLIC_SUPABASE_URL", ["SUPABASE_URL"]);
  const supabaseServiceRoleKey = requireEnv("SUPABASE_SERVICE_ROLE_KEY");
  const elevenLabsApiKey = requireEnv("ELEVENLABS_API_KEY");
  const r2AccountId = requireEnv("CLOUDFLARE_R2_ACCOUNT_ID", ["R2_ACCOUNT_ID"]);
  const r2Bucket = requireEnv("CLOUDFLARE_R2_BUCKET", ["R2_BUCKET"]);
  const r2AccessKeyId = requireEnv("CLOUDFLARE_R2_ACCESS_KEY_ID", [
    "R2_ACCESS_KEY_ID",
  ]);
  const r2SecretAccessKey = requireEnv("CLOUDFLARE_R2_SECRET_ACCESS_KEY", [
    "R2_SECRET_ACCESS_KEY",
  ]);

  return {
    supabaseUrl,
    supabaseServiceRoleKey,
    elevenLabsApiKey,
    r2: {
      accountId: r2AccountId,
      bucket: r2Bucket,
      accessKeyId: r2AccessKeyId,
      secretAccessKey: r2SecretAccessKey,
      endpoint: `https://${r2AccountId}.r2.cloudflarestorage.com`,
    },
  };
}

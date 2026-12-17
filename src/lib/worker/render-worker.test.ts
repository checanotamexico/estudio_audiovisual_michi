import { describe, expect, it, vi } from "vitest";
import { resolveResolutionPreset } from "../../../worker/lib/config.js";
import {
  ELEVENLABS_MODEL_ID,
  OFFICIAL_CHARACTER_CODES,
  resolveCharacterVoiceId,
  synthesizeSpeechWithElevenLabs,
} from "../../../worker/lib/elevenlabs.js";
import { buildSegmentRenderArgs } from "../../../worker/lib/ffmpeg.js";
import {
  evaluateProbeReport,
  hasBlockingFailure,
  parseSilenceDetectOutput,
  runTechnicalQa,
} from "../../../worker/lib/qa.js";
import {
  assertCanonicalR2Key,
  buildFinalMasterKey,
  buildIntermediateClipKey,
  buildIntermediateVoiceKey,
} from "../../../worker/lib/r2.js";
import { extractSegmentSpeechText } from "../../../worker/render-episode.js";

describe("Worker de renderizado audiovisual", () => {
  it("soporta resoluciones 720p (piloto) y 1080p (producción) y rechaza inválidas", () => {
    const p720 = resolveResolutionPreset("720p");
    expect(p720.width).toBe(1280);
    expect(p720.height).toBe(720);
    expect(p720.formatContract).toBe("16:9_720p");

    const p1080 = resolveResolutionPreset("1080p");
    expect(p1080.width).toBe(1920);
    expect(p1080.height).toBe(1080);
    expect(p1080.formatContract).toBe("16:9_1080p");

    expect(() => resolveResolutionPreset("480p")).toThrow(/Resolución no soportada/);
  });

  it("resuelve voice_id fijo para CAT-01..CAT-08 y sintetiza con eleven_flash_v2_5", async () => {
    for (const code of OFFICIAL_CHARACTER_CODES) {
      const voiceId = resolveCharacterVoiceId(code, {
        providerVoiceRef: `voice_${code.toLowerCase()}`,
      });
      expect(voiceId).toBe(`voice_${code.toLowerCase()}`);
    }

    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      arrayBuffer: async () => new Uint8Array([1, 2, 3, 4]).buffer,
    });

    const result = await synthesizeSpeechWithElevenLabs({
      apiKey: "xi-test-key",
      voiceId: "voice_cat-01",
      text: "Buenas noches, bienvenidos al Michinoticiero.",
      fetchImpl: fetchMock as unknown as typeof fetch,
    });

    expect(result.modelId).toBe(ELEVENLABS_MODEL_ID);
    expect(result.audioBuffer.byteLength).toBe(4);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [, requestInit] = fetchMock.mock.calls[0];
    expect(JSON.parse(String(requestInit.body)).model_id).toBe("eleven_flash_v2_5");
  });

  it("genera claves R2 canónicas en intermedios/ y finales/", () => {
    const sha = "a".repeat(64);
    const voiceKey = buildIntermediateVoiceKey({
      editionCode: "ED-2026-12-17",
      characterCode: "CAT-01",
      position: 1,
      sha256: sha,
    });
    const clipKey = buildIntermediateClipKey({
      editionCode: "ED-2026-12-17",
      characterCode: "CAT-01",
      position: 1,
      resolution: "720p",
      sha256: sha,
    });
    const masterKey = buildFinalMasterKey({
      editionCode: "ED-2026-12-17",
      resolution: "1080p",
      sha256: sha,
    });

    expect(voiceKey.startsWith("intermedios/")).toBe(true);
    expect(clipKey.startsWith("intermedios/")).toBe(true);
    expect(masterKey.startsWith("finales/")).toBe(true);
    expect(() => assertCanonicalR2Key("otros/file.mp4")).toThrow();
  });

  it("construye argumentos FFmpeg correctos para 720p y 1080p", () => {
    const args720 = buildSegmentRenderArgs({
      imagePath: "/tmp/cat.png",
      audioPath: "/tmp/voice.mp3",
      outputPath: "/tmp/out.mp4",
      width: 1280,
      height: 720,
      videoBitrate: "2500k",
    });
    expect(args720.join(" ")).toContain("scale=1280:720");

    const args1080 = buildSegmentRenderArgs({
      imagePath: "/tmp/cat.png",
      audioPath: "/tmp/voice.mp3",
      outputPath: "/tmp/out.mp4",
      width: 1920,
      height: 1080,
      videoBitrate: "5000k",
    });
    expect(args1080.join(" ")).toContain("scale=1920:1080");
  });

  it("detecta silencios > 3s, desfase A/V y errores de render en QA Técnico", async () => {
    const silences = parseSilenceDetectOutput(
      "[silencedetect @ 0x1] silence_start: 12.5\n[silencedetect @ 0x1] silence_end: 16.2 | silence_duration: 3.7\n",
    );
    expect(silences).toHaveLength(1);
    expect(silences[0].durationSec).toBe(3.7);

    const desyncProbe = evaluateProbeReport(
      {
        format: { duration: "60.0" },
        streams: [
          { codec_type: "video", width: 1280, height: 720, duration: "60.0", start_time: "0.0" },
          { codec_type: "audio", duration: "58.0", start_time: "0.0" },
        ],
      },
      1280,
      720,
    );
    expect(desyncProbe.integrityCheck.result).toBe("passed");
    expect(desyncProbe.avSyncCheck.result).toBe("failed");
    expect(desyncProbe.avSyncCheck.severity).toBe("blocking");

    const execMock = vi.fn().mockImplementation(async (cmd: string) => {
      if (cmd === "ffprobe") {
        return {
          stdout: JSON.stringify({
            format: { duration: "30.0" },
            streams: [
              { codec_type: "video", width: 1280, height: 720, duration: "30.0", start_time: "0.0" },
              { codec_type: "audio", duration: "30.0", start_time: "0.0" },
            ],
          }),
          stderr: "",
        };
      }
      return {
        stdout: "",
        stderr:
          "[silencedetect @ 0x1] silence_start: 5.0\n[silencedetect @ 0x1] silence_end: 9.1 | silence_duration: 4.1\n",
      };
    });

    const qaReport = await runTechnicalQa({
      filePath: "/tmp/master.mp4",
      expectedWidth: 1280,
      expectedHeight: 720,
      execFileImpl: execMock,
    });

    expect(qaReport.passed).toBe(false);
    expect(qaReport.hasBlockingFailure).toBe(true);
    expect(hasBlockingFailure(qaReport.checks)).toBe(true);
    const silenceCheck = qaReport.checks.find((c) => c.check_code === "QA_SILENCE_DETECT");
    expect(silenceCheck?.severity).toBe("blocking");
    expect(silenceCheck?.result).toBe("failed");
  });

  it("extrae texto ordenado de script_body por rundownSegmentId", () => {
    const text = extractSegmentSpeechText(
      {
        segments: [
          {
            rundownSegmentId: "seg-1",
            position: 1,
            blocks: [
              { order: 2, text: "Segunda frase." },
              { order: 1, text: "Primera frase." },
            ],
          },
        ],
      },
      "seg-1",
      1,
    );
    expect(text).toBe("Primera frase. Segunda frase.");
  });
});

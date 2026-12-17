import { execFile } from "node:child_process";
import fs from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";

const defaultExecFile = promisify(execFile);

export function buildSegmentRenderArgs({
  imagePath,
  audioPath,
  outputPath,
  width,
  height,
  videoBitrate = "2500k",
}) {
  const vf = `scale=${width}:${height}:force_original_aspect_ratio=decrease,pad=${width}:${height}:(ow-iw)/2:(oh-ih)/2:color=black,setsar=1,fps=30`;
  return [
    "-y",
    "-loop",
    "1",
    "-framerate",
    "30",
    "-i",
    imagePath,
    "-i",
    audioPath,
    "-vf",
    vf,
    "-c:v",
    "libx264",
    "-preset",
    "veryfast",
    "-tune",
    "stillimage",
    "-pix_fmt",
    "yuv420p",
    "-b:v",
    videoBitrate,
    "-c:a",
    "aac",
    "-ar",
    "48000",
    "-ac",
    "2",
    "-b:a",
    "192k",
    "-shortest",
    "-movflags",
    "+faststart",
    outputPath,
  ];
}

export function buildAssembleConcatArgs({
  concatListPath,
  outputPath,
  width,
  height,
  videoBitrate = "2500k",
}) {
  return [
    "-y",
    "-f",
    "concat",
    "-safe",
    "0",
    "-i",
    concatListPath,
    "-vf",
    `scale=${width}:${height}:force_original_aspect_ratio=decrease,pad=${width}:${height}:(ow-iw)/2:(oh-ih)/2:color=black,setsar=1,fps=30`,
    "-c:v",
    "libx264",
    "-preset",
    "veryfast",
    "-pix_fmt",
    "yuv420p",
    "-b:v",
    videoBitrate,
    "-c:a",
    "aac",
    "-ar",
    "48000",
    "-ac",
    "2",
    "-b:a",
    "192k",
    "-movflags",
    "+faststart",
    outputPath,
  ];
}

export async function renderSegmentClip({
  imagePath,
  audioPath,
  outputPath,
  width,
  height,
  videoBitrate,
  execFileImpl = defaultExecFile,
}) {
  const args = buildSegmentRenderArgs({
    imagePath,
    audioPath,
    outputPath,
    width,
    height,
    videoBitrate,
  });

  await execFileImpl("ffmpeg", args, { maxBuffer: 10 * 1024 * 1024 });
  return outputPath;
}

export async function assembleNewscastMaster({
  segmentPaths,
  outputPath,
  width,
  height,
  videoBitrate,
  workDir,
  execFileImpl = defaultExecFile,
}) {
  if (!Array.isArray(segmentPaths) || segmentPaths.length === 0) {
    throw new Error("Se requiere al menos un segmento renderizado para ensamblar el master.");
  }

  const concatListPath = path.join(workDir, "concat-list.txt");
  const lines = segmentPaths.map(
    (segmentPath) => `file '${segmentPath.replaceAll("'", "'\\''")}'`,
  );
  await fs.writeFile(concatListPath, `${lines.join("\n")}\n`, "utf8");

  const args = buildAssembleConcatArgs({
    concatListPath,
    outputPath,
    width,
    height,
    videoBitrate,
  });

  await execFileImpl("ffmpeg", args, { maxBuffer: 20 * 1024 * 1024 });
  return outputPath;
}

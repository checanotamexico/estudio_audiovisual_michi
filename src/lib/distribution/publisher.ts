import "server-only";

import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { getSignedR2Url } from "@/lib/r2";

export const DISTRIBUTION_ORDER = ["web", "facebook", "tiktok", "youtube", "instagram"] as const;
export type DistributionChannel = (typeof DISTRIBUTION_ORDER)[number];

export interface DownloadablePackageInput {
  video: Uint8Array;
  videoFileName?: string;
  copy: string;
  hashtags: string[];
  thumbnail: Uint8Array;
  thumbnailFileName?: string;
}

export interface DistributionAsset {
  videoUrl: string;
  thumbnailUrl?: string;
  copy: string;
  hashtags: string[];
  title: string;
  description?: string;
}

export interface DistributionResult {
  channel: DistributionChannel;
  status: "published" | "prepared";
  externalId?: string;
  externalUrl?: string;
  package?: Uint8Array;
}

function requiredEnv(name: string): string {
  const value = process.env[name]?.trim();
  if (!value) throw new Error(`Falta la variable obligatoria ${name}.`);
  return value;
}

function asBuffer(value: Uint8Array): Buffer {
  return Buffer.from(value.buffer, value.byteOffset, value.byteLength);
}

function crc32(value: Uint8Array): number {
  let crc = 0xffffffff;
  for (const byte of value) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit += 1) crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function zipEntry(name: string, data: Uint8Array): { local: Buffer; central: Buffer } {
  const fileName = Buffer.from(name, "utf8");
  const content = asBuffer(data);
  const checksum = crc32(data);
  const local = Buffer.alloc(30 + fileName.length);
  local.writeUInt32LE(0x04034b50, 0);
  local.writeUInt16LE(20, 4);
  local.writeUInt32LE(checksum, 14);
  local.writeUInt32LE(content.length, 18);
  local.writeUInt32LE(content.length, 22);
  local.writeUInt16LE(fileName.length, 26);
  fileName.copy(local, 30);

  const central = Buffer.alloc(46 + fileName.length);
  central.writeUInt32LE(0x02014b50, 0);
  central.writeUInt16LE(20, 4);
  central.writeUInt16LE(20, 6);
  central.writeUInt32LE(checksum, 16);
  central.writeUInt32LE(content.length, 20);
  central.writeUInt32LE(content.length, 24);
  central.writeUInt16LE(fileName.length, 28);
  fileName.copy(central, 46);
  return { local: Buffer.concat([local, content]), central };
}

export function buildDownloadablePackage(input: DownloadablePackageInput): Uint8Array {
  if (input.video.byteLength === 0 || input.thumbnail.byteLength === 0) {
    throw new Error("El paquete descargable requiere video y miniatura no vacíos.");
  }
  const entries = [
    zipEntry(input.videoFileName ?? "video-adaptado.mp4", input.video),
    zipEntry("copy.txt", new TextEncoder().encode(input.copy.trim() + "\n")),
    zipEntry("hashtags.txt", new TextEncoder().encode(input.hashtags.map((tag) => tag.trim()).filter(Boolean).join(" ") + "\n")),
    zipEntry(input.thumbnailFileName ?? "miniatura.jpg", input.thumbnail),
  ];
  const locals = entries.map((entry) => entry.local);
  const centralStart = locals.reduce((total, value) => total + value.length, 0);
  const central = Buffer.concat(entries.map((entry) => entry.central));
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(central.length, 12);
  end.writeUInt32LE(centralStart, 16);
  return new Uint8Array(Buffer.concat([...locals, central, end]));
}

async function fetchAsset(url: string): Promise<Uint8Array> {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`No se pudo descargar el activo (${response.status}).`);
  return new Uint8Array(await response.arrayBuffer());
}

async function readJson(response: Response): Promise<Record<string, unknown>> {
  const payload = await response.text();
  if (!response.ok) throw new Error(`Proveedor de distribución respondió ${response.status}: ${payload}`);
  return payload ? (JSON.parse(payload) as Record<string, unknown>) : {};
}

export async function publishToWeb(asset: DistributionAsset, idempotencyKey: string) {
  const endpoint = requiredEnv("PORTAL_WEB_API_URL").replace(/\/$/, "") + "/publications";
  const token = requiredEnv("PORTAL_WEB_API_TOKEN");
  const response = await fetch(endpoint, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json", "Idempotency-Key": idempotencyKey },
    body: JSON.stringify({ idempotency_key: idempotencyKey, title: asset.title, copy: asset.copy, hashtags: asset.hashtags, video_url: asset.videoUrl, thumbnail_url: asset.thumbnailUrl ?? null }),
  });
  const body = await readJson(response);
  return { externalId: String(body.id ?? body.post_id ?? ""), externalUrl: typeof body.url === "string" ? body.url : undefined };
}

export async function publishToYouTube(asset: DistributionAsset, idempotencyKey: string) {
  const accessToken = requiredEnv("YOUTUBE_ACCESS_TOKEN");
  const video = await fetchAsset(asset.videoUrl);
  const metadata = JSON.stringify({ snippet: { title: asset.title, description: `${asset.description ?? asset.copy}\n\n${asset.hashtags.join(" ")}` }, status: { privacyStatus: process.env.YOUTUBE_PRIVACY_STATUS?.trim() || "public" } });
  const boundary = `michi-${idempotencyKey.replace(/[^a-zA-Z0-9]/g, "")}`;
  const body = Buffer.concat([Buffer.from(`--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${metadata}\r\n`), Buffer.from(`--${boundary}\r\nContent-Type: video/mp4\r\n\r\n`), asBuffer(video), Buffer.from(`\r\n--${boundary}--\r\n`)]);
  const response = await fetch("https://www.googleapis.com/upload/youtube/v3/videos?part=snippet,status&uploadType=multipart", {
    method: "POST",
    headers: { Authorization: `Bearer ${accessToken}`, "Content-Type": `multipart/related; boundary=${boundary}`, "Idempotency-Key": idempotencyKey, "X-Idempotency-Key": idempotencyKey },
    body,
  });
  const result = await readJson(response);
  const id = String(result.id ?? "");
  return { externalId: id, externalUrl: id ? `https://www.youtube.com/watch?v=${id}` : undefined };
}

export async function executeAuthorizedDistribution(editionId: string): Promise<DistributionResult[]> {
  const client = createSupabaseAdminClient();
  let resolvedEditionId = editionId;
  if (editionId === "latest") {
    const latest = await client.from("editions").select("id").in("status", ["approved", "partial_publication"]).order("broadcast_date", { ascending: false }).limit(1).maybeSingle();
    if (latest.error) throw new Error(`No se pudo resolver la edición para distribución: ${latest.error.message}`);
    if (!latest.data) return [];
    resolvedEditionId = String((latest.data as { id: string }).id);
  }
  const { data, error } = await client.from("publications").select("id, deliverable_version_id, idempotency_key, status, publication_targets!inner(platform, priority_order), deliverable_versions!inner(edition_id)").eq("status", "authorized").eq("deliverable_versions.edition_id", resolvedEditionId).order("priority_order", { referencedTable: "publication_targets", ascending: true });
  if (error) throw new Error(`No se pudo consultar la cola de publicaciones: ${error.message}`);

  const results: DistributionResult[] = [];
  for (const row of (data ?? []) as Array<Record<string, unknown>>) {
    const target = row.publication_targets as { platform: DistributionChannel; priority_order: number };
    const asset = await resolveDistributionAsset(client, String(row.deliverable_version_id));
    if (!DISTRIBUTION_ORDER.includes(target.platform)) continue;
    let result: DistributionResult;
    if (target.platform === "web") {
      result = { channel: target.platform, status: "published", ...(await publishToWeb(asset, String(row.idempotency_key))) };
    } else if (target.platform === "youtube") {
      result = { channel: target.platform, status: "published", ...(await publishToYouTube(asset, String(row.idempotency_key))) };
    } else {
      const video = await fetchAsset(asset.videoUrl);
      const thumbnail = asset.thumbnailUrl ? await fetchAsset(asset.thumbnailUrl) : new Uint8Array([0]);
      result = { channel: target.platform, status: "prepared", package: buildDownloadablePackage({ video, thumbnail, copy: asset.copy, hashtags: asset.hashtags }) };
    }
    results.push(result);
    await client.from("publications").update({ status: result.status === "published" ? "published" : "authorized", external_post_id: result.externalId ?? null, external_url: result.externalUrl ?? null, published_at: result.status === "published" ? new Date().toISOString() : null }).eq("id", String(row.id)).eq("status", "authorized");
  }
  return results;
}

async function resolveDistributionAsset(client: ReturnType<typeof createSupabaseAdminClient>, deliverableVersionId: string): Promise<DistributionAsset> {
  const { data, error } = await client.from("deliverable_versions").select("master_asset_id, thumbnail_asset_id, channel_copy, format_contract, edition_id").eq("id", deliverableVersionId).maybeSingle();
  if (error) throw new Error(`No se pudo resolver el activo de distribución: ${error.message}`);
  const row = data as Record<string, unknown> | null;
  if (!row?.master_asset_id || typeof row.master_asset_id !== "string") throw new Error("El entregable aprobado no tiene activo maestro para distribuir.");
  const ids = [row.master_asset_id, row.thumbnail_asset_id].filter((id): id is string => typeof id === "string");
  const assetsRes = await client.from("media_assets").select("id, storage_key, mime_type").in("id", ids);
  if (assetsRes.error) throw new Error(`No se pudieron resolver los activos de distribución: ${assetsRes.error.message}`);
  const assets = (assetsRes.data ?? []) as Array<{ id: string; storage_key: string; mime_type: string }>;
  const videoAsset = assets.find((asset) => asset.id === row.master_asset_id);
  if (!videoAsset) throw new Error("No se encontró el video maestro aprobado.");
  const thumbnailAsset = assets.find((asset) => asset.id === row.thumbnail_asset_id);
  const channelCopy = row.channel_copy && typeof row.channel_copy === "object" ? row.channel_copy as Record<string, unknown> : {};
  const copy = typeof channelCopy.copy === "string" ? channelCopy.copy : typeof channelCopy.text === "string" ? channelCopy.text : "";
  const hashtags = Array.isArray(channelCopy.hashtags) ? channelCopy.hashtags.map(String) : [];
  return { videoUrl: await getSignedR2Url(videoAsset.storage_key), thumbnailUrl: thumbnailAsset ? await getSignedR2Url(thumbnailAsset.storage_key) : undefined, title: typeof channelCopy.title === "string" ? channelCopy.title : "El Michinoticiero", copy, hashtags };
}

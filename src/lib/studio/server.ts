import "server-only";
import { assertHumanAdminActor } from "@/lib/editorial/approval";
import type { EditorialActor } from "@/lib/editorial/types";
import { assertServerEnvironment } from "@/lib/env.server";
import {
  computeSha256Hex,
  createMediaStorageAdapter,
  StorageAdapterError,
} from "@/lib/storage/local-adapter";
import {
  FUTURE_STORAGE_PROVIDER_CONTRACTS,
  IMPLEMENTED_STORAGE_PROVIDER_CONTRACTS,
  LOCAL_ADAPTER_MAX_UPLOAD_BYTES,
  resolveRetentionPolicyForAssetClass,
  type AssetRetentionClass,
  type MediaAssetClass,
  type MediaStorageAdapter,
  type StorageProviderCode,
  type StoreObjectInput,
} from "@/lib/storage/types";
import {
  buildCharacterVersionSpecPayload,
  evaluateDoc06VersionStatus,
  isCharacterVersionProductionReady,
  validateAssetContract,
} from "@/lib/studio/governance";
import type {
  CharacterApprovalGate,
  CharacterCatalogItem,
  CharacterStudioSnapshot,
  CharacterVersionRecord,
  Doc06ApprovalRecord,
  Doc06Decision,
  Doc06ReviewArea,
  MediaAssetLibrarySnapshot,
  MediaAssetRecord,
  StorageRuntimeStatus,
  StudioAuditEventItem,
  VoiceProviderConfigSummary,
} from "@/lib/studio/types";
import {
  activateCharacterVersionSchema,
  createCharacterVersionSchema,
  mapStudioDbError,
  mediaAssetFilterSchema,
  recordDoc06DecisionSchema,
  registerMediaAssetSchema,
  revokeDoc06ApprovalSchema,
  updateMediaAssetMetadataSchema,
  type ActivateCharacterVersionInput,
  type CreateCharacterVersionInput,
  type MediaAssetFilterInput,
  type RecordDoc06DecisionInput,
  type RegisterMediaAssetInput,
  type RevokeDoc06ApprovalInput,
  type StudioDbErrorLike,
  type UpdateMediaAssetMetadataInput,
} from "@/lib/studio/validation";

export interface DbCharacterRow {
  id: string;
  code: string;
  name: string;
  editorial_function: string;
  section_key: string;
  default_segments: number[];
  region_affinity: string[];
  is_opener_closer: boolean;
  can_present_tragic_news: boolean;
  initial_governance_complete: boolean;
  active_version_id: string | null;
  is_official: boolean;
  is_active: boolean;
  created_at: string;
  updated_at: string;
}

export interface DbCharacterVersionRow {
  id: string;
  character_id: string;
  version_number: number;
  parent_version_id: string | null;
  canonical_colors_hex: Record<string, string> | null;
  wardrobe_and_traits: Record<string, unknown> | null;
  narrative_style: Record<string, unknown> | null;
  voice_profile_spec: Record<string, unknown> | null;
  visual_ref_asset_id: string;
  voice_ref_asset_id: string | null;
  model_3d_asset_id: string | null;
  spec_sha256: string;
  approval_gate: CharacterApprovalGate;
  approval_id: string | null;
  change_reason: string;
  created_by: string;
  created_at: string;
}

export interface DbCharacterInitialApprovalRow {
  id: string;
  character_id: string;
  character_version_id: string;
  review_area: Doc06ReviewArea;
  decision: Doc06Decision;
  revokes_initial_approval_id: string | null;
  reviewer_name: string | null;
  decided_by: string;
  decided_at: string;
  notes: string | null;
}

export interface DbMediaAssetRow {
  id: string;
  asset_class: MediaAssetClass;
  is_original: boolean;
  parent_asset_id: string | null;
  character_id: string | null;
  section_key: string | null;
  manual_tags: string[] | null;
  is_reusable: boolean;
  storage_provider: string;
  storage_bucket: string;
  storage_key: string;
  mime_type: string;
  byte_size: number;
  duration_ms: number | null;
  technical_metadata: Record<string, unknown> | null;
  sha256: string;
  retention_class: AssetRetentionClass;
  expires_at: string | null;
  created_by: string | null;
  created_at: string;
  updated_at: string;
}

export interface DbProviderConfigRow {
  id: string;
  capability: string;
  provider_code: string;
  display_name: string;
  model_or_profile: string | null;
  priority_order: number;
  integration_stage: "designed" | "configured" | "tested" | "production";
  non_secret_config: Record<string, unknown> | null;
  is_active: boolean;
}

export interface DbAdminProfileNameRow {
  id: string;
  display_name: string;
}

export interface DbStudioAuditRow {
  id: number;
  occurred_at: string;
  actor_type: "admin" | "worker" | "system";
  actor_id: string | null;
  action: string;
  entity_type: string;
  entity_id: string;
  version_ref: string | null;
  reason: string | null;
}

interface QueryResult<T> {
  data: T | null;
  error: StudioDbErrorLike | null;
}

interface SelectChain<T> extends PromiseLike<QueryResult<T[]>> {
  eq(column: string, value: unknown): SelectChain<T>;
  in(column: string, values: unknown[]): SelectChain<T>;
  contains(column: string, value: unknown): SelectChain<T>;
  order(column: string, options?: { ascending?: boolean }): SelectChain<T>;
  limit(count: number): SelectChain<T>;
  maybeSingle(): PromiseLike<QueryResult<T>>;
  single(): PromiseLike<QueryResult<T>>;
}

interface WriteChain<T> extends PromiseLike<QueryResult<T>> {
  eq(column: string, value: unknown): WriteChain<T>;
  select(columns: string): {
    single(): PromiseLike<QueryResult<T>>;
    maybeSingle(): PromiseLike<QueryResult<T>>;
  };
}

export interface StudioSupabaseClient {
  from(table: string): {
    select(columns: string): SelectChain<unknown>;
    insert(values: Record<string, unknown>): WriteChain<unknown>;
    update(values: Record<string, unknown>): WriteChain<unknown>;
  };
  rpc(
    fn: string,
    params?: Record<string, unknown>,
  ): PromiseLike<QueryResult<unknown>>;
}

export type StudioServiceResult<T> =
  | { ok: true; data: T }
  | {
      ok: false;
      statusCode: number;
      code: string;
      message: string;
      details?: Record<string, unknown>;
    };

export function buildStorageRuntimeStatus(
  adapter: MediaStorageAdapter,
): StorageRuntimeStatus {
  const isR2 = adapter.providerCode === "cloudflare_r2";
  return {
    activeProvider: adapter.providerCode,
    isProductive: adapter.isProductive,
    adrStatus: isR2 ? "approved" : "pending_approval",
    disclaimer: isR2
      ? "Almacenamiento productivo en Cloudflare R2 (PRD v1.0): bucket privado con prefijos maestros/, intermedios/ (borrado automático a 90 días) y finales/; URLs firmadas generadas solo en servidor."
      : "Modo de almacenamiento local determinista (Opción B) para desarrollo y pruebas. Los activos no persisten entre reinicios. Para producción configura MEDIA_STORAGE_PROVIDER=cloudflare_r2 y las variables CLOUDFLARE_R2_*.",
    implementedContracts: IMPLEMENTED_STORAGE_PROVIDER_CONTRACTS,
    futureContracts: FUTURE_STORAGE_PROVIDER_CONTRACTS,
  };
}

function mapDoc06Rows(
  rows: readonly DbCharacterInitialApprovalRow[],
  adminNames: ReadonlyMap<string, string>,
): Doc06ApprovalRecord[] {
  return rows.map((row) => ({
    id: row.id,
    characterId: row.character_id,
    characterVersionId: row.character_version_id,
    reviewArea: row.review_area,
    decision: row.decision,
    revokesInitialApprovalId: row.revokes_initial_approval_id,
    reviewerName: row.reviewer_name,
    decidedBy: row.decided_by,
    decidedByName: adminNames.get(row.decided_by) ?? "Administrador",
    decidedAt: row.decided_at,
    notes: row.notes,
    isActive: false,
    revokedByApprovalId: null,
  }));
}

async function mapMediaAssetRows(
  rows: readonly DbMediaAssetRow[],
  charactersById: ReadonlyMap<string, DbCharacterRow>,
  adapter: MediaStorageAdapter,
  includeSignedUrls: boolean,
): Promise<MediaAssetRecord[]> {
  return Promise.all(
    rows.map(async (row) => {
      const char = row.character_id ? charactersById.get(row.character_id) : undefined;
      let signedPreview = null;
      if (includeSignedUrls && row.storage_provider === adapter.providerCode) {
        try {
          signedPreview = await adapter.createSignedReadUrl({
            storageProvider: row.storage_provider as StorageProviderCode,
            storageBucket: row.storage_bucket,
            storageKey: row.storage_key,
          });
        } catch {
          signedPreview = null;
        }
      }

      return {
        id: row.id,
        assetClass: row.asset_class,
        isOriginal: row.is_original,
        parentAssetId: row.parent_asset_id,
        characterId: row.character_id,
        characterCode: char?.code ?? null,
        characterName: char?.name ?? null,
        sectionKey: row.section_key,
        manualTags: row.manual_tags ?? [],
        isReusable: row.is_reusable,
        storageProvider: row.storage_provider,
        storageBucket: row.storage_bucket,
        storageKey: row.storage_key,
        mimeType: row.mime_type,
        byteSize: row.byte_size,
        durationMs: row.duration_ms,
        technicalMetadata: row.technical_metadata ?? {},
        sha256: row.sha256,
        retentionClass: row.retention_class,
        expiresAt: row.expires_at,
        createdBy: row.created_by,
        createdAt: row.created_at,
        updatedAt: row.updated_at,
        signedPreview,
      };
    }),
  );
}

async function recordStudioAuditBestEffort(
  client: StudioSupabaseClient,
  params: {
    actorId: string;
    action: string;
    entityType: string;
    entityId: string;
    versionRef: string | null;
    afterState: Record<string, unknown>;
    reason: string;
  },
): Promise<void> {
  try {
    await client.from("audit_events").insert({
      actor_type: "admin",
      actor_id: params.actorId,
      action: params.action,
      entity_type: params.entityType,
      entity_id: params.entityId,
      version_ref: params.versionRef,
      after_state: params.afterState,
      reason: params.reason,
    });
  } catch {
    // No bloquear el resultado principal si falla la bitácora complementaria.
  }
}

export async function getCharacterStudioSnapshot(
  client: StudioSupabaseClient,
  options?: { storageAdapter?: MediaStorageAdapter; includeSignedUrls?: boolean },
): Promise<CharacterStudioSnapshot> {
  assertServerEnvironment("getCharacterStudioSnapshot");
  const adapter = options?.storageAdapter ?? createMediaStorageAdapter();
  const storageStatus = buildStorageRuntimeStatus(adapter);
  const loadedAt = new Date().toISOString();

  const [
    charsRes,
    versionsRes,
    doc06Res,
    assetsRes,
    providersRes,
    adminsRes,
    auditRes,
  ] = await Promise.all([
    client
      .from("characters")
      .select(
        "id, code, name, editorial_function, section_key, default_segments, region_affinity, is_opener_closer, can_present_tragic_news, initial_governance_complete, active_version_id, is_official, is_active, created_at, updated_at",
      )
      .order("code", { ascending: true }),
    client
      .from("character_versions")
      .select(
        "id, character_id, version_number, parent_version_id, canonical_colors_hex, wardrobe_and_traits, narrative_style, voice_profile_spec, visual_ref_asset_id, voice_ref_asset_id, model_3d_asset_id, spec_sha256, approval_gate, approval_id, change_reason, created_by, created_at",
      )
      .order("version_number", { ascending: false }),
    client
      .from("character_initial_approvals")
      .select(
        "id, character_id, character_version_id, review_area, decision, revokes_initial_approval_id, reviewer_name, decided_by, decided_at, notes",
      )
      .order("decided_at", { ascending: false }),
    client
      .from("media_assets")
      .select(
        "id, asset_class, is_original, parent_asset_id, character_id, section_key, manual_tags, is_reusable, storage_provider, storage_bucket, storage_key, mime_type, byte_size, duration_ms, technical_metadata, sha256, retention_class, expires_at, created_by, created_at, updated_at",
      )
      .in("asset_class", [
        "character_master_image",
        "voice_master_sample",
        "character_3d_model",
        "original_source",
        "voice_stem",
      ])
      .order("created_at", { ascending: false }),
    client
      .from("provider_configs")
      .select(
        "id, capability, provider_code, display_name, model_or_profile, priority_order, integration_stage, non_secret_config, is_active",
      )
      .eq("capability", "voice")
      .order("priority_order", { ascending: true }),
    client.from("admin_profiles").select("id, display_name"),
    client
      .from("audit_events")
      .select(
        "id, occurred_at, actor_type, actor_id, action, entity_type, entity_id, version_ref, reason",
      )
      .in("entity_type", [
        "characters",
        "character_versions",
        "character_initial_approvals",
        "media_assets",
      ])
      .order("occurred_at", { ascending: false })
      .limit(30),
  ]);

  const firstError =
    charsRes.error ??
    versionsRes.error ??
    doc06Res.error ??
    assetsRes.error ??
    providersRes.error ??
    adminsRes.error ??
    auditRes.error;

  if (firstError) {
    return {
      status: "error",
      errorMessage: mapStudioDbError(firstError).message,
      loadedAt,
      storageStatus,
      characters: [],
      voiceProviders: [],
      recentAuditEvents: [],
      summary: {
        totalOfficial: 0,
        governanceCompleteCount: 0,
        productionReadyCount: 0,
        totalVersions: 0,
        totalVisualAssets: 0,
        totalVoiceAssets: 0,
        total3dAssets: 0,
      },
    };
  }

  const characterRows = (charsRes.data ?? []) as DbCharacterRow[];
  const versionRows = (versionsRes.data ?? []) as DbCharacterVersionRow[];
  const doc06Rows = (doc06Res.data ?? []) as DbCharacterInitialApprovalRow[];
  const assetRows = (assetsRes.data ?? []) as DbMediaAssetRow[];
  const providerRows = (providersRes.data ?? []) as DbProviderConfigRow[];
  const adminRows = (adminsRes.data ?? []) as DbAdminProfileNameRow[];
  const auditRows = (auditRes.data ?? []) as DbStudioAuditRow[];

  const adminNames = new Map<string, string>(
    adminRows.map((row) => [row.id, row.display_name]),
  );
  const charactersById = new Map<string, DbCharacterRow>(
    characterRows.map((row) => [row.id, row]),
  );

  const mappedAssets = await mapMediaAssetRows(
    assetRows,
    charactersById,
    adapter,
    options?.includeSignedUrls ?? true,
  );
  const assetsById = new Map<string, MediaAssetRecord>(
    mappedAssets.map((a) => [a.id, a]),
  );
  const mappedDoc06 = mapDoc06Rows(doc06Rows, adminNames);

  const characters: CharacterCatalogItem[] = characterRows.map((charRow) => {
    const charVersions: CharacterVersionRecord[] = versionRows
      .filter((v) => v.character_id === charRow.id)
      .map((v) => {
        const doc06 = evaluateDoc06VersionStatus(v.id, mappedDoc06);
        const isProductionReady = isCharacterVersionProductionReady({
          characterIsActive: charRow.is_active,
          initialGovernanceComplete: charRow.initial_governance_complete,
          doc06Complete: doc06.isComplete,
          approvalGate: v.approval_gate,
        });

        return {
          id: v.id,
          characterId: v.character_id,
          versionNumber: v.version_number,
          parentVersionId: v.parent_version_id,
          canonicalColorsHex: v.canonical_colors_hex ?? {},
          wardrobeAndTraits: v.wardrobe_and_traits ?? {},
          narrativeStyle: v.narrative_style ?? {},
          voiceProfileSpec: v.voice_profile_spec ?? {},
          visualRefAssetId: v.visual_ref_asset_id,
          voiceRefAssetId: v.voice_ref_asset_id,
          model3dAssetId: v.model_3d_asset_id,
          visualRefAsset: assetsById.get(v.visual_ref_asset_id) ?? null,
          voiceRefAsset: v.voice_ref_asset_id
            ? (assetsById.get(v.voice_ref_asset_id) ?? null)
            : null,
          model3dAsset: v.model_3d_asset_id
            ? (assetsById.get(v.model_3d_asset_id) ?? null)
            : null,
          specSha256: v.spec_sha256,
          approvalGate: v.approval_gate,
          approvalId: v.approval_id,
          changeReason: v.change_reason,
          createdBy: v.created_by,
          createdAt: v.created_at,
          doc06,
          isProductionReady,
        };
      });

    const charAssets = mappedAssets.filter((a) => a.characterId === charRow.id);
    const activeVersion =
      charVersions.find((v) => v.id === charRow.active_version_id) ?? null;
    const latestVersion = charVersions[0] ?? null;

    return {
      id: charRow.id,
      code: charRow.code,
      name: charRow.name,
      editorialFunction: charRow.editorial_function,
      sectionKey: charRow.section_key,
      defaultSegments: charRow.default_segments ?? [],
      regionAffinity: charRow.region_affinity ?? [],
      isOpenerCloser: charRow.is_opener_closer,
      canPresentTragicNews: charRow.can_present_tragic_news,
      initialGovernanceComplete: charRow.initial_governance_complete,
      activeVersionId: charRow.active_version_id,
      isOfficial: charRow.is_official,
      isActive: charRow.is_active,
      createdAt: charRow.created_at,
      updatedAt: charRow.updated_at,
      versions: charVersions,
      activeVersion,
      latestVersion,
      assets: charAssets,
      visualAssetCount: charAssets.filter(
        (a) => a.assetClass === "character_master_image",
      ).length,
      voiceAssetCount: charAssets.filter(
        (a) => a.assetClass === "voice_master_sample",
      ).length,
      model3dAssetCount: charAssets.filter(
        (a) => a.assetClass === "character_3d_model",
      ).length,
      productionReady: Boolean(activeVersion?.isProductionReady),
    };
  });

  const voiceProviders: VoiceProviderConfigSummary[] = providerRows.map((p) => ({
    id: p.id,
    providerCode: p.provider_code,
    displayName: p.display_name,
    modelOrProfile: p.model_or_profile,
    priorityOrder: p.priority_order,
    integrationStage: p.integration_stage,
    nonSecretConfig: p.non_secret_config ?? {},
    isActive: p.is_active,
  }));

  const recentAuditEvents: StudioAuditEventItem[] = auditRows.map((ev) => ({
    id: ev.id,
    occurredAt: ev.occurred_at,
    actorType: ev.actor_type,
    actorId: ev.actor_id,
    actorDisplayName:
      ev.actor_id && adminNames.has(ev.actor_id)
        ? adminNames.get(ev.actor_id)!
        : ev.actor_type === "admin"
          ? "Administrador"
          : ev.actor_type,
    action: ev.action,
    entityType: ev.entity_type,
    entityId: ev.entity_id,
    versionRef: ev.version_ref,
    reason: ev.reason,
  }));

  const officialChars = characters.filter((c) => c.isOfficial);

  return {
    status: "ready",
    errorMessage: null,
    loadedAt,
    storageStatus,
    characters,
    voiceProviders,
    recentAuditEvents,
    summary: {
      totalOfficial: officialChars.length,
      governanceCompleteCount: officialChars.filter(
        (c) => c.initialGovernanceComplete,
      ).length,
      productionReadyCount: officialChars.filter((c) => c.productionReady).length,
      totalVersions: versionRows.length,
      totalVisualAssets: mappedAssets.filter(
        (a) => a.assetClass === "character_master_image",
      ).length,
      totalVoiceAssets: mappedAssets.filter(
        (a) => a.assetClass === "voice_master_sample",
      ).length,
      total3dAssets: mappedAssets.filter(
        (a) => a.assetClass === "character_3d_model",
      ).length,
    },
  };
}

export async function resolveCharacterIdByCode(
  client: StudioSupabaseClient,
  code: string,
): Promise<StudioServiceResult<{ id: string; code: string }>> {
  assertServerEnvironment("resolveCharacterIdByCode");
  const normalized = code.trim().toUpperCase();
  if (!normalized) {
    return {
      ok: false,
      statusCode: 422,
      code: "INVALID_CHARACTER_CODE",
      message: "Código de personaje inválido.",
    };
  }

  const res = await client
    .from("characters")
    .select("id, code")
    .eq("code", normalized)
    .maybeSingle();

  if (res.error) {
    return { ok: false, ...mapStudioDbError(res.error) };
  }

  const row = res.data as { id: string; code: string } | null;
  if (!row) {
    return {
      ok: false,
      statusCode: 404,
      code: "CHARACTER_NOT_FOUND",
      message: `Personaje ${normalized} no encontrado.`,
    };
  }

  return { ok: true, data: row };
}

export async function getCharacterDetailByCode(
  client: StudioSupabaseClient,
  code: string,
  options?: { storageAdapter?: MediaStorageAdapter },
): Promise<{
  snapshot: CharacterStudioSnapshot;
  character: CharacterCatalogItem | null;
}> {
  const snapshot = await getCharacterStudioSnapshot(client, options);
  const normalized = code.trim().toUpperCase();
  const character =
    snapshot.characters.find((c) => c.code.toUpperCase() === normalized) ?? null;

  return { snapshot, character };
}

export async function getMediaAssetLibrarySnapshot(
  client: StudioSupabaseClient,
  rawFilters?: MediaAssetFilterInput,
  options?: { storageAdapter?: MediaStorageAdapter },
): Promise<MediaAssetLibrarySnapshot> {
  assertServerEnvironment("getMediaAssetLibrarySnapshot");
  const adapter = options?.storageAdapter ?? createMediaStorageAdapter();
  const storageStatus = buildStorageRuntimeStatus(adapter);
  const loadedAt = new Date().toISOString();

  const parsedFilters = mediaAssetFilterSchema.safeParse(rawFilters ?? {});
  const filters = parsedFilters.success ? parsedFilters.data : {};

  let query = client
    .from("media_assets")
    .select(
      "id, asset_class, is_original, parent_asset_id, character_id, section_key, manual_tags, is_reusable, storage_provider, storage_bucket, storage_key, mime_type, byte_size, duration_ms, technical_metadata, sha256, retention_class, expires_at, created_by, created_at, updated_at",
    );

  if (filters.assetClass) {
    query = query.eq("asset_class", filters.assetClass);
  }
  if (filters.characterId) {
    query = query.eq("character_id", filters.characterId);
  }
  if (filters.retentionClass) {
    query = query.eq("retention_class", filters.retentionClass);
  }
  if (filters.onlyOriginals) {
    query = query.eq("is_original", true);
  }
  if (filters.tag) {
    query = query.contains("manual_tags", [filters.tag]);
  }

  const [assetsRes, charsRes] = await Promise.all([
    query.order("created_at", { ascending: false }).limit(200),
    client
      .from("characters")
      .select("id, code, name")
      .order("code", { ascending: true }),
  ]);

  const error = assetsRes.error ?? charsRes.error;
  if (error) {
    return {
      status: "error",
      errorMessage: mapStudioDbError(error).message,
      loadedAt,
      storageStatus,
      assets: [],
      characters: [],
      countsByClass: {},
    };
  }

  const charRows = (charsRes.data ?? []) as DbCharacterRow[];
  const charactersById = new Map(charRows.map((c) => [c.id, c]));
  const assetRows = (assetsRes.data ?? []) as DbMediaAssetRow[];
  const assets = await mapMediaAssetRows(assetRows, charactersById, adapter, true);

  const countsByClass: Partial<Record<MediaAssetClass, number>> = {};
  for (const asset of assets) {
    countsByClass[asset.assetClass] = (countsByClass[asset.assetClass] ?? 0) + 1;
  }

  return {
    status: "ready",
    errorMessage: null,
    loadedAt,
    storageStatus,
    assets,
    characters: charRows.map((c) => ({ id: c.id, code: c.code, name: c.name })),
    countsByClass,
  };
}

function resolveScopeForAssetClass(
  assetClass: RegisterMediaAssetInput["assetClass"],
): StoreObjectInput["scope"] {
  switch (assetClass) {
    case "character_master_image":
      return "characters";
    case "voice_master_sample":
    case "voice_stem":
      return "voices";
    case "character_3d_model":
      return "models";
    case "original_source":
      return "originals";
  }
}

export async function registerStudioMediaAsset(
  client: StudioSupabaseClient,
  actor: EditorialActor,
  rawInput: RegisterMediaAssetInput,
  options?: { storageAdapter?: MediaStorageAdapter },
): Promise<StudioServiceResult<MediaAssetRecord>> {
  assertServerEnvironment("registerStudioMediaAsset");

  const actorCheck = assertHumanAdminActor(actor);
  if (!actorCheck.ok) {
    return {
      ok: false,
      statusCode: 403,
      code: actorCheck.code,
      message: actorCheck.message,
    };
  }

  const parsed = registerMediaAssetSchema.safeParse(rawInput);
  if (!parsed.success) {
    return {
      ok: false,
      statusCode: 422,
      code: "VALIDATION_ERROR",
      message: parsed.error.issues[0]?.message ?? "Datos de activo inválidos.",
    };
  }

  const input = parsed.data;
  const bytes = Buffer.from(input.contentBase64, "base64");
  if (bytes.byteLength === 0) {
    return {
      ok: false,
      statusCode: 422,
      code: "EMPTY_FILE",
      message: "El contenido codificado en base64 no produjo bytes válidos.",
    };
  }

  const adapter = options?.storageAdapter ?? createMediaStorageAdapter();
  if (
    adapter.providerCode === "local_deterministic" &&
    bytes.byteLength > LOCAL_ADAPTER_MAX_UPLOAD_BYTES
  ) {
    return {
      ok: false,
      statusCode: 422,
      code: "LOCAL_UPLOAD_LIMIT_EXCEEDED",
      message: `El archivo excede el límite de ${LOCAL_ADAPTER_MAX_UPLOAD_BYTES} bytes (8 MB) permitido para el adaptador local (Opción B).`,
    };
  }

  let characterRow: DbCharacterRow | null = null;
  if (input.characterId) {
    const charRes = await client
      .from("characters")
      .select("id, code, name, section_key")
      .eq("id", input.characterId)
      .maybeSingle();

    if (charRes.error) {
      return { ok: false, ...mapStudioDbError(charRes.error) };
    }
    characterRow = charRes.data as DbCharacterRow | null;
    if (!characterRow) {
      return {
        ok: false,
        statusCode: 404,
        code: "CHARACTER_NOT_FOUND",
        message: "El personaje indicado no existe en el catálogo.",
      };
    }
  }

  const defaultPolicy = resolveRetentionPolicyForAssetClass(input.assetClass);
  const retentionClass = input.retentionClass ?? defaultPolicy.retentionClass;

  let receipt;
  const storeNow = new Date();
  let existedBeforeStore = false;
  try {
    receipt = await adapter.storeObject({
      scope: resolveScopeForAssetClass(input.assetClass),
      entityCode: characterRow?.code ?? "general",
      assetClass: input.assetClass,
      fileName: input.fileName,
      mimeType: input.mimeType,
      content: bytes,
      retentionClass,
      now: storeNow,
    });
    existedBeforeStore = receipt.storedAt !== storeNow.toISOString();
  } catch (error) {
    if (error instanceof StorageAdapterError) {
      return {
        ok: false,
        statusCode: error.code === "STORAGE_IMMUTABLE_CONFLICT" ? 409 : 422,
        code: error.code,
        message: error.message,
      };
    }
    return {
      ok: false,
      statusCode: 503,
      code: "STORAGE_ERROR",
      message: "No fue posible almacenar el activo en el adaptador configurado.",
    };
  }

  if (input.expectedSha256 && input.expectedSha256 !== receipt.sha256) {
    if (!existedBeforeStore) {
      await adapter.deleteUncommittedObject?.(receipt);
    }
    return {
      ok: false,
      statusCode: 409,
      code: "SHA256_MISMATCH",
      message:
        "El hash SHA-256 calculado del archivo no coincide con el esperado.",
      details: {
        expectedSha256: input.expectedSha256,
        actualSha256: receipt.sha256,
      },
    };
  }

  const contractCheck = validateAssetContract({
    assetClass: input.assetClass,
    mimeType: receipt.mimeType,
    byteSize: receipt.byteSize,
    retentionClass: receipt.retentionClass,
    expiresAt: receipt.expiresAt,
    durationMs: input.durationMs,
  });

  if (!contractCheck.valid) {
    if (!existedBeforeStore) {
      await adapter.deleteUncommittedObject?.(receipt);
    }
    return {
      ok: false,
      statusCode: 422,
      code: "ASSET_CONTRACT_VIOLATION",
      message: contractCheck.reason,
    };
  }

  const insertRes = await client
    .from("media_assets")
    .insert({
      asset_class: input.assetClass,
      is_original: input.isOriginal,
      parent_asset_id: input.parentAssetId,
      character_id: input.characterId,
      section_key: input.sectionKey ?? characterRow?.section_key ?? null,
      manual_tags: input.manualTags,
      is_reusable: input.isReusable,
      storage_provider: receipt.storageProvider,
      storage_bucket: receipt.storageBucket,
      storage_key: receipt.storageKey,
      mime_type: receipt.mimeType,
      byte_size: receipt.byteSize,
      duration_ms: input.durationMs,
      technical_metadata: {
        ...input.technicalMetadata,
        original_file_name: input.fileName,
        storage_is_productive: receipt.isProductive,
      },
      sha256: receipt.sha256,
      retention_class: receipt.retentionClass,
      expires_at: receipt.expiresAt,
      created_by: actorCheck.adminProfileId,
    })
    .select(
      "id, asset_class, is_original, parent_asset_id, character_id, section_key, manual_tags, is_reusable, storage_provider, storage_bucket, storage_key, mime_type, byte_size, duration_ms, technical_metadata, sha256, retention_class, expires_at, created_by, created_at, updated_at",
    )
    .single();

  if (insertRes.error || !insertRes.data) {
    if (!existedBeforeStore) {
      await adapter.deleteUncommittedObject?.(receipt);
    }
    return { ok: false, ...mapStudioDbError(insertRes.error) };
  }

  const createdRow = insertRes.data as DbMediaAssetRow;
  await recordStudioAuditBestEffort(client, {
    actorId: actorCheck.adminProfileId,
    action: "media_asset.registered",
    entityType: "media_assets",
    entityId: createdRow.id,
    versionRef: createdRow.sha256,
    afterState: {
      assetClass: createdRow.asset_class,
      characterId: createdRow.character_id,
      retentionClass: createdRow.retention_class,
      storageProvider: createdRow.storage_provider,
      sha256: createdRow.sha256,
    },
    reason: `Activo ${createdRow.asset_class} registrado con SHA-256 verificado.`,
  });

  const charactersById = new Map<string, DbCharacterRow>(
    characterRow ? [[characterRow.id, characterRow]] : [],
  );
  const [mapped] = await mapMediaAssetRows(
    [createdRow],
    charactersById,
    adapter,
    true,
  );

  return { ok: true, data: mapped };
}

export async function updateStudioMediaAssetMetadata(
  client: StudioSupabaseClient,
  actor: EditorialActor,
  assetId: string,
  rawInput: UpdateMediaAssetMetadataInput,
  options?: { storageAdapter?: MediaStorageAdapter },
): Promise<StudioServiceResult<MediaAssetRecord>> {
  assertServerEnvironment("updateStudioMediaAssetMetadata");

  const actorCheck = assertHumanAdminActor(actor);
  if (!actorCheck.ok) {
    return {
      ok: false,
      statusCode: 403,
      code: actorCheck.code,
      message: actorCheck.message,
    };
  }

  const parsed = updateMediaAssetMetadataSchema.safeParse(rawInput);
  if (!parsed.success) {
    return {
      ok: false,
      statusCode: 422,
      code: "VALIDATION_ERROR",
      message: parsed.error.issues[0]?.message ?? "Metadatos de activo inválidos.",
    };
  }

  // Solo las 3 columnas permitidas por US-006 (0009): section_key, manual_tags, is_reusable.
  const updateRes = await client
    .from("media_assets")
    .update({
      section_key: parsed.data.sectionKey,
      manual_tags: parsed.data.manualTags,
      is_reusable: parsed.data.isReusable,
    })
    .eq("id", assetId)
    .select(
      "id, asset_class, is_original, parent_asset_id, character_id, section_key, manual_tags, is_reusable, storage_provider, storage_bucket, storage_key, mime_type, byte_size, duration_ms, technical_metadata, sha256, retention_class, expires_at, created_by, created_at, updated_at",
    )
    .maybeSingle();

  if (updateRes.error) {
    return { ok: false, ...mapStudioDbError(updateRes.error) };
  }
  if (!updateRes.data) {
    return {
      ok: false,
      statusCode: 404,
      code: "ASSET_NOT_FOUND",
      message: "El activo solicitado no existe.",
    };
  }

  const updatedRow = updateRes.data as DbMediaAssetRow;
  await recordStudioAuditBestEffort(client, {
    actorId: actorCheck.adminProfileId,
    action: "media_asset.metadata_updated",
    entityType: "media_assets",
    entityId: updatedRow.id,
    versionRef: updatedRow.sha256,
    afterState: {
      sectionKey: updatedRow.section_key,
      manualTags: updatedRow.manual_tags,
      isReusable: updatedRow.is_reusable,
    },
    reason: "Actualización de metadatos editables de activo audiovisual.",
  });

  const adapter = options?.storageAdapter ?? createMediaStorageAdapter();
  const [mapped] = await mapMediaAssetRows([updatedRow], new Map(), adapter, true);
  return { ok: true, data: mapped };
}

export async function createCharacterVersion(
  client: StudioSupabaseClient,
  actor: EditorialActor,
  rawInput: CreateCharacterVersionInput,
): Promise<StudioServiceResult<DbCharacterVersionRow>> {
  assertServerEnvironment("createCharacterVersion");

  const actorCheck = assertHumanAdminActor(actor);
  if (!actorCheck.ok) {
    return {
      ok: false,
      statusCode: 403,
      code: actorCheck.code,
      message: actorCheck.message,
    };
  }

  const parsed = createCharacterVersionSchema.safeParse(rawInput);
  if (!parsed.success) {
    return {
      ok: false,
      statusCode: 422,
      code: "VALIDATION_ERROR",
      message:
        parsed.error.issues[0]?.message ?? "Datos de versión de personaje inválidos.",
    };
  }

  const input = parsed.data;
  const assetIds = [
    input.visualRefAssetId,
    ...(input.voiceRefAssetId ? [input.voiceRefAssetId] : []),
    ...(input.model3dAssetId ? [input.model3dAssetId] : []),
  ];

  const [charRes, existingVersionsRes, referencedAssetsRes] = await Promise.all([
    client
      .from("characters")
      .select("id, code, name, is_active")
      .eq("id", input.characterId)
      .maybeSingle(),
    client
      .from("character_versions")
      .select("id, version_number")
      .eq("character_id", input.characterId)
      .order("version_number", { ascending: false })
      .limit(1),
    client
      .from("media_assets")
      .select("id, asset_class, character_id, is_reusable")
      .in("id", assetIds),
  ]);

  const queryError =
    charRes.error ?? existingVersionsRes.error ?? referencedAssetsRes.error;
  if (queryError) {
    return { ok: false, ...mapStudioDbError(queryError) };
  }

  const characterRow = charRes.data as DbCharacterRow | null;
  if (!characterRow) {
    return {
      ok: false,
      statusCode: 404,
      code: "CHARACTER_NOT_FOUND",
      message: "El personaje indicado no existe en el catálogo.",
    };
  }

  const referencedAssets = (referencedAssetsRes.data ?? []) as DbMediaAssetRow[];
  const refMap = new Map(referencedAssets.map((a) => [a.id, a]));

  const visualAsset = refMap.get(input.visualRefAssetId);
  if (!visualAsset || visualAsset.asset_class !== "character_master_image") {
    return {
      ok: false,
      statusCode: 422,
      code: "INVALID_VISUAL_REFERENCE",
      message:
        "visualRefAssetId debe referenciar un activo existente de clase character_master_image.",
    };
  }
  if (
    visualAsset.character_id &&
    visualAsset.character_id !== input.characterId &&
    !visualAsset.is_reusable
  ) {
    return {
      ok: false,
      statusCode: 422,
      code: "ASSET_CHARACTER_MISMATCH",
      message: "La referencia visual pertenece a otro personaje y no es reutilizable.",
    };
  }

  if (input.voiceRefAssetId) {
    const voiceAsset = refMap.get(input.voiceRefAssetId);
    if (!voiceAsset || voiceAsset.asset_class !== "voice_master_sample") {
      return {
        ok: false,
        statusCode: 422,
        code: "INVALID_VOICE_REFERENCE",
        message:
          "voiceRefAssetId debe referenciar un activo existente de clase voice_master_sample.",
      };
    }
    if (voiceAsset.character_id !== input.characterId) {
      return {
        ok: false,
        statusCode: 422,
        code: "VOICE_ASSET_CHARACTER_MISMATCH",
        message:
          "La muestra maestra de voz pertenece a otro personaje; cada personaje oficial conserva su propia identidad vocal.",
      };
    }
  }

  if (input.model3dAssetId) {
    const modelAsset = refMap.get(input.model3dAssetId);
    if (!modelAsset || modelAsset.asset_class !== "character_3d_model") {
      return {
        ok: false,
        statusCode: 422,
        code: "INVALID_3D_REFERENCE",
        message:
          "model3dAssetId debe referenciar un activo existente de clase character_3d_model.",
      };
    }
    if (modelAsset.character_id !== input.characterId) {
      return {
        ok: false,
        statusCode: 422,
        code: "MODEL3D_ASSET_CHARACTER_MISMATCH",
        message:
          "El modelo 3D referenciado pertenece a otro personaje y no puede vincularse a esta versión.",
      };
    }
  }

  const existingList = (existingVersionsRes.data ?? []) as Array<{
    id: string;
    version_number: number;
  }>;
  const latest = existingList[0] ?? null;
  const nextVersionNumber = latest ? latest.version_number + 1 : 1;
  const parentVersionId = input.parentVersionId ?? latest?.id ?? null;

  const specPayload = buildCharacterVersionSpecPayload({
    characterId: input.characterId,
    versionNumber: nextVersionNumber,
    parentVersionId,
    canonicalColorsHex: input.canonicalColorsHex,
    wardrobeAndTraits: input.wardrobeAndTraits,
    narrativeStyle: input.narrativeStyle,
    voiceProfileSpec: input.voiceProfileSpec,
    visualRefAssetId: input.visualRefAssetId,
    voiceRefAssetId: input.voiceRefAssetId,
    model3dAssetId: input.model3dAssetId,
  });
  const specSha256 = computeSha256Hex(specPayload);

  // Siempre nace en awaiting_approval sin approval_id (prohibición de herencia DOC-06 / editorial).
  const insertRes = await client
    .from("character_versions")
    .insert({
      character_id: input.characterId,
      version_number: nextVersionNumber,
      parent_version_id: parentVersionId,
      canonical_colors_hex: input.canonicalColorsHex,
      wardrobe_and_traits: input.wardrobeAndTraits,
      narrative_style: input.narrativeStyle,
      voice_profile_spec: input.voiceProfileSpec,
      visual_ref_asset_id: input.visualRefAssetId,
      voice_ref_asset_id: input.voiceRefAssetId,
      model_3d_asset_id: input.model3dAssetId,
      spec_sha256: specSha256,
      approval_gate: "awaiting_approval",
      approval_id: null,
      change_reason: input.changeReason,
      created_by: actorCheck.adminProfileId,
    })
    .select(
      "id, character_id, version_number, parent_version_id, canonical_colors_hex, wardrobe_and_traits, narrative_style, voice_profile_spec, visual_ref_asset_id, voice_ref_asset_id, model_3d_asset_id, spec_sha256, approval_gate, approval_id, change_reason, created_by, created_at",
    )
    .single();

  if (insertRes.error || !insertRes.data) {
    return { ok: false, ...mapStudioDbError(insertRes.error) };
  }

  const created = insertRes.data as DbCharacterVersionRow;
  await recordStudioAuditBestEffort(client, {
    actorId: actorCheck.adminProfileId,
    action: "character.version_created",
    entityType: "character_versions",
    entityId: created.id,
    versionRef: created.spec_sha256,
    afterState: {
      characterId: created.character_id,
      characterCode: characterRow.code,
      versionNumber: created.version_number,
      specSha256: created.spec_sha256,
      visualRefAssetId: created.visual_ref_asset_id,
      voiceRefAssetId: created.voice_ref_asset_id,
      model3dAssetId: created.model_3d_asset_id,
    },
    reason: input.changeReason,
  });

  return { ok: true, data: created };
}

/**
 * Registra una aprobación o rechazo DOC-06 usando exclusivamente la RPC
 * `public.record_character_initial_approval` (bloqueo transaccional H-01 + auditoría).
 */
export async function executeDoc06Decision(
  client: StudioSupabaseClient,
  actor: EditorialActor,
  rawInput: RecordDoc06DecisionInput,
): Promise<StudioServiceResult<DbCharacterInitialApprovalRow>> {
  assertServerEnvironment("executeDoc06Decision");

  const actorCheck = assertHumanAdminActor(actor);
  if (!actorCheck.ok) {
    return {
      ok: false,
      statusCode: 403,
      code: actorCheck.code,
      message: actorCheck.message,
    };
  }

  const parsed = recordDoc06DecisionSchema.safeParse(rawInput);
  if (!parsed.success) {
    return {
      ok: false,
      statusCode: 422,
      code: "VALIDATION_ERROR",
      message:
        parsed.error.issues[0]?.message ?? "Decisión DOC-06 inválida.",
    };
  }

  const rpcRes = await client.rpc("record_character_initial_approval", {
    p_character_id: parsed.data.characterId,
    p_character_version_id: parsed.data.characterVersionId,
    p_review_area: parsed.data.reviewArea,
    p_decision: parsed.data.decision,
    p_reviewer_name: parsed.data.reviewerName ?? actorCheck.displayName,
    p_notes: parsed.data.notes,
  });

  if (rpcRes.error || !rpcRes.data) {
    return { ok: false, ...mapStudioDbError(rpcRes.error) };
  }

  return {
    ok: true,
    data: rpcRes.data as DbCharacterInitialApprovalRow,
  };
}

/**
 * Revoca una aprobación DOC-06 vigente usando exclusivamente la RPC
 * `public.revoke_character_initial_approval` (recalcula `initial_governance_complete`,
 * actualiza `active_version_id` y pausa/bloquea producción dependiente).
 */
export async function executeDoc06Revocation(
  client: StudioSupabaseClient,
  actor: EditorialActor,
  rawInput: RevokeDoc06ApprovalInput,
  options?: { expectedCharacterId?: string },
): Promise<StudioServiceResult<DbCharacterInitialApprovalRow>> {
  assertServerEnvironment("executeDoc06Revocation");

  const actorCheck = assertHumanAdminActor(actor);
  if (!actorCheck.ok) {
    return {
      ok: false,
      statusCode: 403,
      code: actorCheck.code,
      message: actorCheck.message,
    };
  }

  const parsed = revokeDoc06ApprovalSchema.safeParse(rawInput);
  if (!parsed.success) {
    return {
      ok: false,
      statusCode: 422,
      code: "VALIDATION_ERROR",
      message:
        parsed.error.issues[0]?.message ?? "Motivo de revocación DOC-06 inválido.",
    };
  }

  if (options?.expectedCharacterId) {
    const approvalRes = await client
      .from("character_initial_approvals")
      .select("id, character_id")
      .eq("id", parsed.data.initialApprovalId)
      .maybeSingle();

    if (approvalRes.error) {
      return { ok: false, ...mapStudioDbError(approvalRes.error) };
    }

    const approvalRow = approvalRes.data as {
      id: string;
      character_id: string;
    } | null;
    if (!approvalRow) {
      return {
        ok: false,
        statusCode: 404,
        code: "APPROVAL_NOT_FOUND",
        message: "La aprobación DOC-06 indicada no existe.",
      };
    }

    if (approvalRow.character_id !== options.expectedCharacterId) {
      return {
        ok: false,
        statusCode: 422,
        code: "APPROVAL_CHARACTER_MISMATCH",
        message:
          "La aprobación DOC-06 indicada no pertenece al personaje especificado en la ruta.",
      };
    }
  }

  const rpcRes = await client.rpc("revoke_character_initial_approval", {
    p_initial_approval_id: parsed.data.initialApprovalId,
    p_notes: parsed.data.notes,
  });

  if (rpcRes.error || !rpcRes.data) {
    return { ok: false, ...mapStudioDbError(rpcRes.error) };
  }

  return {
    ok: true,
    data: rpcRes.data as DbCharacterInitialApprovalRow,
  };
}

/**
 * Activa una `character_version_id` sobre `public.characters` únicamente si la versión
 * pertenece al personaje y cuenta con gobernanza DOC-06 completa (verificado en app y DB).
 */
export async function activateCharacterVersion(
  client: StudioSupabaseClient,
  actor: EditorialActor,
  rawInput: ActivateCharacterVersionInput,
): Promise<StudioServiceResult<DbCharacterRow>> {
  assertServerEnvironment("activateCharacterVersion");

  const actorCheck = assertHumanAdminActor(actor);
  if (!actorCheck.ok) {
    return {
      ok: false,
      statusCode: 403,
      code: actorCheck.code,
      message: actorCheck.message,
    };
  }

  const parsed = activateCharacterVersionSchema.safeParse(rawInput);
  if (!parsed.success) {
    return {
      ok: false,
      statusCode: 422,
      code: "VALIDATION_ERROR",
      message: parsed.error.issues[0]?.message ?? "Solicitud de activación inválida.",
    };
  }

  const [charRes, verRes, doc06Res] = await Promise.all([
    client
      .from("characters")
      .select("id, code, name, initial_governance_complete, is_active")
      .eq("id", parsed.data.characterId)
      .maybeSingle(),
    client
      .from("character_versions")
      .select("id, character_id, version_number, spec_sha256, approval_gate")
      .eq("id", parsed.data.characterVersionId)
      .maybeSingle(),
    client
      .from("character_initial_approvals")
      .select(
        "id, character_id, character_version_id, review_area, decision, revokes_initial_approval_id, reviewer_name, decided_by, decided_at, notes",
      )
      .eq("character_version_id", parsed.data.characterVersionId),
  ]);

  const queryError = charRes.error ?? verRes.error ?? doc06Res.error;
  if (queryError) {
    return { ok: false, ...mapStudioDbError(queryError) };
  }

  const charRow = charRes.data as DbCharacterRow | null;
  const verRow = verRes.data as DbCharacterVersionRow | null;
  if (!charRow || !verRow || verRow.character_id !== charRow.id) {
    return {
      ok: false,
      statusCode: 404,
      code: "VERSION_NOT_FOUND",
      message: "La versión no existe o no pertenece al personaje indicado.",
    };
  }

  const doc06Rows = (doc06Res.data ?? []) as DbCharacterInitialApprovalRow[];
  const doc06 = evaluateDoc06VersionStatus(
    verRow.id,
    mapDoc06Rows(doc06Rows, new Map()),
  );

  if (
    !charRow.initial_governance_complete ||
    (!doc06.isComplete && verRow.approval_gate !== "approved")
  ) {
    return {
      ok: false,
      statusCode: 409,
      code: "DOC06_INCOMPLETE",
      message:
        "No se puede activar esta versión sin gobernanza DOC-06 completa (4 áreas vigentes) o aprobación editorial vigente.",
      details: {
        missingAreas: doc06.missingAreas,
        approvedCount: doc06.approvedCount,
      },
    };
  }

  const updateRes = await client
    .from("characters")
    .update({ active_version_id: verRow.id })
    .eq("id", charRow.id)
    .select(
      "id, code, name, editorial_function, section_key, default_segments, region_affinity, is_opener_closer, can_present_tragic_news, initial_governance_complete, active_version_id, is_official, is_active, created_at, updated_at",
    )
    .single();

  if (updateRes.error || !updateRes.data) {
    return { ok: false, ...mapStudioDbError(updateRes.error) };
  }

  const updated = updateRes.data as DbCharacterRow;
  await recordStudioAuditBestEffort(client, {
    actorId: actorCheck.adminProfileId,
    action: "character.version_activated",
    entityType: "characters",
    entityId: updated.id,
    versionRef: verRow.spec_sha256,
    afterState: {
      characterCode: updated.code,
      activeVersionId: verRow.id,
      versionNumber: verRow.version_number,
    },
    reason: `Activación de versión v${verRow.version_number} tras verificación DOC-06.`,
  });

  return { ok: true, data: updated };
}

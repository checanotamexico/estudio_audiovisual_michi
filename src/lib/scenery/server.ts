import "server-only";
import { assertHumanAdminActor } from "@/lib/editorial/approval";
import type { EditorialActor } from "@/lib/editorial/types";
import { assertServerEnvironment } from "@/lib/env.server";
import {
  buildSceneryVersionSpecPayload,
  evaluateSceneryApprovalHistory,
  isCategoryValidForKind,
  isSceneryVersionEligibleForActivation,
  resolveSceneryDisplayStatus,
  validateSceneryAssetOwnership,
  validateSceneryLinkRule,
  validateSceneryMediaReference,
} from "@/lib/scenery/rules";
import type {
  SceneryApprovalGate,
  SceneryApprovalRecord,
  SceneryCategory,
  SceneryItemKind,
  SceneryItemRecord,
  SceneryLifecycleStatus,
  SceneryLinkRecord,
  SceneryLinkType,
  SceneryStudioSnapshot,
  SceneryVersionRecord,
} from "@/lib/scenery/types";
import {
  activateSceneryVersionSchema,
  createSceneryItemSchema,
  createSceneryLinkSchema,
  createSceneryVersionSchema,
  recordSceneryDecisionSchema,
  registerSceneryMediaAssetSchema,
  revokeSceneryApprovalSchema,
  sceneryFilterSchema,
  updateSceneryItemMetadataSchema,
  type ActivateSceneryVersionInput,
  type CreateSceneryItemInput,
  type CreateSceneryLinkInput,
  type CreateSceneryVersionInput,
  type RecordSceneryDecisionInput,
  type RegisterSceneryMediaAssetInput,
  type RevokeSceneryApprovalInput,
  type SceneryFilterInput,
  type UpdateSceneryItemMetadataInput,
} from "@/lib/scenery/validation";
import {
  computeSha256Hex,
  createMediaStorageAdapter,
  StorageAdapterError,
} from "@/lib/storage/local-adapter";
import {
  LOCAL_ADAPTER_MAX_UPLOAD_BYTES,
  type MediaStorageAdapter,
  type StorageProviderCode,
} from "@/lib/storage/types";
import { validateAssetContract } from "@/lib/studio/governance";
import {
  buildStorageRuntimeStatus,
  type DbAdminProfileNameRow,
  type DbCharacterRow,
  type DbMediaAssetRow,
  type DbStudioAuditRow,
  type StudioServiceResult,
} from "@/lib/studio/server";
import type { MediaAssetRecord, StudioAuditEventItem } from "@/lib/studio/types";
import { mapStudioDbError, type StudioDbErrorLike } from "@/lib/studio/validation";

export interface DbSceneryItemRow {
  id: string;
  code: string;
  item_kind: SceneryItemKind;
  category: SceneryCategory;
  name: string;
  description: string;
  lifecycle_status: SceneryLifecycleStatus;
  region_tags: string[] | null;
  section_keys: string[] | null;
  manual_tags: string[] | null;
  active_version_id: string | null;
  created_by: string;
  created_at: string;
  updated_at: string;
}

export interface DbSceneryVersionRow {
  id: string;
  scenery_item_id: string;
  version_number: number;
  parent_version_id: string | null;
  visual_style_spec: Record<string, unknown> | null;
  spatial_and_props_spec: Record<string, unknown> | null;
  technical_metadata: Record<string, unknown> | null;
  visual_ref_asset_id: string;
  model_3d_asset_id: string | null;
  additional_ref_asset_ids: string[] | null;
  spec_sha256: string;
  approval_gate: SceneryApprovalGate;
  approval_id: string | null;
  change_reason: string;
  created_by: string;
  created_at: string;
}

export interface DbSceneryLinkRow {
  id: string;
  scenery_item_id: string;
  link_type: SceneryLinkType;
  related_scenery_item_id: string | null;
  character_id: string | null;
  section_key: string | null;
  placement_notes: string | null;
  created_by: string;
  created_at: string;
}

export interface DbSceneryApprovalRow {
  id: string;
  approval_scope: string;
  scenery_version_id: string | null;
  revokes_approval_id: string | null;
  target_version_number: number | null;
  target_sha256: string | null;
  decision: "approved" | "rejected" | "revoked" | "exception_approved";
  decided_by: string;
  decided_at: string;
  rationale: string | null;
}

interface QueryResult<T> {
  data: T | null;
  error: StudioDbErrorLike | null;
}

interface SelectChain<T> extends PromiseLike<QueryResult<T[]>> {
  eq(column: string, value: unknown): SelectChain<T>;
  in(column: string, values: unknown[]): SelectChain<T>;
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

interface DeleteChain extends PromiseLike<QueryResult<unknown>> {
  eq(column: string, value: unknown): DeleteChain;
}

export interface ScenerySupabaseClient {
  from(table: string): {
    select(columns: string): SelectChain<unknown>;
    insert(values: Record<string, unknown>): WriteChain<unknown>;
    update(values: Record<string, unknown>): WriteChain<unknown>;
    delete(): DeleteChain;
  };
  rpc(
    fn: string,
    params?: Record<string, unknown>,
  ): PromiseLike<QueryResult<unknown>>;
}

async function mapSceneryMediaRows(
  rows: readonly DbMediaAssetRow[],
  adapter: MediaStorageAdapter,
  includeSignedUrls: boolean,
): Promise<MediaAssetRecord[]> {
  return Promise.all(
    rows.map(async (row) => {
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
        characterCode: null,
        characterName: null,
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

async function recordSceneryAuditBestEffort(
  client: ScenerySupabaseClient,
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
    // No bloquear operación principal por falla secundaria de auditoría complementaria.
  }
}

export async function resolveSceneryItemByCode(
  client: ScenerySupabaseClient,
  code: string,
): Promise<StudioServiceResult<{ id: string; code: string; item_kind: SceneryItemKind }>> {
  assertServerEnvironment("resolveSceneryItemByCode");
  const normalized = code.trim().toUpperCase();
  if (!normalized) {
    return {
      ok: false,
      statusCode: 422,
      code: "INVALID_SCENERY_CODE",
      message: "Código de escenario o utilería inválido.",
    };
  }

  const res = await client
    .from("studio_scenery_items")
    .select("id, code, item_kind")
    .eq("code", normalized)
    .maybeSingle();

  if (res.error) {
    return { ok: false, ...mapStudioDbError(res.error) };
  }

  const row = res.data as { id: string; code: string; item_kind: SceneryItemKind } | null;
  if (!row) {
    return {
      ok: false,
      statusCode: 404,
      code: "SCENERY_ITEM_NOT_FOUND",
      message: `Escenario o elemento de utilería ${normalized} no encontrado.`,
    };
  }

  return { ok: true, data: row };
}

export async function getSceneryStudioSnapshot(
  client: ScenerySupabaseClient,
  rawFilters?: SceneryFilterInput,
  options?: { storageAdapter?: MediaStorageAdapter; includeSignedUrls?: boolean },
): Promise<SceneryStudioSnapshot> {
  assertServerEnvironment("getSceneryStudioSnapshot");
  const adapter = options?.storageAdapter ?? createMediaStorageAdapter();
  const storageStatus = buildStorageRuntimeStatus(adapter);
  const loadedAt = new Date().toISOString();

  const parsedFilters = sceneryFilterSchema.safeParse(rawFilters ?? {});
  const filters = parsedFilters.success ? parsedFilters.data : {};

  const [
    itemsRes,
    versionsRes,
    linksRes,
    approvalsRes,
    assetsRes,
    charsRes,
    adminsRes,
    auditRes,
  ] = await Promise.all([
    client
      .from("studio_scenery_items")
      .select(
        "id, code, item_kind, category, name, description, lifecycle_status, region_tags, section_keys, manual_tags, active_version_id, created_by, created_at, updated_at",
      )
      .order("updated_at", { ascending: false }),
    client
      .from("studio_scenery_versions")
      .select(
        "id, scenery_item_id, version_number, parent_version_id, visual_style_spec, spatial_and_props_spec, technical_metadata, visual_ref_asset_id, model_3d_asset_id, additional_ref_asset_ids, spec_sha256, approval_gate, approval_id, change_reason, created_by, created_at",
      )
      .order("version_number", { ascending: false }),
    client
      .from("studio_scenery_links")
      .select(
        "id, scenery_item_id, link_type, related_scenery_item_id, character_id, section_key, placement_notes, created_by, created_at",
      )
      .order("created_at", { ascending: false }),
    client
      .from("editorial_approvals")
      .select(
        "id, approval_scope, scenery_version_id, revokes_approval_id, target_version_number, target_sha256, decision, decided_by, decided_at, rationale",
      )
      .eq("approval_scope", "scenery_version")
      .order("decided_at", { ascending: false }),
    client
      .from("media_assets")
      .select(
        "id, asset_class, is_original, parent_asset_id, character_id, section_key, manual_tags, is_reusable, storage_provider, storage_bucket, storage_key, mime_type, byte_size, duration_ms, technical_metadata, sha256, retention_class, expires_at, created_by, created_at, updated_at",
      )
      .in("asset_class", ["scene_background", "original_source", "character_3d_model"])
      .order("created_at", { ascending: false })
      .limit(200),
    client
      .from("characters")
      .select("id, code, name, section_key")
      .order("code", { ascending: true }),
    client.from("admin_profiles").select("id, display_name"),
    client
      .from("audit_events")
      .select(
        "id, occurred_at, actor_type, actor_id, action, entity_type, entity_id, version_ref, reason",
      )
      .in("entity_type", [
        "studio_scenery_items",
        "studio_scenery_versions",
        "studio_scenery_links",
        "editorial_approvals",
      ])
      .order("occurred_at", { ascending: false })
      .limit(30),
  ]);

  const firstError =
    itemsRes.error ??
    versionsRes.error ??
    linksRes.error ??
    approvalsRes.error ??
    assetsRes.error ??
    charsRes.error ??
    adminsRes.error ??
    auditRes.error;

  if (firstError) {
    return {
      status: "error",
      errorMessage: mapStudioDbError(firstError).message,
      loadedAt,
      storageStatus,
      items: [],
      availableMediaAssets: [],
      characters: [],
      recentAuditEvents: [],
      summary: {
        totalItems: 0,
        totalEnvironments: 0,
        totalProps: 0,
        approvedCount: 0,
        pendingCount: 0,
        rejectedCount: 0,
        archivedCount: 0,
        totalVersions: 0,
        totalLinks: 0,
      },
    };
  }

  const itemRows = (itemsRes.data ?? []) as DbSceneryItemRow[];
  const versionRows = (versionsRes.data ?? []) as DbSceneryVersionRow[];
  const linkRows = (linksRes.data ?? []) as DbSceneryLinkRow[];
  const approvalRows = (approvalsRes.data ?? []) as DbSceneryApprovalRow[];
  const assetRows = (assetsRes.data ?? []) as DbMediaAssetRow[];
  const charRows = (charsRes.data ?? []) as Pick<
    DbCharacterRow,
    "id" | "code" | "name" | "section_key"
  >[];
  const adminRows = (adminsRes.data ?? []) as DbAdminProfileNameRow[];
  const auditRows = (auditRes.data ?? []) as DbStudioAuditRow[];

  const adminNames = new Map(adminRows.map((row) => [row.id, row.display_name]));
  const charsById = new Map(charRows.map((c) => [c.id, c]));
  const itemsById = new Map(itemRows.map((i) => [i.id, i]));

  const availableMediaAssets = await mapSceneryMediaRows(
    assetRows,
    adapter,
    options?.includeSignedUrls ?? true,
  );
  const assetsById = new Map(availableMediaAssets.map((a) => [a.id, a]));

  // Garantizar resolución de activos referenciados por versiones históricas aunque excedan el límite de 200 recientes (AUD-03).
  const referencedIds = new Set<string>();
  for (const v of versionRows) {
    referencedIds.add(v.visual_ref_asset_id);
    if (v.model_3d_asset_id) referencedIds.add(v.model_3d_asset_id);
    for (const extraId of v.additional_ref_asset_ids ?? []) {
      referencedIds.add(extraId);
    }
  }
  const missingReferencedIds = Array.from(referencedIds).filter(
    (id) => !assetsById.has(id),
  );
  if (missingReferencedIds.length > 0) {
    const extraAssetsRes = await client
      .from("media_assets")
      .select(
        "id, asset_class, is_original, parent_asset_id, character_id, section_key, manual_tags, is_reusable, storage_provider, storage_bucket, storage_key, mime_type, byte_size, duration_ms, technical_metadata, sha256, retention_class, expires_at, created_by, created_at, updated_at",
      )
      .in("id", missingReferencedIds);
    if (!extraAssetsRes.error && extraAssetsRes.data) {
      const mappedExtra = await mapSceneryMediaRows(
        extraAssetsRes.data as DbMediaAssetRow[],
        adapter,
        options?.includeSignedUrls ?? true,
      );
      for (const asset of mappedExtra) {
        assetsById.set(asset.id, asset);
      }
    }
  }

  const mappedApprovals: SceneryApprovalRecord[] = approvalRows
    .filter((row) => row.scenery_version_id !== null)
    .map((row) => ({
      id: row.id,
      sceneryVersionId: row.scenery_version_id!,
      decision: row.decision,
      revokesApprovalId: row.revokes_approval_id,
      targetVersionNumber: row.target_version_number,
      targetSha256: row.target_sha256,
      decidedBy: row.decided_by,
      decidedByName: adminNames.get(row.decided_by) ?? "Administrador",
      decidedAt: row.decided_at,
      rationale: row.rationale,
      isActive: false,
      revokedByApprovalId: null,
    }));

  const allItems: SceneryItemRecord[] = itemRows.map((itemRow) => {
    const itemVersions: SceneryVersionRecord[] = versionRows
      .filter((v) => v.scenery_item_id === itemRow.id)
      .map((v) => {
        const { activeApproval, history } = evaluateSceneryApprovalHistory(
          v.id,
          mappedApprovals,
        );
        const isEligibleForActivation = isSceneryVersionEligibleForActivation({
          approvalGate: v.approval_gate,
          approvalId: v.approval_id,
          activeApproval,
        });
        const additionalIds = v.additional_ref_asset_ids ?? [];

        return {
          id: v.id,
          sceneryItemId: v.scenery_item_id,
          versionNumber: v.version_number,
          parentVersionId: v.parent_version_id,
          visualStyleSpec: v.visual_style_spec ?? {},
          spatialAndPropsSpec: v.spatial_and_props_spec ?? {},
          technicalMetadata: v.technical_metadata ?? {},
          visualRefAssetId: v.visual_ref_asset_id,
          model3dAssetId: v.model_3d_asset_id,
          additionalRefAssetIds: additionalIds,
          visualRefAsset: assetsById.get(v.visual_ref_asset_id) ?? null,
          model3dAsset: v.model_3d_asset_id
            ? (assetsById.get(v.model_3d_asset_id) ?? null)
            : null,
          additionalRefAssets: additionalIds
            .map((id) => assetsById.get(id))
            .filter((asset): asset is MediaAssetRecord => Boolean(asset)),
          specSha256: v.spec_sha256,
          approvalGate: v.approval_gate,
          approvalId: v.approval_id,
          changeReason: v.change_reason,
          createdBy: v.created_by,
          createdAt: v.created_at,
          activeApproval,
          approvalHistory: history,
          isEligibleForActivation,
        };
      });

    const itemLinks: SceneryLinkRecord[] = linkRows
      .filter((l) => l.scenery_item_id === itemRow.id)
      .map((l) => {
        const related = l.related_scenery_item_id
          ? itemsById.get(l.related_scenery_item_id)
          : undefined;
        const char = l.character_id ? charsById.get(l.character_id) : undefined;
        return {
          id: l.id,
          sceneryItemId: l.scenery_item_id,
          linkType: l.link_type,
          relatedSceneryItemId: l.related_scenery_item_id,
          relatedItemCode: related?.code ?? null,
          relatedItemName: related?.name ?? null,
          relatedItemKind: related?.item_kind ?? null,
          characterId: l.character_id,
          characterCode: char?.code ?? null,
          characterName: char?.name ?? null,
          sectionKey: l.section_key,
          placementNotes: l.placement_notes,
          createdBy: l.created_by,
          createdAt: l.created_at,
        };
      });

    const linkedEnvironments = linkRows
      .filter(
        (l) =>
          l.link_type === "environment_prop" &&
          l.related_scenery_item_id === itemRow.id,
      )
      .map((l) => {
        const env = itemsById.get(l.scenery_item_id);
        return env
          ? {
              linkId: l.id,
              itemId: env.id,
              code: env.code,
              name: env.name,
              placementNotes: l.placement_notes,
            }
          : null;
      })
      .filter(
        (
          entry,
        ): entry is {
          linkId: string;
          itemId: string;
          code: string;
          name: string;
          placementNotes: string | null;
        } => Boolean(entry),
      );

    const activeVersion =
      itemVersions.find((v) => v.id === itemRow.active_version_id) ?? null;
    const latestVersion = itemVersions[0] ?? null;
    const displayStatus = resolveSceneryDisplayStatus({
      lifecycleStatus: itemRow.lifecycle_status,
      activeVersionEligible: Boolean(activeVersion?.isEligibleForActivation),
      latestVersionGate: latestVersion?.approvalGate ?? null,
      hasAnyApprovedVersion: itemVersions.some((v) => v.isEligibleForActivation),
    });

    return {
      id: itemRow.id,
      code: itemRow.code,
      itemKind: itemRow.item_kind,
      category: itemRow.category,
      name: itemRow.name,
      description: itemRow.description,
      lifecycleStatus: itemRow.lifecycle_status,
      displayStatus,
      regionTags: itemRow.region_tags ?? [],
      sectionKeys: itemRow.section_keys ?? [],
      manualTags: itemRow.manual_tags ?? [],
      activeVersionId: itemRow.active_version_id,
      createdBy: itemRow.created_by,
      createdAt: itemRow.created_at,
      updatedAt: itemRow.updated_at,
      versions: itemVersions,
      activeVersion,
      latestVersion,
      links: itemLinks,
      linkedEnvironments,
    };
  });

  const filteredItems = allItems.filter((item) => {
    if (filters.itemKind && item.itemKind !== filters.itemKind) {
      return false;
    }
    if (filters.category && item.category !== filters.category) {
      return false;
    }
    if (filters.lifecycleStatus && item.lifecycleStatus !== filters.lifecycleStatus) {
      return false;
    }
    if (filters.displayStatus && item.displayStatus !== filters.displayStatus) {
      return false;
    }
    if (filters.sectionKey) {
      const hasSection =
        item.sectionKeys.includes(filters.sectionKey) ||
        item.links.some(
          (l) => l.linkType === "section_scenery" && l.sectionKey === filters.sectionKey,
        );
      if (!hasSection) {
        return false;
      }
    }
    if (filters.characterId) {
      const hasChar = item.links.some(
        (l) => l.linkType === "character_scenery" && l.characterId === filters.characterId,
      );
      if (!hasChar) {
        return false;
      }
    }
    return true;
  });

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

  return {
    status: "ready",
    errorMessage: null,
    loadedAt,
    storageStatus,
    items: filteredItems,
    availableMediaAssets,
    characters: charRows.map((c) => ({
      id: c.id,
      code: c.code,
      name: c.name,
      sectionKey: c.section_key,
    })),
    recentAuditEvents,
    summary: {
      totalItems: allItems.length,
      totalEnvironments: allItems.filter((i) => i.itemKind === "environment").length,
      totalProps: allItems.filter((i) => i.itemKind === "prop").length,
      approvedCount: allItems.filter((i) => i.displayStatus === "approved").length,
      pendingCount: allItems.filter((i) => i.displayStatus === "pending").length,
      rejectedCount: allItems.filter((i) => i.displayStatus === "rejected").length,
      archivedCount: allItems.filter((i) => i.displayStatus === "archived").length,
      totalVersions: versionRows.length,
      totalLinks: linkRows.length,
    },
  };
}

export async function getSceneryItemDetailByCode(
  client: ScenerySupabaseClient,
  code: string,
  options?: { storageAdapter?: MediaStorageAdapter },
): Promise<{
  snapshot: SceneryStudioSnapshot;
  item: SceneryItemRecord | null;
}> {
  const snapshot = await getSceneryStudioSnapshot(client, undefined, options);
  const normalized = code.trim().toUpperCase();
  const item =
    snapshot.items.find((entry) => entry.code.toUpperCase() === normalized) ?? null;
  return { snapshot, item };
}

export async function createSceneryItem(
  client: ScenerySupabaseClient,
  actor: EditorialActor,
  rawInput: CreateSceneryItemInput,
): Promise<StudioServiceResult<DbSceneryItemRow>> {
  assertServerEnvironment("createSceneryItem");
  const actorCheck = assertHumanAdminActor(actor);
  if (!actorCheck.ok) {
    return {
      ok: false,
      statusCode: 403,
      code: actorCheck.code,
      message: actorCheck.message,
    };
  }

  const parsed = createSceneryItemSchema.safeParse(rawInput);
  if (!parsed.success) {
    return {
      ok: false,
      statusCode: 422,
      code: "VALIDATION_ERROR",
      message:
        parsed.error.issues[0]?.message ?? "Datos de escenario o utilería inválidos.",
    };
  }

  const input = parsed.data;
  const insertRes = await client
    .from("studio_scenery_items")
    .insert({
      code: input.code,
      item_kind: input.itemKind,
      category: input.category,
      name: input.name,
      description: input.description,
      lifecycle_status: "draft",
      region_tags: input.regionTags,
      section_keys: input.sectionKeys,
      manual_tags: input.manualTags,
      active_version_id: null,
      created_by: actorCheck.adminProfileId,
    })
    .select(
      "id, code, item_kind, category, name, description, lifecycle_status, region_tags, section_keys, manual_tags, active_version_id, created_by, created_at, updated_at",
    )
    .single();

  if (insertRes.error || !insertRes.data) {
    return { ok: false, ...mapStudioDbError(insertRes.error) };
  }

  const created = insertRes.data as DbSceneryItemRow;
  await recordSceneryAuditBestEffort(client, {
    actorId: actorCheck.adminProfileId,
    action: "scenery.item_created",
    entityType: "studio_scenery_items",
    entityId: created.id,
    versionRef: created.code,
    afterState: {
      code: created.code,
      itemKind: created.item_kind,
      category: created.category,
      lifecycleStatus: created.lifecycle_status,
    },
    reason: `Registro de ${created.item_kind} "${created.name}" (${created.code}).`,
  });

  return { ok: true, data: created };
}

export async function updateSceneryItemMetadata(
  client: ScenerySupabaseClient,
  actor: EditorialActor,
  itemId: string,
  rawInput: UpdateSceneryItemMetadataInput,
): Promise<StudioServiceResult<DbSceneryItemRow>> {
  assertServerEnvironment("updateSceneryItemMetadata");
  const actorCheck = assertHumanAdminActor(actor);
  if (!actorCheck.ok) {
    return {
      ok: false,
      statusCode: 403,
      code: actorCheck.code,
      message: actorCheck.message,
    };
  }

  const parsed = updateSceneryItemMetadataSchema.safeParse(rawInput);
  if (!parsed.success) {
    return {
      ok: false,
      statusCode: 422,
      code: "VALIDATION_ERROR",
      message: parsed.error.issues[0]?.message ?? "Metadatos de escenario inválidos.",
    };
  }

  const existingRes = await client
    .from("studio_scenery_items")
    .select("id, code, item_kind, lifecycle_status, active_version_id")
    .eq("id", itemId)
    .maybeSingle();

  if (existingRes.error) {
    return { ok: false, ...mapStudioDbError(existingRes.error) };
  }
  const existing = existingRes.data as Pick<
    DbSceneryItemRow,
    "id" | "code" | "item_kind" | "lifecycle_status" | "active_version_id"
  > | null;
  if (!existing) {
    return {
      ok: false,
      statusCode: 404,
      code: "SCENERY_ITEM_NOT_FOUND",
      message: "El escenario o elemento de utilería no existe.",
    };
  }

  if (!isCategoryValidForKind(existing.item_kind, parsed.data.category)) {
    return {
      ok: false,
      statusCode: 422,
      code: "CATEGORY_KIND_MISMATCH",
      message: `La categoría "${parsed.data.category}" no corresponde al tipo "${existing.item_kind}".`,
    };
  }

  const nextStatus = parsed.data.lifecycleStatus ?? existing.lifecycle_status;
  const updatePayload: Record<string, unknown> = {
    category: parsed.data.category,
    name: parsed.data.name,
    description: parsed.data.description,
  };

  // AUD-02: conservar valores actuales en BD cuando los arreglos opcionales no se envían.
  if (parsed.data.regionTags !== undefined) {
    updatePayload.region_tags = parsed.data.regionTags;
  }
  if (parsed.data.sectionKeys !== undefined) {
    updatePayload.section_keys = parsed.data.sectionKeys;
  }
  if (parsed.data.manualTags !== undefined) {
    updatePayload.manual_tags = parsed.data.manualTags;
  }

  if (parsed.data.lifecycleStatus) {
    updatePayload.lifecycle_status = nextStatus;
    if (nextStatus === "archived" || nextStatus === "draft") {
      updatePayload.active_version_id = null;
    }
  }

  const updateRes = await client
    .from("studio_scenery_items")
    .update(updatePayload)
    .eq("id", itemId)
    .select(
      "id, code, item_kind, category, name, description, lifecycle_status, region_tags, section_keys, manual_tags, active_version_id, created_by, created_at, updated_at",
    )
    .single();

  if (updateRes.error || !updateRes.data) {
    return { ok: false, ...mapStudioDbError(updateRes.error) };
  }

  const updated = updateRes.data as DbSceneryItemRow;
  await recordSceneryAuditBestEffort(client, {
    actorId: actorCheck.adminProfileId,
    action:
      updated.lifecycle_status === "archived"
        ? "scenery.item_archived"
        : "scenery.item_updated",
    entityType: "studio_scenery_items",
    entityId: updated.id,
    versionRef: updated.code,
    afterState: {
      category: updated.category,
      name: updated.name,
      lifecycleStatus: updated.lifecycle_status,
      activeVersionId: updated.active_version_id,
    },
    reason: `Actualización de metadatos de ${updated.code}.`,
  });

  return { ok: true, data: updated };
}

export async function registerSceneryMediaAsset(
  client: ScenerySupabaseClient,
  actor: EditorialActor,
  rawInput: RegisterSceneryMediaAssetInput,
  options?: { storageAdapter?: MediaStorageAdapter },
): Promise<StudioServiceResult<MediaAssetRecord>> {
  assertServerEnvironment("registerSceneryMediaAsset");
  const actorCheck = assertHumanAdminActor(actor);
  if (!actorCheck.ok) {
    return {
      ok: false,
      statusCode: 403,
      code: actorCheck.code,
      message: actorCheck.message,
    };
  }

  const parsed = registerSceneryMediaAssetSchema.safeParse(rawInput);
  if (!parsed.success) {
    return {
      ok: false,
      statusCode: 422,
      code: "VALIDATION_ERROR",
      message: parsed.error.issues[0]?.message ?? "Datos de activo multimedia inválidos.",
    };
  }

  const input = parsed.data;
  const bytes = Buffer.from(input.contentBase64, "base64");
  if (bytes.byteLength === 0) {
    return {
      ok: false,
      statusCode: 422,
      code: "EMPTY_FILE",
      message: "El archivo codificado en base64 no produjo bytes válidos.",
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
      message: `El archivo excede el límite de ${LOCAL_ADAPTER_MAX_UPLOAD_BYTES} bytes (8 MB) del adaptador local (Opción B).`,
    };
  }

  const scope = input.itemKind === "prop" ? "props" : "environments";
  const storeNow = new Date();
  let receipt;
  let existedBeforeStore = false;

  try {
    receipt = await adapter.storeObject({
      scope,
      entityCode: input.entityCode,
      assetClass: input.assetClass,
      fileName: input.fileName,
      mimeType: input.mimeType,
      content: bytes,
      // Referencias maestras de escenarios y utilería usan retención final_indefinite (expires_at = NULL).
      retentionClass: "final_indefinite",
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
      message: "No fue posible almacenar el archivo en el adaptador configurado.",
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
      message: "El hash SHA-256 calculado del archivo no coincide con el esperado.",
    };
  }

  const contractCheck = validateAssetContract({
    assetClass: input.assetClass,
    mimeType: receipt.mimeType,
    byteSize: receipt.byteSize,
    retentionClass: receipt.retentionClass,
    expiresAt: receipt.expiresAt,
    durationMs: null,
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
      is_original: true,
      parent_asset_id: null,
      character_id: null,
      section_key: input.sectionKey,
      manual_tags: input.manualTags,
      is_reusable: input.isReusable,
      storage_provider: receipt.storageProvider,
      storage_bucket: receipt.storageBucket,
      storage_key: receipt.storageKey,
      mime_type: receipt.mimeType,
      byte_size: receipt.byteSize,
      duration_ms: null,
      technical_metadata: {
        ...input.technicalMetadata,
        original_file_name: input.fileName,
        scenery_item_id: input.sceneryItemId,
        scenery_scope: scope,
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
  await recordSceneryAuditBestEffort(client, {
    actorId: actorCheck.adminProfileId,
    action: "scenery.media_asset_registered",
    entityType: "media_assets",
    entityId: createdRow.id,
    versionRef: createdRow.sha256,
    afterState: {
      assetClass: createdRow.asset_class,
      storageProvider: createdRow.storage_provider,
      storageKey: createdRow.storage_key,
      sceneryItemId: input.sceneryItemId,
    },
    reason: `Referencia multimedia de ${scope} registrada con SHA-256 verificado.`,
  });

  const [mapped] = await mapSceneryMediaRows([createdRow], adapter, true);
  return { ok: true, data: mapped };
}

export async function createSceneryVersion(
  client: ScenerySupabaseClient,
  actor: EditorialActor,
  rawInput: CreateSceneryVersionInput,
): Promise<StudioServiceResult<DbSceneryVersionRow>> {
  assertServerEnvironment("createSceneryVersion");
  const actorCheck = assertHumanAdminActor(actor);
  if (!actorCheck.ok) {
    return {
      ok: false,
      statusCode: 403,
      code: actorCheck.code,
      message: actorCheck.message,
    };
  }

  const parsed = createSceneryVersionSchema.safeParse(rawInput);
  if (!parsed.success) {
    return {
      ok: false,
      statusCode: 422,
      code: "VALIDATION_ERROR",
      message:
        parsed.error.issues[0]?.message ?? "Datos de versión de escenario/utilería inválidos.",
    };
  }

  const input = parsed.data;
  const uniqueAdditionalIds = Array.from(
    new Set(
      input.additionalRefAssetIds.filter(
        (id) => id !== input.visualRefAssetId && id !== input.model3dAssetId,
      ),
    ),
  );
  const allAssetIds = [
    input.visualRefAssetId,
    ...(input.model3dAssetId ? [input.model3dAssetId] : []),
    ...uniqueAdditionalIds,
  ];

  const [itemRes, existingVersionsRes, referencedAssetsRes] = await Promise.all([
    client
      .from("studio_scenery_items")
      .select("id, code, item_kind, lifecycle_status")
      .eq("id", input.sceneryItemId)
      .maybeSingle(),
    client
      .from("studio_scenery_versions")
      .select("id, version_number")
      .eq("scenery_item_id", input.sceneryItemId)
      .order("version_number", { ascending: false })
      .limit(1),
    client
      .from("media_assets")
      .select("id, asset_class, mime_type, character_id, is_reusable, technical_metadata")
      .in("id", allAssetIds),
  ]);

  const queryError =
    itemRes.error ?? existingVersionsRes.error ?? referencedAssetsRes.error;
  if (queryError) {
    return { ok: false, ...mapStudioDbError(queryError) };
  }

  const itemRow = itemRes.data as Pick<
    DbSceneryItemRow,
    "id" | "code" | "item_kind" | "lifecycle_status"
  > | null;
  if (!itemRow) {
    return {
      ok: false,
      statusCode: 404,
      code: "SCENERY_ITEM_NOT_FOUND",
      message: "El escenario o elemento de utilería indicado no existe.",
    };
  }

  const assetList = (referencedAssetsRes.data ?? []) as Pick<
    DbMediaAssetRow,
    "id" | "asset_class" | "mime_type" | "character_id" | "is_reusable" | "technical_metadata"
  >[];
  const assetMap = new Map(assetList.map((a) => [a.id, a]));

  const visualAsset = assetMap.get(input.visualRefAssetId);
  if (!visualAsset) {
    return {
      ok: false,
      statusCode: 422,
      code: "INVALID_VISUAL_REFERENCE",
      message: "visualRefAssetId no existe en media_assets.",
    };
  }
  const visualCheck = validateSceneryMediaReference({
    role: "visual",
    assetClass: visualAsset.asset_class,
    mimeType: visualAsset.mime_type,
  });
  if (!visualCheck.valid) {
    return {
      ok: false,
      statusCode: 422,
      code: "INVALID_VISUAL_REFERENCE",
      message: visualCheck.reason,
    };
  }
  const visualOwnership = validateSceneryAssetOwnership({
    sceneryItemId: input.sceneryItemId,
    assetId: visualAsset.id,
    role: "visual",
    characterId: visualAsset.character_id ?? null,
    isReusable: visualAsset.is_reusable ?? true,
    technicalMetadata: visualAsset.technical_metadata ?? null,
  });
  if (!visualOwnership.valid) {
    return {
      ok: false,
      statusCode: 422,
      code: "INVALID_VISUAL_REFERENCE",
      message: visualOwnership.reason,
    };
  }

  if (input.model3dAssetId) {
    const modelAsset = assetMap.get(input.model3dAssetId);
    if (!modelAsset) {
      return {
        ok: false,
        statusCode: 422,
        code: "INVALID_3D_REFERENCE",
        message: "model3dAssetId no existe en media_assets.",
      };
    }
    const modelCheck = validateSceneryMediaReference({
      role: "model3d",
      assetClass: modelAsset.asset_class,
      mimeType: modelAsset.mime_type,
    });
    if (!modelCheck.valid) {
      return {
        ok: false,
        statusCode: 422,
        code: "INVALID_3D_REFERENCE",
        message: modelCheck.reason,
      };
    }
    const modelOwnership = validateSceneryAssetOwnership({
      sceneryItemId: input.sceneryItemId,
      assetId: modelAsset.id,
      role: "model3d",
      characterId: modelAsset.character_id ?? null,
      isReusable: modelAsset.is_reusable ?? true,
      technicalMetadata: modelAsset.technical_metadata ?? null,
    });
    if (!modelOwnership.valid) {
      return {
        ok: false,
        statusCode: 422,
        code: "INVALID_3D_REFERENCE",
        message: modelOwnership.reason,
      };
    }
  }

  for (const extraId of uniqueAdditionalIds) {
    const extraAsset = assetMap.get(extraId);
    if (!extraAsset) {
      return {
        ok: false,
        statusCode: 422,
        code: "INVALID_ADDITIONAL_REFERENCE",
        message: `La referencia adicional ${extraId} no existe en media_assets.`,
      };
    }
    const extraCheck = validateSceneryMediaReference({
      role: "additional",
      assetClass: extraAsset.asset_class,
      mimeType: extraAsset.mime_type,
    });
    if (!extraCheck.valid) {
      return {
        ok: false,
        statusCode: 422,
        code: "INVALID_ADDITIONAL_REFERENCE",
        message: extraCheck.reason,
      };
    }
    const extraOwnership = validateSceneryAssetOwnership({
      sceneryItemId: input.sceneryItemId,
      assetId: extraAsset.id,
      role: "additional",
      characterId: extraAsset.character_id ?? null,
      isReusable: extraAsset.is_reusable ?? true,
      technicalMetadata: extraAsset.technical_metadata ?? null,
    });
    if (!extraOwnership.valid) {
      return {
        ok: false,
        statusCode: 422,
        code: "INVALID_ADDITIONAL_REFERENCE",
        message: extraOwnership.reason,
      };
    }
  }

  const latestList = (existingVersionsRes.data ?? []) as Array<{
    id: string;
    version_number: number;
  }>;
  const latest = latestList[0] ?? null;
  const nextVersionNumber = latest ? latest.version_number + 1 : 1;

  if (input.parentVersionId) {
    const parentRes = await client
      .from("studio_scenery_versions")
      .select("id, scenery_item_id, version_number")
      .eq("id", input.parentVersionId)
      .maybeSingle();
    if (parentRes.error) {
      return { ok: false, ...mapStudioDbError(parentRes.error) };
    }
    const parentRow = parentRes.data as {
      id: string;
      scenery_item_id: string;
      version_number: number;
    } | null;
    if (
      !parentRow ||
      parentRow.scenery_item_id !== input.sceneryItemId ||
      parentRow.version_number >= nextVersionNumber
    ) {
      return {
        ok: false,
        statusCode: 422,
        code: "INVALID_PARENT_VERSION",
        message: "parentVersionId no existe o no pertenece al escenario/utilería indicado.",
      };
    }
  }

  const parentVersionId = input.parentVersionId ?? latest?.id ?? null;

  const specPayload = buildSceneryVersionSpecPayload({
    sceneryItemId: input.sceneryItemId,
    versionNumber: nextVersionNumber,
    parentVersionId,
    visualStyleSpec: input.visualStyleSpec,
    spatialAndPropsSpec: input.spatialAndPropsSpec,
    technicalMetadata: input.technicalMetadata,
    visualRefAssetId: input.visualRefAssetId,
    model3dAssetId: input.model3dAssetId,
    additionalRefAssetIds: uniqueAdditionalIds,
  });
  const specSha256 = computeSha256Hex(specPayload);

  // Toda nueva versión nace en awaiting_approval y sin approval_id (cero herencia de aprobaciones).
  const insertRes = await client
    .from("studio_scenery_versions")
    .insert({
      scenery_item_id: input.sceneryItemId,
      version_number: nextVersionNumber,
      parent_version_id: parentVersionId,
      visual_style_spec: input.visualStyleSpec,
      spatial_and_props_spec: input.spatialAndPropsSpec,
      technical_metadata: input.technicalMetadata,
      visual_ref_asset_id: input.visualRefAssetId,
      model_3d_asset_id: input.model3dAssetId,
      additional_ref_asset_ids: uniqueAdditionalIds,
      spec_sha256: specSha256,
      approval_gate: "awaiting_approval",
      approval_id: null,
      change_reason: input.changeReason,
      created_by: actorCheck.adminProfileId,
    })
    .select(
      "id, scenery_item_id, version_number, parent_version_id, visual_style_spec, spatial_and_props_spec, technical_metadata, visual_ref_asset_id, model_3d_asset_id, additional_ref_asset_ids, spec_sha256, approval_gate, approval_id, change_reason, created_by, created_at",
    )
    .single();

  if (insertRes.error || !insertRes.data) {
    return { ok: false, ...mapStudioDbError(insertRes.error) };
  }

  const created = insertRes.data as DbSceneryVersionRow;
  await recordSceneryAuditBestEffort(client, {
    actorId: actorCheck.adminProfileId,
    action: "scenery.version_created",
    entityType: "studio_scenery_versions",
    entityId: created.id,
    versionRef: created.spec_sha256,
    afterState: {
      sceneryItemId: created.scenery_item_id,
      sceneryCode: itemRow.code,
      versionNumber: created.version_number,
      specSha256: created.spec_sha256,
      visualRefAssetId: created.visual_ref_asset_id,
      model3dAssetId: created.model_3d_asset_id,
    },
    reason: input.changeReason,
  });

  return { ok: true, data: created };
}

/**
 * Registra aprobación o rechazo sobre una `studio_scenery_version` exacta reutilizando
 * exclusivamente el libro mayor `editorial_approvals` vía `public.record_editorial_decision`.
 */
export async function executeSceneryApprovalDecision(
  client: ScenerySupabaseClient,
  actor: EditorialActor,
  rawInput: RecordSceneryDecisionInput,
): Promise<StudioServiceResult<DbSceneryApprovalRow>> {
  assertServerEnvironment("executeSceneryApprovalDecision");
  const actorCheck = assertHumanAdminActor(actor);
  if (!actorCheck.ok) {
    return {
      ok: false,
      statusCode: 403,
      code: actorCheck.code,
      message: actorCheck.message,
    };
  }

  const parsed = recordSceneryDecisionSchema.safeParse(rawInput);
  if (!parsed.success) {
    return {
      ok: false,
      statusCode: 422,
      code: "VALIDATION_ERROR",
      message: parsed.error.issues[0]?.message ?? "Decisión editorial inválida.",
    };
  }

  const verRes = await client
    .from("studio_scenery_versions")
    .select("id, scenery_item_id, version_number, spec_sha256, approval_gate")
    .eq("id", parsed.data.sceneryVersionId)
    .maybeSingle();

  if (verRes.error) {
    return { ok: false, ...mapStudioDbError(verRes.error) };
  }
  const versionRow = verRes.data as Pick<
    DbSceneryVersionRow,
    "id" | "scenery_item_id" | "version_number" | "spec_sha256" | "approval_gate"
  > | null;

  if (!versionRow || versionRow.scenery_item_id !== parsed.data.sceneryItemId) {
    return {
      ok: false,
      statusCode: 404,
      code: "VERSION_NOT_FOUND",
      message: "La versión no existe o no pertenece al escenario/utilería indicado.",
    };
  }

  if (
    parsed.data.expectedVersionNumber !== undefined &&
    parsed.data.expectedVersionNumber !== versionRow.version_number
  ) {
    return {
      ok: false,
      statusCode: 409,
      code: "VERSION_MISMATCH",
      message: "El número de versión esperado no coincide con el registro actual.",
    };
  }

  if (
    parsed.data.expectedSpecSha256 !== undefined &&
    parsed.data.expectedSpecSha256 !== versionRow.spec_sha256
  ) {
    return {
      ok: false,
      statusCode: 409,
      code: "SPEC_SHA256_MISMATCH",
      message: "El hash spec_sha256 esperado no coincide con la versión actual.",
    };
  }

  if (versionRow.approval_gate === "rejected") {
    return {
      ok: false,
      statusCode: 409,
      code: "REJECTED_VERSION_IMMUTABLE",
      message: "Una versión rechazada no puede reactivarse; crea una nueva versión.",
    };
  }

  const rpcRes = await client.rpc("record_editorial_decision", {
    p_approval_scope: "scenery_version",
    p_target_id: versionRow.id,
    p_decision: parsed.data.decision,
    p_target_version_number: versionRow.version_number,
    p_target_sha256: versionRow.spec_sha256,
    p_rationale: parsed.data.rationale,
  });

  if (rpcRes.error || !rpcRes.data) {
    return { ok: false, ...mapStudioDbError(rpcRes.error) };
  }

  return { ok: true, data: rpcRes.data as DbSceneryApprovalRow };
}

/**
 * Revoca una aprobación vigente de `scenery_version` vía `public.revoke_editorial_approval`,
 * validando pertenencia al elemento indicado cuando se suministra `expectedSceneryItemId`.
 */
export async function executeSceneryApprovalRevocation(
  client: ScenerySupabaseClient,
  actor: EditorialActor,
  rawInput: RevokeSceneryApprovalInput,
  options?: { expectedSceneryItemId?: string },
): Promise<StudioServiceResult<DbSceneryApprovalRow>> {
  assertServerEnvironment("executeSceneryApprovalRevocation");
  const actorCheck = assertHumanAdminActor(actor);
  if (!actorCheck.ok) {
    return {
      ok: false,
      statusCode: 403,
      code: actorCheck.code,
      message: actorCheck.message,
    };
  }

  const parsed = revokeSceneryApprovalSchema.safeParse(rawInput);
  if (!parsed.success) {
    return {
      ok: false,
      statusCode: 422,
      code: "VALIDATION_ERROR",
      message: parsed.error.issues[0]?.message ?? "Motivo de revocación inválido.",
    };
  }

  const appRes = await client
    .from("editorial_approvals")
    .select("id, approval_scope, scenery_version_id")
    .eq("id", parsed.data.approvalId)
    .maybeSingle();

  if (appRes.error) {
    return { ok: false, ...mapStudioDbError(appRes.error) };
  }
  const appRow = appRes.data as {
    id: string;
    approval_scope: string;
    scenery_version_id: string | null;
  } | null;

  if (!appRow || appRow.approval_scope !== "scenery_version" || !appRow.scenery_version_id) {
    return {
      ok: false,
      statusCode: 404,
      code: "APPROVAL_NOT_FOUND",
      message: "La aprobación de escenario/utilería indicada no existe.",
    };
  }

  if (options?.expectedSceneryItemId) {
    const verRes = await client
      .from("studio_scenery_versions")
      .select("id, scenery_item_id")
      .eq("id", appRow.scenery_version_id)
      .maybeSingle();

    if (verRes.error) {
      return { ok: false, ...mapStudioDbError(verRes.error) };
    }
    const verRow = verRes.data as { id: string; scenery_item_id: string } | null;
    if (!verRow || verRow.scenery_item_id !== options.expectedSceneryItemId) {
      return {
        ok: false,
        statusCode: 422,
        code: "APPROVAL_ITEM_MISMATCH",
        message: "La aprobación indicada no pertenece al escenario o utilería de la ruta.",
      };
    }
  }

  const rpcRes = await client.rpc("revoke_editorial_approval", {
    p_approval_id: parsed.data.approvalId,
    p_rationale: parsed.data.rationale,
  });

  if (rpcRes.error || !rpcRes.data) {
    return { ok: false, ...mapStudioDbError(rpcRes.error) };
  }

  return { ok: true, data: rpcRes.data as DbSceneryApprovalRow };
}

/**
 * Activa una versión concreta sobre `studio_scenery_items` SOLO si cuenta con
 * aprobación editorial vigente y no revocada en `editorial_approvals`.
 */
export async function activateSceneryVersion(
  client: ScenerySupabaseClient,
  actor: EditorialActor,
  rawInput: ActivateSceneryVersionInput,
): Promise<StudioServiceResult<DbSceneryItemRow>> {
  assertServerEnvironment("activateSceneryVersion");
  const actorCheck = assertHumanAdminActor(actor);
  if (!actorCheck.ok) {
    return {
      ok: false,
      statusCode: 403,
      code: actorCheck.code,
      message: actorCheck.message,
    };
  }

  const parsed = activateSceneryVersionSchema.safeParse(rawInput);
  if (!parsed.success) {
    return {
      ok: false,
      statusCode: 422,
      code: "VALIDATION_ERROR",
      message: parsed.error.issues[0]?.message ?? "Solicitud de activación inválida.",
    };
  }

  const [itemRes, verRes, approvalsRes] = await Promise.all([
    client
      .from("studio_scenery_items")
      .select("id, code, item_kind, lifecycle_status")
      .eq("id", parsed.data.sceneryItemId)
      .maybeSingle(),
    client
      .from("studio_scenery_versions")
      .select("id, scenery_item_id, version_number, spec_sha256, approval_gate, approval_id")
      .eq("id", parsed.data.sceneryVersionId)
      .maybeSingle(),
    client
      .from("editorial_approvals")
      .select(
        "id, approval_scope, scenery_version_id, revokes_approval_id, target_version_number, target_sha256, decision, decided_by, decided_at, rationale",
      )
      .eq("scenery_version_id", parsed.data.sceneryVersionId),
  ]);

  const queryError = itemRes.error ?? verRes.error ?? approvalsRes.error;
  if (queryError) {
    return { ok: false, ...mapStudioDbError(queryError) };
  }

  const itemRow = itemRes.data as Pick<
    DbSceneryItemRow,
    "id" | "code" | "item_kind" | "lifecycle_status"
  > | null;
  const verRow = verRes.data as Pick<
    DbSceneryVersionRow,
    "id" | "scenery_item_id" | "version_number" | "spec_sha256" | "approval_gate" | "approval_id"
  > | null;

  if (!itemRow || !verRow || verRow.scenery_item_id !== itemRow.id) {
    return {
      ok: false,
      statusCode: 404,
      code: "VERSION_NOT_FOUND",
      message: "La versión no existe o no pertenece al escenario/utilería indicado.",
    };
  }

  const approvalRows = (approvalsRes.data ?? []) as DbSceneryApprovalRow[];
  const mappedApprovals: SceneryApprovalRecord[] = approvalRows
    .filter((r) => r.scenery_version_id !== null)
    .map((r) => ({
      id: r.id,
      sceneryVersionId: r.scenery_version_id!,
      decision: r.decision,
      revokesApprovalId: r.revokes_approval_id,
      targetVersionNumber: r.target_version_number,
      targetSha256: r.target_sha256,
      decidedBy: r.decided_by,
      decidedByName: "Administrador",
      decidedAt: r.decided_at,
      rationale: r.rationale,
      isActive: false,
      revokedByApprovalId: null,
    }));

  const { activeApproval } = evaluateSceneryApprovalHistory(
    verRow.id,
    mappedApprovals,
  );
  const eligible = isSceneryVersionEligibleForActivation({
    approvalGate: verRow.approval_gate,
    approvalId: verRow.approval_id,
    activeApproval,
  });

  if (!eligible) {
    return {
      ok: false,
      statusCode: 409,
      code: "APPROVAL_REQUIRED",
      message:
        "No se puede activar esta versión sin una aprobación humana vigente y no revocada en editorial_approvals.",
    };
  }

  const updateRes = await client
    .from("studio_scenery_items")
    .update({
      active_version_id: verRow.id,
      lifecycle_status: "active",
    })
    .eq("id", itemRow.id)
    .select(
      "id, code, item_kind, category, name, description, lifecycle_status, region_tags, section_keys, manual_tags, active_version_id, created_by, created_at, updated_at",
    )
    .single();

  if (updateRes.error || !updateRes.data) {
    return { ok: false, ...mapStudioDbError(updateRes.error) };
  }

  const updated = updateRes.data as DbSceneryItemRow;
  await recordSceneryAuditBestEffort(client, {
    actorId: actorCheck.adminProfileId,
    action: "scenery.version_activated",
    entityType: "studio_scenery_items",
    entityId: updated.id,
    versionRef: verRow.spec_sha256,
    afterState: {
      code: updated.code,
      activeVersionId: verRow.id,
      versionNumber: verRow.version_number,
      approvalId: verRow.approval_id,
    },
    reason: `Activación de versión v${verRow.version_number} tras verificación de aprobación vigente.`,
  });

  return { ok: true, data: updated };
}

export async function createSceneryLink(
  client: ScenerySupabaseClient,
  actor: EditorialActor,
  rawInput: CreateSceneryLinkInput,
): Promise<StudioServiceResult<DbSceneryLinkRow>> {
  assertServerEnvironment("createSceneryLink");
  const actorCheck = assertHumanAdminActor(actor);
  if (!actorCheck.ok) {
    return {
      ok: false,
      statusCode: 403,
      code: actorCheck.code,
      message: actorCheck.message,
    };
  }

  const parsed = createSceneryLinkSchema.safeParse(rawInput);
  if (!parsed.success) {
    return {
      ok: false,
      statusCode: 422,
      code: "VALIDATION_ERROR",
      message: parsed.error.issues[0]?.message ?? "Asociación inválida.",
    };
  }

  const input = parsed.data;
  const sourceRes = await client
    .from("studio_scenery_items")
    .select("id, code, item_kind")
    .eq("id", input.sceneryItemId)
    .maybeSingle();

  if (sourceRes.error) {
    return { ok: false, ...mapStudioDbError(sourceRes.error) };
  }
  const sourceRow = sourceRes.data as Pick<
    DbSceneryItemRow,
    "id" | "code" | "item_kind"
  > | null;
  if (!sourceRow) {
    return {
      ok: false,
      statusCode: 404,
      code: "SCENERY_ITEM_NOT_FOUND",
      message: "El escenario o elemento de utilería origen no existe.",
    };
  }

  let relatedKind: SceneryItemKind | null = null;
  if (input.linkType === "environment_prop" && input.relatedSceneryItemId) {
    const relRes = await client
      .from("studio_scenery_items")
      .select("id, code, item_kind")
      .eq("id", input.relatedSceneryItemId)
      .maybeSingle();

    if (relRes.error) {
      return { ok: false, ...mapStudioDbError(relRes.error) };
    }
    const relRow = relRes.data as Pick<
      DbSceneryItemRow,
      "id" | "code" | "item_kind"
    > | null;
    if (!relRow) {
      return {
        ok: false,
        statusCode: 404,
        code: "RELATED_SCENERY_NOT_FOUND",
        message: "El objeto de utilería seleccionado no existe.",
      };
    }
    relatedKind = relRow.item_kind;
  }

  if (input.linkType === "character_scenery" && input.characterId) {
    const charRes = await client
      .from("characters")
      .select("id, code")
      .eq("id", input.characterId)
      .maybeSingle();

    if (charRes.error) {
      return { ok: false, ...mapStudioDbError(charRes.error) };
    }
    if (!charRes.data) {
      return {
        ok: false,
        statusCode: 404,
        code: "CHARACTER_NOT_FOUND",
        message: "El personaje oficial indicado no existe.",
      };
    }
  }

  const ruleCheck = validateSceneryLinkRule({
    sourceItemId: sourceRow.id,
    sourceKind: sourceRow.item_kind,
    linkType: input.linkType,
    relatedItemId: input.relatedSceneryItemId,
    relatedKind,
    characterId: input.characterId,
    sectionKey: input.sectionKey,
  });

  if (!ruleCheck.valid) {
    return {
      ok: false,
      statusCode: 422,
      code: "INVALID_SCENERY_LINK",
      message: ruleCheck.reason,
    };
  }

  const insertRes = await client
    .from("studio_scenery_links")
    .insert({
      scenery_item_id: sourceRow.id,
      link_type: input.linkType,
      related_scenery_item_id:
        input.linkType === "environment_prop" ? input.relatedSceneryItemId : null,
      character_id:
        input.linkType === "character_scenery" ? input.characterId : null,
      section_key: input.linkType === "section_scenery" ? input.sectionKey : null,
      placement_notes: input.placementNotes,
      created_by: actorCheck.adminProfileId,
    })
    .select(
      "id, scenery_item_id, link_type, related_scenery_item_id, character_id, section_key, placement_notes, created_by, created_at",
    )
    .single();

  if (insertRes.error || !insertRes.data) {
    return { ok: false, ...mapStudioDbError(insertRes.error) };
  }

  const created = insertRes.data as DbSceneryLinkRow;
  await recordSceneryAuditBestEffort(client, {
    actorId: actorCheck.adminProfileId,
    action: "scenery.link_created",
    entityType: "studio_scenery_links",
    entityId: created.id,
    versionRef: sourceRow.code,
    afterState: {
      sceneryItemId: created.scenery_item_id,
      linkType: created.link_type,
      relatedSceneryItemId: created.related_scenery_item_id,
      characterId: created.character_id,
      sectionKey: created.section_key,
    },
    reason: `Asociación ${created.link_type} registrada para ${sourceRow.code}.`,
  });

  return { ok: true, data: created };
}

export async function deleteSceneryLink(
  client: ScenerySupabaseClient,
  actor: EditorialActor,
  linkId: string,
  expectedSceneryItemId: string,
): Promise<StudioServiceResult<{ id: string }>> {
  assertServerEnvironment("deleteSceneryLink");
  const actorCheck = assertHumanAdminActor(actor);
  if (!actorCheck.ok) {
    return {
      ok: false,
      statusCode: 403,
      code: actorCheck.code,
      message: actorCheck.message,
    };
  }

  const existingRes = await client
    .from("studio_scenery_links")
    .select("id, scenery_item_id, link_type")
    .eq("id", linkId)
    .maybeSingle();

  if (existingRes.error) {
    return { ok: false, ...mapStudioDbError(existingRes.error) };
  }
  const existing = existingRes.data as {
    id: string;
    scenery_item_id: string;
    link_type: SceneryLinkType;
  } | null;

  if (!existing || existing.scenery_item_id !== expectedSceneryItemId) {
    return {
      ok: false,
      statusCode: 404,
      code: "LINK_NOT_FOUND",
      message: "La asociación indicada no existe o no pertenece a este elemento.",
    };
  }

  const delRes = await client
    .from("studio_scenery_links")
    .delete()
    .eq("id", linkId);

  if (delRes.error) {
    return { ok: false, ...mapStudioDbError(delRes.error) };
  }

  await recordSceneryAuditBestEffort(client, {
    actorId: actorCheck.adminProfileId,
    action: "scenery.link_removed",
    entityType: "studio_scenery_links",
    entityId: existing.id,
    versionRef: expectedSceneryItemId,
    afterState: {
      removedLinkId: existing.id,
      linkType: existing.link_type,
    },
    reason: "Eliminación de asociación de entorno/utilería.",
  });

  return { ok: true, data: { id: existing.id } };
}

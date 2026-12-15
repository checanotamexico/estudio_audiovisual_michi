"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useMemo, useState } from "react";
import { ADMIN_APPROVALS_PATH, ADMIN_RUNDOWN_PATH } from "@/lib/auth/routes";
import {
  RUNDOWN_SECTION_KEYS,
  type RundownSectionKey,
} from "@/lib/rundown/coverage";
import {
  estimateBlockSpeechSec,
  estimateSegmentSpeechDurationSec,
  OFFICIAL_CHARACTER_MATRIX,
} from "@/lib/scripts/rules";
import type {
  EditionCatalogCharacter,
  EditionWorkspaceCatalogs,
  EditionWorkspaceDetail,
} from "@/lib/scripts/server";
import {
  CANONICAL_CHARACTER_SECTION_KEYS,
  COVERAGE_MODES,
  OFFICIAL_CHARACTER_CODES,
  SCRIPT_BLOCK_KINDS,
  SLOT_ROLES,
  STATEMENT_BASES,
  TONE_DIRECTIVES,
  type CanonicalCharacterSectionKey,
  type CoverageMode,
  type EditionScriptHandoffV1,
  type OfficialCharacterCode,
  type RundownSegmentRecord,
  type ScriptBlockKind,
  type ScriptBlockV1,
  type ScriptBodyV1,
  type ScriptValidationIssue,
  type SlotRole,
  type StatementBasis,
  type ToneDirective,
} from "@/lib/scripts/types";
import {
  COVERAGE_MODE_LABELS,
  diffScriptVersions,
  EDITION_TYPE_LABELS,
  formatGateLabel,
  formatSecondsAsMmSs,
  getGateBadgeClass,
  getMissingOfficialCharacters,
  reorderIdsByDirection,
  SCRIPT_BLOCK_KIND_LABELS,
  SLOT_ROLE_LABELS,
  TONE_DIRECTIVE_LABELS,
} from "@/lib/scripts/ui-helpers";

interface EditionDetailWorkspaceProps {
  workspace: EditionWorkspaceDetail;
  catalogs: EditionWorkspaceCatalogs;
}

type ActiveTab = "rundown" | "scripts" | "handoff";

function findCharacterByVersionId(
  characters: readonly EditionCatalogCharacter[],
  versionId: string,
): EditionCatalogCharacter | null {
  for (const ch of characters) {
    if (
      ch.activeVersionId === versionId ||
      ch.versions.some((v) => v.id === versionId)
    ) {
      return ch;
    }
  }
  return null;
}

function getDefaultVersionIdForCharacter(
  character: EditionCatalogCharacter | undefined,
): string {
  if (!character) return "";
  return character.activeVersionId ?? character.versions[0]?.id ?? "";
}

export function EditionDetailWorkspace({
  workspace,
  catalogs,
}: EditionDetailWorkspaceProps) {
  const router = useRouter();
  const { edition, segments, timeline, scriptVersions } = workspace;

  const [activeTab, setActiveTab] = useState<ActiveTab>("rundown");
  const [busyMessage, setBusyMessage] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [actionIssues, setActionIssues] = useState<ScriptValidationIssue[]>([]);
  const [actionSuccess, setActionSuccess] = useState<string | null>(null);
  const [actionWarnings, setActionWarnings] = useState<ScriptValidationIssue[]>(
    [],
  );

  // --- Estado formulario "Agregar segmento" ---
  const defaultChar = catalogs.characters[0];
  const [newPosition, setNewPosition] = useState(segments.length + 1);
  const [newSlotRole, setNewSlotRole] = useState<SlotRole>(
    segments.length === 0 ? "opening" : "section",
  );
  const [newCharCode, setNewCharCode] = useState<OfficialCharacterCode>(
    defaultChar?.code ?? "CAT-01",
  );
  const [newCharVersionId, setNewCharVersionId] = useState<string>(() =>
    getDefaultVersionIdForCharacter(defaultChar),
  );
  const [newSectionKey, setNewSectionKey] =
    useState<CanonicalCharacterSectionKey>(
      defaultChar?.canonicalSectionKey ?? "conduccion_central",
    );
  const [newCoverageMode, setNewCoverageMode] = useState<CoverageMode>(
    segments.length === 0 ? "institutional" : "news",
  );
  const [newCoverageSectionKey, setNewCoverageSectionKey] = useState<
    RundownSectionKey | ""
  >("");
  const [newNewsItemId, setNewNewsItemId] = useState<string>("");
  const [newCameoVersionId, setNewCameoVersionId] = useState<string>("");
  const [newDurationSec, setNewDurationSec] = useState<number>(() => {
    const remaining = edition.targetDurationSec - timeline.totalDurationSec;
    if (remaining >= 10 && remaining <= 120) return remaining;
    return segments.length === 0 ? 60 : 90;
  });
  const [newNotes, setNewNotes] = useState("");

  // --- Estado edición en línea de segmento ---
  const [editingSegmentId, setEditingSegmentId] = useState<string | null>(null);
  const [editSlotRole, setEditSlotRole] = useState<SlotRole>("section");
  const [editSectionKey, setEditSectionKey] =
    useState<CanonicalCharacterSectionKey>("conduccion_central");
  const [editCharVersionId, setEditCharVersionId] = useState<string>("");
  const [editCameoVersionId, setEditCameoVersionId] = useState<string>("");
  const [editCoverageMode, setEditCoverageMode] =
    useState<CoverageMode>("news");
  const [editCoverageSectionKey, setEditCoverageSectionKey] = useState<
    RundownSectionKey | ""
  >("");
  const [editNewsItemId, setEditNewsItemId] = useState<string>("");
  const [editDurationSec, setEditDurationSec] = useState<number>(90);
  const [editNotes, setEditNotes] = useState<string>("");
  const [editExpectedUpdatedAt, setEditExpectedUpdatedAt] =
    useState<string>("");

  // --- Estado editor de guion ScriptBodyV1 ---
  const [draftBody, setDraftBody] = useState<ScriptBodyV1 | null>(null);
  const [draftEditorMode, setDraftEditorMode] = useState<"structured" | "json">(
    "structured",
  );
  const [rawJsonDraft, setRawJsonDraft] = useState<string>("");
  const [rawJsonError, setRawJsonError] = useState<string | null>(null);
  const [expandedSourcesSegIds, setExpandedSourcesSegIds] = useState<
    Record<string, boolean>
  >({});

  // --- Estado comparador de versiones ---
  const [compareOlderId, setCompareOlderId] = useState<string>(
    scriptVersions[1]?.id ?? "",
  );
  const [compareNewerId, setCompareNewerId] = useState<string>(
    scriptVersions[0]?.id ?? "",
  );

  // --- Estado handoff MVCC ---
  const [handoffData, setHandoffData] =
    useState<EditionScriptHandoffV1 | null>(null);
  const [handoffError, setHandoffError] = useState<{
    code: string;
    message: string;
  } | null>(null);
  const [handoffCopied, setHandoffCopied] = useState(false);

  const isRundownLocked = edition.rundownGate === "approved";
  const encodedCode = encodeURIComponent(edition.code);

  const requiredCharacters: readonly OfficialCharacterCode[] = useMemo(() => {
    if (edition.editionType === "daily_regular") {
      return OFFICIAL_CHARACTER_CODES;
    }
    if (
      edition.approvedCharacterCodes &&
      edition.approvedCharacterCodes.length > 0
    ) {
      return edition.approvedCharacterCodes;
    }
    return ["CAT-01"];
  }, [edition.editionType, edition.approvedCharacterCodes]);

  const presentCharacterCodes = useMemo(() => {
    const codes: OfficialCharacterCode[] = [];
    for (const seg of segments) {
      const ch = findCharacterByVersionId(
        catalogs.characters,
        seg.characterVersionId,
      );
      if (ch) codes.push(ch.code);
    }
    return codes;
  }, [segments, catalogs.characters]);

  const missingCharacters = useMemo(
    () => getMissingOfficialCharacters(presentCharacterCodes, requiredCharacters),
    [presentCharacterCodes, requiredCharacters],
  );

  const firstSegChar = segments[0]
    ? findCharacterByVersionId(
        catalogs.characters,
        segments[0].characterVersionId,
      )
    : null;
  const lastSegChar =
    segments.length >= 2
      ? findCharacterByVersionId(
          catalogs.characters,
          segments[segments.length - 1].characterVersionId,
        )
      : null;

  const openerIsCat01 =
    segments.length > 0 &&
    segments[0].slotRole === "opening" &&
    firstSegChar?.code === "CAT-01";
  const closerIsCat01 =
    segments.length >= 2 &&
    segments[segments.length - 1].slotRole === "closing" &&
    lastSegChar?.code === "CAT-01";

  const selectedNewNews = useMemo(
    () =>
      catalogs.eligibleNews.find((n) => n.newsItemId === newNewsItemId) ?? null,
    [catalogs.eligibleNews, newNewsItemId],
  );

  const selectedCharacterForNew = useMemo(
    () => catalogs.characters.find((c) => c.code === newCharCode),
    [catalogs.characters, newCharCode],
  );

  const allCharacterVersionOptions = useMemo(
    () =>
      catalogs.characters.flatMap((ch) =>
        ch.versions.map((v) => ({
          versionId: v.id,
          label: `${ch.code} · ${ch.name} (v${v.versionNumber}${v.isActiveVersion ? " activa" : ""})`,
          characterCode: ch.code,
          canonicalSectionKey: ch.canonicalSectionKey,
        })),
      ),
    [catalogs.characters],
  );

  const versionDiff = useMemo(() => {
    if (!compareOlderId || !compareNewerId || compareOlderId === compareNewerId) {
      return null;
    }
    const older = scriptVersions.find((v) => v.id === compareOlderId);
    const newer = scriptVersions.find((v) => v.id === compareNewerId);
    if (!older || !newer) return null;
    return diffScriptVersions(older, newer);
  }, [compareOlderId, compareNewerId, scriptVersions]);

  const progressPct = Math.min(
    100,
    Math.round(
      (timeline.totalDurationSec / Math.max(1, edition.targetDurationSec)) * 100,
    ),
  );

  function clearFeedback() {
    setActionError(null);
    setActionIssues([]);
    setActionSuccess(null);
    setActionWarnings([]);
  }

  function handleSelectNewCharacter(charCode: OfficialCharacterCode) {
    setNewCharCode(charCode);
    const found = catalogs.characters.find((c) => c.code === charCode);
    if (found) {
      setNewCharVersionId(getDefaultVersionIdForCharacter(found));
      setNewSectionKey(found.canonicalSectionKey);
    }
  }

  async function handleCreateSegment(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    clearFeedback();
    if (!newCharVersionId) {
      setActionError(
        "El personaje seleccionado no tiene una versión registrada en /admin/personajes.",
      );
      return;
    }

    setBusyMessage("Agregando segmento vía RPC create_edition_rundown_segment…");
    try {
      const res = await fetch(`/api/admin/editions/${encodedCode}/segments`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          position: Number(newPosition),
          slotRole: newSlotRole,
          sectionKey: newSectionKey,
          characterVersionId: newCharVersionId,
          targetDurationSec: Number(newDurationSec),
          coverageMode: newCoverageMode,
          coverageSectionKey: newCoverageSectionKey || null,
          newsItemId: newNewsItemId || null,
          cameoCharacterVersionId: newCameoVersionId || null,
          editorialNotes: newNotes.trim() || null,
        }),
      });
      const json = (await res.json()) as {
        segment?: RundownSegmentRecord;
        error?: string;
        code?: string;
      };
      if (!res.ok) {
        setActionError(
          `[${json.code ?? res.status}] ${json.error ?? "No se pudo agregar el segmento."}`,
        );
        return;
      }
      setActionSuccess(
        `Segmento agregado en posición ${json.segment?.position ?? newPosition}.`,
      );
      setNewPosition(segments.length + 2);
      setNewNotes("");
      setNewNewsItemId("");
      setNewCameoVersionId("");
      if (newSlotRole === "opening") {
        setNewSlotRole("section");
        setNewCoverageMode("news");
      }
      router.refresh();
    } catch {
      setActionError("Error de red al crear el segmento.");
    } finally {
      setBusyMessage(null);
    }
  }

  function startEditingSegment(seg: RundownSegmentRecord) {
    clearFeedback();
    setEditingSegmentId(seg.id);
    setEditSlotRole(seg.slotRole);
    setEditSectionKey(seg.sectionKey as CanonicalCharacterSectionKey);
    setEditCharVersionId(seg.characterVersionId);
    setEditCameoVersionId(seg.cameoCharacterVersionId ?? "");
    setEditCoverageMode(seg.coverageMode);
    setEditCoverageSectionKey(seg.coverageSectionKey ?? "");
    setEditNewsItemId(seg.newsItemId ?? "");
    setEditDurationSec(seg.targetDurationSec);
    setEditNotes(seg.editorialNotes ?? "");
    setEditExpectedUpdatedAt(seg.updatedAt);
  }

  async function handleSaveSegmentEdit(segmentId: string) {
    clearFeedback();
    setBusyMessage("Actualizando segmento vía RPC update_edition_rundown_segment…");
    try {
      const res = await fetch(
        `/api/admin/editions/${encodedCode}/segments/${encodeURIComponent(segmentId)}`,
        {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            expectedUpdatedAt: editExpectedUpdatedAt,
            slotRole: editSlotRole,
            sectionKey: editSectionKey,
            characterVersionId: editCharVersionId,
            targetDurationSec: Number(editDurationSec),
            coverageMode: editCoverageMode,
            coverageSectionKey: editCoverageSectionKey || null,
            newsItemId: editNewsItemId || null,
            cameoCharacterVersionId: editCameoVersionId || null,
            editorialNotes: editNotes.trim() || null,
          }),
        },
      );
      const json = (await res.json()) as {
        error?: string;
        code?: string;
      };
      if (!res.ok) {
        setActionError(
          `[${json.code ?? res.status}] ${json.error ?? "No se pudo actualizar el segmento."}`,
        );
        return;
      }
      setEditingSegmentId(null);
      setActionSuccess("Segmento actualizado con control optimista verificado.");
      router.refresh();
    } catch {
      setActionError("Error de red al actualizar el segmento.");
    } finally {
      setBusyMessage(null);
    }
  }

  async function handleDeleteSegment(seg: RundownSegmentRecord) {
    if (
      typeof window !== "undefined" &&
      !window.confirm(
        `¿Eliminar el segmento #${seg.position} (${SLOT_ROLE_LABELS[seg.slotRole]}) de la escaleta?`,
      )
    ) {
      return;
    }
    clearFeedback();
    setBusyMessage("Eliminando segmento vía RPC delete_edition_rundown_segment…");
    try {
      const res = await fetch(
        `/api/admin/editions/${encodedCode}/segments/${encodeURIComponent(seg.id)}`,
        { method: "DELETE" },
      );
      const json = (await res.json()) as { error?: string; code?: string };
      if (!res.ok) {
        setActionError(
          `[${json.code ?? res.status}] ${json.error ?? "No se pudo eliminar el segmento."}`,
        );
        return;
      }
      if (editingSegmentId === seg.id) setEditingSegmentId(null);
      setActionSuccess(`Segmento #${seg.position} eliminado y posiciones compactadas.`);
      router.refresh();
    } catch {
      setActionError("Error de red al eliminar el segmento.");
    } finally {
      setBusyMessage(null);
    }
  }

  async function handleReorderSegment(index: number, direction: "up" | "down") {
    clearFeedback();
    const currentIds = segments.map((s) => s.id);
    const reorderedIds = reorderIdsByDirection(currentIds, index, direction);
    setBusyMessage(
      "Reordenando escaleta atómicamente vía RPC reorder_edition_rundown_segments…",
    );
    try {
      const res = await fetch(
        `/api/admin/editions/${encodedCode}/segments/reorder`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ orderedSegmentIds: reorderedIds }),
        },
      );
      const json = (await res.json()) as { error?: string; code?: string };
      if (!res.ok) {
        setActionError(
          `[${json.code ?? res.status}] ${json.error ?? "No se pudo reordenar la escaleta."}`,
        );
        return;
      }
      setActionSuccess("Escaleta reordenada atómicamente.");
      router.refresh();
    } catch {
      setActionError("Error de red al reordenar la escaleta.");
    } finally {
      setBusyMessage(null);
    }
  }

  async function handleGenerateDeterministicDraft() {
    clearFeedback();
    setBusyMessage(
      "Generando borrador determinista ScriptBodyV1 (cost_usd = 0) desde expedientes reales…",
    );
    try {
      const res = await fetch(
        `/api/admin/editions/${encodedCode}/scripts/draft`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({}),
        },
      );
      const json = (await res.json()) as {
        draft?: {
          scriptBody: ScriptBodyV1;
          providerCode: string;
          modelName: string;
          costUsd: number;
        };
        error?: string;
        code?: string;
      };
      if (!res.ok || !json.draft) {
        setActionError(
          `[${json.code ?? res.status}] ${json.error ?? "No se pudo generar el borrador."}`,
        );
        return;
      }
      setDraftBody(json.draft.scriptBody);
      setRawJsonDraft(JSON.stringify(json.draft.scriptBody, null, 2));
      setRawJsonError(null);
      setActiveTab("scripts");
      setActionSuccess(
        `Borrador determinista generado (${json.draft.modelName}, cost_usd = $${json.draft.costUsd}). Revisa los bloques y guarda una nueva versión inmutable.`,
      );
    } catch {
      setActionError("Error de red al generar el borrador determinista.");
    } finally {
      setBusyMessage(null);
    }
  }

  function handleLoadLatestScriptVersion() {
    clearFeedback();
    const latest = scriptVersions[0];
    if (!latest) return;
    const cloned: ScriptBodyV1 = {
      ...structuredClone(latest.scriptBody),
      generatedMode: "human_edited",
      changeReason: `Edición humana basada en v${latest.versionNumber}`,
      rundownFingerprintSha256: workspace.currentRundownFingerprintSha256,
    };
    setDraftBody(cloned);
    setRawJsonDraft(JSON.stringify(cloned, null, 2));
    setRawJsonError(null);
    setActionSuccess(
      `Versión v${latest.versionNumber} cargada en el editor como base para v${latest.versionNumber + 1}.`,
    );
  }

  function updateDraft(updater: (prev: ScriptBodyV1) => ScriptBodyV1) {
    setDraftBody((prev) => {
      if (!prev) return prev;
      const next = updater(prev);
      setRawJsonDraft(JSON.stringify(next, null, 2));
      return next;
    });
  }

  function updateBlock(
    segIndex: number,
    blockIndex: number,
    patch: Partial<ScriptBlockV1>,
  ) {
    updateDraft((prev) => {
      const nextSegments = prev.segments.map((seg, sIdx) => {
        if (sIdx !== segIndex) return seg;
        const nextBlocks = seg.blocks.map((blk, bIdx) => {
          if (bIdx !== blockIndex) return blk;
          const merged: ScriptBlockV1 = { ...blk, ...patch };
          if (patch.text !== undefined) {
            merged.estimatedSpeechSec = estimateBlockSpeechSec(patch.text);
          }
          if (patch.blockKind !== undefined) {
            if (patch.blockKind !== "statement") {
              merged.statementBasis = null;
            } else if (merged.statementBasis === null) {
              merged.statementBasis =
                merged.evidenceIds.length > 0
                  ? "evidence_ref"
                  : "source_excerpt";
            }
            if (patch.blockKind === "transition") {
              merged.attribution = null;
              merged.claimIds = [];
              merged.sourceIds = [];
              merged.evidenceIds = [];
            }
          }
          return merged;
        });
        const estimatedSpeechDurationSec =
          estimateSegmentSpeechDurationSec(nextBlocks);
        return {
          ...seg,
          blocks: nextBlocks,
          timing: {
            ...seg.timing,
            estimatedSpeechDurationSec,
            visualBufferSec:
              seg.timing.segmentAudiovisualDurationSec -
              estimatedSpeechDurationSec,
          },
        };
      });
      return {
        ...prev,
        generatedMode: "human_edited",
        segments: nextSegments,
      };
    });
  }

  function addBlockToSegment(segIndex: number) {
    updateDraft((prev) => {
      const nextSegments = prev.segments.map((seg, sIdx) => {
        if (sIdx !== segIndex) return seg;
        const nextOrder = seg.blocks.length + 1;
        const newBlock: ScriptBlockV1 = {
          blockId: `seg-${seg.position}-b${nextOrder}-${Date.now().toString(36)}`,
          order: nextOrder,
          speakerCharacterCode: seg.characterCode,
          blockKind:
            seg.slotRole === "opening" || seg.slotRole === "closing"
              ? "transition"
              : "context",
          text: "Texto editorial pendiente de redacción.",
          attribution: null,
          verificationCaveat: null,
          statementBasis: null,
          claimIds: [],
          sourceIds: [],
          evidenceIds: [],
          estimatedSpeechSec: estimateBlockSpeechSec(
            "Texto editorial pendiente de redacción.",
          ),
        };
        const nextBlocks = [...seg.blocks, newBlock];
        const estimatedSpeechDurationSec =
          estimateSegmentSpeechDurationSec(nextBlocks);
        return {
          ...seg,
          blocks: nextBlocks,
          timing: {
            ...seg.timing,
            estimatedSpeechDurationSec,
            visualBufferSec:
              seg.timing.segmentAudiovisualDurationSec -
              estimatedSpeechDurationSec,
          },
        };
      });
      return {
        ...prev,
        generatedMode: "human_edited",
        segments: nextSegments,
      };
    });
  }

  function removeBlockFromSegment(segIndex: number, blockIndex: number) {
    updateDraft((prev) => {
      const nextSegments = prev.segments.map((seg, sIdx) => {
        if (sIdx !== segIndex || seg.blocks.length <= 1) return seg;
        const nextBlocks = seg.blocks
          .filter((_, bIdx) => bIdx !== blockIndex)
          .map((blk, i) => ({ ...blk, order: i + 1 }));
        const estimatedSpeechDurationSec =
          estimateSegmentSpeechDurationSec(nextBlocks);
        return {
          ...seg,
          blocks: nextBlocks,
          timing: {
            ...seg.timing,
            estimatedSpeechDurationSec,
            visualBufferSec:
              seg.timing.segmentAudiovisualDurationSec -
              estimatedSpeechDurationSec,
          },
        };
      });
      return {
        ...prev,
        generatedMode: "human_edited",
        segments: nextSegments,
      };
    });
  }

  function handleApplyRawJson() {
    try {
      const parsed = JSON.parse(rawJsonDraft) as ScriptBodyV1;
      setDraftBody(parsed);
      setRawJsonError(null);
      setDraftEditorMode("structured");
    } catch {
      setRawJsonError("El JSON no es válido; corrige la sintaxis antes de aplicar.");
    }
  }

  async function handleSaveScriptVersion() {
    clearFeedback();
    let payloadBody: unknown = draftBody;
    if (draftEditorMode === "json") {
      try {
        payloadBody = JSON.parse(rawJsonDraft);
        setRawJsonError(null);
      } catch {
        setRawJsonError(
          "El JSON no es válido; corrige la sintaxis antes de guardar.",
        );
        return;
      }
    }
    if (!payloadBody) {
      setActionError("Genera o carga un borrador de guion antes de guardar.");
      return;
    }

    const expectedParentVersionId = scriptVersions[0]?.id ?? null;
    setBusyMessage(
      "Validando ScriptBodyV1 y persistiendo versión inmutable vía create_next_script_version…",
    );
    try {
      const res = await fetch(`/api/admin/editions/${encodedCode}/scripts`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          expectedParentVersionId,
          scriptBody: payloadBody,
        }),
      });
      const json = (await res.json()) as {
        scriptVersion?: { versionNumber: number; contentSha256: string };
        warnings?: ScriptValidationIssue[];
        error?: string;
        code?: string;
        issues?: ScriptValidationIssue[];
      };

      if (!res.ok) {
        setActionError(
          `[${json.code ?? res.status}] ${json.error ?? "No se pudo guardar la versión de guion."}`,
        );
        setActionIssues(json.issues ?? []);
        return;
      }

      setActionSuccess(
        `Versión inmutable v${json.scriptVersion?.versionNumber ?? ""} guardada (SHA-256: ${json.scriptVersion?.contentSha256.slice(0, 12) ?? ""}…). Envíala a aprobación desde US-008.`,
      );
      setActionWarnings(json.warnings ?? []);
      setDraftBody(null);
      router.refresh();
    } catch {
      setActionError("Error de red al guardar la versión de guion.");
    } finally {
      setBusyMessage(null);
    }
  }

  async function handleBuildHandoff() {
    clearFeedback();
    setHandoffError(null);
    setHandoffCopied(false);
    setBusyMessage(
      "Construyendo y validando EditionScriptHandoffV1 desde snapshot MVCC consistente…",
    );
    try {
      const res = await fetch(`/api/admin/editions/${encodedCode}/handoff`, {
        method: "GET",
      });
      const json = (await res.json()) as EditionScriptHandoffV1 & {
        error?: string;
        code?: string;
      };
      if (!res.ok) {
        setHandoffData(null);
        setHandoffError({
          code: json.code ?? String(res.status),
          message:
            json.error ?? "La edición aún no cumple las compuertas para handoff.",
        });
        return;
      }
      setHandoffData(json);
      setActionSuccess(
        `Contrato EditionScriptHandoffV1 válido (handoffSha256: ${json.handoffSha256.slice(0, 14)}…).`,
      );
    } catch {
      setHandoffError({
        code: "NETWORK_ERROR",
        message: "Error de red al consultar /handoff.",
      });
    } finally {
      setBusyMessage(null);
    }
  }

  async function handleCopyHandoffJson() {
    if (!handoffData || typeof navigator === "undefined") return;
    try {
      await navigator.clipboard.writeText(JSON.stringify(handoffData, null, 2));
      setHandoffCopied(true);
    } catch {
      setHandoffCopied(false);
    }
  }

  return (
    <div className="space-y-6">
      {/* Cabecera de edición */}
      <section className="rounded-2xl border border-white/10 bg-white/[0.03] p-6">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-mono text-xs font-semibold text-violet-300">
                {edition.code}
              </span>
              <span className="rounded-full border border-white/15 bg-white/5 px-2.5 py-0.5 text-[11px] text-slate-300">
                {EDITION_TYPE_LABELS[edition.editionType]}
              </span>
              <span
                className={`rounded-full border px-2.5 py-0.5 text-[11px] font-medium ${getGateBadgeClass(edition.rundownGate)}`}
              >
                Escaleta: {formatGateLabel(edition.rundownGate)}
              </span>
              {edition.editionType !== "daily_regular" && (
                <span
                  className={`rounded-full border px-2.5 py-0.5 text-[11px] font-medium ${getGateBadgeClass(edition.proposalGate)}`}
                >
                  Propuesta: {formatGateLabel(edition.proposalGate)}
                </span>
              )}
            </div>
            <h1 className="mt-2 text-2xl font-semibold text-white">
              {edition.title}
            </h1>
            <p className="mt-1 text-xs text-slate-400">
              Emisión: <span className="font-mono text-slate-200">{edition.broadcastDate}</span> ·
              Objetivo publicación:{" "}
              <span className="font-mono text-slate-200">{edition.targetPublishAt}</span> ·
              Huella escaleta:{" "}
              <span className="font-mono text-slate-300">
                {workspace.currentRundownFingerprintSha256.slice(0, 12)}…
              </span>
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Link
              href={ADMIN_RUNDOWN_PATH}
              className="rounded-xl border border-white/15 bg-white/5 px-3.5 py-2 text-xs font-medium text-slate-200 transition hover:bg-white/10"
            >
              Cobertura US-013
            </Link>
            <Link
              href={ADMIN_APPROVALS_PATH}
              className="rounded-xl border border-amber-300/40 bg-amber-300/10 px-4 py-2 text-xs font-semibold text-amber-200 transition hover:bg-amber-300/20"
            >
              Aprobar / Revocar en US-008 →
            </Link>
          </div>
        </div>

        {/* Barra de progreso 900 s y validaciones en vivo */}
        <div className="mt-5 rounded-xl border border-white/10 bg-black/25 p-4">
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
            <span className="font-medium text-slate-200">
              Duración acumulada de escaleta:{" "}
              <strong className="font-mono text-white">
                {timeline.totalDurationSec} s ({formatSecondsAsMmSs(timeline.totalDurationSec)})
              </strong>{" "}
              / {edition.targetDurationSec} s (
              {formatSecondsAsMmSs(edition.targetDurationSec)})
            </span>
            <span
              className={`font-mono font-semibold ${
                timeline.isExactTargetDuration
                  ? "text-emerald-300"
                  : timeline.deltaSec > 0
                    ? "text-rose-300"
                    : "text-amber-300"
              }`}
            >
              {timeline.isExactTargetDuration
                ? "Exacto (0 s)"
                : timeline.deltaSec > 0
                  ? `+${timeline.deltaSec} s excedido`
                  : `${timeline.deltaSec} s faltantes`}
            </span>
          </div>
          <div className="mt-2 h-2 w-full overflow-hidden rounded-full bg-white/10">
            <div
              className={`h-full transition-all ${
                timeline.isExactTargetDuration
                  ? "bg-emerald-400"
                  : timeline.deltaSec > 0
                    ? "bg-rose-400"
                    : "bg-violet-400"
              }`}
              style={{ width: `${progressPct}%` }}
            />
          </div>

          <div className="mt-3 flex flex-wrap gap-2 text-[11px]">
            <span
              className={`rounded-lg border px-2.5 py-1 ${
                openerIsCat01
                  ? "border-emerald-400/35 bg-emerald-400/10 text-emerald-200"
                  : "border-amber-300/35 bg-amber-300/10 text-amber-200"
              }`}
            >
              {openerIsCat01
                ? "✓ Apertura pos 1: CAT-01"
                : "✗ Falta apertura pos 1 (CAT-01)"}
            </span>
            <span
              className={`rounded-lg border px-2.5 py-1 ${
                closerIsCat01
                  ? "border-emerald-400/35 bg-emerald-400/10 text-emerald-200"
                  : "border-amber-300/35 bg-amber-300/10 text-amber-200"
              }`}
            >
              {closerIsCat01
                ? `✓ Cierre pos ${segments.length}: CAT-01`
                : "✗ Falta cierre final (CAT-01)"}
            </span>
            <span
              className={`rounded-lg border px-2.5 py-1 ${
                missingCharacters.length === 0
                  ? "border-emerald-400/35 bg-emerald-400/10 text-emerald-200"
                  : "border-amber-300/35 bg-amber-300/10 text-amber-200"
              }`}
            >
              {missingCharacters.length === 0
                ? `✓ Elenco completo (${requiredCharacters.length}/${requiredCharacters.length})`
                : `✗ Faltan personajes: ${missingCharacters.join(", ")}`}
            </span>
            <span
              className={`rounded-lg border px-2.5 py-1 ${
                !timeline.hasGaps && !timeline.hasOverlaps
                  ? "border-emerald-400/35 bg-emerald-400/10 text-emerald-200"
                  : "border-rose-400/35 bg-rose-500/10 text-rose-200"
              }`}
            >
              {!timeline.hasGaps && !timeline.hasOverlaps
                ? "✓ Posiciones contiguas 1..N"
                : "✗ Huecos o solapes detectados"}
            </span>
          </div>
        </div>

        {workspace.latestScriptRequiresNewVersion && (
          <div
            role="alert"
            className="mt-4 rounded-xl border border-amber-300/40 bg-amber-300/10 p-3.5 text-xs text-amber-100"
          >
            <strong>Guion desfasado respecto a la escaleta (REORD-20-06):</strong>{" "}
            La escaleta cambió después de guardar la versión{" "}
            <code className="font-mono">v{scriptVersions[0]?.versionNumber}</code>.
            Genera o guarda una nueva versión inmutable de guion antes de aprobar
            y construir el handoff.
          </div>
        )}
      </section>

      {/* Avisos de operación */}
      {busyMessage && (
        <div className="rounded-xl border border-violet-400/35 bg-violet-500/10 px-4 py-3 text-xs text-violet-100">
          {busyMessage}
        </div>
      )}
      {actionError && (
        <div
          role="alert"
          className="space-y-2 rounded-xl border border-rose-400/35 bg-rose-500/10 px-4 py-3 text-xs text-rose-100"
        >
          <p className="font-semibold">{actionError}</p>
          {actionIssues.length > 0 && (
            <ul className="list-disc space-y-1 pl-5 text-[11px] text-rose-200">
              {actionIssues.map((iss, idx) => (
                <li key={`${iss.code}-${idx}`}>
                  <code className="font-mono">{iss.code}</code>
                  {iss.blockId
                    ? ` [${iss.blockId}]`
                    : iss.segmentId
                      ? ` [seg:${iss.segmentId.slice(0, 8)}]`
                      : ""}
                  : {iss.message}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
      {actionSuccess && (
        <div className="space-y-1 rounded-xl border border-emerald-400/35 bg-emerald-500/10 px-4 py-3 text-xs text-emerald-100">
          <p>{actionSuccess}</p>
          {actionWarnings.length > 0 && (
            <ul className="list-disc space-y-1 pl-5 text-[11px] text-amber-200">
              {actionWarnings.map((w, idx) => (
                <li key={`${w.code}-${idx}`}>
                  [Advertencia {w.code}] {w.message}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}

      {/* Pestañas principales */}
      <nav
        aria-label="Secciones del taller de edición"
        className="flex flex-wrap gap-2 border-b border-white/10 pb-3"
      >
        {(
          [
            {
              id: "rundown",
              label: `1. Escaleta (${segments.length} segmentos)`,
            },
            {
              id: "scripts",
              label: `2. Guiones y versiones (${scriptVersions.length})`,
            },
            {
              id: "handoff",
              label: "3. Handoff MVCC (US-021)",
            },
          ] as const
        ).map((tab) => (
          <button
            key={tab.id}
            type="button"
            onClick={() => setActiveTab(tab.id)}
            className={`rounded-xl border px-4 py-2 text-xs font-semibold transition ${
              activeTab === tab.id
                ? "border-violet-400/50 bg-violet-500/20 text-white"
                : "border-white/10 bg-white/[0.03] text-slate-300 hover:bg-white/[0.07]"
            }`}
          >
            {tab.label}
          </button>
        ))}
      </nav>

      {/* ================= TAB 1: ESCALETA ================= */}
      {activeTab === "rundown" && (
        <div className="space-y-6">
          {isRundownLocked && (
            <div className="rounded-xl border border-emerald-400/35 bg-emerald-500/10 p-4 text-xs text-emerald-100">
              Esta escaleta cuenta con aprobación editorial vigente (
              <code className="font-mono">rundown_gate = approved</code>). La BD
              bloquea modificaciones en <code className="font-mono">rundown_segments</code>{" "}
              y columnas gobernables de <code className="font-mono">editions</code>{" "}
              (SQLSTATE <code className="font-mono">42501</code>) hasta revocar la
              aprobación en{" "}
              <Link
                href={ADMIN_APPROVALS_PATH}
                className="font-semibold underline"
              >
                /admin/aprobaciones
              </Link>
              .
            </div>
          )}

          <section className="rounded-2xl border border-white/10 bg-white/[0.03] p-6">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-lg font-semibold text-white">
                Segmentos del rundown
              </h2>
              <button
                type="button"
                disabled={segments.length === 0 || busyMessage !== null}
                onClick={handleGenerateDeterministicDraft}
                className="rounded-xl border border-emerald-400/40 bg-emerald-500/15 px-3.5 py-1.5 text-xs font-semibold text-emerald-100 transition hover:bg-emerald-500/25 disabled:opacity-40"
              >
                Generar borrador de guion (cost_usd = 0) →
              </button>
            </div>

            {segments.length === 0 ? (
              <p className="mt-4 text-sm text-slate-400">
                Aún no hay segmentos en esta edición. Comienza agregando la{" "}
                <strong>Apertura (pos 1, CAT-01 Gatalina Ríos)</strong> con el
                formulario inferior.
              </p>
            ) : (
              <div className="mt-4 space-y-3">
                {segments.map((seg, idx) => {
                  const tItem = timeline.items.find(
                    (it) => it.rundownSegmentId === seg.id,
                  );
                  const char = findCharacterByVersionId(
                    catalogs.characters,
                    seg.characterVersionId,
                  );
                  const news = seg.newsItemId
                    ? catalogs.eligibleNews.find(
                        (n) => n.newsItemId === seg.newsItemId,
                      )
                    : null;
                  const isEditing = editingSegmentId === seg.id;

                  return (
                    <article
                      key={seg.id}
                      className="rounded-xl border border-white/10 bg-black/25 p-4"
                    >
                      <div className="flex flex-wrap items-start justify-between gap-3">
                        <div className="space-y-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="rounded-md bg-violet-500/20 px-2 py-0.5 font-mono text-xs font-semibold text-violet-200">
                              #{seg.position}
                            </span>
                            <span className="font-mono text-xs text-slate-300">
                              {tItem
                                ? `${formatSecondsAsMmSs(tItem.startSec)} → ${formatSecondsAsMmSs(tItem.endSec)} (${seg.targetDurationSec} s)`
                                : `${seg.targetDurationSec} s`}
                            </span>
                            <span className="rounded-full border border-white/15 bg-white/5 px-2 py-0.5 text-[11px] text-slate-200">
                              {SLOT_ROLE_LABELS[seg.slotRole]}
                            </span>
                            <span className="rounded-full border border-sky-400/30 bg-sky-400/10 px-2 py-0.5 text-[11px] text-sky-200">
                              {COVERAGE_MODE_LABELS[seg.coverageMode]}
                            </span>
                            {seg.coverageSectionKey && (
                              <span className="rounded-full border border-white/15 bg-white/5 px-2 py-0.5 font-mono text-[10px] text-slate-300">
                                {seg.coverageSectionKey}
                              </span>
                            )}
                            {news?.isTragic && (
                              <span className="rounded-full border border-rose-400/40 bg-rose-500/20 px-2 py-0.5 text-[10px] font-semibold text-rose-200">
                                TRÁGICA · sin humor
                              </span>
                            )}
                          </div>

                          <p className="text-sm font-medium text-white">
                            {char
                              ? `${char.code} · ${char.name}`
                              : `Versión ${seg.characterVersionId.slice(0, 8)}…`}{" "}
                            <span className="text-xs font-normal text-slate-400">
                              ({seg.sectionKey})
                            </span>
                          </p>

                          {news ? (
                            <p className="text-xs text-slate-300">
                              Noticia: <strong className="text-slate-100">{news.title}</strong>
                              {news.dossierCode ? (
                                <span className="ml-2 font-mono text-[11px] text-emerald-300">
                                  [{news.dossierCode}]
                                </span>
                              ) : null}
                            </p>
                          ) : seg.newsItemId ? (
                            <p className="font-mono text-[11px] text-slate-400">
                              news_item_id: {seg.newsItemId}
                            </p>
                          ) : null}

                          {seg.editorialNotes && (
                            <p className="text-xs text-slate-400">
                              Notas: {seg.editorialNotes}
                            </p>
                          )}
                        </div>

                        <div className="flex flex-wrap items-center gap-1.5">
                          <button
                            type="button"
                            disabled={
                              isRundownLocked || idx === 0 || busyMessage !== null
                            }
                            onClick={() => handleReorderSegment(idx, "up")}
                            aria-label={`Subir segmento ${seg.position}`}
                            className="rounded-lg border border-white/15 bg-white/5 px-2.5 py-1 text-xs text-slate-200 transition hover:bg-white/10 disabled:opacity-35"
                          >
                            ↑
                          </button>
                          <button
                            type="button"
                            disabled={
                              isRundownLocked ||
                              idx === segments.length - 1 ||
                              busyMessage !== null
                            }
                            onClick={() => handleReorderSegment(idx, "down")}
                            aria-label={`Bajar segmento ${seg.position}`}
                            className="rounded-lg border border-white/15 bg-white/5 px-2.5 py-1 text-xs text-slate-200 transition hover:bg-white/10 disabled:opacity-35"
                          >
                            ↓
                          </button>
                          <button
                            type="button"
                            disabled={isRundownLocked || busyMessage !== null}
                            onClick={() =>
                              isEditing
                                ? setEditingSegmentId(null)
                                : startEditingSegment(seg)
                            }
                            className="rounded-lg border border-violet-400/35 bg-violet-500/15 px-2.5 py-1 text-xs font-medium text-violet-100 transition hover:bg-violet-500/25 disabled:opacity-35"
                          >
                            {isEditing ? "Cancelar" : "Editar"}
                          </button>
                          <button
                            type="button"
                            disabled={isRundownLocked || busyMessage !== null}
                            onClick={() => handleDeleteSegment(seg)}
                            className="rounded-lg border border-rose-400/35 bg-rose-500/10 px-2.5 py-1 text-xs font-medium text-rose-200 transition hover:bg-rose-500/20 disabled:opacity-35"
                          >
                            Eliminar
                          </button>
                        </div>
                      </div>

                      {isEditing && (
                        <div className="mt-4 space-y-3 border-t border-white/10 pt-4">
                          <div className="grid gap-3 md:grid-cols-3">
                            <div>
                              <label className="block text-[11px] text-slate-400">
                                Rol de segmento
                              </label>
                              <select
                                value={editSlotRole}
                                onChange={(e) =>
                                  setEditSlotRole(e.target.value as SlotRole)
                                }
                                className="mt-1 w-full rounded-lg border border-white/15 bg-slate-950 px-2.5 py-1.5 text-xs text-white"
                              >
                                {SLOT_ROLES.map((r) => (
                                  <option key={r} value={r}>
                                    {SLOT_ROLE_LABELS[r]}
                                  </option>
                                ))}
                              </select>
                            </div>
                            <div>
                              <label className="block text-[11px] text-slate-400">
                                Versión de personaje
                              </label>
                              <select
                                value={editCharVersionId}
                                onChange={(e) =>
                                  setEditCharVersionId(e.target.value)
                                }
                                className="mt-1 w-full rounded-lg border border-white/15 bg-slate-950 px-2.5 py-1.5 text-xs text-white"
                              >
                                {allCharacterVersionOptions.map((opt) => (
                                  <option key={opt.versionId} value={opt.versionId}>
                                    {opt.label}
                                  </option>
                                ))}
                              </select>
                            </div>
                            <div>
                              <label className="block text-[11px] text-slate-400">
                                Duración (segundos)
                              </label>
                              <input
                                type="number"
                                min={10}
                                max={900}
                                value={editDurationSec}
                                onChange={(e) =>
                                  setEditDurationSec(Number(e.target.value))
                                }
                                className="mt-1 w-full rounded-lg border border-white/15 bg-black/40 px-2.5 py-1.5 font-mono text-xs text-white"
                              />
                            </div>
                          </div>

                          <div className="grid gap-3 md:grid-cols-3">
                            <div>
                              <label className="block text-[11px] text-slate-400">
                                Sección canónica
                              </label>
                              <select
                                value={editSectionKey}
                                onChange={(e) =>
                                  setEditSectionKey(
                                    e.target.value as CanonicalCharacterSectionKey,
                                  )
                                }
                                className="mt-1 w-full rounded-lg border border-white/15 bg-slate-950 px-2.5 py-1.5 text-xs text-white"
                              >
                                {CANONICAL_CHARACTER_SECTION_KEYS.map((k) => (
                                  <option key={k} value={k}>
                                    {k}
                                  </option>
                                ))}
                              </select>
                            </div>
                            <div>
                              <label className="block text-[11px] text-slate-400">
                                Modo de cobertura
                              </label>
                              <select
                                value={editCoverageMode}
                                onChange={(e) =>
                                  setEditCoverageMode(
                                    e.target.value as CoverageMode,
                                  )
                                }
                                className="mt-1 w-full rounded-lg border border-white/15 bg-slate-950 px-2.5 py-1.5 text-xs text-white"
                              >
                                {COVERAGE_MODES.map((m) => (
                                  <option key={m} value={m}>
                                    {COVERAGE_MODE_LABELS[m]}
                                  </option>
                                ))}
                              </select>
                            </div>
                            <div>
                              <label className="block text-[11px] text-slate-400">
                                Sección cobertura US-013 (opcional)
                              </label>
                              <select
                                value={editCoverageSectionKey}
                                onChange={(e) =>
                                  setEditCoverageSectionKey(
                                    e.target.value as RundownSectionKey | "",
                                  )
                                }
                                className="mt-1 w-full rounded-lg border border-white/15 bg-slate-950 px-2.5 py-1.5 text-xs text-white"
                              >
                                <option value="">— Ninguna —</option>
                                {RUNDOWN_SECTION_KEYS.map((k) => (
                                  <option key={k} value={k}>
                                    {k}
                                  </option>
                                ))}
                              </select>
                            </div>
                          </div>

                          <div className="grid gap-3 md:grid-cols-2">
                            <div>
                              <label className="block text-[11px] text-slate-400">
                                Noticia elegible (aprobada)
                              </label>
                              <select
                                value={editNewsItemId}
                                onChange={(e) => setEditNewsItemId(e.target.value)}
                                className="mt-1 w-full rounded-lg border border-white/15 bg-slate-950 px-2.5 py-1.5 text-xs text-white"
                              >
                                <option value="">— Sin noticia vinculada —</option>
                                {catalogs.eligibleNews.map((n) => (
                                  <option key={n.newsItemId} value={n.newsItemId}>
                                    {n.isTragic ? "[TRÁGICA] " : ""}
                                    {n.dossierCode ? `[${n.dossierCode}] ` : ""}
                                    {n.title}
                                  </option>
                                ))}
                              </select>
                            </div>
                            <div>
                              <label className="block text-[11px] text-slate-400">
                                Cameo opcional (prohibido en trágicas)
                              </label>
                              <select
                                value={editCameoVersionId}
                                onChange={(e) =>
                                  setEditCameoVersionId(e.target.value)
                                }
                                className="mt-1 w-full rounded-lg border border-white/15 bg-slate-950 px-2.5 py-1.5 text-xs text-white"
                              >
                                <option value="">— Sin cameo —</option>
                                {allCharacterVersionOptions.map((opt) => (
                                  <option key={opt.versionId} value={opt.versionId}>
                                    {opt.label}
                                  </option>
                                ))}
                              </select>
                            </div>
                          </div>

                          <div>
                            <label className="block text-[11px] text-slate-400">
                              Notas editoriales
                            </label>
                            <input
                              type="text"
                              value={editNotes}
                              onChange={(e) => setEditNotes(e.target.value)}
                              className="mt-1 w-full rounded-lg border border-white/15 bg-black/40 px-2.5 py-1.5 text-xs text-white"
                            />
                          </div>

                          <div className="flex justify-end gap-2">
                            <button
                              type="button"
                              onClick={() => setEditingSegmentId(null)}
                              className="rounded-lg border border-white/15 bg-white/5 px-3 py-1.5 text-xs text-slate-300"
                            >
                              Cancelar
                            </button>
                            <button
                              type="button"
                              disabled={busyMessage !== null}
                              onClick={() => handleSaveSegmentEdit(seg.id)}
                              className="rounded-lg border border-emerald-400/40 bg-emerald-500/20 px-3.5 py-1.5 text-xs font-semibold text-emerald-100"
                            >
                              Guardar cambios
                            </button>
                          </div>
                        </div>
                      )}
                    </article>
                  );
                })}
              </div>
            )}
          </section>

          {/* Formulario agregar segmento */}
          <section className="rounded-2xl border border-white/10 bg-white/[0.03] p-6">
            <h3 className="text-base font-semibold text-white">
              Agregar segmento a la escaleta
            </h3>
            <p className="mt-1 text-xs text-slate-400">
              Toda escritura sobre <code className="text-slate-200">rundown_segments</code>{" "}
              se ejecuta mediante las 4 RPCs autorizadas de la migración 0020
              (sin DML directo).
            </p>

            <form onSubmit={handleCreateSegment} className="mt-4 space-y-4">
              <div className="grid gap-4 md:grid-cols-4">
                <div>
                  <label
                    htmlFor="seg-pos"
                    className="block text-xs font-medium text-slate-300"
                  >
                    Posición
                  </label>
                  <input
                    id="seg-pos"
                    type="number"
                    min={1}
                    required
                    disabled={isRundownLocked}
                    value={newPosition}
                    onChange={(e) => setNewPosition(Number(e.target.value))}
                    className="mt-1 w-full rounded-xl border border-white/15 bg-black/30 px-3 py-2 font-mono text-sm text-white disabled:opacity-50"
                  />
                </div>
                <div>
                  <label
                    htmlFor="seg-role"
                    className="block text-xs font-medium text-slate-300"
                  >
                    Rol
                  </label>
                  <select
                    id="seg-role"
                    disabled={isRundownLocked}
                    value={newSlotRole}
                    onChange={(e) => setNewSlotRole(e.target.value as SlotRole)}
                    className="mt-1 w-full rounded-xl border border-white/15 bg-slate-950 px-3 py-2 text-sm text-white disabled:opacity-50"
                  >
                    {SLOT_ROLES.map((r) => (
                      <option key={r} value={r}>
                        {SLOT_ROLE_LABELS[r]}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label
                    htmlFor="seg-character"
                    className="block text-xs font-medium text-slate-300"
                  >
                    Personaje titular
                  </label>
                  <select
                    id="seg-character"
                    disabled={isRundownLocked}
                    value={newCharCode}
                    onChange={(e) =>
                      handleSelectNewCharacter(
                        e.target.value as OfficialCharacterCode,
                      )
                    }
                    className="mt-1 w-full rounded-xl border border-white/15 bg-slate-950 px-3 py-2 text-sm text-white disabled:opacity-50"
                  >
                    {catalogs.characters.map((ch) => (
                      <option key={ch.code} value={ch.code}>
                        {ch.code} · {ch.name}
                        {ch.initialGovernanceComplete ? "" : " (DOC-06 pendiente)"}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label
                    htmlFor="seg-duration"
                    className="block text-xs font-medium text-slate-300"
                  >
                    Duración objetivo (s)
                  </label>
                  <input
                    id="seg-duration"
                    type="number"
                    min={10}
                    max={900}
                    required
                    disabled={isRundownLocked}
                    value={newDurationSec}
                    onChange={(e) => setNewDurationSec(Number(e.target.value))}
                    className="mt-1 w-full rounded-xl border border-white/15 bg-black/30 px-3 py-2 font-mono text-sm text-white disabled:opacity-50"
                  />
                </div>
              </div>

              <div className="grid gap-4 md:grid-cols-4">
                <div>
                  <label
                    htmlFor="seg-char-version"
                    className="block text-xs font-medium text-slate-300"
                  >
                    Versión de personaje
                  </label>
                  <select
                    id="seg-char-version"
                    disabled={isRundownLocked}
                    value={newCharVersionId}
                    onChange={(e) => setNewCharVersionId(e.target.value)}
                    className="mt-1 w-full rounded-xl border border-white/15 bg-slate-950 px-3 py-2 text-xs text-white disabled:opacity-50"
                  >
                    {(selectedCharacterForNew?.versions ?? []).length === 0 ? (
                      <option value="">Sin versiones registradas</option>
                    ) : (
                      selectedCharacterForNew!.versions.map((v) => (
                        <option key={v.id} value={v.id}>
                          v{v.versionNumber} ({formatGateLabel(v.approvalGate)}
                          {v.isActiveVersion ? " · activa" : ""})
                        </option>
                      ))
                    )}
                  </select>
                </div>
                <div>
                  <label
                    htmlFor="seg-section-key"
                    className="block text-xs font-medium text-slate-300"
                  >
                    Sección canónica
                  </label>
                  <select
                    id="seg-section-key"
                    disabled={isRundownLocked}
                    value={newSectionKey}
                    onChange={(e) =>
                      setNewSectionKey(
                        e.target.value as CanonicalCharacterSectionKey,
                      )
                    }
                    className="mt-1 w-full rounded-xl border border-white/15 bg-slate-950 px-3 py-2 text-xs text-white disabled:opacity-50"
                  >
                    {CANONICAL_CHARACTER_SECTION_KEYS.map((k) => (
                      <option key={k} value={k}>
                        {k}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label
                    htmlFor="seg-coverage-mode"
                    className="block text-xs font-medium text-slate-300"
                  >
                    Modo de cobertura
                  </label>
                  <select
                    id="seg-coverage-mode"
                    disabled={isRundownLocked}
                    value={newCoverageMode}
                    onChange={(e) =>
                      setNewCoverageMode(e.target.value as CoverageMode)
                    }
                    className="mt-1 w-full rounded-xl border border-white/15 bg-slate-950 px-3 py-2 text-xs text-white disabled:opacity-50"
                  >
                    {COVERAGE_MODES.map((m) => (
                      <option key={m} value={m}>
                        {COVERAGE_MODE_LABELS[m]}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label
                    htmlFor="seg-coverage-section"
                    className="block text-xs font-medium text-slate-300"
                  >
                    Sección territorial US-013
                  </label>
                  <select
                    id="seg-coverage-section"
                    disabled={isRundownLocked}
                    value={newCoverageSectionKey}
                    onChange={(e) =>
                      setNewCoverageSectionKey(
                        e.target.value as RundownSectionKey | "",
                      )
                    }
                    className="mt-1 w-full rounded-xl border border-white/15 bg-slate-950 px-3 py-2 text-xs text-white disabled:opacity-50"
                  >
                    <option value="">— Ninguna —</option>
                    {RUNDOWN_SECTION_KEYS.map((k) => (
                      <option key={k} value={k}>
                        {k}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="grid gap-4 md:grid-cols-2">
                <div>
                  <label
                    htmlFor="seg-news"
                    className="block text-xs font-medium text-slate-300"
                  >
                    Noticia aprobada (desde expedientes US-007/US-012)
                  </label>
                  <select
                    id="seg-news"
                    disabled={isRundownLocked}
                    value={newNewsItemId}
                    onChange={(e) => setNewNewsItemId(e.target.value)}
                    className="mt-1 w-full rounded-xl border border-white/15 bg-slate-950 px-3 py-2 text-xs text-white disabled:opacity-50"
                  >
                    <option value="">— Sin noticia (apertura/cierre/servicio) —</option>
                    {catalogs.eligibleNews.map((n) => (
                      <option key={n.newsItemId} value={n.newsItemId}>
                        {n.isTragic ? "[TRÁGICA] " : ""}
                        {n.dossierCode ? `[${n.dossierCode}] ` : ""}
                        {n.title}
                        {n.verificationStatus ? ` (${n.verificationStatus})` : ""}
                      </option>
                    ))}
                  </select>
                  {selectedNewNews?.isTragic && newCharCode !== "CAT-01" && (
                    <p className="mt-1.5 text-[11px] text-rose-300">
                      Advertencia: las noticias trágicas solo pueden ser
                      presentadas por <strong>CAT-01 (Gatalina Ríos)</strong> sin
                      cameos ni humor.
                    </p>
                  )}
                </div>

                <div>
                  <label
                    htmlFor="seg-cameo"
                    className="block text-xs font-medium text-slate-300"
                  >
                    Cameo opcional
                  </label>
                  <select
                    id="seg-cameo"
                    disabled={isRundownLocked}
                    value={newCameoVersionId}
                    onChange={(e) => setNewCameoVersionId(e.target.value)}
                    className="mt-1 w-full rounded-xl border border-white/15 bg-slate-950 px-3 py-2 text-xs text-white disabled:opacity-50"
                  >
                    <option value="">— Sin cameo —</option>
                    {allCharacterVersionOptions.map((opt) => (
                      <option key={opt.versionId} value={opt.versionId}>
                        {opt.label}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div>
                <label
                  htmlFor="seg-notes"
                  className="block text-xs font-medium text-slate-300"
                >
                  Notas editoriales del segmento
                </label>
                <input
                  id="seg-notes"
                  type="text"
                  maxLength={1000}
                  disabled={isRundownLocked}
                  value={newNotes}
                  onChange={(e) => setNewNotes(e.target.value)}
                  placeholder="Indicaciones de enfoque, transición o contexto…"
                  className="mt-1 w-full rounded-xl border border-white/15 bg-black/30 px-3 py-2 text-sm text-white placeholder:text-slate-500 disabled:opacity-50"
                />
              </div>

              <div className="flex justify-end">
                <button
                  type="submit"
                  disabled={isRundownLocked || busyMessage !== null}
                  className="rounded-xl border border-violet-400/40 bg-violet-500/20 px-5 py-2 text-xs font-semibold text-violet-100 transition hover:bg-violet-500/30 disabled:opacity-40"
                >
                  + Agregar segmento
                </button>
              </div>
            </form>
          </section>
        </div>
      )}

      {/* ================= TAB 2: GUIONES Y VERSIONES ================= */}
      {activeTab === "scripts" && (
        <div className="space-y-6">
          <section className="rounded-2xl border border-white/10 bg-white/[0.03] p-6">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="text-lg font-semibold text-white">
                  Taller de guion estructurado (`ScriptBodyV1`)
                </h2>
                <p className="mt-1 text-xs text-slate-400">
                  Separa hechos verificados, declaraciones atribuidas con
                  extracto exacto de BD, contexto y opiniones. Cada guardado crea
                  una <strong>nueva versión inmutable</strong> con SHA-256 y pasa
                  la anterior a <code className="text-slate-200">superseded</code>.
                </p>
              </div>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  disabled={segments.length === 0 || busyMessage !== null}
                  onClick={handleGenerateDeterministicDraft}
                  className="rounded-xl border border-emerald-400/40 bg-emerald-500/20 px-3.5 py-2 text-xs font-semibold text-emerald-100 transition hover:bg-emerald-500/30 disabled:opacity-40"
                >
                  Generar borrador determinista ($0)
                </button>
                {scriptVersions.length > 0 && (
                  <button
                    type="button"
                    disabled={busyMessage !== null}
                    onClick={handleLoadLatestScriptVersion}
                    className="rounded-xl border border-violet-400/40 bg-violet-500/15 px-3.5 py-2 text-xs font-semibold text-violet-100 transition hover:bg-violet-500/25 disabled:opacity-40"
                  >
                    Cargar v{scriptVersions[0].versionNumber} para editar
                  </button>
                )}
              </div>
            </div>

            {!draftBody ? (
              <p className="mt-5 rounded-xl border border-white/10 bg-black/20 p-4 text-xs text-slate-300">
                No hay ningún borrador abierto en el editor. Pulsa{" "}
                <strong>“Generar borrador determinista ($0)”</strong> para
                hidratar automáticamente los segmentos, fuentes (con{" "}
                <code>excerpt</code> exacto), afirmaciones y evidencias desde la
                escaleta vigente, o carga la última versión existente.
              </p>
            ) : (
              <div className="mt-5 space-y-5">
                <div className="flex flex-wrap items-end justify-between gap-3 rounded-xl border border-white/10 bg-black/25 p-4">
                  <div className="min-w-[260px] flex-1">
                    <label
                      htmlFor="script-change-reason"
                      className="block text-xs font-medium text-slate-300"
                    >
                      Motivo del cambio (`changeReason`)
                    </label>
                    <input
                      id="script-change-reason"
                      type="text"
                      value={draftBody.changeReason}
                      onChange={(e) =>
                        updateDraft((prev) => ({
                          ...prev,
                          changeReason: e.target.value,
                        }))
                      }
                      className="mt-1 w-full rounded-lg border border-white/15 bg-black/40 px-3 py-1.5 text-xs text-white"
                    />
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => setDraftEditorMode("structured")}
                      className={`rounded-lg border px-3 py-1.5 text-xs font-medium ${
                        draftEditorMode === "structured"
                          ? "border-violet-400/50 bg-violet-500/20 text-white"
                          : "border-white/15 bg-white/5 text-slate-300"
                      }`}
                    >
                      Editor estructurado
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setRawJsonDraft(JSON.stringify(draftBody, null, 2));
                        setDraftEditorMode("json");
                      }}
                      className={`rounded-lg border px-3 py-1.5 text-xs font-medium ${
                        draftEditorMode === "json"
                          ? "border-violet-400/50 bg-violet-500/20 text-white"
                          : "border-white/15 bg-white/5 text-slate-300"
                      }`}
                    >
                      JSON avanzado
                    </button>
                  </div>
                </div>

                {draftEditorMode === "json" ? (
                  <div className="space-y-3">
                    <textarea
                      aria-label="Editor JSON de ScriptBodyV1"
                      rows={22}
                      value={rawJsonDraft}
                      onChange={(e) => setRawJsonDraft(e.target.value)}
                      className="w-full rounded-xl border border-white/15 bg-black/50 p-3 font-mono text-xs text-slate-100 focus:border-violet-400 focus:outline-none"
                    />
                    {rawJsonError && (
                      <p role="alert" className="text-xs text-rose-300">
                        {rawJsonError}
                      </p>
                    )}
                    <button
                      type="button"
                      onClick={handleApplyRawJson}
                      className="rounded-lg border border-white/15 bg-white/10 px-3 py-1.5 text-xs text-white"
                    >
                      Aplicar JSON al editor estructurado
                    </button>
                  </div>
                ) : (
                  <div className="space-y-4">
                    {draftBody.segments.map((seg, sIdx) => {
                      const sourcesOpen = Boolean(
                        expandedSourcesSegIds[seg.rundownSegmentId],
                      );
                      return (
                        <div
                          key={seg.rundownSegmentId}
                          className="rounded-xl border border-white/10 bg-black/25 p-4 space-y-4"
                        >
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="rounded-md bg-violet-500/20 px-2 py-0.5 font-mono text-xs font-semibold text-violet-200">
                                #{seg.position}
                              </span>
                              <span className="text-xs font-semibold text-white">
                                {seg.characterCode} ·{" "}
                                {OFFICIAL_CHARACTER_MATRIX[seg.characterCode].name}
                              </span>
                              <span className="font-mono text-[11px] text-slate-400">
                                {formatSecondsAsMmSs(seg.timing.startSec)}→
                                {formatSecondsAsMmSs(seg.timing.endSec)} · locución
                                est. {seg.timing.estimatedSpeechDurationSec}s /{" "}
                                {seg.timing.segmentAudiovisualDurationSec}s (buffer{" "}
                                {seg.timing.visualBufferSec}s)
                              </span>
                              {seg.forbiddenHumor && (
                                <span className="rounded-full border border-rose-400/40 bg-rose-500/15 px-2 py-0.5 text-[10px] font-semibold text-rose-200">
                                  Humor prohibido (trágica)
                                </span>
                              )}
                            </div>
                            <button
                              type="button"
                              onClick={() => addBlockToSegment(sIdx)}
                              className="rounded-lg border border-white/15 bg-white/5 px-2.5 py-1 text-[11px] text-slate-200 hover:bg-white/10"
                            >
                              + Agregar bloque
                            </button>
                          </div>

                          <div className="grid gap-3 md:grid-cols-3">
                            <div className="md:col-span-2">
                              <label className="block text-[11px] text-slate-400">
                                Titular del segmento (`headline`)
                              </label>
                              <input
                                type="text"
                                value={seg.headline}
                                onChange={(e) =>
                                  updateDraft((prev) => ({
                                    ...prev,
                                    generatedMode: "human_edited",
                                    segments: prev.segments.map((item, i) =>
                                      i === sIdx
                                        ? { ...item, headline: e.target.value }
                                        : item,
                                    ),
                                  }))
                                }
                                className="mt-1 w-full rounded-lg border border-white/15 bg-black/40 px-2.5 py-1.5 text-xs text-white"
                              />
                            </div>
                            <div>
                              <label className="block text-[11px] text-slate-400">
                                Tono editorial (`toneDirective`)
                              </label>
                              <select
                                value={seg.toneDirective}
                                onChange={(e) =>
                                  updateDraft((prev) => ({
                                    ...prev,
                                    generatedMode: "human_edited",
                                    segments: prev.segments.map((item, i) =>
                                      i === sIdx
                                        ? {
                                            ...item,
                                            toneDirective: e.target
                                              .value as ToneDirective,
                                          }
                                        : item,
                                    ),
                                  }))
                                }
                                className="mt-1 w-full rounded-lg border border-white/15 bg-slate-950 px-2.5 py-1.5 text-xs text-white"
                              >
                                {TONE_DIRECTIVES.map((td) => (
                                  <option key={td} value={td}>
                                    {TONE_DIRECTIVE_LABELS[td]}
                                  </option>
                                ))}
                              </select>
                            </div>
                          </div>

                          <div className="grid gap-3 md:grid-cols-2">
                            <div>
                              <label className="block text-[11px] text-slate-400">
                                Pleca / Lower third
                              </label>
                              <input
                                type="text"
                                value={seg.productionNotes.lowerThirdText ?? ""}
                                onChange={(e) =>
                                  updateDraft((prev) => ({
                                    ...prev,
                                    generatedMode: "human_edited",
                                    segments: prev.segments.map((item, i) =>
                                      i === sIdx
                                        ? {
                                            ...item,
                                            productionNotes: {
                                              ...item.productionNotes,
                                              lowerThirdText:
                                                e.target.value.trim() || null,
                                            },
                                          }
                                        : item,
                                    ),
                                  }))
                                }
                                className="mt-1 w-full rounded-lg border border-white/15 bg-black/40 px-2.5 py-1.5 text-xs text-white"
                              />
                            </div>
                            <div>
                              <label className="block text-[11px] text-slate-400">
                                Encuadre / cámara
                              </label>
                              <input
                                type="text"
                                value={seg.productionNotes.cameraFramingHint ?? ""}
                                onChange={(e) =>
                                  updateDraft((prev) => ({
                                    ...prev,
                                    generatedMode: "human_edited",
                                    segments: prev.segments.map((item, i) =>
                                      i === sIdx
                                        ? {
                                            ...item,
                                            productionNotes: {
                                              ...item.productionNotes,
                                              cameraFramingHint:
                                                e.target.value.trim() || null,
                                            },
                                          }
                                        : item,
                                    ),
                                  }))
                                }
                                className="mt-1 w-full rounded-lg border border-white/15 bg-black/40 px-2.5 py-1.5 text-xs text-white"
                              />
                            </div>
                          </div>

                          {/* Bloques del segmento */}
                          <div className="space-y-3">
                            {seg.blocks.map((blk, bIdx) => (
                              <div
                                key={blk.blockId}
                                className="rounded-lg border border-white/10 bg-white/[0.02] p-3 space-y-2.5"
                              >
                                <div className="flex flex-wrap items-center justify-between gap-2">
                                  <div className="flex flex-wrap items-center gap-2">
                                    <span className="font-mono text-[11px] text-slate-400">
                                      Bloque {blk.order}
                                    </span>
                                    <select
                                      aria-label={`Tipo del bloque ${blk.order}`}
                                      value={blk.blockKind}
                                      onChange={(e) =>
                                        updateBlock(sIdx, bIdx, {
                                          blockKind: e.target
                                            .value as ScriptBlockKind,
                                        })
                                      }
                                      className="rounded-md border border-white/15 bg-slate-950 px-2 py-1 text-[11px] text-white"
                                    >
                                      {SCRIPT_BLOCK_KINDS.map((k) => (
                                        <option key={k} value={k}>
                                          {SCRIPT_BLOCK_KIND_LABELS[k]} ({k})
                                        </option>
                                      ))}
                                    </select>
                                    {blk.blockKind === "statement" && (
                                      <select
                                        aria-label={`Base de declaración bloque ${blk.order}`}
                                        value={blk.statementBasis ?? "source_excerpt"}
                                        onChange={(e) =>
                                          updateBlock(sIdx, bIdx, {
                                            statementBasis: e.target
                                              .value as StatementBasis,
                                          })
                                        }
                                        className="rounded-md border border-sky-400/35 bg-slate-950 px-2 py-1 text-[11px] text-sky-200"
                                      >
                                        {STATEMENT_BASES.map((sb) => (
                                          <option key={sb} value={sb}>
                                            statementBasis: {sb}
                                          </option>
                                        ))}
                                      </select>
                                    )}
                                    <span className="font-mono text-[11px] text-slate-400">
                                      ~{blk.estimatedSpeechSec} s
                                    </span>
                                  </div>
                                  {seg.blocks.length > 1 && (
                                    <button
                                      type="button"
                                      onClick={() =>
                                        removeBlockFromSegment(sIdx, bIdx)
                                      }
                                      className="text-[11px] text-rose-300 hover:text-rose-200"
                                    >
                                      Quitar bloque
                                    </button>
                                  )}
                                </div>

                                <textarea
                                  rows={2}
                                  value={blk.text}
                                  onChange={(e) =>
                                    updateBlock(sIdx, bIdx, {
                                      text: e.target.value,
                                    })
                                  }
                                  className="w-full rounded-lg border border-white/15 bg-black/40 px-2.5 py-1.5 text-xs text-white"
                                />

                                <div className="grid gap-2 md:grid-cols-2">
                                  <input
                                    type="text"
                                    placeholder="Atribución (obligatoria en statement y opinion)"
                                    value={blk.attribution ?? ""}
                                    disabled={blk.blockKind === "transition"}
                                    onChange={(e) =>
                                      updateBlock(sIdx, bIdx, {
                                        attribution:
                                          e.target.value.trim() || null,
                                      })
                                    }
                                    className="rounded-lg border border-white/10 bg-black/30 px-2.5 py-1 text-[11px] text-slate-200 placeholder:text-slate-500 disabled:opacity-40"
                                  />
                                  <input
                                    type="text"
                                    placeholder="Salvedad de verificación (verificationCaveat)"
                                    value={blk.verificationCaveat ?? ""}
                                    onChange={(e) =>
                                      updateBlock(sIdx, bIdx, {
                                        verificationCaveat:
                                          e.target.value.trim() || null,
                                      })
                                    }
                                    className="rounded-lg border border-white/10 bg-black/30 px-2.5 py-1 text-[11px] text-slate-200 placeholder:text-slate-500"
                                  />
                                </div>
                              </div>
                            ))}
                          </div>

                          {/* Fuentes y evidencias hidratadas (solo lectura para mantener igualdad exacta con BD) */}
                          {(seg.sources.length > 0 || seg.evidences.length > 0) && (
                            <div className="border-t border-white/10 pt-2">
                              <button
                                type="button"
                                onClick={() =>
                                  setExpandedSourcesSegIds((prev) => ({
                                    ...prev,
                                    [seg.rundownSegmentId]: !sourcesOpen,
                                  }))
                                }
                                className="text-[11px] font-medium text-violet-200 hover:underline"
                              >
                                {sourcesOpen ? "▾ Ocultar" : "▸ Ver"} fuentes (
                                {seg.sources.length}) y evidencias (
                                {seg.evidences.length}) hidratadas de BD
                              </button>
                              {sourcesOpen && (
                                <div className="mt-2 space-y-2 text-[11px] text-slate-300">
                                  {seg.sources.map((src) => (
                                    <div
                                      key={src.sourceId}
                                      className="rounded-lg border border-white/10 bg-black/30 p-2.5"
                                    >
                                      <p className="font-semibold text-white">
                                        {src.sourceName}{" "}
                                        <span className="font-mono text-[10px] text-slate-400">
                                          ({src.reliabilityTier})
                                        </span>
                                      </p>
                                      <p className="mt-1 italic text-slate-300">
                                        “{src.excerpt}”
                                      </p>
                                    </div>
                                  ))}
                                </div>
                              )}
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}

                <div className="flex flex-wrap items-center justify-between gap-3 border-t border-white/10 pt-4">
                  <p className="text-[11px] text-slate-400">
                    Control optimista:{" "}
                    <code className="font-mono text-slate-200">
                      expectedParentVersionId ={" "}
                      {scriptVersions[0]?.id.slice(0, 8) ?? "null"}
                    </code>
                  </p>
                  <div className="flex gap-2">
                    <button
                      type="button"
                      onClick={() => setDraftBody(null)}
                      className="rounded-xl border border-white/15 bg-white/5 px-4 py-2 text-xs text-slate-300"
                    >
                      Descartar borrador
                    </button>
                    <button
                      type="button"
                      disabled={busyMessage !== null}
                      onClick={handleSaveScriptVersion}
                      className="rounded-xl border border-emerald-400/40 bg-emerald-500/20 px-5 py-2 text-xs font-semibold text-emerald-100 transition hover:bg-emerald-500/30 disabled:opacity-40"
                    >
                      Guardar nueva versión inmutable
                    </button>
                  </div>
                </div>
              </div>
            )}
          </section>

          {/* Historial de versiones inmutables y Diff */}
          <section className="rounded-2xl border border-white/10 bg-white/[0.03] p-6">
            <h3 className="text-base font-semibold text-white">
              Historial de versiones inmutables ({scriptVersions.length})
            </h3>
            {scriptVersions.length === 0 ? (
              <p className="mt-3 text-sm text-slate-400">
                Todavía no existe ninguna versión de guion guardada para esta
                edición.
              </p>
            ) : (
              <div className="mt-4 space-y-4">
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs text-slate-200">
                    <thead className="border-b border-white/10 uppercase text-slate-400">
                      <tr>
                        <th className="py-2 pr-4">Versión</th>
                        <th className="py-2 pr-4">Ciclo de vida</th>
                        <th className="py-2 pr-4">Compuerta US-008</th>
                        <th className="py-2 pr-4">SHA-256 contenido</th>
                        <th className="py-2 pr-4">Motivo del cambio</th>
                        <th className="py-2">Creada</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-white/5">
                      {scriptVersions.map((sv) => (
                        <tr key={sv.id}>
                          <td className="py-2.5 pr-4 font-mono font-semibold text-violet-200">
                            v{sv.versionNumber}
                          </td>
                          <td className="py-2.5 pr-4">
                            <span
                              className={`rounded-full border px-2 py-0.5 text-[11px] ${getGateBadgeClass(sv.lifecycleStatus)}`}
                            >
                              {formatGateLabel(sv.lifecycleStatus)}
                            </span>
                          </td>
                          <td className="py-2.5 pr-4">
                            <span
                              className={`rounded-full border px-2 py-0.5 text-[11px] ${getGateBadgeClass(sv.approvalGate)}`}
                            >
                              {formatGateLabel(sv.approvalGate)}
                            </span>
                          </td>
                          <td className="py-2.5 pr-4 font-mono text-[11px] text-slate-300">
                            {sv.contentSha256.slice(0, 14)}…
                          </td>
                          <td className="py-2.5 pr-4 text-slate-300">
                            {sv.scriptBody?.changeReason ?? "—"}
                          </td>
                          <td className="py-2.5 font-mono text-[11px] text-slate-400">
                            {sv.createdAt.slice(0, 19).replace("T", " ")}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>

                {scriptVersions.length >= 2 && (
                  <div className="rounded-xl border border-white/10 bg-black/25 p-4 space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <p className="text-xs font-semibold text-white">
                        Comparar versiones de guion
                      </p>
                      <div className="flex flex-wrap items-center gap-2 text-xs">
                        <select
                          aria-label="Versión anterior a comparar"
                          value={compareOlderId}
                          onChange={(e) => setCompareOlderId(e.target.value)}
                          className="rounded-lg border border-white/15 bg-slate-950 px-2.5 py-1 text-xs text-white"
                        >
                          {scriptVersions.map((sv) => (
                            <option key={sv.id} value={sv.id}>
                              Base: v{sv.versionNumber}
                            </option>
                          ))}
                        </select>
                        <span className="text-slate-400">→</span>
                        <select
                          aria-label="Versión nueva a comparar"
                          value={compareNewerId}
                          onChange={(e) => setCompareNewerId(e.target.value)}
                          className="rounded-lg border border-white/15 bg-slate-950 px-2.5 py-1 text-xs text-white"
                        >
                          {scriptVersions.map((sv) => (
                            <option key={sv.id} value={sv.id}>
                              Nueva: v{sv.versionNumber}
                            </option>
                          ))}
                        </select>
                      </div>
                    </div>

                    {versionDiff && (
                      <div className="space-y-2 text-xs">
                        <div className="flex flex-wrap gap-2 text-[11px]">
                          <span className="rounded-md border border-white/10 bg-white/5 px-2 py-0.5 text-slate-300">
                            Escaleta:{" "}
                            {versionDiff.rundownFingerprintChanged
                              ? "Modificada"
                              : "Sin cambios"}
                          </span>
                          <span className="rounded-md border border-white/10 bg-white/5 px-2 py-0.5 text-slate-300">
                            Estado editorial:{" "}
                            {versionDiff.editorialStateFingerprintChanged
                              ? "Actualizado"
                              : "Sin cambios"}
                          </span>
                        </div>
                        <ul className="space-y-1.5">
                          {versionDiff.segments.map((s) => (
                            <li
                              key={s.rundownSegmentId}
                              className="rounded-lg border border-white/10 bg-white/[0.02] px-3 py-2"
                            >
                              <span className="font-mono text-violet-200">
                                #{s.position}
                              </span>{" "}
                              <strong className="text-white">
                                {s.headlineAfter ?? s.headlineBefore}
                              </strong>{" "}
                              <span className="text-slate-400">
                                ({s.status})
                              </span>
                              {s.changes.length > 0 && (
                                <p className="mt-0.5 text-[11px] text-amber-200">
                                  {s.changes.join(" · ")}
                                </p>
                              )}
                            </li>
                          ))}
                        </ul>
                      </div>
                    )}
                  </div>
                )}
              </div>
            )}
          </section>
        </div>
      )}

      {/* ================= TAB 3: HANDOFF MVCC ================= */}
      {activeTab === "handoff" && (
        <section className="rounded-2xl border border-white/10 bg-white/[0.03] p-6 space-y-5">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div>
              <h2 className="text-lg font-semibold text-white">
                Contrato `EditionScriptHandoffV1` (entrega a US-021)
              </h2>
              <p className="mt-1 max-w-3xl text-xs text-slate-300">
                Construye y valida el paquete determinista a partir de un único
                snapshot MVCC consistente (
                <code className="text-violet-200">
                  get_edition_handoff_consistent_snapshot
                </code>
                ). Operación de <strong>solo lectura</strong> en US-020: no crea
                filas de snapshots ni dispara trabajos de producción (eso
                corresponde a US-021).
              </p>
            </div>
            <button
              type="button"
              disabled={busyMessage !== null}
              onClick={handleBuildHandoff}
              className="rounded-xl border border-emerald-400/40 bg-emerald-500/20 px-4 py-2 text-xs font-semibold text-emerald-100 transition hover:bg-emerald-500/30 disabled:opacity-40"
            >
              Validar y construir handoff MVCC
            </button>
          </div>

          {handoffError && (
            <div
              role="alert"
              className="rounded-xl border border-amber-300/35 bg-amber-300/10 p-4 text-xs text-amber-100 space-y-2"
            >
              <p className="font-semibold">
                Handoff bloqueado (<code className="font-mono">{handoffError.code}</code>)
              </p>
              <p>{handoffError.message}</p>
              <Link
                href={ADMIN_APPROVALS_PATH}
                className="inline-block font-semibold text-amber-200 underline"
              >
                Ir a /admin/aprobaciones (US-008) para revisar compuertas →
              </Link>
            </div>
          )}

          {handoffData && (
            <div className="space-y-4">
              <div className="grid gap-3 md:grid-cols-3">
                <div className="rounded-xl border border-emerald-400/30 bg-emerald-500/10 p-4">
                  <p className="text-[11px] text-emerald-200">
                    handoffSha256 (sin generatedAt)
                  </p>
                  <p className="mt-1 break-all font-mono text-xs text-white">
                    {handoffData.handoffSha256}
                  </p>
                </div>
                <div className="rounded-xl border border-white/10 bg-black/25 p-4">
                  <p className="text-[11px] text-slate-400">
                    Guion aprobado
                  </p>
                  <p className="mt-1 font-mono text-xs text-white">
                    v{handoffData.script.versionNumber} ·{" "}
                    {handoffData.script.contentSha256.slice(0, 14)}…
                  </p>
                </div>
                <div className="rounded-xl border border-white/10 bg-black/25 p-4">
                  <p className="text-[11px] text-slate-400">
                    Aprobadores trazados (H-02)
                  </p>
                  <p className="mt-1 font-mono text-[11px] text-slate-200">
                    Escaleta: {handoffData.approvals.rundownApprovedByAdminId.slice(0, 8)}…
                    <br />
                    Guion: {handoffData.approvals.scriptApprovedByAdminId.slice(0, 8)}…
                  </p>
                </div>
              </div>

              <div className="flex items-center justify-between">
                <h3 className="text-sm font-semibold text-white">
                  Segmentos listos para US-021 ({handoffData.segments.length})
                </h3>
                <button
                  type="button"
                  onClick={handleCopyHandoffJson}
                  className="rounded-lg border border-white/15 bg-white/5 px-3 py-1 text-xs text-slate-200 hover:bg-white/10"
                >
                  {handoffCopied ? "✓ JSON copiado" : "Copiar JSON completo"}
                </button>
              </div>

              <div className="space-y-2">
                {handoffData.segments.map((seg) => (
                  <div
                    key={seg.rundownSegmentId}
                    className="rounded-xl border border-white/10 bg-black/25 p-3 text-xs"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <p className="font-semibold text-white">
                        #{seg.position} · {seg.character.characterCode} ·{" "}
                        {seg.scriptSegment.headline}
                      </p>
                      <span className="font-mono text-[11px] text-emerald-300">
                        DOC-06 ✓ · {seg.timing.targetDurationSec}s
                      </span>
                    </div>
                    <p className="mt-1 font-mono text-[11px] text-slate-400">
                      segmentSha256: {seg.segmentSha256.slice(0, 16)}… ·
                      idempotencyKey: {seg.idempotencyKey} ·
                      storageIsProductive:{" "}
                      {String(seg.scenery.storageIsProductive)}
                    </p>
                  </div>
                ))}
              </div>
            </div>
          )}
        </section>
      )}
    </div>
  );
}

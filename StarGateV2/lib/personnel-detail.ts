import "server-only";

import type { DossierRelation } from "@stargate/shared-db/types";

import type { ActiveSession } from "@/lib/auth/active-session";
import type { Character } from "@/types/character";

import { canViewCharacter } from "@/lib/auth/access-policy";
import { getOwnedDataViewerId, isMemberErpViewer } from "@/lib/auth/guest";
import { hasRole } from "@/lib/auth/rbac";
import { findCharactersByCodenames } from "@/lib/db/characters";
import { findPersonnelSessionRecords } from "@/lib/db/personnel-session-records";
import {
  canViewField,
  filterCharacterByClearance,
  filterCharacterForGuest,
  getEffectivePersonnelClearance,
  maskedDisplayName,
  normalizeClearanceOverrides,
} from "@/lib/personnel";
import {
  buildPersonnelActivity,
  findPersonnelReferenceReports,
  type PersonnelRelatedReport,
} from "@/lib/personnel-activity";
import { findPersonnelRelatedReports } from "@/lib/personnel-related-reports";

type PersonnelViewer = Pick<ActiveSession["user"], "id" | "role" | "isGuest">;

async function readRelatedData<T>(read: Promise<T[]>, allowPartial: boolean) {
  try {
    return { rows: await read, unavailable: false };
  } catch (error) {
    if (!allowPartial) throw error;
    return { rows: [], unavailable: true };
  }
}

async function loadPersonnelSessionHistory(
  character: Character,
  viewer: PersonnelViewer,
  allowPartial: boolean,
) {
  if (!canViewCharacter(viewer.role, character)) return null;
  const isMember = isMemberErpViewer(viewer);
  const clearance = getEffectivePersonnelClearance(
    getOwnedDataViewerId(viewer),
    viewer.role,
    character,
  );
  const filtered = isMember
    ? filterCharacterByClearance(character, clearance)
    : filterCharacterForGuest(character);
  const legacyActivity = {
    appearsInEvents: filtered.lore.appearsInEvents,
    sessionAppearances: filtered.lore.sessionAppearances,
  };
  const overrides = normalizeClearanceOverrides(character.clearanceOverrides);
  const canSeeRestrictedRecords = isMember && hasRole(viewer.role, "V");
  const canSeeRestrictedIdentity =
    canSeeRestrictedRecords && canViewField(viewer.role, "identity", overrides);
  const canSeeRestrictedProfile =
    canSeeRestrictedRecords && canViewField(viewer.role, "profile", overrides);

  // 보고서 상세와 동일하게 회원의 실제 등급을 적용한다. 자기 시트의 GM 승격은 별개다.
  const reportRead = isMember
    ? findPersonnelRelatedReports(filtered.lore, filtered.codename, viewer.role)
    : Promise.resolve([]);
  const { rows: reportRefs, unavailable: reportsUnavailable } = await readRelatedData(
    reportRead,
    allowPartial,
  );
  const entryRead = canSeeRestrictedIdentity || canSeeRestrictedProfile
    ? findPersonnelSessionRecords(reportRefs.map((report) => report.sessionId), filtered.codename)
    : Promise.resolve([]);
  const { rows: matches, unavailable: entriesUnavailable } = await readRelatedData(entryRead, allowPartial);
  const entries = matches.filter((row) => row.kind === "entry");

  // 조회된 report가 현재 권한을 증명한다. 저장된 reportId snapshot은 링크로 사용하지 않는다.
  const appearances = canSeeRestrictedIdentity
    ? entries.map(({ entry: { appearance } }) => ({
        sessionId: appearance.sessionId,
        role: appearance.role,
        summary: appearance.summary,
        sourceLabel: appearance.sourceLabel,
        updatedAt: appearance.updatedAt,
      }))
    : [];
  const observations = canSeeRestrictedProfile
    ? entries.flatMap(({ entry, sessionId }) =>
        (entry.observations ?? []).filter((observation) => observation.sessionId === sessionId),
      )
    : [];
  const restrictedRelations = canSeeRestrictedIdentity
    ? entries.flatMap(({ entry, sessionId }) =>
        (entry.relations ?? []).filter((relation) => relation.sourceEvent === sessionId),
      )
    : [];
  const lore = filtered.lore;
  if (appearances.length > 0) {
    lore.sessionAppearances = [
      ...(lore.sessionAppearances ?? []),
      ...appearances,
    ];
  }
  if (observations.length > 0) {
    const existing = Array.isArray(lore.personalityObservations)
      ? lore.personalityObservations
      : [];
    const seen = new Set(existing.map((observation) => observation.id));
    lore.personalityObservations = [
      ...existing,
      ...observations.filter((observation) => !seen.has(observation.id)),
    ];
  }

  const activitySessions = new Set([
    ...(lore.appearsInEvents ?? []),
    ...(lore.sessionAppearances ?? []).map((appearance) => appearance.sessionId),
  ]);
  const referenceOnlySessions = new Set(
    matches.filter((row) => row.kind === "reference-only").map((row) => row.sessionId),
  );
  const restrictedReportSessionIds = new Set(
    reportRefs.filter((report) => report.minRole != null && report.minRole !== "U")
      .map((report) => report.sessionId),
  );
  const reports = reportRefs.map<PersonnelRelatedReport>(({ minRole, ...report }) => {
    if (
      !canSeeRestrictedIdentity ||
      entriesUnavailable ||
      (minRole !== "V" && minRole !== "U") ||
      activitySessions.has(report.sessionId)
    ) {
      return report;
    }
    const referenceOnly = referenceOnlySessions.has(report.sessionId);
    if (!referenceOnly && minRole !== "V") return report;
    return {
      ...report,
      personnelRecordStatus: referenceOnly ? "reference-only" : "pending-review",
    };
  });

  return {
    clearance,
    filtered,
    isMember,
    reports,
    legacyActivity,
    restrictedReportSessionIds,
    historyUnavailable: reportsUnavailable || entriesUnavailable,
    restrictedRelations,
    canIdentity: canViewField(clearance, "identity", overrides),
    canViewIdentityAsMember: canViewField(viewer.role, "identity", overrides),
  };
}

/** 일반 게임 시트에는 신원조회가 허용하는 회차별 행적만 전달한다. */
export async function loadCharacterSessionActivity(
  character: Character,
  viewer: PersonnelViewer,
  { allowPartial = false }: { allowPartial?: boolean } = {},
) {
  const history = await loadPersonnelSessionHistory(character, viewer, allowPartial);
  if (!history) return null;
  const activity = history.canIdentity
    ? buildPersonnelActivity(history.filtered.lore, history.reports)
    : [];
  const referenceReports = history.canIdentity && history.canViewIdentityAsMember
    ? findPersonnelReferenceReports(activity, history.reports)
    : [];
  const publicReports = history.reports.filter(
    (report) => !history.restrictedReportSessionIds.has(report.sessionId),
  );
  const publicActivity = allowPartial && history.canIdentity
    ? buildPersonnelActivity(history.legacyActivity, publicReports).filter(
        (row) => !history.restrictedReportSessionIds.has(row.sessionId),
      )
    : [];
  return {
    detail: {
      activity,
      referenceReports,
      historyUnavailable: history.canIdentity && history.historyUnavailable,
      viewerScope: getPersonnelViewerScope(viewer),
    },
    publicActivity,
  };
}

export type InitialCharacterSessionActivity = NonNullable<
  Awaited<ReturnType<typeof loadCharacterSessionActivity>>
>;
export type CharacterSessionActivityDto = InitialCharacterSessionActivity["detail"];

export function getPersonnelViewerScope(viewer: PersonnelViewer) {
  return JSON.stringify([viewer.id, viewer.role, viewer.isGuest === true]);
}

export async function loadPersonnelDetail(
  character: Character,
  viewer: PersonnelViewer,
  { allowPartial = false }: { allowPartial?: boolean } = {},
) {
  const history = await loadPersonnelSessionHistory(character, viewer, allowPartial);
  if (!history) return null;
  const { filtered, clearance, reports, restrictedRelations, isMember } = history;
  const existingRelations = filtered.lore.relations ?? [];
  const targetCodes = new Set(
    [...existingRelations, ...restrictedRelations]
      .map((relation) => relation.targetCodename)
      .filter((codename) => codename.trim()),
  );
  const targetRead = findCharactersByCodenames([...targetCodes]);
  const { rows: candidates, unavailable: targetsUnavailable } = await readRelatedData(targetRead, allowPartial);
  const visibleRelationCodes = new Set(
    candidates
      .filter((candidate) =>
        candidate._id &&
        canViewCharacter(viewer.role, candidate) &&
        canViewField(viewer.role, "identity", normalizeClearanceOverrides(candidate.clearanceOverrides)),
      )
      .map((candidate) => candidate.codename),
  );
  const visibleRelations = restrictedRelations.flatMap((relation): DossierRelation[] => {
    if (!visibleRelationCodes.has(relation.targetCodename)) return [];
    return [{
      targetCodename: relation.targetCodename,
      label: relation.label,
      summary: relation.summary,
      sourceEvent: relation.sourceEvent,
      sourceLabel: relation.sourceLabel,
      confidence: relation.confidence,
      updatedAt: relation.updatedAt,
    }];
  });
  if (visibleRelations.length > 0) {
    filtered.lore.relations = [...existingRelations, ...visibleRelations];
  }

  const includedTargetCodes = new Set(
    (filtered.lore.relations ?? []).map((relation) => relation.targetCodename),
  );
  const relatedCharacters = candidates.flatMap((candidate) =>
    candidate._id &&
    includedTargetCodes.has(candidate.codename) &&
    canViewCharacter(viewer.role, candidate)
      ? [{
          id: candidate._id.toString(),
          codename: candidate.codename,
          displayName: maskedDisplayName(candidate, viewer.role),
          type: candidate.type,
          agentLevel: candidate.agentLevel,
        }]
      : [],
  );
  const visibleSessionIds = new Set([
    ...(history.canIdentity ? (filtered.lore.appearsInEvents ?? []) : []),
    ...(filtered.lore.sessionAppearances ?? []).map((appearance) => appearance.sessionId),
    ...(Array.isArray(filtered.lore.personalityObservations)
      ? filtered.lore.personalityObservations.map((observation) => observation.sessionId)
      : []),
    ...(filtered.lifeStatusEventId ? [filtered.lifeStatusEventId] : []),
  ]);
  return {
    character: filtered,
    clearance,
    viewerScope: getPersonnelViewerScope(viewer),
    canEditDossier: isMember && hasRole(viewer.role, "GM"),
    canViewHonors: isMember,
    historyUnavailable: history.historyUnavailable || targetsUnavailable,
    relatedReports: history.canViewIdentityAsMember
      ? reports
      : reports.filter((report) => visibleSessionIds.has(report.sessionId)),
    relatedCharacters,
  };
}

export type PersonnelDetailDto = NonNullable<Awaited<ReturnType<typeof loadPersonnelDetail>>>;

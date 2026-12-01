import type { CharacterLifeStatus, DossierSessionAppearance, LoreSheet } from "@stargate/shared-db/types";

export interface PersonnelRelatedReport {
  id: string;
  sessionId: string;
  sessionTitle: string;
  locationLabel?: string;
  createdAt?: Date | string;
  personnelRecordStatus?: "reference-only" | "pending-review";
}

export interface PersonnelActivity {
  sessionId: string;
  appearances: DossierSessionAppearance[];
  report?: PersonnelRelatedReport;
}

export function getPersonnelActivityTimestamp({ report }: PersonnelActivity): number | undefined {
  const timestamp = report?.createdAt ? new Date(report.createdAt).getTime() : NaN;
  return Number.isFinite(timestamp) ? timestamp : undefined;
}

/** 같은 세션에 기존 기록과 새 행적이 함께 있으면 한 카드에 각각 표시한다. */
export function buildPersonnelActivity(
  lore: Pick<LoreSheet, "appearsInEvents" | "sessionAppearances">,
  reports: readonly PersonnelRelatedReport[],
): PersonnelActivity[] {
  const bySession = new Map<string, DossierSessionAppearance[]>();
  for (const sessionId of lore.appearsInEvents ?? []) {
    if (typeof sessionId === "string" && sessionId.trim()) {
      bySession.set(sessionId, []);
    }
  }
  for (const appearance of lore.sessionAppearances ?? []) {
    if (!appearance.sessionId.trim()) continue;
    const existing = bySession.get(appearance.sessionId) ?? [];
    if (!existing.some((row) => row.role === appearance.role && row.summary === appearance.summary)) {
      existing.push(appearance);
    }
    bySession.set(appearance.sessionId, existing);
  }
  const reportBySession = new Map(reports.map((report) => [report.sessionId, report]));
  return Array.from(bySession, ([sessionId, appearances]) => ({
    sessionId,
    appearances,
    report: reportBySession.get(sessionId),
  })).sort((a, b) =>
    (getPersonnelActivityTimestamp(b) ?? Number.MIN_SAFE_INTEGER) -
    (getPersonnelActivityTimestamp(a) ?? Number.MIN_SAFE_INTEGER),
  );
}

export function findPersonnelReferenceReports(
  activity: readonly PersonnelActivity[],
  reports: readonly PersonnelRelatedReport[],
): PersonnelRelatedReport[] {
  const activitySessions = new Set(activity.map((row) => row.sessionId));
  return reports.filter((report) => !activitySessions.has(report.sessionId));
}

export function getPersonnelLifeStatus(
  status: CharacterLifeStatus | undefined,
  confirmedAt?: Date | string,
) {
  return status === "DECEASED"
    ? { label: "DECEASED", deceased: true, confirmedAt }
    : { label: "미기록", deceased: false };
}

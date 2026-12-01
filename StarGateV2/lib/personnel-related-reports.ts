import "server-only";
import "@/lib/db/init";

import { sessionReportsCol, sessionReportVisibilityFilter } from "@stargate/shared-db";
import type { SessionReport } from "@stargate/shared-db/types";

import type { LoreSheet } from "@/types/character";
import type { UserRole } from "@/types/user";
import type { PersonnelRelatedReport } from "@/lib/personnel-activity";

type PersonnelReportRef = Pick<SessionReport,
  "_id" | "sessionId" | "sessionTitle" | "locationLabel" | "createdAt" | "minRole"
>;

/** Dossier 활동·성격 관찰이 참조하는 작전보고서를 sessionId로 좁혀 조회한다. */
export async function findPersonnelRelatedReports(
  lore: LoreSheet,
  codename: string,
  viewerRole: UserRole,
): Promise<(PersonnelRelatedReport & { minRole?: UserRole })[]> {
  const personalityObservations = Array.isArray(lore.personalityObservations)
    ? lore.personalityObservations
    : [];
  const sessionIds = new Set([
    ...(lore.appearsInEvents ?? []),
    ...(lore.sessionAppearances ?? []).map(
      (appearance) => appearance.sessionId,
    ),
    ...personalityObservations.map(
      (observation) => observation.sessionId,
    ),
  ]);
  const validSessionIds = Array.from(sessionIds).filter(
    (sessionId) =>
      typeof sessionId === "string" && sessionId.trim().length > 0,
  );
  const links = [];
  if (validSessionIds.length) links.push({ sessionId: { $in: validSessionIds } });
  if (codename.trim()) links.push({ relatedPersonnelCodenames: codename.trim() });
  if (!links.length) return [];

  const reports = await (await sessionReportsCol())
    .find({ $and: [sessionReportVisibilityFilter(viewerRole), { $or: links }] })
    .project<PersonnelReportRef>({
      sessionId: 1, sessionTitle: 1, locationLabel: 1, createdAt: 1, minRole: 1,
    })
    .sort({ createdAt: -1 })
    .toArray();
  return reports
    .map((report) => ({
      id: report._id?.toString() ?? "",
      sessionId: report.sessionId,
      sessionTitle: report.sessionTitle,
      locationLabel: report.locationLabel,
      createdAt: report.createdAt,
      minRole: report.minRole,
    }))
    .filter((report) => report.id.length > 0);
}

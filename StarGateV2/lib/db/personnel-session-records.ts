import "server-only";
import "./init";

import { getDb } from "@stargate/shared-db";
import type {
  DossierPersonalityObservation,
  DossierRelation,
  DossierSessionAppearance,
} from "@stargate/shared-db/types";

interface PersonnelSessionEntry {
  codename: string;
  appearance: DossierSessionAppearance;
  observations?: DossierPersonalityObservation[];
  relations?: DossierRelation[];
}

interface PersonnelSessionRecord {
  _id: string;
  minRole: "V";
  entries: PersonnelSessionEntry[];
  referenceOnlyCodenames?: string[];
}

type PersonnelSessionMatch =
  | { sessionId: string; kind: "entry"; entry: PersonnelSessionEntry }
  | { sessionId: string; kind: "reference-only" };

/** sessionIds는 실제 뷰어가 열람할 수 있는 작전 보고서에서만 받는다. */
export async function findPersonnelSessionRecords(
  sessionIds: readonly string[],
  codename: string,
): Promise<PersonnelSessionMatch[]> {
  if (sessionIds.length === 0 || !codename) return [];
  const records = await (await getDb())
    .collection<PersonnelSessionRecord>("personnel_session_records")
    .find({
      _id: { $in: [...new Set(sessionIds)] },
      minRole: "V",
      $or: [{ "entries.codename": codename }, { referenceOnlyCodenames: codename }],
    })
    .project<Pick<PersonnelSessionRecord, "_id" | "entries" | "referenceOnlyCodenames">>({
      entries: { $elemMatch: { codename } },
      referenceOnlyCodenames: { $elemMatch: { $eq: codename } },
    })
    .toArray();
  return records.flatMap<PersonnelSessionMatch>(({ _id: sessionId, entries, referenceOnlyCodenames }) => {
    const entry = entries?.[0];
    if (entry?.codename === codename && entry.appearance?.sessionId === sessionId) {
      return [{ sessionId, kind: "entry", entry }];
    }
    return referenceOnlyCodenames?.[0] === codename
      ? [{ sessionId, kind: "reference-only" }]
      : [];
  });
}

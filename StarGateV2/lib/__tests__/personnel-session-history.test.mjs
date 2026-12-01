import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import test, { mock } from "node:test";
import { sessionReportVisibilityFilter } from "@stargate/shared-db";
import { QueryClient } from "@tanstack/react-query";

const appRoot = new URL("../../", import.meta.url);
const state = {
  reports: [],
  documents: [],
  relationTargets: [],
  reportRoles: [],
  queries: [],
  session: null,
  character: null,
};

const tsModule = (content) => ({
  url: "data:text/javascript," + encodeURIComponent(content),
  shortCircuit: true,
});

globalThis.__personnelHistoryDb = {
  state,
  reportVisibility(role) {
    state.reportRoles.push(role);
    return sessionReportVisibilityFilter(role);
  },
  reportCollection() {
    return {
      find({ $and: [visibility, { $or: links }] }) {
        if (state.reportsUnavailable) throw new Error("test DB failure");
        const roles = visibility.$or.find((clause) => clause.minRole?.$in).minRole.$in;
        const rows = state.reports.filter((row) =>
          (row.minRole == null || roles.includes(row.minRole)) &&
          links.some((link) => link.sessionId?.$in.includes(row.sessionId)
            || row.codenames.includes(link.relatedPersonnelCodenames)),
        );
        return {
          project(fields) {
            const select = (row) => Object.fromEntries(Object.entries(row)
              .filter(([key]) => key === "_id" || fields[key] === 1));
            return { sort: () => ({ toArray: () => rows.map(select) }) };
          },
        };
      },
    };
  },
  collection(name) {
    assert.equal(name, "personnel_session_records");
    return {
      find(filter) {
        return {
          project(projection) {
            state.queries.push({ filter, projection });
            const { codename } = projection.entries.$elemMatch;
            return {
              async toArray() {
                return state.documents
                  .filter((document) =>
                    filter._id.$in.includes(document._id) &&
                    document.minRole === filter.minRole &&
                    (
                      document.entries.some((entry) => entry.codename === filter.$or[0]["entries.codename"]) ||
                      document.referenceOnlyCodenames?.includes(filter.$or[1].referenceOnlyCodenames)
                    ),
                  )
                  .map(({ _id, entries, referenceOnlyCodenames }) => ({
                    _id,
                    entries: entries.filter((entry) => entry.codename === codename).slice(0, 1),
                    referenceOnlyCodenames: referenceOnlyCodenames
                      ?.filter((code) => code === projection.referenceOnlyCodenames.$elemMatch.$eq).slice(0, 1),
                  }));
              },
            };
          },
        };
      },
    };
  },
};

registerHooks({
  resolve(specifier, context, nextResolve) {
    switch (specifier) {
      case "server-only":
      case "./init":
      case "@/lib/db/init":
        return tsModule("");
      case "@stargate/shared-db":
        return tsModule(`
          const db = globalThis.__personnelHistoryDb;
          export const getDb = () => db;
          export const sessionReportsCol = () => db.reportCollection();
          export const sessionReportVisibilityFilter = (role) => db.reportVisibility(role);
        `);
      case "@/lib/db/characters":
        return tsModule(`
          const { state } = globalThis.__personnelHistoryDb;
          export const findCharacterById = () => state.character;
          export const findCharactersByCodenames = (codes) =>
            state.relationTargets.filter((row) => codes.includes(row.codename));
        `);
      case "@/lib/db/utils":
        return tsModule("export const isValidObjectId = () => true;");
      case "@/lib/auth/active-session":
        return tsModule("export const getActiveSession = () => globalThis.__personnelHistoryDb.state.session;");
      case "next/server":
        return tsModule("export const NextResponse = Response;");
      case "@tanstack/react-query":
        return tsModule("export const useQuery = (options) => options;");
      case "@/lib/realtime/client-context":
        return tsModule("export const useRealtimeRefetchInterval = () => false;");
      default:
        return nextResolve(
          specifier.startsWith("@/") ? new URL(specifier.slice(2) + ".ts", appRoot).href : specifier,
          context,
        );
    }
  },
});

const { loadPersonnelDetail, loadCharacterSessionActivity } = await import("../personnel-detail.ts");
const { buildPersonnelActivity, findPersonnelReferenceReports, getPersonnelLifeStatus } =
  await import("../personnel-activity.ts");
const { GET } = await import("../../app/api/erp/personnel/[id]/route.ts");
const { GET: GET_ACTIVITY } = await import("../../app/api/erp/personnel/[id]/activity/route.ts");
const { personnelKeys, useCharacterSessionActivityQuery, usePersonnelByIdQuery } =
  await import("../../hooks/queries/useCharactersQuery.ts");

const publicSession = "PUBLIC-ARCHIVE";
const memberSessions = ["PRIVATE-MINI-1", "PRIVATE-MINI-2", "PRIVATE-REGULAR-1"];
const referenceSession = "PRIVATE-REFERENCE-ONLY";
const unavailableSession = "GM-REPORT-ONLY";
const missingDocumentSession = "PRIVATE-MISSING-DOC";
const missingEntrySession = "PRIVATE-MISSING-ENTRY";
const unknownTarget = "UNKNOWN-TARGET";
const hiddenTarget = "PRIVATE-TARGET";
const maskedTarget = "MASKED-TARGET";
const knownTarget = "VISIBLE-TARGET";

const viewer = (role, { id = "viewer", isGuest = false } = {}) => ({ id, role, isGuest });
const report = (sessionId, minRole) => ({
  _id: "report-" + sessionId,
  sessionId,
  sessionTitle: "작전 " + sessionId,
  minRole,
  codenames: ["SUBJECT"],
});

function observation(sessionId, trait) {
  return {
    id: sessionId + ":subject:" + trait,
    sessionId,
    trait,
    summary: "성격 관찰 근거 " + sessionId,
    evidence: [{ kind: "action", text: "조사 상황을 보고했다." }],
    sourceLabel: "작전 " + sessionId,
    confidence: "confirmed",
  };
}

function relation(targetCodename, sourceEvent) {
  return {
    targetCodename,
    targetId: "stored-" + targetCodename,
    targetName: "stored-name-" + targetCodename,
    sourceEvent,
    label: "연락",
    summary: "관계 관찰 " + targetCodename,
  };
}

function makeCharacter(overrides = {}) {
  return {
    _id: "char-id",
    codename: "SUBJECT",
    type: "NPC",
    ownerId: "owner",
    isPublic: true,
    lore: {
      name: "이름",
      personality: "기존 성격",
      appearsInEvents: [publicSession, "UNLINKED-LEGACY"],
      sessionAppearances: [{ sessionId: publicSession, role: "참가", summary: "공개 행적" }],
      relations: [{ targetCodename: knownTarget, label: "동료", summary: "기존 관계" }],
      personalityObservations: [observation(publicSession, "archived")],
    },
    ...overrides,
  };
}

function seed() {
  state.reportsUnavailable = false;
  state.reportRoles = [];
  state.queries = [];
  state.session = null;
  state.character = makeCharacter();
  state.reports = [
    report(publicSession, "U"),
    ...memberSessions.map((sessionId) => report(sessionId, "V")),
    report(referenceSession, "V"),
    report(unavailableSession, "GM"),
  ];
  state.documents = [...memberSessions, unavailableSession, "NO-REPORT"].map((sessionId) => ({
    _id: sessionId,
    minRole: "V",
    entries: [
      { codename: "OTHER-PERSON", appearance: { sessionId, role: "타인", summary: "타인의 행적" } },
      {
        codename: "SUBJECT",
        appearance: { sessionId, role: "언급", summary: "행적 " + sessionId, reportId: "untrusted-id" },
        observations: [observation(sessionId, "field"), observation("WRONG-SESSION", "invalid")],
        relations: sessionId === memberSessions[0]
          ? [knownTarget, hiddenTarget, maskedTarget, unknownTarget].map((target) => relation(target, sessionId))
          : [],
      },
    ],
  }));
  state.documents.push({
    _id: referenceSession,
    minRole: "V",
    entries: [],
    referenceOnlyCodenames: ["OTHER-REFERENCE", "SUBJECT"],
  });
  state.relationTargets = [
    { _id: "known-id", codename: knownTarget, lore: { name: "현재 공개 표시명" } },
    { _id: "hidden-id", codename: hiddenTarget, isPublic: false, lore: { name: "비공개 표시명" } },
    { _id: "masked-id", codename: maskedTarget, lore: { name: "권한 제한 표시명" }, clearanceOverrides: { identity: "GM" } },
  ];
}

test("V의 두 화면은 열람 가능한 자기 세션 3건과 관련 보고서를 보존하고 기존 공개 행적도 표시한다", async () => {
  seed();
  const detail = await loadPersonnelDetail(state.character, viewer("V"));
  const { detail: { activity, referenceReports } } =
    await loadCharacterSessionActivity(state.character, viewer("V"));
  const dossierActivity = buildPersonnelActivity(detail.character.lore, detail.relatedReports);
  assert.deepEqual(activity, dossierActivity);
  const expectedSessions = [publicSession, "UNLINKED-LEGACY", ...memberSessions];
  assert.deepEqual(activity.map((row) => row.sessionId), expectedSessions);
  assert.deepEqual(referenceReports.map((row) => row.sessionId), [referenceSession]);
  assert.equal(referenceReports[0].personnelRecordStatus, "reference-only");
  assert.deepEqual(findPersonnelReferenceReports(dossierActivity, detail.relatedReports), referenceReports);
  assert.equal(activity[0].appearances[0].summary, "공개 행적");
  assert.equal(activity[2].appearances[0].role, "언급");
  assert.equal(activity[2].report.id, "report-" + memberSessions[0]);
  assert.equal(activity[2].appearances[0].reportId, undefined);
  assert.equal(state.character.lore.sessionAppearances.length, 1);
  assert.equal(detail.character.lore.personality, "기존 성격");
  assert.equal(detail.character.lore.personalityObservations.length, 4);
  assert.deepEqual(detail.character.lore.relations.map((row) => row.summary), [
    "기존 관계", "관계 관찰 " + knownTarget,
  ]);
  assert.deepEqual(detail.relatedCharacters.map((row) => row.displayName), ["현재 공개 표시명"]);
  assert.doesNotMatch(JSON.stringify(detail), /PRIVATE-TARGET|MASKED-TARGET|UNKNOWN-TARGET|stored-name|타인의 행적|WRONG-SESSION/u);
  assert.deepEqual(state.reportRoles, ["V", "V"]);
  assert.deepEqual(state.queries[0], {
    filter: {
      _id: { $in: [publicSession, ...memberSessions, referenceSession] },
      minRole: "V",
      $or: [{ "entries.codename": "SUBJECT" }, { referenceOnlyCodenames: "SUBJECT" }],
    },
    projection: {
      entries: { $elemMatch: { codename: "SUBJECT" } },
      referenceOnlyCodenames: { $elemMatch: { $eq: "SUBJECT" } },
    },
  });
});

test("A 등급 소유자, U 등급 회원, 게스트는 제한 자료 조회 없이 레거시 활동과 기존 관계를 볼 수 있다", async () => {
  for (const sessionViewer of [viewer("A", { id: "owner" }), viewer("U"), viewer("U", { isGuest: true }), viewer("V", { isGuest: true })]) {
    seed();
    const detail = await loadPersonnelDetail(state.character, sessionViewer);
    const { detail: { activity, referenceReports } } =
      await loadCharacterSessionActivity(state.character, sessionViewer);
    assert.equal(detail.character.lore.relations[0].summary, "기존 관계");
    assert.deepEqual(activity.map((row) => row.sessionId), [publicSession, "UNLINKED-LEGACY"]);
    assert.equal(activity[0].appearances[0].summary, "공개 행적");
    assert.equal(activity[0].report?.id, sessionViewer.isGuest ? undefined : "report-" + publicSession);
    assert.deepEqual(referenceReports, []);
    assert.doesNotMatch(JSON.stringify(detail), /PRIVATE-|GM-REPORT-ONLY|MASKED-TARGET|personnelRecordStatus/u);
    assert.deepEqual(state.queries, []);
    assert.deepEqual(state.reportRoles, sessionViewer.isGuest ? [] : [sessionViewer.role, sessionViewer.role]);
    if (sessionViewer.id === "owner") assert.equal(detail.clearance, "GM");
  }
});

test("신원과 성격의 개인별 제한과 관계 상대의 비공개 여부는 실제 등급으로 평가한다", async () => {
  seed();
  const owner = viewer("V", { id: "owner" });
  const identityLocked = makeCharacter({ clearanceOverrides: { identity: "GM" } });
  const profileLocked = makeCharacter({ clearanceOverrides: { profile: "GM" } });
  const lockedIdentity = await loadPersonnelDetail(identityLocked, owner);
  assert.deepEqual(lockedIdentity.character.lore.sessionAppearances.map((row) => row.sessionId), [publicSession]);
  assert.equal(lockedIdentity.character.lore.relations.length, 1);
  assert.equal(lockedIdentity.character.lore.personalityObservations.length, 4);
  assert.doesNotMatch(JSON.stringify(lockedIdentity), /PRIVATE-REFERENCE-ONLY/u);
  const lockedProfile = await loadPersonnelDetail(profileLocked, owner);
  assert.equal(lockedProfile.character.lore.sessionAppearances.length, 4);
  assert.equal(lockedProfile.character.lore.personalityObservations.length, 1);
  assert.equal(await loadPersonnelDetail(makeCharacter({ isPublic: false }), viewer("V")), null);
  const gmDetail = await loadPersonnelDetail(makeCharacter({ isPublic: false }), viewer("GM"));
  assert.ok(gmDetail.character.lore.sessionAppearances.some((row) => row.sessionId === unavailableSession));
  assert.deepEqual(gmDetail.character.lore.relations.map((row) => row.targetCodename), [
    knownTarget, knownTarget, hiddenTarget, maskedTarget,
  ]);
});

test("SSR과 API의 현재 세션 scope가 같은 경우만 Dossier query cache를 갱신한다", async () => {
  seed();
  const initialDetail = await loadPersonnelDetail(state.character, viewer("V"));
  const vOptions = usePersonnelByIdQuery("char-id", initialDetail);
  const queryClient = new QueryClient();
  queryClient.setQueryData(vOptions.queryKey, initialDetail);

  const assertFetch = mock.method(globalThis, "fetch", async (url, init) => {
    assert.equal(init.cache, "no-store");
    assert.match(url, /^\/api\/erp\/personnel\//u);
    const response = await GET(new Request("http://local.test" + url), { params: Promise.resolve({ id: "char-id" }) });
    assert.equal(response.headers.get("cache-control"), "private, no-store");
    return response;
  });
  try {
    state.session = { user: viewer("V") };
    const current = await queryClient.fetchQuery(vOptions);
    assert.deepEqual(current, JSON.parse(JSON.stringify(initialDetail)));
    await queryClient.invalidateQueries({ queryKey: personnelKeys.byId("char-id") });
    assert.equal(queryClient.getQueryState(vOptions.queryKey).isInvalidated, true);
    state.session = { user: viewer("A") };
    const downgraded = await queryClient.fetchQuery(vOptions);
    assert.equal(downgraded, null);
    assert.equal(queryClient.getQueryData(vOptions.queryKey), null);

    const basic = await loadPersonnelDetail(state.character, viewer("A"));
    const aOptions = usePersonnelByIdQuery("char-id", basic);
    assert.notDeepEqual(aOptions.queryKey, vOptions.queryKey);
    assert.equal(queryClient.getQueryData(aOptions.queryKey), undefined);
    const aResult = await queryClient.fetchQuery(aOptions);
    assert.doesNotMatch(JSON.stringify(aResult), /PRIVATE-MINI/u);
    state.session = null;
    assert.equal(await queryClient.fetchQuery(aOptions), null);
  } finally {
    queryClient.clear();
    assertFetch.mock.restore();
  }
});

test("보고서 조회 실패는 빈 활동과 구분하며, polling API는 오류를 반환한다", async () => {
  seed();
  const user = viewer("V");
  state.reportsUnavailable = true;
  state.session = { user };
  const history = await loadCharacterSessionActivity(state.character, user, { allowPartial: true });
  assert.equal(history.detail.historyUnavailable, true);
  assert.deepEqual(history.detail.activity.map((row) => row.sessionId), [publicSession, "UNLINKED-LEGACY"]);
  assert.deepEqual(history.detail.activity, history.publicActivity);
  const partial = await loadPersonnelDetail(state.character, user, { allowPartial: true });
  assert.equal(partial.historyUnavailable, true);
  assert.equal(usePersonnelByIdQuery("char-id", partial).refetchOnMount, true);
  const response = await GET(new Request("http://local.test/api/erp/personnel/char-id"), {
    params: Promise.resolve({ id: "char-id" }),
  });
  assert.equal(response.status, 500);
  assert.deepEqual(await response.json(), { error: "신원조회 상세 조회 실패" });
});

test("두 상세의 보고서 링크는 명시적 참조 전용과 문서·인물 행 누락을 구분한다", async () => {
  seed();
  const archivedSession = "LEGACY-ARCHIVE-WITHOUT-PROJECTION";
  const publicReference = "PUBLIC-REFERENCE";
  state.character.lore.appearsInEvents.push(archivedSession);
  state.reports.push(
    report(missingDocumentSession, "V"),
    report(missingEntrySession, "V"),
    report(archivedSession, "V"),
    report(publicReference, "U"),
  );
  state.documents.push({
    _id: missingEntrySession,
    minRole: "V",
    entries: [{ codename: "DIFFERENT-PERSON" }],
    referenceOnlyCodenames: ["DIFFERENT-REFERENCE"],
  });
  const context = { params: Promise.resolve({ id: "char-id" }) };
  const request = new Request("http://local.test/api/erp/personnel/char-id");
  const expected = [
    [referenceSession, "reference-only"],
    [missingDocumentSession, "pending-review"],
    [missingEntrySession, "pending-review"],
    [publicReference, undefined],
  ];
  for (const role of ["V", "GM"]) {
    state.session = { user: viewer(role) };
    const dossier = await (await GET(request, context)).json();
    const activity = await (await GET_ACTIVITY(request, context)).json();
    const dossierActivity = buildPersonnelActivity(dossier.character.lore, dossier.relatedReports);
    assert.deepEqual(JSON.parse(JSON.stringify(dossierActivity)), activity.activity);
    assert.ok(dossierActivity.some((row) => row.sessionId === archivedSession));
    const referenceReports = findPersonnelReferenceReports(dossierActivity, dossier.relatedReports);
    assert.deepEqual(referenceReports, activity.referenceReports);
    assert.deepEqual(referenceReports.map((row) => [row.sessionId, row.personnelRecordStatus]), expected);
    assert.doesNotMatch(JSON.stringify(activity), /OTHER-REFERENCE|DIFFERENT-|minRole|personalityObservations/u);
  }
  state.session = { user: viewer("A") };
  const lower = await (await GET_ACTIVITY(request, context)).json();
  assert.doesNotMatch(JSON.stringify(lower), /PRIVATE-|personnelRecordStatus/u);
  state.session = { user: viewer("U", { isGuest: true }) };
  const guest = await (await GET_ACTIVITY(request, context)).json();
  assert.deepEqual(guest.referenceReports, []);
});

test("보고서가 U로 공개되어도 V·GM에게만 기존 인물 기록 판정을 표시한다", async () => {
  seed();
  const activitySession = memberSessions[0];
  const ordinarySession = "PUBLIC-REPORT-WITHOUT-PERSONNEL-RECORD";
  state.reports.find((row) => row.sessionId === referenceSession).minRole = "U";
  state.reports.find((row) => row.sessionId === activitySession).minRole = "U";
  state.reports.push(report(ordinarySession, "U"));
  const context = { params: Promise.resolve({ id: "char-id" }) };
  const request = new Request("http://local.test/api/erp/personnel/char-id");

  for (const role of ["V", "GM", "A", "U"]) {
    state.session = { user: viewer(role, { id: role === "A" ? "owner" : "viewer" }) };
    const canSeePrivateRecords = role === "V" || role === "GM";
    const readsBefore = state.queries.length;
    const dossier = await (await GET(request, context)).json();
    const activity = await (await GET_ACTIVITY(request, context)).json();

    for (const reports of [dossier.relatedReports, activity.referenceReports]) {
      const reference = reports.find((row) => row.sessionId === referenceSession);
      assert.equal(reference.id, "report-" + referenceSession);
      assert.equal(reference.personnelRecordStatus, canSeePrivateRecords ? "reference-only" : undefined);
      const ordinary = reports.find((row) => row.sessionId === ordinarySession);
      assert.equal(ordinary.id, "report-" + ordinarySession);
      assert.equal(ordinary.personnelRecordStatus, undefined);
    }

    const lore = dossier.character.lore;
    assert.equal(lore.personalityObservations?.some((row) => row.sessionId === activitySession) ?? false, canSeePrivateRecords);
    assert.equal(lore.relations.some((row) => row.sourceEvent === activitySession), canSeePrivateRecords);
    assert.equal(activity.activity.some((row) => row.sessionId === activitySession), canSeePrivateRecords);
    if (!canSeePrivateRecords) {
      assert.equal(state.queries.length, readsBefore);
      assert.equal(activity.referenceReports.find((row) => row.sessionId === activitySession).id, "report-" + activitySession);
    }
  }
});

test("캐릭터 행적 캐시는 새 기록과 보고서 제한을 재조회하고 접근 거부 응답에서 기록을 지운다", async () => {
  seed();
  state.session = { user: viewer("V") };
  const initial = await loadCharacterSessionActivity(state.character, state.session.user, { allowPartial: true });
  const options = useCharacterSessionActivityQuery("char-id", initial.detail);
  const client = new QueryClient();
  const fetchActivity = mock.method(globalThis, "fetch", async (url, init) => {
    assert.equal(url, "/api/erp/personnel/char-id/activity");
    assert.equal(init.cache, "no-store");
    const response = await GET_ACTIVITY(new Request("http://local.test" + url), {
      params: Promise.resolve({ id: "char-id" }),
    });
    assert.equal(response.headers.get("cache-control"), "private, no-store");
    return response;
  });
  try {
    const previous = await client.fetchQuery(options);
    assert.ok(previous.activity.some((row) => row.sessionId === memberSessions[0]));
    assert.deepEqual(initial.publicActivity.map((row) => row.sessionId), [publicSession, "UNLINKED-LEGACY"]);
    assert.doesNotMatch(JSON.stringify(initial.publicActivity), /PRIVATE-/u);
    assert.equal(options.refetchInterval, 60_000);

    state.reports.find((row) => row.sessionId === memberSessions[0]).minRole = "GM";
    state.reports.push(report(missingDocumentSession, "V"));
    const updated = await client.fetchQuery(options);
    assert.doesNotMatch(JSON.stringify(updated), new RegExp(memberSessions[0], "u"));
    assert.equal(updated.referenceReports.find((row) => row.sessionId === missingDocumentSession).personnelRecordStatus, "pending-review");

    state.documents.push({
      _id: missingDocumentSession,
      minRole: "V",
      entries: [{
        codename: "SUBJECT",
        appearance: { sessionId: missingDocumentSession, role: "회상", summary: "새로 확인된 개인 기록" },
      }],
    });
    const completed = await client.fetchQuery(options);
    assert.equal(completed.activity.find((row) => row.sessionId === missingDocumentSession).appearances[0].role, "회상");
    assert.ok(completed.referenceReports.every((row) => row.sessionId !== missingDocumentSession));

    state.session = { user: viewer("A") };
    const lower = await loadCharacterSessionActivity(state.character, state.session.user);
    assert.notDeepEqual(useCharacterSessionActivityQuery("char-id", lower.detail).queryKey, options.queryKey);
    assert.equal(await client.fetchQuery(options), null);
    state.reportsUnavailable = true;
    assert.equal(await client.fetchQuery(options), null);
    state.reportsUnavailable = false;

    state.session = { user: viewer("V") };
    state.character.isPublic = false;
    assert.equal(await client.fetchQuery(options), null);
    state.character.isPublic = true;
    state.session = null;
    assert.equal(await client.fetchQuery(options), null);
  } finally {
    client.clear();
    fetchActivity.mock.restore();
  }
});

test("같은 회차의 새 행적과 기존 행적을 둘 다 보여주며 사망과 미기록을 구분한다", () => {
  const first = { sessionId: publicSession, role: "참여", summary: "기존 행적" };
  const second = { sessionId: publicSession, role: "회상", summary: "별도 기록" };
  const rows = buildPersonnelActivity({
    appearsInEvents: [publicSession, publicSession],
    sessionAppearances: [first, second, { ...first }],
  }, []);
  assert.deepEqual(rows.map((row) => row.appearances), [[first, second]]);
  const confirmedAt = "2026-07-12T00:00:00.000Z";
  assert.deepEqual(getPersonnelLifeStatus("DECEASED", confirmedAt), {
    label: "DECEASED", deceased: true, confirmedAt,
  });
  assert.deepEqual(getPersonnelLifeStatus(undefined, confirmedAt), { label: "미기록", deceased: false });
});

test("작전 보고서 날짜가 있는 행적은 최신순이고 날짜 미상 행적 순서는 유지된다", () => {
  const activity = buildPersonnelActivity({
    appearsInEvents: ["UNKNOWN-FIRST", "OLDER", "INVALID-DATE", "NEWEST", "UNKNOWN-LAST"],
  }, [
    { ...report("OLDER", "U"), createdAt: new Date("2026-05-22T10:00:00Z") },
    { ...report("INVALID-DATE", "U"), createdAt: "invalid" },
    { ...report("NEWEST", "V"), createdAt: "2026-12-01T10:00:00Z" },
  ]);
  assert.deepEqual(activity.map((row) => row.sessionId), [
    "NEWEST", "OLDER", "UNKNOWN-FIRST", "INVALID-DATE", "UNKNOWN-LAST",
  ]);
});

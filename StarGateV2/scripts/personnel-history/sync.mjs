import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";
import { MongoClient } from "mongodb";
import {
  dossierPersonalityObservationSchema,
  dossierRelationSchema,
  dossierSessionAppearanceSchema,
} from "@stargate/shared-db/schemas";

const collectionName = "personnel_session_records";

function requireUnique(values, label) {
  assert.equal(new Set(values).size, values.length, `${label} 중복`);
}

function requireKeys(value, supported) {
  for (const key of Object.keys(value)) assert.ok(supported.includes(key), `지원하지 않는 필드: ${key}`);
}

// 원문 쪽수는 검토 파일에 남긴다. 두 화면에는 검증된 인물 기록만 전달한다.
export function prepareRecord(manifest) {
  requireKeys(manifest, ["sessionId", "minRole", "entries", "referenceOnly"]);
  const { sessionId, minRole, entries, referenceOnly = [] } = manifest;
  assert.equal(minRole, "V");
  assert.ok(typeof sessionId === "string" && sessionId.trim() === sessionId && sessionId.length > 0);
  assert.ok(Array.isArray(entries) && entries.length > 0);
  const observationIds = [];
  const records = entries.map((entry) => {
    requireKeys(entry, ["codename", "sourcePages", "appearance", "observations", "relations"]);
    const { codename, sourcePages, appearance, observations, relations } = entry;
    assert.ok(typeof codename === "string" && codename.trim() === codename && codename.length > 0);
    assert.match(sourcePages, /\d/u, `${codename} 원문 쪽수 필요`);
    const checked = { codename, appearance: dossierSessionAppearanceSchema.strict().parse(appearance) };
    assert.equal(checked.appearance.sessionId, sessionId);
    assert.ok(checked.appearance.sourceLabel);
    assert.equal(checked.appearance.reportId, undefined, "보고서 주소는 현재 열람권으로 결정합니다.");
    if (observations) {
      checked.observations = observations.map((observation) => dossierPersonalityObservationSchema.strict().parse(observation));
      for (const observation of checked.observations) {
        assert.equal(observation.sessionId, sessionId);
        observationIds.push(observation.id.toLowerCase());
      }
    }
    if (relations) {
      checked.relations = relations.map((relation) => dossierRelationSchema.strict().parse(relation));
      for (const relation of checked.relations) {
        assert.equal(relation.sourceEvent, sessionId);
        assert.equal(relation.confidence, "confirmed");
        assert.notEqual(relation.targetCodename, codename);
        assert.equal(relation.targetId, undefined, "대상 링크는 현재 신원 열람권으로 결정합니다.");
      }
      requireUnique(checked.relations.map((relation) => relation.targetCodename), `${codename} 관계`);
    }
    return checked;
  });
  for (const ref of referenceOnly) {
    requireKeys(ref, ["codename", "reason"]);
    assert.ok(ref.codename?.trim() && ref.reason?.trim(), "관련 보고서만 연결할 근거 필요");
  }
  const referenceOnlyCodenames = referenceOnly.map((ref) => ref.codename);
  const codes = [...records.map((entry) => entry.codename), ...referenceOnlyCodenames];
  requireUnique(codes, "회차별 신원");
  requireUnique(observationIds, "성격 관찰");
  for (const entry of records) {
    for (const relation of entry.relations ?? []) {
      assert.ok(codes.includes(relation.targetCodename), `회차의 연결 대상에 없는 관계: ${relation.targetCodename}`);
    }
  }
  return { doc: { _id: sessionId, minRole, entries: records, referenceOnlyCodenames }, codes };
}

// 묶음 전체를 먼저 대조한다. 같은 원본은 무변경, 기존 값이 다르면 묶음 전체를 보존한다.
export async function syncPersonnelHistory(db, client, manifests, execute = false) {
  const planned = manifests.map(prepareRecord);
  assert.ok(planned.length > 0);
  requireUnique(planned.map(({ doc }) => doc._id), "회차");
  const records = db.collection(collectionName);
  async function inspect(session) {
    const missing = [];
    for (const { doc, codes } of planned) {
      const report = await db.collection("session_reports").findOne({ sessionId: doc._id }, {
        session, projection: { minRole: 1, relatedPersonnelCodenames: 1 },
      });
      // 원본이 공개되어도 인물 기록에는 검토 당시의 V 등급을 적용한다.
      assert.ok(report?.minRole === "U" || report?.minRole === "V", `${doc._id} 원본 보고서 열람 등급`);
      assert.deepEqual([...(report.relatedPersonnelCodenames ?? [])].sort(), [...codes].sort(), `${doc._id} 인물 연결 범위`);
      const characters = await db.collection("characters").find({ codename: { $in: codes } }, {
        session, projection: { codename: 1 },
      }).toArray();
      assert.deepEqual(characters.map((c) => c.codename).sort(), [...codes].sort(), `${doc._id} 실제 신원`);
      const current = await records.findOne({ _id: doc._id }, { session });
      if (!current) missing.push(doc);
      else assert.deepEqual(current, doc, `${doc._id} 기존 인물 기록과 충돌`);
    }
    return missing;
  }
  if (!execute) return (await inspect()).map((doc) => doc._id);
  return client.withSession((session) => session.withTransaction(async () => {
    const missing = await inspect(session);
    if (missing.length) await records.insertMany(missing, { session });
    return missing.map((doc) => doc._id);
  }, { readPreference: "primary", writeConcern: { w: "majority" } }));
}

async function main() {
  const [file, ...options] = process.argv.slice(2);
  assert.ok(file && !file.startsWith("-") && options.every((opt) => opt === "--execute"), "sync.mjs <검토 JSON> [--execute]");
  const manifests = JSON.parse(await readFile(file, "utf8"));
  const execute = options.includes("--execute");
  const dbName = process.env.DB_NAME ?? process.env.MONGODB_DB_NAME;
  if (process.env.DB_NAME && process.env.MONGODB_DB_NAME) assert.equal(process.env.DB_NAME, process.env.MONGODB_DB_NAME);
  assert.ok(dbName && process.env.MONGODB_URI, "대상 DB 설정 필요");
  const client = new MongoClient(process.env.MONGODB_URI, { serverSelectionTimeoutMS: 5000 });
  try {
    const affected = await syncPersonnelHistory(client.db(dbName), client, manifests, execute);
    if (execute) assert.deepEqual(await syncPersonnelHistory(client.db(dbName), client, manifests), []);
    console.log(JSON.stringify({ mode: execute ? "apply" : "dry-run", sessions: manifests.length, affected }));
  } finally {
    await client.close();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error) => {
    // 접속 문자열과 비공개 문서를 오류 출력에 싣지 않는다.
    console.error(error instanceof assert.AssertionError ? error.message.split("\n")[0] : error.name);
    process.exitCode = 1;
  });
}

import assert from "node:assert/strict";
import test from "node:test";
import { prepareRecord, syncPersonnelHistory } from "./sync.mjs";

const manifest = {
  sessionId: "PRIVATE-EPISODE",
  minRole: "V",
  entries: [{
    codename: "FIELD",
    sourcePages: "4–5",
    appearance: { sessionId: "PRIVATE-EPISODE", role: "현장", summary: "현장팀으로 파견됐다.", sourceLabel: "파견 기록" },
  }],
  referenceOnly: [{ codename: "REFERENCE", reason: "이전 회차 회상에서 이름만 언급." }],
};

test("의도적으로 참조만 남긴 신원과 누락된 인물을 구분한다", () => {
  const { doc, codes } = prepareRecord(manifest);
  assert.deepEqual(codes, ["FIELD", "REFERENCE"]);
  assert.deepEqual(doc.entries.map((e) => e.codename), ["FIELD"]);
  assert.deepEqual(doc.referenceOnlyCodenames, ["REFERENCE"]);
  assert.equal("sourcePages" in doc.entries[0], false);
});

test("한 인물을 출현과 단순 참조에 중복 분류하거나 타 회차·공개 기록을 넣지 않는다", () => {
  assert.throws(() => prepareRecord({ ...manifest, referenceOnly: [{ codename: "FIELD", reason: "중복" }] }), /중복/);
  assert.throws(() => prepareRecord({ ...manifest, minRole: "U" }));
  const wrong = structuredClone(manifest);
  wrong.entries[0].appearance.sessionId = "OTHER";
  assert.throws(() => prepareRecord(wrong));
});

test("등록 계획은 보고서의 관련 인물 모두에 행적 또는 참조 사유가 있어야 통과한다", async () => {
  const db = { collection: (name) => {
    assert.equal(["personnel_session_records", "session_reports"].includes(name), true);
    return { findOne: () => ({ minRole: "V", relatedPersonnelCodenames: ["FIELD", "REFERENCE", "OMITTED"] }) };
  } };
  await assert.rejects(syncPersonnelHistory(db, null, [manifest]), /인물 연결 범위/);
});

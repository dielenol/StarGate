import assert from "node:assert/strict";
import test from "node:test";

const { buildOperationReportNumbering } = await import(
  "../session-report.ts"
);

const createdAt = "2026-07-12T00:00:00.000Z";

test("여러 자리 회차의 저장 번호와 첫 회차를 구분한다", () => {
  const reports = [
    { sessionId: "SERIES-10", sessionTitle: "작전 보고서 S1E10", reportNumber: "10", createdAt },
    { sessionId: "SERIES-1", sessionTitle: "작전 보고서 S1E1", createdAt },
  ];
  const rows = buildOperationReportNumbering(reports);
  assert.deepEqual(rows.map(({ number }) => number), ["01", "10"]);
});

test("저장 번호가 있는 정규·미니 보고서는 등록일과 상관없이 각 시리즈에 정렬된다", () => {
  const report = (sessionId, reportNumber, day) => ({
    sessionId, reportNumber, sessionTitle: "예시 작전", createdAt: new Date(2026, 0, day),
  });
  const rows = buildOperationReportNumbering([
    report("EXAMPLE-B", "MINI09", 1),
    report("NOSB-MINI-LULLABY-PART2", undefined, 7),
    report("EXAMPLE-A", "MINI08", 2),
    report("EXAMPLE-C", "10", 3),
    report("NOSB-S1E9-NOVUS-ORDO-PART2", undefined, 5),
    report("EXAMPLE-D", undefined, 1),
  ]);
  assert.deepEqual(rows.map(({ number }) => number), ["09.5", "10", "MINI07.5", "MINI08", "MINI09", "11"]);
});

test("마가렛 회수 1부는 정규 08이고 정규와 미니 사이에 정렬한다", () => {
  const previous = {
    sessionId: "NOSB-S1E7-DESIRE-PART2",
    sessionTitle: "욕구 2부",
    createdAt,
  };
  const current = {
    sessionId: "NOSB-S1E8-MARGARET-RECOVERY-PART1",
    sessionTitle: "작전 보고서 S1E8: 마가렛 회수 1부",
    createdAt,
  };
  const mini = {
    sessionId: "NOSB-MINI-LULLABY-PART2",
    sessionTitle: "빈 창고의 자장가 2부",
    createdAt,
  };
  const legacy = { ...current, sessionId: "LEGACY-RECOVERY" };
  const later = {
    ...current,
    sessionId: "LATER-RECOVERY",
    sessionTitle: "마가렛 회수 part 10",
    reportNumber: "10",
  };

  const numbered = buildOperationReportNumbering([mini, current, previous]);

  assert.deepEqual(
    numbered.map(({ number }) => number),
    ["07.5", "08", "MINI07.5"],
  );
  assert.equal(numbered[1]?.series, "regular");
  assert.equal(buildOperationReportNumbering([legacy])[0]?.number, "08");
  assert.equal(buildOperationReportNumbering([later])[0]?.number, "10");
});

test("마가렛 회수 2부는 정규 08.5로 08 다음, 미니 앞에 정렬한다", () => {
  const reports = [
    { sessionId: "NOSB-MINI-LULLABY-PART2", sessionTitle: "빈 창고의 자장가 2부", createdAt },
    { sessionId: "NOSB-S1E8-MARGARET-RECOVERY-PART2", sessionTitle: "후속 기록", createdAt },
    { sessionId: "NOSB-S1E8-MARGARET-RECOVERY-PART1", sessionTitle: "마가렛 회수 1부", createdAt },
    { sessionId: "NOSB-MINI-S1E1-NEW-DUBLIN", sessionTitle: "뉴 더블린", createdAt },
    { sessionId: "NOSB-S1E7-DESIRE-PART2", sessionTitle: "욕구 2부", createdAt },
  ];

  assert.deepEqual(
    buildOperationReportNumbering(reports).map(({ number, series, sequence }) =>
      [number, series, sequence],
    ),
    [
      ["07.5", "regular", 7.5],
      ["08", "regular", 8],
      ["08.5", "regular", 8.5],
      ["MINI01", "mini", 1],
      ["MINI07.5", "mini", 7.5],
    ],
  );
});

test("마가렛과 마거렛 제목은 실제 회차에 해당할 때만 분할 번호를 찾는다", () => {
  for (const [sessionTitle, expected] of [
    ["마가렛 회수 2부", "08.5"],
    ["마거렛 회수 PART 2", "08.5"],
    ["마거렛 회수 1부", "08"],
    ["마가렛 회수 12부", "12"],
    ["마거렛 회수 part 20", "12"],
  ]) {
    const [result] = buildOperationReportNumbering([
      { sessionId: "LEGACY-RECOVERY", sessionTitle, createdAt, reportNumber: "12" },
    ]);
    assert.equal(result.number, expected, sessionTitle);
  }
});

test("노부스 오르도 1·2부는 08.5 다음, 미니 이전에 정규 09·09.5로 표시한다", () => {
  const current = {
    sessionId: "NOSB-S1E9-NOVUS-ORDO-PART1",
    sessionTitle: "작전 보고서 S1E9: 노부스 오르도 1부",
    createdAt,
  };
  const previous = {
    sessionId: "NOSB-S1E8-MARGARET-RECOVERY-PART2",
    sessionTitle: "마가렛 회수 2부",
    createdAt,
  };
  const mini = {
    sessionId: "NOSB-MINI-S1E1-NEW-DUBLIN",
    sessionTitle: "뉴 더블린",
    createdAt,
  };
  const next = {
    sessionId: "NOSB-S1E9-NOVUS-ORDO-PART2",
    sessionTitle: "노부스 오르도 후속 기록",
    createdAt,
  };

  assert.deepEqual(
    buildOperationReportNumbering([mini, next, current, previous]).map(
      ({ number, series }) => [number, series],
    ),
    [["08.5", "regular"], ["09", "regular"], ["09.5", "regular"], ["MINI01", "mini"]],
  );
  const legacy = { ...current, sessionId: "LEGACY-S1E9-PART1" };
  assert.equal(buildOperationReportNumbering([legacy])[0]?.number, "09");
});

test("S1E9 이전 문서도 정확한 2부 표기에서만 09.5를 찾는다", () => {
  for (const [sessionTitle, expected] of [
    ["S1E9 노부스 오르도 2부", "09.5"],
    ["S1E9 Novus Ordo PART 2", "09.5"],
    ["S1E9 노부스 오르도 12부", "12"],
    ["S1E9 Novus Ordo part 20", "12"],
  ]) {
    const [report] = buildOperationReportNumbering([
      { sessionId: "LEGACY-S1E9", sessionTitle, createdAt, reportNumber: "12" },
    ]);
    assert.equal(report.number, expected, sessionTitle);
  }
});

test("S1E5 악 2부를 정규 보고서 05.5로 고정한다", () => {
  const reports = [
    {
      sessionId: "NOSB-S1E5-EVIL-PART1",
      sessionTitle: "작전 보고서 S1E5: 악 1부",
      createdAt: "2026-06-28T00:00:00.000Z",
    },
    {
      sessionId: "NOSB-S1E5-EVIL-PART2",
      sessionTitle: "작전 보고서 S1E5: 악 2부",
      createdAt,
    },
  ];

  const numbering = buildOperationReportNumbering(reports);

  assert.equal(
    numbering.find(
      ({ report }) => report.sessionId === "NOSB-S1E5-EVIL-PART1",
    )?.number,
    "05",
  );
  assert.equal(
    numbering.find(
      ({ report }) => report.sessionId === "NOSB-S1E5-EVIL-PART2",
    )?.number,
    "05.5",
  );
});

test("세션 ID가 달라도 S1E5 악 part 2 제목은 05.5 fallback을 쓴다", () => {
  const report = {
    sessionId: "LEGACY-EVIL-PART2",
    sessionTitle: "S1E5 악 part 2",
    createdAt,
  };

  const numbering = buildOperationReportNumbering([report]);

  assert.equal(numbering[0]?.number, "05.5");
});

test("S1E6 변곡점 1부를 정규 보고서 06으로 고정한다", () => {
  const reports = [
    {
      sessionId: "NOSB-S1E5-EVIL-PART2",
      sessionTitle: "작전 보고서 S1E5: 악 2부",
      createdAt: "2026-07-12T00:00:00.000Z",
    },
    {
      sessionId: "NOSB-S1E6-TURNING-POINT-PART1",
      sessionTitle: "작전 보고서 S1E6: 변곡점 1부",
      createdAt: "2026-07-26T00:00:00.000Z",
    },
    {
      sessionId: "NOSB-MINI-S1E1-NEW-DUBLIN",
      sessionTitle: "작전 보고서 MINI01: 뉴 더블린",
      createdAt: "2026-03-01T00:00:00.000Z",
    },
  ];

  const numbering = buildOperationReportNumbering(reports);

  assert.deepEqual(
    numbering.map(({ number }) => number),
    ["05.5", "06", "MINI01"],
  );
});

test("세션 ID가 달라도 변곡점 part 1 제목은 06 fallback을 쓴다", () => {
  const report = {
    sessionId: "LEGACY-TURNING-POINT-PART1",
    sessionTitle: "S1E6 변곡점 part 1",
    createdAt,
  };

  const numbering = buildOperationReportNumbering([report]);

  assert.equal(numbering[0]?.number, "06");
});

test("S1E6 변곡점 2부를 정규 보고서 06.5로 고정한다", () => {
  const reports = [
    {
      sessionId: "NOSB-S1E6-TURNING-POINT-PART1",
      sessionTitle: "작전 보고서 S1E6: 변곡점 1부",
      createdAt: "2026-07-26T00:00:00.000Z",
    },
    {
      sessionId: "NOSB-S1E6-TURNING-POINT-PART2",
      sessionTitle: "작전 보고서 S1E6: 변곡점 2부",
      createdAt: "2026-08-09T00:00:00.000Z",
    },
    {
      sessionId: "NOSB-MINI-S1E1-NEW-DUBLIN",
      sessionTitle: "작전 보고서 MINI01: 뉴 더블린",
      createdAt: "2026-03-01T00:00:00.000Z",
    },
  ];

  const numbering = buildOperationReportNumbering(reports);

  assert.deepEqual(
    numbering.map(({ number }) => number),
    ["06", "06.5", "MINI01"],
  );
});

test("세션 ID가 달라도 변곡점 part 2 제목은 06.5 fallback을 쓴다", () => {
  const report = {
    sessionId: "LEGACY-TURNING-POINT-PART2",
    sessionTitle: "S1E6 변곡점 part 2",
    createdAt,
  };

  const numbering = buildOperationReportNumbering([report]);

  assert.equal(numbering[0]?.number, "06.5");
});

test("S1E7 욕구 1부를 정규 보고서 07로 고정한다", () => {
  const reports = [
    {
      sessionId: "NOSB-S1E6-TURNING-POINT-PART2",
      sessionTitle: "작전 보고서 S1E6: 변곡점 2부",
      createdAt: "2026-08-09T00:00:00.000Z",
    },
    {
      sessionId: "NOSB-S1E7-DESIRE-PART1",
      sessionTitle: "작전 보고서 S1E7: 욕구 1부",
      createdAt: "2026-08-23T00:00:00.000Z",
    },
    {
      sessionId: "NOSB-MINI-S1E1-NEW-DUBLIN",
      sessionTitle: "작전 보고서 MINI01: 뉴 더블린",
      createdAt: "2026-03-01T00:00:00.000Z",
    },
  ];

  const numbering = buildOperationReportNumbering(reports);

  assert.deepEqual(
    numbering.map(({ number }) => number),
    ["06.5", "07", "MINI01"],
  );
});

test("세션 ID가 달라도 욕구 part 1 제목은 07 fallback을 쓴다", () => {
  const report = {
    sessionId: "LEGACY-DESIRE-PART1",
    sessionTitle: "S1E7 욕구 part 1",
    createdAt,
  };

  const numbering = buildOperationReportNumbering([report]);

  assert.equal(numbering[0]?.number, "07");
});

test("로맨티드를 미니 시리즈 다섯 번째 보고서로 고정한다", () => {
  const reports = [
    {
      sessionId: "NOSB-MINI-HWAYANGYEONHWA",
      sessionTitle: "작전 보고서 MINI04: 화양연화",
      createdAt: "2026-06-09T00:00:00.000Z",
    },
    {
      sessionId: "NOSB-MINI-ROMANTID",
      sessionTitle: "작전 보고서 MINI05: 로맨티드",
      createdAt: "2026-07-19T00:00:00.000Z",
    },
  ];

  const numbering = buildOperationReportNumbering(reports);

  assert.deepEqual(
    numbering.map(({ number }) => number),
    ["MINI04", "MINI05"],
  );
});

test("세션 ID가 달라도 로맨티드 제목은 MINI05 fallback을 쓴다", () => {
  const report = {
    sessionId: "LEGACY-ROMANTID",
    sessionTitle: "Romantid 미니세션",
    createdAt,
  };

  const numbering = buildOperationReportNumbering([report]);

  assert.equal(numbering[0]?.number, "MINI05");
});

test("전사의 탄생을 미니 시리즈 여섯 번째 보고서로 고정한다", () => {
  const reports = [
    {
      sessionId: "NOSB-MINI-ROMANTID",
      sessionTitle: "작전 보고서 MINI05: 로맨티드",
      createdAt: "2026-07-19T00:00:00.000Z",
    },
    {
      sessionId: "NOSB-MINI-NEVED",
      sessionTitle: "작전 보고서 MINI06: 전사의 탄생",
      createdAt: "2026-07-30T00:00:00.000Z",
    },
  ];

  const numbering = buildOperationReportNumbering(reports);

  assert.deepEqual(
    numbering.map(({ number }) => number),
    ["MINI05", "MINI06"],
  );
});

test("세션 ID가 달라도 네베드·전사의 탄생 제목은 MINI06 fallback을 쓴다", () => {
  const reports = [
    {
      sessionId: "LEGACY-NEVED-MINI",
      sessionTitle: "키아나 미니세션 전사의 탄생",
      createdAt,
    },
    {
      sessionId: "LEGACY-NEVED-NAME",
      sessionTitle: "네베드 미니세션",
      createdAt,
    },
  ];

  const numbering = buildOperationReportNumbering(reports);

  assert.deepEqual(
    numbering.map(({ number }) => number),
    ["MINI06", "MINI06"],
  );
});

test("미니 표기가 없는 네베드 정규 보고서는 MINI06 fallback을 쓰지 않는다", () => {
  const report = {
    sessionId: "LEGACY-NEVED-MAIN",
    sessionTitle: "네베드 작전 기록",
    createdAt,
  };

  const numbering = buildOperationReportNumbering([report]);

  assert.equal(numbering[0]?.number, "01");
});

test("빈 창고의 자장가 분할 기록은 정규 07과 별도 미니 순서를 유지한다", () => {
  const reports = [
    { sessionId: "NOSB-MINI-LULLABY-PART2", sessionTitle: "자장가 후반", createdAt },
    { sessionId: "NOSB-S1E7-DESIRE-PART1", sessionTitle: "욕구 1부", createdAt },
    { sessionId: "NOSB-MINI-NEVED", sessionTitle: "전사의 탄생", createdAt },
    { sessionId: "NOSB-MINI-LULLABY-PART1", sessionTitle: "자장가 전반", createdAt },
  ];

  assert.deepEqual(
    buildOperationReportNumbering(reports).map(({ number, series }) => [number, series]),
    [["07", "regular"], ["MINI06", "mini"], ["MINI07", "mini"], ["MINI07.5", "mini"]],
  );
});

test("빈창고·빈 창고의 자장가와 part 표기의 제목을 같은 미니 분할 번호로 읽는다", () => {
  for (const [sessionTitle, expected] of [
    ["빈창고 자장가 1부", "MINI07"],
    ["빈 창고의 자장가 PART 2", "MINI07.5"],
  ]) {
    const [result] = buildOperationReportNumbering([
      { sessionId: "LEGACY-LULLABY", sessionTitle, createdAt },
    ]);
    assert.equal(result.number, expected);
    assert.equal(result.series, "mini");
  }
});

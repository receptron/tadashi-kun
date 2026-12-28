import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { splitArticles } from "../src/core/articles.js";
import { buildPermissionPrompt, permissionPayload } from "../src/core/permissionExtraction.js";
import { permissionConsentLines } from "../src/core/permissionPreview.js";
import type { Formalization } from "../src/core/schema.js";
import { splitSections } from "../src/core/sections.js";
import { analyze } from "../src/core/solve.js";
import { run, stateOf } from "./permissionsStepFakes.js";

const formalization: Formalization = {
  entity: "出張",
  quantities: [
    { id: "Fare", label: "交通費", unit: "円" },
    { id: "Days", label: "申請から出発までの日数", unit: "日" },
  ],
  predicates: [
    { id: "Remote", label: "在宅勤務する" },
    {
      id: "FareOver",
      label: "交通費が3万円を超える",
      comparison: { quantity: "Fare", operator: ">", value: 30000 },
    },
    {
      id: "EarlyEnough",
      label: "7日前までに申請した",
      comparison: { quantity: "Days", operator: ">=", value: 7 },
    },
    { id: "Training", label: "研修中である" },
  ],
  rules: [],
  assumptions: [],
  limitations: [],
};

const articles = splitArticles(
  "第1条 甲は申請する。\n第2条 乙は承認する。\n第3条 丙は報告する。\n第4条 丁は保管する。",
);
const answer = {
  questionId: "q1",
  articles: ["第4条"],
  question: "保管は誰が？",
  answer: "丁",
};

// Written out by hand, not derived from the code under test.
const SENT_PREDICATES = [
  { id: "Remote", label: "在宅勤務する" },
  { id: "FareOver", label: "交通費が3万円を超える（交通費 > 30000円）" },
  { id: "EarlyEnough", label: "7日前までに申請した（申請から出発までの日数 ≥ 7日）" },
  { id: "Training", label: "研修中である" },
];
const SENT_QUANTITIES = [
  { id: "Fare", label: "交通費", unit: "円" },
  { id: "Days", label: "申請から出発までの日数", unit: "日" },
];
const EXPECTED_SENT = [
  {
    entity: "出張",
    section: { number: 1, total: 2 },
    predicates: SENT_PREDICATES,
    quantities: SENT_QUANTITIES,
    articles: [
      { number: 1, label: "第1条", line: "第1条 甲は申請する。" },
      { number: 2, label: "第2条", line: "第2条 乙は承認する。" },
    ],
    answers: [],
  },
  {
    entity: "出張",
    section: { number: 2, total: 2 },
    predicates: SENT_PREDICATES,
    quantities: SENT_QUANTITIES,
    articles: [
      { number: 1, label: "第3条", line: "第3条 丙は報告する。" },
      { number: 2, label: "第4条", line: "第4条 丁は保管する。" },
    ],
    answers: [{ question: "保管は誰が？", answer: "丁", articles: ["第4条"] }],
  },
];
const SHOWN_PREDICATES = [
  "  述語:",
  "    Remote: 在宅勤務する",
  "    FareOver: 交通費が3万円を超える（交通費 > 30000円）",
  "    EarlyEnough: 7日前までに申請した（申請から出発までの日数 ≥ 7日）",
  "    Training: 研修中である",
];
const SHOWN_QUANTITIES = [
  "  量:",
  "    Fare: 交通費（単位「円」）",
  "    Days: 申請から出発までの日数（単位「日」）",
];

const payloads = [
  permissionPayload(formalization, articles.slice(0, 2), [], { index: 0, total: 2 }),
  permissionPayload(formalization, articles.slice(2), [answer], { index: 1, total: 2 }),
];

describe("two sections mixing compared and plain properties", () => {
  it("send exactly the expected object in each request", () => {
    assert.deepEqual(
      payloads.map((payload): unknown => JSON.parse(buildPermissionPrompt(payload).user)),
      EXPECTED_SENT,
    );
  });

  it("show exactly the expected properties for each request before asking", () => {
    const shown = permissionConsentLines(payloads);
    const starts = shown.flatMap((line, index) => (line === "  述語:" ? [index] : []));
    // Each list runs to the next request's heading, or to the end.
    const ends = starts.map((start) => {
      const next = shown.findIndex(
        (line, index) => index > start && line.startsWith("問い合わせ "),
      );
      return next === -1 ? shown.length : next;
    });
    assert.deepEqual(
      starts.map((start, index) => shown.slice(start, ends[index])),
      [
        [...SHOWN_PREDICATES, ...SHOWN_QUANTITIES],
        [...SHOWN_PREDICATES, ...SHOWN_QUANTITIES],
      ],
    );
  });
});

const longText = (body: string): string => body.repeat(300);
const longArticles = splitArticles(
  [
    `第1条 ${longText("研修中は在宅勤務をしてはならない。")}`,
    `第2条 ${longText("在宅勤務をしてもよい。")}`,
  ].join("\n"),
);
const EMPTY = { predicates: [], permissions: [] };

// The lines under one heading of each request as printed before asking, each up to the first
// line that is not one of them.
const printedUnder = (heading: string, lines: readonly string[]): string[][] =>
  lines.flatMap((line, index) => {
    if (line !== heading) return [];
    const rest = lines.slice(index + 1);
    const end = rest.findIndex((each) => !each.startsWith("    "));
    return [[heading, ...rest.slice(0, end === -1 ? rest.length : end)]];
  });

const sentQuantities = (sent: string): string[] => {
  const parsed: unknown = JSON.parse(sent);
  const quantities =
    typeof parsed === "object" && parsed !== null && "quantities" in parsed
      ? parsed.quantities
      : null;
  assert.ok(Array.isArray(quantities));
  return [
    "  量:",
    ...quantities.map((quantity: unknown) => {
      assert.ok(typeof quantity === "object" && quantity !== null);
      assert.ok("id" in quantity && "label" in quantity && "unit" in quantity);
      return `    ${String(quantity.id)}: ${String(quantity.label)}（単位「${String(quantity.unit)}」）`;
    }),
  ];
};

const sentPredicates = (sent: string): string[] => {
  const parsed: unknown = JSON.parse(sent);
  const predicates =
    typeof parsed === "object" && parsed !== null && "predicates" in parsed
      ? parsed.predicates
      : null;
  assert.ok(Array.isArray(predicates));
  return [
    "  述語:",
    ...predicates.map((predicate: unknown) => {
      assert.ok(typeof predicate === "object" && predicate !== null);
      assert.ok("id" in predicate && "label" in predicate);
      return `    ${String(predicate.id)}: ${String(predicate.label)}`;
    }),
  ];
};

describe("two sections read through the permissions step", () => {
  it("print and send the same properties, formulas included, for both sections", async () => {
    assert.equal(splitSections(longArticles).length, 2);
    const result = await run(
      "check",
      stateOf({ formalization }),
      { articles: longArticles, analysis: analyze(formalization) },
      { replies: [EMPTY, EMPTY] },
    );
    assert.equal(result.sent.length, 2);
    const confirmed = result.events.findIndex((event) => event.startsWith("confirm:"));
    const printedBefore = result.events
      .slice(0, confirmed)
      .flatMap((event) => (event.startsWith("print:") ? [event.slice("print:".length)] : []));
    assert.ok(confirmed > 0);
    const firstSend = result.events.findIndex((event) => event.startsWith("send:"));
    assert.ok(firstSend > confirmed, `${firstSend} ${confirmed}`);
    assert.deepEqual(printedUnder("  述語:", printedBefore), [SHOWN_PREDICATES, SHOWN_PREDICATES]);
    assert.deepEqual(result.sent.map(sentPredicates), [SHOWN_PREDICATES, SHOWN_PREDICATES]);
    assert.deepEqual(printedUnder("  量:", printedBefore), [SHOWN_QUANTITIES, SHOWN_QUANTITIES]);
    assert.deepEqual(result.sent.map(sentQuantities), [SHOWN_QUANTITIES, SHOWN_QUANTITIES]);
  });
});

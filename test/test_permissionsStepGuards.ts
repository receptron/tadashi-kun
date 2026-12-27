import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import { splitArticles } from "../src/core/articles.js";
import type { PermissionPayload } from "../src/core/permissionExtraction.js";
import { PERMISSIONS_HEADING } from "../src/core/permissionReport.js";
import type { Answer } from "../src/core/state.js";
import { PERMISSIONS_SEND_QUESTION } from "../src/node/permissionsExtract.js";
import { readIfPresent } from "../src/node/permissionsWiring.js";
import {
  formalization,
  mayWorkRemotely,
  notice,
  run,
  stateOf,
  withBlock,
} from "./permissionsStepFakes.js";

const reportOf = (lines: string[]): string[] => lines.slice(lines.indexOf(PERMISSIONS_HEADING) - 1);

const sameLabels = {
  ...formalization,
  predicates: [
    { id: "Remote", label: "在宅勤務する" },
    { id: "Training", label: "在宅勤務する" },
  ],
};

describe("permissionsStep when no reading could be used", () => {
  const cases = [
    { name: "check", go: () => run("check", stateOf({ formalization: sameLabels })), offline: [] },
    {
      name: "verify",
      go: () => run("verify", stateOf({ formalization: sameLabels })),
      offline: [],
    },
    {
      name: "--no-llm check",
      go: () => run("check", stateOf({ formalization: sameLabels }), { offline: true }),
      offline: [`  ${notice("offline")}`],
    },
  ];
  cases.forEach(({ name, go, offline }) => {
    it(`chooses no model, asks, sends and saves nothing, and gives no retry hint on ${name}`, async () => {
      const result = await go();
      assert.deepEqual(
        [result.selections, result.asked, result.sent, result.saves],
        [0, [], [], []],
      );
      const report = reportOf(result.lines);
      const head = ["", PERMISSIONS_HEADING, `  ${notice("absent")}`, ...offline];
      assert.deepEqual(report.slice(0, head.length + 1), [...head, `  ${notice("unusableBasis")}`]);
      assert.ok(!report.join("\n").includes("check --permissions"), report.join("\n"));
      assert.ok(
        report.slice(head.length + 1).some((line) => line.includes("在宅勤務する")),
        report.join("\n"),
      );
    });
  });
});

describe("permissionsStep when the answer file cannot be read again", () => {
  it("does not say it was rewritten", async () => {
    const unreadable = new Error("答えのファイルを読めませんでした（規程.tadashi.json）");
    const result = await run("formalize", stateOf(), {}, { saved: unreadable });
    const report = reportOf(result.lines);
    assert.ok(!report.join("\n").includes("書き換えられた"));
    assert.deepEqual(report.slice(-2), [
      "  答えのファイルが変わっていないことを確かめられなかったか、書き込めなかったため、読み取った許可は保存していません（この手順ではファイルを入れ替えていません）。",
      "    答えのファイルを読めませんでした（規程.tadashi.json）",
    ]);
  });

  it("reads a missing file as none, and throws for one it cannot read", async () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), "tadashi-kun-read-"));
    try {
      assert.equal(await readIfPresent(path.join(dir, "ない.json")), null);
      await assert.rejects(readIfPresent(dir), /答えのファイルを読めませんでした/u);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("permissionsStep chooses no model where it sends nothing", () => {
  const usable = withBlock(stateOf(), { predicates: [], permissions: [mayWorkRemotely] });
  const cases = [
    { name: "a usable save on check", go: () => run("check", usable) },
    { name: "verify", go: () => run("verify", stateOf()) },
    { name: "--no-llm", go: () => run("check", stateOf(), { offline: true }) },
    { name: "an unfinished check", go: () => run("check", stateOf(), { exitCode: 2 }) },
  ];
  cases.forEach(({ name, go }) => {
    it(name, async () => {
      const result = await go();
      assert.deepEqual([result.selections, result.asked, result.sent], [0, [], []]);
    });
  });
});

// Written here from the payload, apart from the code that shows it.
const shownFor = (payload: PermissionPayload, index: number): string[] => [
  `問い合わせ ${index + 1}:`,
  `  対象: ${payload.entity}`,
  "  条文:",
  ...payload.articles.map((article) => `    ${article.number}. ${article.line}`),
  ...(payload.answers.length === 0 ? [] : ["  質問と答え:"]),
  ...payload.answers.map(
    (answer) =>
      `    ${answer.question} → ${answer.answer}${answer.articles.length === 0 ? "" : `（${answer.articles.join("・")}）`}`,
  ),
  "  述語:",
  ...payload.predicates.map((predicate) => `    ${predicate.id}: ${predicate.label}`),
];

const isPayload = (value: unknown): value is PermissionPayload =>
  typeof value === "object" && value !== null && "articles" in value && "answers" in value;

describe("permissionsStep shows each request as it is sent", () => {
  it("group by group, before asking", async () => {
    const longText = (body: string): string => body.repeat(300);
    const articles = splitArticles(
      [
        `第1条 ${longText("研修中は在宅勤務をしてはならない。")}`,
        `第2条 ${longText("在宅勤務をしてもよい。")}`,
      ].join("\n"),
    );
    const answer = (id: string, named: string[]): Answer => ({
      questionId: id,
      articles: named,
      question: `質問 ${id}`,
      answer: `答え ${id}`,
    });
    const answers = [answer("q1", ["第1条"]), answer("q2", ["第2条"]), answer("q3", [])];
    const empty = { predicates: [], permissions: [] };
    const result = await run(
      "check",
      stateOf({ answers }),
      { articles },
      { replies: [empty, empty] },
    );
    const asked = result.events.indexOf(`confirm:${PERMISSIONS_SEND_QUESTION}`);
    const shown = result.events.slice(0, asked).map((event) => event.replace(/^print:/u, ""));
    const payloads = result.sent.map((user): unknown => JSON.parse(user)).filter(isPayload);
    assert.equal(payloads.length, 2);
    payloads.forEach((payload, index) => {
      const group = shownFor(payload, index);
      const start = shown.indexOf(group[0] ?? "");
      assert.deepEqual(shown.slice(start, start + group.length), group);
    });
  });
});

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { splitArticles } from "../src/core/articles.js";
import { permissionPayload } from "../src/core/permissionExtraction.js";
import { SENT_UNHIDDEN_NOTICE } from "../src/core/secrets.js";
import { splitSections } from "../src/core/sections.js";
import type { Answer } from "../src/core/state.js";
import { PERMISSIONS_SEND_QUESTION } from "../src/node/permissionsExtract.js";
import { formalization, run, stateOf } from "./permissionsStepFakes.js";

const EMPTY = { predicates: [], permissions: [] };
const longText = (body: string): string => body.repeat(150);
const longArticles = splitArticles(
  [
    `第1条 ${longText("研修中は在宅勤務をしてはならない。")}`,
    `第2条 ${longText("在宅勤務をしてもよい。")}`,
  ].join("\n"),
);

const answer = (questionId: string, articles: string[]): Answer => ({
  questionId,
  articles,
  question: `質問 ${questionId}`,
  answer: `答え ${questionId}`,
});
const first = answer("q1", ["第1条"]);
const second = answer("q2", ["第2条"]);
const everywhere = answer("q3", []);
const nowhere = answer("q4", ["第9条"]);

describe("permissionsStep asks in order", () => {
  it("says an agent was chosen by itself, shows everything, asks, and only then sends", async () => {
    const gate = { kind: "notice" as const, line: "自動で選びました" };
    const result = await run("check", stateOf(), {}, { gate });
    const { events } = result;
    assert.deepEqual(events.slice(0, 2), ["print:", "print:自動で選びました"]);
    assert.ok(events[2]?.startsWith("print:次の内容を言語モデルに送り"), events[2]);
    const asked = events.indexOf(`confirm:${PERMISSIONS_SEND_QUESTION}`);
    assert.ok(asked > 2);
    assert.ok(events.slice(2, asked).every((event) => event.startsWith("print:")));
    assert.ok(events[asked + 1]?.startsWith("send:"), events[asked + 1]);
  });

  it("sends nothing when the answer is no", async () => {
    const result = await run("check", stateOf(), {}, { agrees: false });
    assert.ok(result.events.every((event) => !event.startsWith("send:")));
  });
});

describe("permissionsStep sends each section what it shows", () => {
  const answers = [first, second, everywhere, nowhere];
  const sections = splitSections(longArticles);
  const expected = [
    [first, everywhere, nowhere],
    [second, everywhere, nowhere],
  ];

  it("with the answers of its own lines, and the ones naming no line in every section", async () => {
    assert.equal(sections.length, expected.length);
    const result = await run(
      "check",
      stateOf({ answers }),
      { articles: longArticles },
      { replies: [EMPTY, EMPTY] },
    );
    const sent = result.sent.map((user): unknown => JSON.parse(user));
    assert.deepEqual(
      sent,
      sections.map((section, index) =>
        permissionPayload(formalization, section, expected[index] ?? [], { index, total: 2 }),
      ),
    );
  });

  it("showing the subject, every property, and every answer with the lines it names", async () => {
    const result = await run(
      "check",
      stateOf({ answers }),
      { articles: longArticles },
      { replies: [EMPTY, EMPTY] },
    );
    const asked = result.events.indexOf(`confirm:${PERMISSIONS_SEND_QUESTION}`);
    const preview = result.events
      .slice(0, asked)
      .flatMap((event) => (event.startsWith("print:") ? [event.slice("print:".length)] : []));
    ["  対象: 対象", "    Remote: Remote", "    Training: Training"].forEach((line) =>
      assert.equal(preview.filter((shown) => shown === line).length, 2, line),
    );
    [
      "    質問 q1 → 答え q1（第1条）",
      "    質問 q2 → 答え q2（第2条）",
      "    質問 q3 → 答え q3",
      "    質問 q4 → 答え q4（第9条）",
    ].forEach((line) => assert.ok(preview.includes(line), line));
    assert.equal(preview.filter((line) => line === "    質問 q3 → 答え q3").length, 2);
    const total = result.sent.reduce((sum, user) => sum + user.length, 0);
    assert.ok(
      preview.some((line) => line.includes(`合計約 ${total} 文字`)),
      preview.join("\n"),
    );
  });
});

describe("permissionsStep with a secret in the text", () => {
  it("says the hidden part is sent as written, and sends it as written", async () => {
    const secret = "sk-ant-test-0123456789abcdef";
    const saved = process.env.ANTHROPIC_API_KEY;
    process.env.ANTHROPIC_API_KEY = secret;
    try {
      const articles = splitArticles(`第1条 鍵は ${secret} です。\n第2条 在宅勤務をしてもよい。`);
      const result = await run("check", stateOf(), { articles });
      assert.ok(result.lines.includes(SENT_UNHIDDEN_NOTICE));
      assert.ok(result.sent[0]?.includes(secret));
    } finally {
      if (saved === undefined) delete process.env.ANTHROPIC_API_KEY;
      else process.env.ANTHROPIC_API_KEY = saved;
    }
  });
});

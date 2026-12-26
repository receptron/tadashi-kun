import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { splitArticles } from "../src/core/articles.js";
import { READ_BACK_HEADING } from "../src/core/readBackReport.js";
import type { Formalization, Rule } from "../src/core/schema.js";
import type { GenerateJson } from "../src/node/llm.js";
import {
  READ_BACK_SEND_QUESTION,
  readBackStep,
  type ReadBackLlm,
} from "../src/node/readBackStep.js";
import { formalizationOf, lit, rule } from "./helpers.js";
import { fakeIo } from "./pipelineFakes.js";

const sourced = (base: Rule, article: string, source: string): Rule => ({
  ...base,
  article,
  source,
});
const ARTICLES = splitArticles(
  "第1条 出張には申請を要する。\n第2条 日帰りの場合は、申請を要しない。",
);
const FORMALIZATION: Formalization = formalizationOf(
  ["Apply", "DayTrip"],
  [
    sourced(rule("rule1", [], "all", [lit("Apply")]), "第1条", "出張には申請を要する。"),
    sourced(
      rule("rule2", [lit("DayTrip")], "all", [lit("Apply", true)]),
      "第2条",
      "日帰りの場合は、申請を要しない。",
    ),
  ],
);

type Call = { system: string; user: string };

// Answers each request with the next reply, or throws it when it is an Error.
const scripted = (replies: (object | Error)[]): { generate: GenerateJson; calls: Call[] } => {
  const calls: Call[] = [];
  const generate: GenerateJson = async (schema, prompt) => {
    calls.push(prompt);
    const reply = replies.shift();
    if (reply === undefined) throw new Error("答えがありません");
    if (reply instanceof Error) throw reply;
    return schema.parse(reply);
  };
  return { generate, calls };
};

const llmOf = (
  generate: GenerateJson,
  readBackGate: ReadBackLlm["readBackGate"] = { kind: "none" },
) => ({ generate, readBackGate }) satisfies ReadBackLlm;

const run = async (
  options: {
    llm?: ReadBackLlm | null;
    offline?: boolean;
    confirms?: boolean[];
    articles?: typeof ARTICLES;
    formalization?: Formalization;
  } = {},
) => {
  const io = fakeIo({ confirms: options.confirms ?? [], inputs: [] });
  const chosen = { count: 0 };
  await readBackStep(options.formalization ?? FORMALIZATION, options.articles ?? ARTICLES, {
    io,
    offline: options.offline ?? false,
    chooseLlm: () => {
      chosen.count += 1;
      return options.llm === undefined ? null : options.llm;
    },
  });
  return { io, chosen: chosen.count };
};

describe("readBackStep sends", () => {
  it("after asking, with the cost and every line, and reports what came back", async () => {
    const { generate, calls } = scripted([
      {
        results: [
          { number: 1, verdict: "same", note: "" },
          { number: 2, verdict: "different", note: "式では申請を禁じています。" },
        ],
      },
    ]);
    const { io } = await run({ llm: llmOf(generate) });
    assert.deepEqual(io.confirmed, [READ_BACK_SEND_QUESTION]);
    assert.equal(calls.length, 1);
    assert.ok(
      io.lines.some((line) => /^問い合わせは 1 回、送る文章は合計約 [0-9]+ 文字です。$/.test(line)),
    );
    assert.ok(io.lines.includes("  第2条 日帰りの場合は、申請を要しない。"));
    const report = io.lines.slice(io.lines.indexOf(READ_BACK_HEADING));
    assert.deepEqual(report.slice(1, 3), [
      "  第2条 日帰りの場合は、申請を要しない。",
      "    違い: 式では申請を禁じています。",
    ]);
  });

  it("keeps the answers of the requests that worked when another one fails", async () => {
    const { generate } = scripted([
      { results: [{ number: 1, verdict: "same", note: "" }] },
      new Error("接続できません"),
    ]);
    const long = `第2条 ${"あ".repeat(5000)}`;
    const articles = splitArticles(`第1条 出張には申請を要する。\n${long}`);
    const formalization = formalizationOf(
      FORMALIZATION.predicates.map((p) => p.id),
      [
        FORMALIZATION.rules[0] ?? rule("rule1", [], "all", []),
        sourced(rule("rule2", [], "all", [lit("DayTrip")]), "第2条", long.slice("第2条 ".length)),
      ],
    );
    const { io } = await run({ llm: llmOf(generate), articles, formalization });
    const report = io.lines.slice(io.lines.indexOf(READ_BACK_HEADING));
    assert.ok(report.includes("  読み戻しを確かめきれませんでした: 接続できません"));
    assert.ok(
      report.includes(
        "  比べた条文 2 件のうち、意味の違いが疑われるもの 0 件、判断できなかったもの 0 件、答えが得られなかったもの 1 件。",
      ),
    );
  });
});

describe("readBackStep does not send", () => {
  it("with --no-llm, and does not choose a model", async () => {
    const { io, chosen } = await run({ offline: true });
    assert.deepEqual(
      [io.lines.slice(1), chosen],
      [[READ_BACK_HEADING, "  --no-llm のため、読み戻しは比べていません。"], 0],
    );
  });

  it("without the text the formulas were made from", async () => {
    const { io, chosen } = await run({ articles: [] });
    assert.match(io.lines.at(-1) ?? "", /式を作ったときの文章と同じだと確かめられない/);
    assert.equal(chosen, 0);
  });

  it("when the person says no", async () => {
    const { generate, calls } = scripted([]);
    const { io } = await run({ llm: llmOf(generate), confirms: [false] });
    assert.deepEqual(
      [calls.length, io.lines.at(-1)],
      [0, "  送らなかったので、読み戻しは比べていません。"],
    );
  });

  it("when an automatically chosen agent would get the text unattended, saying why", async () => {
    const { generate, calls } = scripted([]);
    const refuse = { kind: "refuse" as const, message: "--yes のため止めました" };
    const { io } = await run({ llm: llmOf(generate, refuse) });
    assert.deepEqual([calls.length, io.confirmed], [0, []]);
    assert.equal(io.lines.at(-1), "  読み戻しを確かめきれませんでした: --yes のため止めました");
  });

  it("without a model, as a warning and not an error", async () => {
    const { io } = await run({ llm: null });
    assert.equal(
      io.lines.at(-1),
      "  読み戻しを確かめきれませんでした: 読み戻しを比べるには言語モデルが要ります",
    );
  });

  it("when no formula can be tied to a line, and asks nothing", async () => {
    const { generate, calls } = scripted([]);
    const lost = formalizationOf(["Apply"], [rule("rule9", [], "all", [lit("Apply")])]);
    const { io, chosen } = await run({ llm: llmOf(generate), formalization: lost });
    assert.deepEqual([calls.length, chosen, io.confirmed], [0, 0, []]);
    assert.deepEqual(io.lines.slice(2), [
      "  読み戻しを確かめられる条文がありませんでした。",
      "  どの行から作ったか一つに決められない式 1 個（rule9）は比べていません。",
    ]);
  });
});

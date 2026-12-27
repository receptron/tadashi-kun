import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { splitArticles } from "../src/core/articles.js";
import { READ_BACK_HEADING } from "../src/core/readBackReport.js";
import { SENT_UNHIDDEN_NOTICE } from "../src/core/secrets.js";
import type { Formalization, Rule } from "../src/core/schema.js";
import type { GenerateJson } from "../src/node/llm.js";
import {
  READ_BACK_SEND_QUESTION,
  readBackStep,
  type ReadBackLlm,
} from "../src/node/readBackStep.js";
import { visibleText } from "../src/core/articleList.js";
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

// A long first line, so the two lines go in two requests.
const twoRequests = () => {
  const long = `第1条 ${"あ".repeat(5000)}`;
  return {
    articles: splitArticles(`${long}\n第2条 日帰りの場合は、申請を要しない。`),
    formalization: formalizationOf(
      FORMALIZATION.predicates.map((predicate) => predicate.id),
      [
        sourced(rule("rule1", [], "all", [lit("Apply")]), "第1条", long.slice("第1条 ".length)),
        FORMALIZATION.rules[1] ?? rule("rule2", [], "all", []),
      ],
    ),
  };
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
      io.lines.some((line) =>
        /^問い合わせは 1 回の予定です（.*）。送る内容は、決まった指示を除いて合計約 [0-9]+ 文字です。$/.test(
          line,
        ),
      ),
    );
    assert.ok(io.lines.includes("  2. 第2条 日帰りの場合は、申請を要しない。"));
    assert.ok(io.lines.includes("  述語 DayTrip: DayTrip"));
    const report = io.lines.slice(io.lines.indexOf(READ_BACK_HEADING));
    assert.deepEqual(report.slice(1, 3), [
      "  第2条 日帰りの場合は、申請を要しない。",
      "    違い: 式では申請を禁じています。",
    ]);
  });

  it("keeps the answers of the requests that worked when another one fails", async () => {
    const { generate, calls } = scripted([
      new Error("接続できません"),
      { results: [{ number: 1, verdict: "different", note: "二つめの違い" }] },
    ]);
    const { io } = await run({ llm: llmOf(generate), ...twoRequests() });
    assert.equal(calls.length, 2);
    const report = io.lines.slice(io.lines.indexOf(READ_BACK_HEADING));
    const difference = report.indexOf("    違い: 二つめの違い");
    assert.equal(report[difference - 1], "  第2条 日帰りの場合は、申請を要しない。");
    assert.ok(report.includes("  読み戻しを確かめきれませんでした: 接続できません"));
    assert.ok(
      report.includes(
        "  比べた条文 2 件のうち、意味の違いが疑われるもの 1 件、判断できなかったもの 0 件、答えが得られなかったもの 1 件。",
      ),
    );
  });
});

describe("readBackStep shows before sending", () => {
  it("says that a hidden part of a label is sent as written", async () => {
    const secret = "secret-value-for-test";
    const saved = process.env.OPENAI_WEBHOOK_SECRET;
    process.env.OPENAI_WEBHOOK_SECRET = secret;
    try {
      const { generate } = scripted([{ results: [] }]);
      const formalization = {
        ...FORMALIZATION,
        predicates: [
          { id: "Apply", label: `申請する ${secret}` },
          ...FORMALIZATION.predicates.slice(1),
        ],
      };
      const { watched, shownWhenAsked } = watchedIo();
      await readBackStep(formalization, ARTICLES, {
        io: watched,
        offline: false,
        chooseLlm: () => llmOf(generate),
      });
      assert.ok(shownWhenAsked.includes(SENT_UNHIDDEN_NOTICE));
    } finally {
      if (saved === undefined) delete process.env.OPENAI_WEBHOOK_SECRET;
      else process.env.OPENAI_WEBHOOK_SECRET = saved;
    }
  });
});

// Records what was on the screen when the question was asked.
const watchedIo = () => {
  const io = fakeIo({ confirms: [], inputs: [] });
  const shownWhenAsked: string[] = [];
  const watched = {
    ...io,
    confirm: async (message: string) => {
      shownWhenAsked.push(...io.lines);
      return io.confirm(message);
    },
  };
  return { io, watched, shownWhenAsked };
};

// Two requests; the long first line has two rules, so two readings, and a label has a line break.
const readBackWatched = async () => {
  const { generate, calls } = scripted([
    { results: [{ number: 1, verdict: "different", note: "一つめの違い" }] },
    { results: [] },
  ]);
  const { io, watched, shownWhenAsked } = watchedIo();
  const { articles, formalization } = twoRequests();
  const first = formalization.rules[0] ?? rule("rule1", [], "all", []);
  const second = { ...first, id: "rule3", when: [lit("DayTrip", true)] };
  const watchedFormalization = {
    ...formalization,
    predicates: [{ id: "Apply", label: "申請\nする" }, ...formalization.predicates.slice(1)],
    rules: [first, ...formalization.rules.slice(1), second],
  };
  await readBackStep(watchedFormalization, articles, {
    io: watched,
    offline: false,
    chooseLlm: () => llmOf(generate),
  });
  return { calls, shownWhenAsked, lines: io.lines };
};

const sentReadings = (user: string): string[] => {
  const payload: unknown = JSON.parse(user);
  assert.ok(typeof payload === "object" && payload !== null && "items" in payload);
  assert.ok(Array.isArray(payload.items));
  return payload.items.flatMap((item: unknown) =>
    typeof item === "object" && item !== null && "readings" in item && Array.isArray(item.readings)
      ? item.readings.filter((reading: unknown) => typeof reading === "string")
      : [],
  );
};

describe("readBackStep asks only after showing", () => {
  it("everything sent and its real size", async () => {
    const { calls, shownWhenAsked, lines } = await readBackWatched();
    assert.equal(calls.length, 2);
    const sent = calls.reduce((sum, call) => sum + Array.from(call.user).length, 0);
    [
      "  対象: 対象",
      visibleText("  述語 Apply: 申請\nする"),
      "問い合わせ 1:",
      "問い合わせ 2:",
      "  1. 第2条 日帰りの場合は、申請を要しない。",
    ].forEach((line) => assert.ok(shownWhenAsked.includes(line), line));
    assert.ok(
      shownWhenAsked.some(
        (line) =>
          line.startsWith("問い合わせは 2 回の予定です") &&
          line.endsWith(`決まった指示を除いて合計約 ${sent} 文字です。`),
      ),
    );
    assert.ok(calls.some((call) => call.user.includes(String.raw`申請\nする`)));
    assert.equal(
      shownWhenAsked.some((line) => line.includes("\n")),
      false,
    );
    const readings = sentReadings(calls[0]?.user ?? "{}");
    assert.equal(readings.length, 2);
    assert.notEqual(readings[0], readings[1]);
    readings.forEach((reading) => {
      assert.ok(shownWhenAsked.includes(`     読み: ${visibleText(reading)}`), reading);
      assert.ok(
        lines.some(
          (line) => line.endsWith(`: ${visibleText(reading)}`) && line.startsWith("    rule"),
        ),
        reading,
      );
    });
  });

  it("shows the notice of an automatically chosen agent before asking", async () => {
    const { generate, calls } = scripted([]);
    const notice = { kind: "notice" as const, line: "claude を選びました" };
    const { io } = await run({ llm: llmOf(generate, notice), confirms: [false] });
    assert.deepEqual([calls.length, io.confirmed], [0, [READ_BACK_SEND_QUESTION]]);
    assert.ok(io.lines.indexOf("claude を選びました") >= 0);
    assert.ok(io.lines.indexOf("claude を選びました") < io.lines.indexOf("問い合わせ 1:"));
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

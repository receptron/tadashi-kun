import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { AgentGate } from "../src/core/agentGate.js";
import { splitArticles, type Article } from "../src/core/articles.js";
import { PERMISSIONS_HEADING } from "../src/core/permissionReport.js";
import { sourceDigest } from "../src/core/sourceChange.js";
import {
  mayWorkRemotely,
  notice,
  run,
  stateOf,
  TEXT,
  textOf,
  withBlock,
} from "./permissionsStepFakes.js";
import { lit } from "./helpers.js";

describe("permissionsStep with saved permissions it can use", () => {
  it("searches them without sending anything", async () => {
    const state = withBlock(stateOf(), { predicates: [], permissions: [mayWorkRemotely] });
    const result = await run("verify", state);
    assert.equal(result.sent.length, 0);
    assert.deepEqual(result.asked, []);
    assert.ok(result.output.includes(PERMISSIONS_HEADING));
    assert.ok(result.output.includes("permission1"), result.output);
  });

  it("says none were read when the saved block is empty", async () => {
    const state = withBlock(stateOf(), { predicates: [], permissions: [] });
    const result = await run("check", state);
    assert.ok(result.output.includes(notice("empty")));
  });

  it("only counts them for formalize", async () => {
    const state = withBlock(stateOf(), { predicates: [], permissions: [mayWorkRemotely] });
    const result = await run("formalize", state);
    assert.deepEqual(result.lines.slice(1), [
      PERMISSIONS_HEADING,
      "  保存した許可（1 個）を、そのまま使えます。",
    ]);
  });
});

describe("permissionsStep never sends", () => {
  it("for verify, and says how to read them", async () => {
    const result = await run("verify", stateOf());
    assert.equal(result.sent.length, 0);
    assert.ok(result.output.includes(notice("absent")));
    assert.ok(result.output.includes(notice("hint")));
  });

  it("with --no-llm", async () => {
    const result = await run("check", stateOf(), { offline: true });
    assert.equal(result.sent.length, 0);
    assert.ok(result.output.includes(notice("offline")));
  });

  it("when the ordinary check did not finish", async () => {
    const result = await run("check", stateOf(), { exitCode: 2 });
    assert.equal(result.sent.length, 0);
    assert.deepEqual(result.lines.slice(1), [PERMISSIONS_HEADING, `  ${notice("unfinished")}`]);
  });

  it("when the text is not the one the formulas were made from", async () => {
    const result = await run("check", stateOf(), { articles: [] });
    assert.equal(result.sent.length, 0);
    assert.ok(result.output.includes(notice("unmatched")));
  });

  it("for a save without a fingerprint of its text", async () => {
    const result = await run("check", stateOf({ sourceDigest: undefined }));
    assert.equal(result.sent.length, 0);
    assert.ok(result.output.includes(notice("noDigest")));
  });

  it("when the user says no, and saves nothing", async () => {
    const result = await run("check", stateOf(), {}, { agrees: false });
    assert.equal(result.sent.length, 0);
    assert.equal(result.saves.length, 0);
    assert.ok(result.output.includes(notice("declined")));
  });
});

const refusal: AgentGate = { kind: "refuse", message: "--yes のため止めました" };

describe("permissionsStep with an automatically chosen agent", () => {
  it("with --yes, refuses before asking and keeps going", async () => {
    const result = await run("check", stateOf(), {}, { gate: refusal });
    assert.equal(result.sent.length, 0);
    assert.deepEqual(result.asked, []);
    assert.ok(result.output.includes("--yes のため止めました"));
  });

  it("without --yes, says so before asking", async () => {
    const gate: AgentGate = { kind: "notice", line: "自動で選びました" };
    const result = await run("check", stateOf(), {}, { gate });
    assert.ok(result.output.indexOf("自動で選びました") < result.output.indexOf("問い合わせ 1:"));
    assert.equal(result.sent.length, 1);
  });
});

describe("permissionsStep reading new permissions", () => {
  it("asks once with the same question, sends what it showed, then saves and searches", async () => {
    const state = stateOf();
    const result = await run("check", state);
    assert.deepEqual(result.asked, [
      "条文・質問と答え・述語の一覧を言語モデルに送って、許可を読み取りますか？",
    ]);
    assert.equal(result.sent.length, 1);
    splitArticles(TEXT).forEach((article) => assert.ok(result.output.includes(article.text)));
    assert.deepEqual(result.saves, [
      { expected: textOf(state), block: { predicates: [], permissions: [mayWorkRemotely] } },
    ]);
    assert.ok(result.output.includes("permission1"));
    assert.ok(!result.output.includes(notice("absent")));
  });

  it("replaces stale permissions", async () => {
    const old = withBlock(stateOf(), { predicates: [], permissions: [] });
    const result = await run("check", {
      ...old,
      answers: [],
      sourceDigest: sourceDigest("別の文章"),
    });
    assert.equal(result.saves.length, 1);
  });

  it("says when the file changed meanwhile, and still reports what it read", async () => {
    const result = await run("check", stateOf(), {}, { saved: "changed" });
    assert.ok(result.output.includes(notice("changed")));
    assert.ok(result.output.includes("permission1"));
  });

  it("counts them for formalize without searching", async () => {
    const result = await run("formalize", stateOf());
    assert.ok(result.output.includes("  許可を 1 個読み取り、答えのファイルに保存しました。"));
  });
});

const longText = (body: string): string => body.repeat(150);
const longArticles: Article[] = splitArticles(
  [
    `第1条 ${longText("研修中は在宅勤務をしてはならない。")}`,
    `第2条 ${longText("在宅勤務をしてもよい。")}`,
  ].join("\n"),
);

describe("permissionsStep keeps all or nothing", () => {
  it("saves nothing when the second of two requests fails", async () => {
    const replies = [{ predicates: [], permissions: [] }, new Error("通信が切れました")];
    const result = await run("check", stateOf(), { articles: longArticles }, { replies });
    assert.equal(result.sent.length, 2);
    assert.equal(result.saves.length, 0);
    assert.ok(result.output.includes(notice("failed")));
    assert.ok(result.output.includes("通信が切れました"));
  });

  it("saves nothing when the replies do not fit together", async () => {
    const stray = { ...mayWorkRemotely, permits: lit("Nowhere") };
    const replies = [{ predicates: [], permissions: [stray] }];
    const result = await run("check", stateOf(), {}, { replies });
    assert.equal(result.saves.length, 0);
    assert.ok(result.output.includes(notice("failed")));
  });

  it("reports a missing model instead of failing the run", async () => {
    const result = await run("check", stateOf(), {}, { noModel: true });
    assert.ok(result.output.includes(notice("failed")));
  });
});

const REBUILD =
  "元の文章を指定して formalize で式を作り直してから、check --permissions を実行してください。";

describe("permissionsStep tells how to read permissions from an old save", () => {
  [
    { name: "without a fingerprint", state: stateOf({ sourceDigest: undefined }) },
    {
      name: "with an older kind of one",
      state: stateOf({ sourceDigest: "articles-cyrb53:1a2b3c" }),
    },
  ].forEach(({ name, state }) => {
    it(`remake the formulas first, then check --permissions, ${name}`, async () => {
      const result = await run("verify", state);
      assert.ok(result.lines.at(-1)?.endsWith(REBUILD), result.output);
    });
  });
});

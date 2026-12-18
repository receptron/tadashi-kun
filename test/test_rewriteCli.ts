import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import { renderedLine, splitArticles } from "../src/core/articles.js";
import { sourceDigest } from "../src/core/sourceChange.js";
import { readDocument } from "../src/node/readDocument.js";
import {
  checkedState,
  DEFAULT_REPLIES,
  NEW_ARTICLE3,
  SAVED,
  SOURCE,
  withRewrite,
  assertNoOutputs,
} from "./rewriteCliRun.js";

describe("rewrite, from a finished check to a checked rewrite", () => {
  it("writes the rewrite and the change table, checks the rewrite, and compares", () =>
    withRewrite({ state: checkedState() }, (run, bodies) => {
      assert.equal(run.status, 0, run.stderr);
      const rewrite = readFileSync(path.join(run.dir, "規程.書き直し案.txt"), "utf8");
      assert.equal(
        rewrite,
        `${SOURCE.replaceAll("\r\n", "\n").trimEnd().replace("日帰りの出張は、申請を要しない。", NEW_ARTICLE3)}\n`,
      );
      const table = readFileSync(path.join(run.dir, "規程.変更点.md"), "utf8");
      assert.ok(
        table.includes(
          `| 第3条 | 日帰りの出張は、申請を要しない。 | ${NEW_ARTICLE3} | 第1条と食い違うので、第1条に合わせた |`,
        ),
        table,
      );
      const shown = [
        "変更点（1 か所）:",
        "第3条",
        "  もとの文: 日帰りの出張は、申請を要しない。",
        `  直した文: ${NEW_ARTICLE3}`,
        "  理由: 第1条と食い違うので、第1条に合わせた",
      ].join("\n");
      assert.ok(run.stdout.includes(shown), run.stdout);
      assert.ok(existsSync(path.join(run.dir, "規程.書き直し案.tadashi.json")));
      assert.ok(
        bodies.some((body) => body.includes("論理式のデータに直す担当者")),
        "formulas made anew",
      );
      const compared = ["  もとの文章: 質問 3 個、矛盾 1 件", "  書き直し案: 質問 0 個、矛盾 0 件"];
      assert.ok(run.stdout.includes(compared.join("\n")), run.stdout);
      assert.equal(readFileSync(path.join(run.dir, "規程.txt"), "utf8"), SOURCE);
      assert.equal(
        readFileSync(path.join(run.dir, "規程.tadashi.json"), "utf8"),
        JSON.stringify(checkedState()),
      );
      assert.ok(bodies[0].includes("書き直しを手伝う校閲者"), "the rewrite is asked first");
      const firstUser = JSON.stringify(splitArticles(SOURCE).map(renderedLine).join("\n")).slice(
        1,
        -1,
      );
      assert.ok(bodies[0].includes(firstUser), "the rendered article list is sent");
      SAVED.answers.forEach(({ question, answer }) => {
        assert.ok(bodies[0].includes(question), question);
        assert.ok(bodies[0].includes(answer), answer);
      });
      assert.ok(bodies[0].includes("矛盾 1:"), "the conflict found by the check is sent");
      const preview = run.stdout.indexOf("ファイルから読み取った条文（5 件）:");
      const sent = run.stdout.indexOf(
        "この条文と、質問への答え、見つかった矛盾を言語モデルに送ります",
      );
      assert.ok(
        preview >= 0 && preview < sent && sent < run.stdout.indexOf("変更点（"),
        run.stdout,
      );
    }));
});

describe("rewrite checks the rewritten text itself", () => {
  const question = {
    id: "q1",
    articles: ["第3条"],
    kind: "missing_subject",
    question: "事前に申請するのは誰ですか？",
    options: ["出張する社員", "上長"],
    reason: "申請する人が書かれていない",
  };
  it("asks about the changed clause, saves the answer, and counts the question", () =>
    withRewrite(
      {
        state: checkedState(),
        replies: { ...DEFAULT_REPLIES, questions: { questions: [question] } },
        extra: [],
        input: "y\ny\n2\ny\n",
      },
      (run, bodies) => {
        assert.equal(run.status, 0, run.stderr);
        const asked = bodies.find(
          (body) =>
            !body.includes("書き直しを手伝う校閲者") &&
            !body.includes("論理式のデータに直す担当者"),
        );
        assert.ok(asked?.includes(NEW_ARTICLE3), "the question request reads the rewritten clause");
        const saved = readFileSync(path.join(run.dir, "規程.書き直し案.tadashi.json"), "utf8");
        assert.ok(saved.includes('"answer": "上長"'), saved);
        assert.equal(readFileSync(path.join(run.dir, "規程.txt"), "utf8"), SOURCE);
        assert.equal(
          readFileSync(path.join(run.dir, "規程.tadashi.json"), "utf8"),
          JSON.stringify(checkedState()),
        );
        assert.ok(run.stdout.includes("  書き直し案: 質問 1 個、矛盾 0 件"), run.stdout);
      },
    ));
});

describe("rewrite with mixed or failing replies", () => {
  it("applies the usable edit, warns about the other, and checks the rewrite", () =>
    withRewrite(
      {
        state: checkedState(),
        replies: {
          ...DEFAULT_REPLIES,
          rewrite: {
            changes: [
              { article: "第3条", after: NEW_ARTICLE3, reason: "第1条に合わせた" },
              { article: "第9条", after: "x", reason: "r" },
            ],
          },
        },
      },
      (run, bodies) => {
        assert.equal(run.status, 0, run.stderr);
        assert.match(run.stdout, /注意: 第9条 への直しは入れませんでした/);
        const rewrite = readFileSync(path.join(run.dir, "規程.書き直し案.txt"), "utf8");
        assert.ok(rewrite.includes(NEW_ARTICLE3), rewrite);
        assert.ok(bodies.some((body) => body.includes("論理式のデータに直す担当者")));
      },
    ));

  it("after a failed re-check, says to continue with check on the saved rewrite", () =>
    withRewrite(
      { state: checkedState(), replies: { ...DEFAULT_REPLIES, questions: { invalid: "x" } } },
      (run) => {
        assert.equal(run.status, 2, run.stderr);
        assert.ok(existsSync(path.join(run.dir, "規程.書き直し案.txt")));
        assert.match(
          run.stderr,
          /書き直し案は保存してあります。続きは rewrite ではなく、書き直し案のファイル（.*規程\.書き直し案\.txt）を指定して check を実行してください/,
        );
      },
    ));
});

describe("rewrite says when conflicts were not checked for lack of rules", () => {
  const saved = checkedState().formalization;
  if (saved === null) throw new Error("the example has a formula");
  const noRules = { ...saved, rules: [] };
  it("in the rewrite", () =>
    withRewrite(
      { state: checkedState(), replies: { ...DEFAULT_REPLIES, formalization: noRules } },
      (run) => {
        assert.equal(run.status, 0, run.stderr);
        const compared = [
          "  もとの文章: 質問 3 個、矛盾 1 件",
          "  書き直し案: 質問 0 個、矛盾は調べていません（式にした規則が一つもない）",
        ];
        assert.ok(run.stdout.includes(compared.join("\n")), run.stdout);
      },
    ));
  it("in the original, and says so to the model", () =>
    withRewrite({ state: checkedState({ formalization: noRules }) }, (run, bodies) => {
      assert.equal(run.status, 0, run.stderr);
      assert.ok(bodies[0].includes("式にした規則が一つもないので、矛盾は調べていません"));
      assert.ok(!bodies[0].includes("矛盾は見つかっていません"));
      assert.ok(
        run.stdout.includes(
          "  もとの文章: 質問 3 個、矛盾は調べていません（式にした規則が一つもない）",
        ),
        run.stdout,
      );
    }));
});

describe("rewrite stops before sending anything when it cannot help", () => {
  it("without a finished check, says to run check first", () =>
    withRewrite({ state: null }, (run, bodies) => {
      assert.equal(run.status, 2);
      assert.match(
        run.stderr,
        /まだ調べていないので、書き直し案を作れません。先に、同じ文章のファイルを指定して check を実行してください/,
      );
      assert.deepEqual(bodies, []);
    }));

  it("with a text that changed since the check, says to run check first", () =>
    withRewrite(
      { state: checkedState({ sourceDigest: sourceDigest("第1条 別の文章。") }) },
      (run, bodies) => {
        assert.equal(run.status, 2);
        assert.match(run.stderr, /調べたときから変わっている/);
        assert.deepEqual(bodies, []);
      },
    ));

  it("with a saved file that does not record which text it checked, says to move it", () =>
    withRewrite({ state: { ...SAVED } }, (run, bodies) => {
      assert.equal(run.status, 2);
      assert.match(
        run.stderr,
        /（規程\.tadashi\.json）には、どの文章を調べたかの記録がない.+別の場所に移して/,
      );
      assert.deepEqual(bodies, []);
    }));

  it("with --no-llm, says a language model is needed", () =>
    withRewrite({ state: checkedState(), extra: ["--yes", "--no-llm"] }, (run, bodies) => {
      assert.equal(run.status, 2);
      assert.match(run.stderr, /書き直し案を作るには言語モデルが要ります/);
      assert.deepEqual(bodies, []);
    }));
});

const replying = (rewrite: unknown) => ({ ...DEFAULT_REPLIES, rewrite });

describe("rewrite when the model gives nothing to apply", () => {
  it("writes no file and fails when no change could be applied", () =>
    withRewrite(
      {
        state: checkedState(),
        replies: replying({ changes: [{ article: "第9条", after: "x", reason: "r" }] }),
      },
      (run, bodies) => {
        assert.equal(run.status, 2, run.stderr);
        assert.equal(bodies.length, 1, "only the rewrite is asked for");
        assert.match(
          run.stdout,
          /注意: 第9条 への直しは入れませんでした（この番号の条文が見つかりません）/,
        );
        assert.match(run.stdout, /使える直しがなかったので、書き直し案は作っていません。/);
        assertNoOutputs(run.dir);
      },
    ));

  it("exits 1 when the model changes nothing and the document still has its conflict", () =>
    withRewrite({ state: checkedState(), replies: replying({ changes: [] }) }, (run, bodies) => {
      assert.equal(run.status, 1, run.stderr);
      assert.equal(bodies.length, 1, "only the rewrite is asked for");
      assert.match(run.stdout, /直すところは見つかりませんでした。書き直し案は作っていません。/);
      assertNoOutputs(run.dir);
    }));

  it("exits 0 when the model changes nothing and no rule was formalized to check", () => {
    const formalization = checkedState().formalization;
    if (formalization === null) throw new Error("the example has a formula");
    const state = checkedState({ formalization: { ...formalization, rules: [] } });
    return withRewrite({ state, replies: replying({ changes: [] }) }, (run, bodies) => {
      assert.equal(run.status, 0, run.stderr);
      assert.equal(bodies.length, 1, "only the rewrite is asked for");
      assert.match(run.stdout, /直すところは見つかりませんでした/);
      assertNoOutputs(run.dir);
    });
  });

  it("reports a conflict the rewrite still has", () =>
    withRewrite(
      {
        state: checkedState(),
        replies: { ...DEFAULT_REPLIES, formalization: SAVED.formalization },
      },
      (run) => {
        assert.equal(run.status, 1, run.stderr);
        assert.ok(run.stdout.includes("  書き直し案: 質問 0 個、矛盾 1 件"), run.stdout);
      },
    ));
});

describe("rewrite of a converted document", () => {
  const MARKDOWN = "# 出張規程\n\n1. 出張は**事前に**申請する。\n2. 日帰りの出張は申請しない。\n";

  it("stops before sending when only the layout changed since the check", async () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), "tadashi-kun-read-"));
    const file = path.join(dir, "規程.md");
    writeFileSync(file, "国内\n☑\n");
    const checked = await readDocument(file);
    rmSync(dir, { recursive: true, force: true });
    await withRewrite(
      {
        state: checkedState({ sourceDigest: sourceDigest(checked.text, checked.layout) }),
        source: { name: "規程.md", text: "国内\n\n☑\n" },
      },
      (run, bodies) => {
        assert.equal(run.status, 2, run.stderr);
        assert.match(run.stderr, /変わっている/);
        assert.deepEqual(bodies, []);
      },
    );
  });

  it("rewrites the text read from the file, not the file as written", async () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), "tadashi-kun-read-"));
    const file = path.join(dir, "規程.md");
    writeFileSync(file, MARKDOWN);
    const reading = await readDocument(file);
    rmSync(dir, { recursive: true, force: true });
    const label = splitArticles(reading.text)[2].label;
    const rewrite = {
      changes: [{ article: label, after: "日帰りの出張も申請する。", reason: "r" }],
    };
    await withRewrite(
      {
        state: checkedState({ sourceDigest: sourceDigest(reading.text, reading.layout) }),
        source: { name: "規程.md", text: MARKDOWN },
        replies: replying(rewrite),
      },
      (run) => {
        assert.notEqual(run.status, 2, run.stderr);
        const written = readFileSync(path.join(run.dir, "規程.書き直し案.txt"), "utf8");
        assert.equal(
          written,
          `${reading.text.trimEnd().replace("日帰りの出張は申請しない。", "日帰りの出張も申請する。")}\n`,
        );
        assert.doesNotMatch(written, /\*\*/);
      },
    );
  });
});

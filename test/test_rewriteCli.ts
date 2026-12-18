import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { sourceDigest } from "../src/core/sourceChange.js";
import {
  checkedState,
  DEFAULT_REPLIES,
  NEW_ARTICLE3,
  SAVED,
  SOURCE,
  withRewrite,
} from "./rewriteCliRun.js";

describe("rewrite, from a finished check to a checked rewrite", () => {
  it("writes the rewrite and the change table, checks the rewrite, and compares", () =>
    withRewrite({ state: checkedState() }, (run, bodies) => {
      assert.equal(run.status, 0, run.stderr);
      const rewrite = readFileSync(path.join(run.dir, "規程.書き直し案.txt"), "utf8");
      assert.equal(
        rewrite,
        `${SOURCE.trimEnd().replace("日帰りの出張は、申請を要しない。", NEW_ARTICLE3)}\n`,
      );
      const table = readFileSync(path.join(run.dir, "規程.変更点.md"), "utf8");
      assert.ok(
        table.includes(`| 第3条 | 日帰りの出張は、申請を要しない。 | ${NEW_ARTICLE3} |`),
        table,
      );
      const shown = [
        "変更点（1 か所）:",
        "第3条",
        "  もとの文: 日帰りの出張は、申請を要しない。",
        `  直した文: ${NEW_ARTICLE3}`,
      ].join("\n");
      assert.ok(run.stdout.includes(shown), run.stdout);
      assert.ok(existsSync(path.join(run.dir, "規程.書き直し案.tadashi.json")));
      const compared = ["  もとの文章: 質問 3 個、矛盾 1 件", "  書き直し案: 質問 0 個、矛盾 0 件"];
      assert.ok(run.stdout.includes(compared.join("\n")), run.stdout);
      assert.ok(bodies[0].includes("書き直しを手伝う校閲者"), "the rewrite is asked first");
      assert.ok(bodies[0].includes(SAVED.answers[0].answer));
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
      (run) => {
        assert.equal(run.status, 2, run.stderr);
        assert.match(
          run.stdout,
          /注意: 第9条 への直しは入れませんでした（この番号の条文が見つかりません）/,
        );
        assert.match(run.stdout, /使える直しがなかったので、書き直し案は作っていません。/);
        assert.equal(existsSync(path.join(run.dir, "規程.書き直し案.txt")), false);
      },
    ));

  it("exits 1 when the model changes nothing and the document still has its conflict", () =>
    withRewrite({ state: checkedState(), replies: replying({ changes: [] }) }, (run) => {
      assert.equal(run.status, 1, run.stderr);
      assert.match(run.stdout, /直すところは見つかりませんでした。書き直し案は作っていません。/);
      assert.equal(existsSync(path.join(run.dir, "規程.変更点.md")), false);
    }));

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

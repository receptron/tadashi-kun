import assert from "node:assert/strict";
import { existsSync, linkSync, readFileSync, symlinkSync } from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { checkedState, SAVED, SOURCE, withRewrite } from "./rewriteCliRun.js";

const REWRITE = "規程.書き直し案.txt";
const TABLE = "規程.変更点.md";
const REWRITE_STATE = "規程.書き直し案.tadashi.json";
const read = (dir: string, name: string): string => readFileSync(path.join(dir, name), "utf8");
const isRewriteRequest = (body: string): boolean => body.includes("書き直しを手伝う校閲者");

describe("rewrite never replaces earlier outputs unasked", () => {
  it("with --yes, stops before sending when the rewrite or the table is already there", async () => {
    for (const name of [REWRITE, TABLE]) {
      await withRewrite(
        { state: checkedState(), files: { [name]: "手で直した\n" } },
        (run, bodies) => {
          assert.equal(run.status, 2);
          assert.match(
            run.stderr,
            /前に作ったファイルを上書きしないよう止めました（.+）。上書きするなら --yes を外して/,
          );
          assert.equal(read(run.dir, name), "手で直した\n");
          assert.deepEqual(bodies, []);
        },
      );
    }
  });

  it("asks once, naming every earlier output, and keeps them all when the answer is no", () =>
    withRewrite(
      {
        state: checkedState(),
        extra: [],
        input: "n\n",
        files: { [REWRITE]: "a\n", [TABLE]: "b\n" },
      },
      (run, bodies) => {
        assert.equal(run.status, 2, run.stderr);
        assert.match(
          run.stdout,
          /前に作ったファイル（.+規程\.書き直し案\.txt、.+規程\.変更点\.md）を上書きしますか？/,
        );
        assert.equal(read(run.dir, REWRITE), "a\n");
        assert.equal(read(run.dir, TABLE), "b\n");
        assert.deepEqual(bodies, []);
      },
    ));

  it("after a yes, drops the answers of the earlier rewrite and checks the new one afresh", () =>
    withRewrite(
      {
        state: checkedState(),
        extra: [],
        input: "y\ny\ny\ny\ny\n",
        files: { [REWRITE]: "古い\n", [REWRITE_STATE]: JSON.stringify(SAVED) },
      },
      (run, bodies) => {
        assert.notEqual(read(run.dir, REWRITE), "古い\n");
        assert.ok(
          bodies.some((body) => body.includes("論理式のデータに直す担当者")),
          "formulas are made anew",
        );
        assert.ok(run.stdout.includes("  書き直し案: 質問 0 個、矛盾 0 件"), run.stdout);
      },
    ));
});

describe("rewrite refuses outputs that lead to another file", () => {
  it("stops when an output name is a second name of the document", () =>
    withRewrite(
      {
        state: checkedState(),
        prepare: (dir) => linkSync(path.join(dir, "規程.txt"), path.join(dir, REWRITE)),
      },
      (run, bodies) => {
        assert.equal(run.status, 2);
        assert.match(run.stderr, /リンクか、ふつうのファイルではないもの/);
        assert.equal(read(run.dir, "規程.txt"), SOURCE);
        assert.deepEqual(bodies, []);
      },
    ));

  it("stops when an output name is a link, even a dangling one", async (context) => {
    const made = { link: true };
    const linked = (dir: string) => {
      try {
        symlinkSync(path.join(dir, "どこにもない"), path.join(dir, TABLE));
      } catch {
        made.link = false;
      }
    };
    await withRewrite({ state: checkedState(), prepare: linked }, (run) => {
      if (!made.link) return context.skip("symbolic links cannot be made here");
      assert.equal(run.status, 2);
      assert.match(run.stderr, /リンクか、ふつうのファイルではないもの/);
      assert.equal(existsSync(path.join(run.dir, "どこにもない")), false);
    });
  });

  it("stops before sending when --lean-out names the document", () =>
    withRewrite(
      {
        state: checkedState(),
        extraFor: (dir) => ["--yes", "--lean-out", path.join(dir, "規程.txt")],
      },
      (run, bodies) => {
        assert.equal(run.status, 2);
        assert.match(run.stderr, /--lean-out に、文章か書き直し案のファイルと同じもの/);
        assert.equal(read(run.dir, "規程.txt"), SOURCE);
        assert.deepEqual(bodies, []);
      },
    ));
});

describe("rewrite says what it did not send", () => {
  it("shows the articles before the first question and sends nothing on a no", () =>
    withRewrite({ state: checkedState(), extra: [], input: "n\n" }, (run, bodies) => {
      assert.equal(run.status, 2, run.stderr);
      assert.ok(
        run.stdout.indexOf("ファイルから読み取った条文") <
          run.stdout.indexOf("この条文を言語モデルに送って"),
      );
      assert.match(run.stdout, /やめました。言語モデルには何も送っていません。/);
      assert.deepEqual(bodies, []);
    }));

  it("on a no for the rewrite, says the rewrite was not sent and compares nothing", () =>
    withRewrite({ state: checkedState(), extra: [], input: "y\nn\n" }, (run, bodies) => {
      assert.equal(run.status, 2, run.stderr);
      assert.match(run.stdout, /やめました。書き直し案は言語モデルに送っていません。/);
      assert.doesNotMatch(run.stdout, /言語モデルには何も送っていません/);
      assert.match(run.stdout, /書き直し案: 調べ終えていないので、比べられません/);
      assert.deepEqual(bodies.map(isRewriteRequest), [true]);
    }));
});

import assert from "node:assert/strict";
import {
  chmodSync,
  existsSync,
  linkSync,
  mkdirSync,
  readFileSync,
  statSync,
  symlinkSync,
} from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { SEND_ARTICLES_QUESTION } from "../src/core/articleList.js";
import { emptyState, stateSchema } from "../src/core/state.js";
import {
  assertNoOutputs,
  checkedState,
  NEW_ARTICLE3,
  SOURCE,
  withRewrite,
} from "./rewriteCliRun.js";

const REWRITE = "規程.書き直し案.txt";
const TABLE = "規程.変更点.md";
const REWRITE_STATE = "規程.書き直し案.tadashi.json";
const STOPPED = /前に作ったファイルがあるので止めました（.+）。手で直したものは名前を変え/;
const OWNER_READ_WRITE = 0o600;
const READ_ONLY = 0o444;
const GROUP_READABLE = 0o640;
const read = (dir: string, name: string): string => readFileSync(path.join(dir, name), "utf8");
const isRewriteRequest = (body: string): boolean => body.includes("書き直しを手伝う校閲者");

const positionsOf = (text: string, needle: string): number[] =>
  text
    .split(needle)
    .slice(0, -1)
    .reduce<number[]>(
      (at, part) => [...at, (at.at(-1) ?? -needle.length) + needle.length + part.length],
      [],
    );

describe("rewrite only ever creates names that are free", () => {
  it("stops before sending when any one output is already there, with or without --yes", async () => {
    for (const name of [REWRITE, TABLE, REWRITE_STATE]) {
      for (const extra of [["--yes"], []]) {
        const files = { [name]: "手で直した\n" };
        await withRewrite(
          { state: checkedState(), files, extra, input: "y\ny\n" },
          (run, bodies) => {
            assert.equal(run.status, 2, `${name} ${extra.join(" ")}`);
            assert.match(run.stderr, STOPPED);
            assert.equal(read(run.dir, name), "手で直した\n");
            assert.deepEqual(bodies, []);
            [REWRITE, TABLE, REWRITE_STATE]
              .filter((other) => other !== name)
              .forEach((other) =>
                assert.equal(existsSync(path.join(run.dir, other)), false, other),
              );
          },
        );
      }
    }
  });

  it("counts a folder, a second name of the document and a dangling link as there", async () => {
    const made = { link: true };
    const setups: ((dir: string) => void)[] = [
      (dir) => mkdirSync(path.join(dir, TABLE)),
      (dir) => linkSync(path.join(dir, "規程.txt"), path.join(dir, REWRITE)),
      (dir) => {
        try {
          symlinkSync(path.join(dir, "どこにもない"), path.join(dir, REWRITE_STATE));
        } catch {
          made.link = false;
        }
      },
    ];
    for (const prepare of setups) {
      await withRewrite({ state: checkedState(), prepare }, (run, bodies) => {
        if (!made.link) return;
        assert.equal(run.status, 2);
        assert.match(run.stderr, STOPPED);
        assert.equal(read(run.dir, "規程.txt"), SOURCE);
        assert.equal(existsSync(path.join(run.dir, "どこにもない")), false);
        assert.deepEqual(bodies, []);
      });
    }
  });

  it("refuses --lean-out, which could land on an output", () =>
    withRewrite(
      {
        state: checkedState(),
        extraFor: (dir) => ["--yes", "--lean-out", path.join(dir, "規程.txt")],
      },
      (run, bodies) => {
        assert.equal(run.status, 2);
        assert.match(run.stderr, /rewrite では --lean-out は使えません。.+verify --lean-out/);
        assert.equal(read(run.dir, "規程.txt"), SOURCE);
        assert.deepEqual(bodies, []);
      },
    ));
});

describe("rewrite says what it did not send", () => {
  it("shows the articles before the first question and sends nothing on a no", () =>
    withRewrite({ state: checkedState(), extra: [], input: "n\n" }, (run, bodies) => {
      assert.equal(run.status, 2, run.stderr);
      assertNoOutputs(run.dir);
      const lastClause = run.stdout.indexOf("  第5条 日帰りの出張の旅費は支給する。");
      const notice = run.stdout.indexOf(
        "この条文と、質問への答え、見つかった矛盾を言語モデルに送ります",
      );
      const question = run.stdout.indexOf("この条文を言語モデルに送って進めますか？ [Y/n]:");
      assert.ok(lastClause >= 0 && lastClause < notice && notice < question, run.stdout);
      assert.match(run.stdout, /やめました。言語モデルには何も送っていません。/);
      assert.deepEqual(bodies, []);
    }));

  it("on a no for the rewrite, says the rewrite was not sent and compares nothing", () =>
    withRewrite({ state: checkedState(), extra: [], input: "y\nn\n" }, (run, bodies) => {
      assert.equal(run.status, 2, run.stderr);
      assert.match(
        run.stdout,
        /やめました。書き直し案は言語モデルに送っていません。書き直し案を調べるときは、書き直し案のファイルを指定して check を実行してください。/,
      );
      assert.doesNotMatch(run.stdout, /言語モデルには何も送っていません/);
      assert.match(run.stdout, /書き直し案: 調べ終えていないので、比べられません/);
      assert.deepEqual(bodies.map(isRewriteRequest), [true]);
      assert.ok(read(run.dir, "規程.書き直し案.txt").includes(NEW_ARTICLE3));
      assert.ok(read(run.dir, "規程.変更点.md").includes(NEW_ARTICLE3));
      const fresh = stateSchema.parse(JSON.parse(read(run.dir, "規程.書き直し案.tadashi.json")));
      assert.deepEqual(fresh, emptyState(REWRITE));
      const questions = positionsOf(run.stdout, `${SEND_ARTICLES_QUESTION} [`);
      const lists = positionsOf(run.stdout, "ファイルから読み取った条文（");
      const draftLine = run.stdout.indexOf(`第3条 ${NEW_ARTICLE3}\n`, lists[1]);
      assert.equal(questions.length, 2, run.stdout);
      assert.ok(
        questions[0] < lists[1] && lists[1] < draftLine && draftLine < questions[1],
        run.stdout,
      );
    }));
});

describe("rewrite creates its outputs for the owner only", () => {
  const ownerOnly = (dir: string) =>
    [REWRITE, TABLE, REWRITE_STATE].forEach((name) => {
      const mode = statSync(path.join(dir, name)).mode & 0o777;
      assert.equal(mode, OWNER_READ_WRITE, `${name} is ${mode.toString(8)}`);
    });
  it("from a private document", (context) => {
    if (process.platform === "win32") return context.skip("POSIX permission bits only");
    const privately = (dir: string) => chmodSync(path.join(dir, "規程.txt"), OWNER_READ_WRITE);
    return withRewrite({ state: checkedState(), prepare: privately }, (run) => {
      assert.equal(run.status, 0, run.stderr);
      ownerOnly(run.dir);
    });
  });
  it("from a read-only or group-readable document, and the check still saves its answers", (context) => {
    if (process.platform === "win32") return context.skip("POSIX permission bits only");
    return Promise.all(
      [READ_ONLY, GROUP_READABLE].map((mode) =>
        withRewrite(
          { state: checkedState(), prepare: (dir) => chmodSync(path.join(dir, "規程.txt"), mode) },
          (run) => {
            assert.equal(run.status, 0, run.stderr);
            ownerOnly(run.dir);
            const saved = readFileSync(path.join(run.dir, REWRITE_STATE), "utf8");
            assert.ok(saved.includes('"formalization"'), saved);
            assert.ok(run.stdout.includes("書き直し案: 質問 0 個、矛盾 0 件"), run.stdout);
          },
        ),
      ),
    ).then(() => undefined);
  });
});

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
import { checkedState, SOURCE, withRewrite } from "./rewriteCliRun.js";

const REWRITE = "規程.書き直し案.txt";
const TABLE = "規程.変更点.md";
const REWRITE_STATE = "規程.書き直し案.tadashi.json";
const STOPPED = /前に作ったファイルがあるので止めました（.+）。手で直したものは名前を変え/;
const PRIVATE = 0o600;
const SHARED = 0o077;
const read = (dir: string, name: string): string => readFileSync(path.join(dir, name), "utf8");
const isRewriteRequest = (body: string): boolean => body.includes("書き直しを手伝う校閲者");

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
      const preview = run.stdout.indexOf("ファイルから読み取った条文");
      const question = run.stdout.indexOf("この条文を言語モデルに送って");
      assert.ok(preview >= 0 && question > preview, run.stdout);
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

describe("rewrite keeps a private document private", () => {
  it("creates every output no more readable than the document", (context) => {
    if (process.platform === "win32") return context.skip("POSIX permission bits only");
    const privately = (dir: string) => chmodSync(path.join(dir, "規程.txt"), PRIVATE);
    return withRewrite({ state: checkedState(), prepare: privately }, (run) => {
      assert.equal(run.status, 0, run.stderr);
      [REWRITE, TABLE, REWRITE_STATE].forEach((name) => {
        const mode = statSync(path.join(run.dir, name)).mode & 0o777;
        assert.equal(mode & SHARED, 0, `${name} is ${mode.toString(8)}`);
      });
    });
  });
});

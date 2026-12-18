import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type IncomingMessage, type Server } from "node:http";
import os from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import { sourceDigest } from "../src/core/sourceChange.js";
import { stateSchema, type State } from "../src/core/state.js";
import { childEnv, cli } from "./cliRun.js";
import { examplePath } from "./helpers.js";

const CHILD_TIMEOUT_MS = 120_000;
const SOURCE = readFileSync(examplePath("出張規程.txt"), "utf8");
const SAVED = stateSchema.parse(
  JSON.parse(readFileSync(examplePath("出張規程.tadashi.json"), "utf8")),
);
const NEW_ARTICLE3 = "日帰りの出張も、事前に申請する。";

type Replies = { rewrite: unknown; questions: unknown; formalization: unknown };

const DEFAULT_REPLIES: Replies = {
  rewrite: {
    changes: [
      { article: "第3条", after: NEW_ARTICLE3, reason: "第1条と食い違うので、第1条に合わせた" },
    ],
  },
  questions: { questions: [] },
  formalization: {
    ...SAVED.formalization,
    rules: (SAVED.formalization?.rules ?? []).filter((rule) => rule.id !== "rule3"),
    limitations: ["第3条: 第1条と同じなので式にしていない"],
  },
};

const message = (reply: unknown) => ({
  id: "msg_1",
  type: "message",
  role: "assistant",
  model: "claude-opus-5-5",
  content: [{ type: "text", text: JSON.stringify(reply) }],
  stop_reason: "end_turn",
  stop_sequence: null,
  usage: { input_tokens: 1, output_tokens: 1 },
});

const replyFor = (body: string, replies: Replies): unknown => {
  if (body.includes("書き直しを手伝う校閲者")) return replies.rewrite;
  if (body.includes("論理式のデータに直す担当者")) return replies.formalization;
  return replies.questions;
};

const readBody = (request: IncomingMessage): Promise<string> =>
  new Promise((resolve) => {
    const chunks: Buffer[] = [];
    request.on("data", (chunk: Buffer) => chunks.push(chunk));
    request.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
  });

const fakeApi = (replies: Replies, bodies: string[]): Promise<Server> =>
  new Promise((resolve) => {
    const server = createServer((request, response) => {
      void readBody(request).then((body) => {
        bodies.push(body);
        response.writeHead(200, { "content-type": "application/json", "x-should-retry": "false" });
        response.end(JSON.stringify(message(replyFor(body, replies))));
      });
    });
    server.listen(0, "127.0.0.1", () => resolve(server));
  });

const portOf = (server: Server): number => {
  const address = server.address();
  if (address === null || typeof address === "string") throw new Error("the fake API has no port");
  return address.port;
};

type Run = { status: number | null; stdout: string; stderr: string; dir: string };

const runRewrite = async (dir: string, port: number, extra: string[]): Promise<Run> => {
  const env = {
    ...childEnv,
    ANTHROPIC_API_KEY: "x",
    ANTHROPIC_BASE_URL: `http://127.0.0.1:${port}`,
  };
  const args = [
    "--import",
    "tsx",
    cli,
    "rewrite",
    path.join(dir, "規程.txt"),
    "--llm",
    "api",
    "--no-lean",
    ...extra,
  ];
  const child = spawn(process.execPath, args, { env, timeout: CHILD_TIMEOUT_MS });
  child.stdin.end();
  const out: string[] = [];
  const err: string[] = [];
  child.stdout.on("data", (chunk: Buffer) => out.push(chunk.toString("utf8")));
  child.stderr.on("data", (chunk: Buffer) => err.push(chunk.toString("utf8")));
  const status = await new Promise<number | null>((resolve) => child.on("close", resolve));
  return { status, stdout: out.join(""), stderr: err.join(""), dir };
};

const checkedState = (overrides: Partial<State> = {}): State => ({
  ...SAVED,
  sourceDigest: sourceDigest(SOURCE),
  ...overrides,
});

const withRewrite = async (
  setup: { state: State | null; extra?: string[]; replies?: Replies; existing?: string },
  body: (run: Run, bodies: string[]) => void,
): Promise<void> => {
  const dir = mkdtempSync(path.join(os.tmpdir(), "tadashi-kun-rewrite-"));
  const bodies: string[] = [];
  const server = await fakeApi(setup.replies ?? DEFAULT_REPLIES, bodies);
  try {
    writeFileSync(path.join(dir, "規程.txt"), SOURCE);
    if (setup.existing !== undefined)
      writeFileSync(path.join(dir, "規程.書き直し案.txt"), setup.existing);
    if (setup.state !== null)
      writeFileSync(path.join(dir, "規程.tadashi.json"), JSON.stringify(setup.state));
    body(await runRewrite(dir, portOf(server), setup.extra ?? ["--yes"]), bodies);
  } finally {
    server.closeAllConnections();
    server.close();
    rmSync(dir, { recursive: true, force: true });
  }
};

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

  it("with --no-llm, says a language model is needed", () =>
    withRewrite({ state: checkedState(), extra: ["--yes", "--no-llm"] }, (run, bodies) => {
      assert.equal(run.status, 2);
      assert.match(run.stderr, /書き直し案を作るには言語モデルが要ります/);
      assert.deepEqual(bodies, []);
    }));
});

describe("rewrite when the model finds nothing to change, or a rewrite already exists", () => {
  it("writes no file when there is nothing to change", () =>
    withRewrite(
      {
        state: checkedState(),
        replies: {
          ...DEFAULT_REPLIES,
          rewrite: { changes: [{ article: "第9条", after: "x", reason: "r" }] },
        },
      },
      (run) => {
        assert.equal(run.status, 0, run.stderr);
        assert.match(
          run.stdout,
          /注意: 第9条 への直しは入れませんでした（この番号の条文が見つかりません）/,
        );
        assert.match(run.stdout, /直すところは見つかりませんでした。書き直し案は作っていません。/);
        assert.equal(existsSync(path.join(run.dir, "規程.書き直し案.txt")), false);
      },
    ));

  it("with --yes, leaves a rewrite made before as it is", () =>
    withRewrite({ state: checkedState(), existing: "手で直した書き直し案\n" }, (run) => {
      assert.equal(run.status, 2);
      assert.match(
        run.stderr,
        /前に作った書き直し案を上書きしないよう止めました（.+規程\.書き直し案\.txt）。上書きするなら --yes を外して実行してください/,
      );
      assert.equal(
        readFileSync(path.join(run.dir, "規程.書き直し案.txt"), "utf8"),
        "手で直した書き直し案\n",
      );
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

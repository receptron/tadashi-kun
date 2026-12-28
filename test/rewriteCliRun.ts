// Runs rewrite against a fake API that answers by the system prompt each request carries.
import { spawn } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type IncomingMessage, type Server } from "node:http";
import assert from "node:assert/strict";
import os from "node:os";
import path from "node:path";
import { sourceDigest } from "../src/core/sourceChange.js";
import { stateSchema, type State } from "../src/core/state.js";
import { childEnv, cli } from "./cliRun.js";
import { examplePath } from "./helpers.js";
import { asReply } from "./strictReply.js";

const CHILD_TIMEOUT_MS = 120_000;
export const SOURCE = readFileSync(examplePath("出張規程.txt"), "utf8");
export const OUTPUTS = ["規程.書き直し案.txt", "規程.変更点.md", "規程.書き直し案.tadashi.json"];
export const assertNoOutputs = (dir: string): void =>
  OUTPUTS.forEach((name) => assert.equal(existsSync(path.join(dir, name)), false, name));

export const SAVED = stateSchema.parse(
  JSON.parse(readFileSync(examplePath("出張規程.tadashi.json"), "utf8")),
);
export const NEW_ARTICLE3 = "日帰りの出張も、事前に申請する。";

export type Replies = { rewrite: unknown; questions: unknown; formalization: unknown };

export const DEFAULT_REPLIES: Replies = {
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
  if (body.includes("論理式のデータに直す担当者")) return asReply(replies.formalization);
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

export type Run = { status: number | null; stdout: string; stderr: string; dir: string };

const runRewrite = async (
  dir: string,
  port: number,
  extra: string[],
  input: string,
  sourceName: string,
): Promise<Run> => {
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
    path.join(dir, sourceName),
    "--llm",
    "api",
    "--no-lean",
    ...extra,
  ];
  const child = spawn(process.execPath, args, { env, timeout: CHILD_TIMEOUT_MS });
  child.stdin.end(input);
  const out: string[] = [];
  const err: string[] = [];
  child.stdout.on("data", (chunk: Buffer) => out.push(chunk.toString("utf8")));
  child.stderr.on("data", (chunk: Buffer) => err.push(chunk.toString("utf8")));
  const status = await new Promise<number | null>((resolve) => child.on("close", resolve));
  return { status, stdout: out.join(""), stderr: err.join(""), dir };
};

export const checkedState = (overrides: Partial<State> = {}): State => ({
  ...SAVED,
  sourceDigest: sourceDigest(SOURCE),
  ...overrides,
});

type Setup = {
  state: State | null;
  extra?: string[];
  extraFor?: (dir: string) => string[];
  replies?: Replies;
  files?: Record<string, string>;
  prepare?: (dir: string) => void;
  input?: string;
  source?: { name: string; text: string };
};

export const withRewrite = async (
  setup: Setup,
  body: (run: Run, bodies: string[]) => void,
): Promise<void> => {
  const dir = mkdtempSync(path.join(os.tmpdir(), "tadashi-kun-rewrite-"));
  const bodies: string[] = [];
  const server = await fakeApi(setup.replies ?? DEFAULT_REPLIES, bodies);
  try {
    const source = setup.source ?? { name: "規程.txt", text: SOURCE };
    writeFileSync(path.join(dir, source.name), source.text);
    Object.entries(setup.files ?? {}).forEach(([name, text]) =>
      writeFileSync(path.join(dir, name), text),
    );
    setup.prepare?.(dir);
    const stateName = source.name.replace(/\.[^.]+$/, ".tadashi.json");
    if (setup.state !== null) writeFileSync(path.join(dir, stateName), JSON.stringify(setup.state));
    const extra = setup.extraFor?.(dir) ?? setup.extra ?? ["--yes"];
    const input = setup.input ?? "";
    body(await runRewrite(dir, portOf(server), extra, input, source.name), bodies);
  } finally {
    server.closeAllConnections();
    server.close();
    rmSync(dir, { recursive: true, force: true });
  }
};

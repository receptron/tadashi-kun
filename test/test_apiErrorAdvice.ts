import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { copyFileSync, mkdtempSync, rmSync } from "node:fs";
import { createServer, type Server } from "node:http";
import os from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import { childEnv, cli } from "./cliRun.js";
import { examplePath } from "./helpers.js";

const OK_STATUS = 200;
const CHILD_TIMEOUT_MS = 60_000;

// An API that answers every request with the same well-formed message.
const answeringServer = (message: Record<string, unknown>): Promise<Server> =>
  new Promise((resolve) => {
    const server = createServer((request, response) => {
      request.resume();
      request.on("end", () => {
        response.writeHead(OK_STATUS, { "content-type": "application/json" });
        response.end(JSON.stringify(message));
      });
    });
    server.listen(0, "127.0.0.1", () => resolve(server));
  });

const message = (stopReason: string, content: unknown[]) => ({
  id: "msg_1",
  type: "message",
  role: "assistant",
  model: "claude-opus-5-5",
  content,
  stop_reason: stopReason,
  stop_sequence: null,
  usage: { input_tokens: 1, output_tokens: 1 },
});

const portOf = (server: Server): number => {
  const address = server.address();
  if (address === null || typeof address === "string") throw new Error("the fake API has no port");
  return address.port;
};

const stderrOfCheck = async (port: number): Promise<string> => {
  const dir = mkdtempSync(path.join(os.tmpdir(), "tadashi-kun-api-"));
  try {
    const file = path.join(dir, "規程.txt");
    copyFileSync(examplePath("出張規程.txt"), file);
    const env = {
      ...childEnv,
      ANTHROPIC_API_KEY: "x",
      ANTHROPIC_BASE_URL: `http://127.0.0.1:${port}`,
    };
    const args = ["--import", "tsx", cli, "check", file, "--yes", "--llm", "api"];
    const child = spawn(process.execPath, args, { env, timeout: CHILD_TIMEOUT_MS });
    child.stdin.end();
    const stderr: string[] = [];
    child.stderr.on("data", (chunk: Buffer) => stderr.push(chunk.toString("utf8")));
    await new Promise((resolve) => child.on("close", resolve));
    return stderr.join("");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
};

const withServer = async (answer: Record<string, unknown>, body: (stderr: string) => void) => {
  const server = await answeringServer(answer);
  try {
    body(await stderrOfCheck(portOf(server)));
  } finally {
    server.closeAllConnections();
    server.close();
  }
};

describe("answers the API gives that are not failures of the request", () => {
  it("a refusal says to run again, without connection advice", () =>
    withServer(message("refusal", []), (stderr) => {
      assert.match(stderr, /言語モデルが回答を断りました。もう一度実行してください/);
      assert.doesNotMatch(stderr, /呼び出しに失敗しました|接続/);
    }));

  it("an answer that cannot be read says to run again, without connection advice", () =>
    withServer(message("max_tokens", []), (stderr) => {
      assert.match(
        stderr,
        /言語モデルの答えを決まった形として読めませんでした。もう一度実行してください/,
      );
      assert.doesNotMatch(stderr, /呼び出しに失敗しました|接続/);
    }));
});

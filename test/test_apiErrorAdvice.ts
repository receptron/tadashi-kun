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
const UNAUTHORIZED_STATUS = 401;
const RATE_LIMITED_STATUS = 429;

const apiError = (type: string) => ({ type: "error", error: { type, message: "x" } });
const CHILD_TIMEOUT_MS = 60_000;

// An API that answers every request with the same well-formed message.
const answeringServer = (message: Record<string, unknown>, status = OK_STATUS): Promise<Server> =>
  new Promise((resolve) => {
    const server = createServer((request, response) => {
      request.resume();
      request.on("end", () => {
        // x-should-retry keeps the SDK from waiting and retrying a refused request.
        response.writeHead(status, {
          "content-type": "application/json",
          "x-should-retry": "false",
        });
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

const withServer = async (
  answer: Record<string, unknown>,
  body: (stderr: string) => void,
  status = OK_STATUS,
) => {
  const server = await answeringServer(answer, status);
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

describe("API failures that already say how to fix them", () => {
  it("an authentication failure names where credentials come from, and nothing more", () =>
    withServer(
      apiError("authentication_error"),
      (stderr) => {
        assert.match(
          stderr,
          /API の認証情報を使えませんでした（401）: .+。API の認証情報を用意し、すでに設定しているときはその設定を確かめてください（`ant auth login`、ANTHROPIC_API_KEY、ANTHROPIC_AUTH_TOKEN など）$/m,
        );
        assert.doesNotMatch(stderr, /接続/);
      },
      UNAUTHORIZED_STATUS,
    ));

  it("a rate limit says to wait, and nothing more", () =>
    withServer(
      apiError("rate_limit_error"),
      (stderr) => {
        assert.match(
          stderr,
          /API の利用上限に達しました（429）: .+。少し待ってからやり直してください（上の理由が月や契約の上限のときは、待っても直りません）$/m,
        );
        assert.doesNotMatch(stderr, /接続/);
      },
      RATE_LIMITED_STATUS,
    ));
});

describe("a server's own words in an API failure", () => {
  it("are shown with any URL in them cut to where it points", () =>
    withServer(
      {
        type: "error",
        error: { type: "authentication_error", message: "see https://h.example/k?sig=SIGNEDQ" },
      },
      (stderr) => {
        assert.match(stderr, /（401）: 401 see https:\/\/h\.example\/k \(path/);
        assert.doesNotMatch(stderr, /SIGNEDQ/);
      },
      UNAUTHORIZED_STATUS,
    ));
});

describe("API answers the SDK cannot parse", () => {
  const RETRY_ONLY =
    /^エラー: 言語モデルの答えを決まった形として読めませんでした。もう一度実行してください$/m;
  it("a cut-off answer says to run again, without connection advice", () =>
    withServer(message("max_tokens", [{ type: "text", text: '{"questions":[' }]), (stderr) => {
      assert.match(stderr, RETRY_ONLY);
      assert.doesNotMatch(stderr, /呼び出しに失敗しました|接続/);
    }));

  // The SDK parses before the stop reason can be read, so a refusal in words reads as an unreadable answer.
  it("a refusal written as text says to run again, without connection advice", () =>
    withServer(message("refusal", [{ type: "text", text: "I cannot do that." }]), (stderr) => {
      assert.match(stderr, RETRY_ONLY);
      assert.doesNotMatch(stderr, /呼び出しに失敗しました|接続/);
    }));
});

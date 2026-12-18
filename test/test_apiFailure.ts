import assert from "node:assert/strict";
import { describe, it } from "node:test";
import Anthropic from "@anthropic-ai/sdk";
import {
  apiFailureMessage,
  CONNECTION_ADVICE,
  UNREADABLE_ANSWER_MESSAGE,
  type ApiFailureKind,
} from "../src/core/apiFailure.js";
import { classifyApiError } from "../src/node/apiErrors.js";

const MODEL = "m-1";
const statusError = (status: number, type: string, message: string) =>
  Anthropic.APIError.generate(
    status,
    { type: "error", error: { type, message } },
    message,
    new Headers(),
  );

const messageFor = (error: unknown): string => apiFailureMessage(MODEL, classifyApiError(error));

describe("classifyApiError", () => {
  const cases: [string, unknown, ApiFailureKind][] = [
    ["connection", new Anthropic.APIConnectionError({ message: "refused" }), "connection"],
    ["timeout", new Anthropic.APIConnectionTimeoutError(), "connection"],
    [
      "no credentials",
      new Anthropic.CredentialsError("Could not resolve authentication method"),
      "no-credentials",
    ],
    ["401", statusError(401, "authentication_error", "x"), "auth"],
    ["403", statusError(403, "permission_error", "x"), "auth"],
    ["429", statusError(429, "rate_limit_error", "x"), "rate-limit"],
    ["404", statusError(404, "not_found_error", "model: typo"), "model-not-found"],
    ["413", statusError(413, "request_too_large", "x"), "too-large"],
    ["400 too long", statusError(400, "invalid_request_error", "prompt is too long"), "too-large"],
    ["400 other", statusError(400, "invalid_request_error", "bad field"), "rejected"],
    ["402", statusError(402, "billing_error", "x"), "rejected"],
    ["408", statusError(408, "timeout_error", "x"), "server"],
    ["500", statusError(500, "api_error", "x"), "server"],
    ["529", statusError(529, "overloaded_error", "x"), "server"],
    [
      "parse",
      new Anthropic.AnthropicError("Failed to parse structured output"),
      "unreadable-answer",
    ],
    ["broken JSON", new SyntaxError("Unexpected end of JSON input"), "unknown"],
    [
      "missing field",
      new TypeError("Cannot read properties of undefined (reading 'map')"),
      "unknown",
    ],
    ["not an error", "x", "unknown"],
  ];
  cases.forEach(([name, error, kind]) => {
    it(name, () => assert.equal(classifyApiError(error).kind, kind));
  });
});

describe("apiFailureMessage", () => {
  it("gives connection advice only for a connection failure", () => {
    assert.ok(
      messageFor(new Anthropic.APIConnectionError({ message: "refused" })).endsWith(
        `。${CONNECTION_ADVICE}`,
      ),
    );
    [
      new Anthropic.CredentialsError("x"),
      statusError(401, "authentication_error", "x"),
      statusError(404, "not_found_error", "x"),
      statusError(413, "request_too_large", "x"),
      statusError(400, "invalid_request_error", "bad"),
      statusError(500, "api_error", "x"),
      new SyntaxError("x"),
    ].forEach((error) => assert.doesNotMatch(messageFor(error), /接続/, String(error)));
  });
});

describe("apiFailureMessage for each cause", () => {
  it("names how to fix credentials, and adds nothing after it", () => {
    assert.match(
      messageFor(new Anthropic.CredentialsError("x")),
      /認証情報が見つかりません（`ant auth login` か ANTHROPIC_API_KEY で設定してください）$/,
    );
    assert.match(
      messageFor(statusError(401, "authentication_error", "x")),
      /認証に失敗しました（`ant auth login` か ANTHROPIC_API_KEY を確認してください）$/,
    );
    assert.match(
      messageFor(statusError(429, "rate_limit_error", "x")),
      /少し待ってからやり直してください$/,
    );
  });

  it("names the model it used, whether or not --model was given", () => {
    assert.match(
      messageFor(statusError(404, "not_found_error", "x")),
      /（404）: .+。m-1 が使えるモデルかを確かめ、使えるモデルを --model で指定してから、もう一度実行してください$/,
    );
  });

  it("says to shorten a request that is too large, to wait on a server error, and to read a rejection", () => {
    assert.match(
      messageFor(statusError(413, "request_too_large", "x")),
      /。長すぎる条文を短くするか、文章を分けて、新しい名前のファイルに保存してから試してください$/,
    );
    assert.match(
      messageFor(statusError(529, "overloaded_error", "x")),
      /（529）: .+。少し待ってから、もう一度実行してください$/,
    );
    assert.match(
      messageFor(statusError(400, "invalid_request_error", "bad")),
      /（400）: .*bad.*。上に出ている理由を確かめてください$/,
    );
  });

  it("an unreadable answer says to run again, and anything else to tell the maker if it repeats", () => {
    assert.equal(messageFor(new Anthropic.AnthropicError("x")), UNREADABLE_ANSWER_MESSAGE);
    assert.equal(
      messageFor(new SyntaxError("broken")),
      "Claude API（m-1）の呼び出しに失敗しました: 答えを受け取れませんでした: broken。もう一度実行して、同じことが続くときは作った人に知らせてください",
    );
  });

  it("never prints an undefined status", () => {
    assert.doesNotMatch(
      messageFor(new Anthropic.APIConnectionError({ message: "refused" })),
      /undefined/,
    );
    assert.doesNotMatch(messageFor(new Anthropic.APIUserAbortError()), /undefined|null|（）/);
  });
});

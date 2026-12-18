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
const statusError = (status: number, type: string, message: string, details?: object) =>
  Anthropic.APIError.generate(
    status,
    { type: "error", error: { type, message, ...(details ? { details } : {}) } },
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
      "credentials",
    ],
    ["401", statusError(401, "authentication_error", "x"), "credentials"],
    ["403", statusError(403, "permission_error", "egress restricted"), "rejected"],
    ["429", statusError(429, "rate_limit_error", "x"), "rate-limit"],
    ["404", statusError(404, "not_found_error", "Route not found"), "rejected"],
    ["413", statusError(413, "request_too_large", "x"), "rejected"],
    ["400", statusError(400, "invalid_request_error", "model: string too long"), "rejected"],
    ["408", statusError(408, "timeout_error", "x"), "server"],
    ["500", statusError(500, "api_error", "x"), "server"],
    ["529", statusError(529, "overloaded_error", "x"), "server"],
    [
      "parse",
      new Anthropic.AnthropicError("Failed to parse structured output: x"),
      "unreadable-answer",
    ],
    [
      "profile",
      new Anthropic.AnthropicError("Profile 'p' not found; select an existing profile"),
      "unknown",
    ],
    ["broken JSON", new SyntaxError("Unexpected end of JSON input"), "unknown"],
    ["not an error", "x", "unknown"],
  ];
  cases.forEach(([name, error, kind]) => {
    it(name, () => assert.equal(classifyApiError(error).kind, kind));
  });
});

describe("apiFailureMessage keeps the API's own reason", () => {
  it("shows the reason for every cause but an unreadable answer", () => {
    [
      new Anthropic.CredentialsError("no method"),
      statusError(403, "permission_error", "egress restricted"),
      statusError(429, "rate_limit_error", "enforced_spend_limit_reached"),
      statusError(404, "not_found_error", "Route not found"),
      new Anthropic.AnthropicError("Profile 'p' not found"),
    ].forEach((error) =>
      assert.ok(
        messageFor(error).includes(String(error instanceof Error ? error.message : error)),
        String(error),
      ),
    );
    assert.equal(
      messageFor(new Anthropic.AnthropicError("Failed to parse structured output: x")),
      UNREADABLE_ANSWER_MESSAGE,
    );
  });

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
      statusError(500, "api_error", "x"),
      new SyntaxError("x"),
    ].forEach((error) => assert.doesNotMatch(messageFor(error), /接続/, String(error)));
  });

  it("never prints an undefined or empty status", () => {
    [
      new Anthropic.APIConnectionError({ message: "refused" }),
      new Anthropic.APIUserAbortError(),
      new Anthropic.CredentialsError("x"),
    ].forEach((error) => assert.doesNotMatch(messageFor(error), /undefined|null|（）/));
  });
});

describe("apiFailureMessage gives a step only where the cause is certain", () => {
  it("credentials name every place they can come from", () => {
    assert.match(
      messageFor(statusError(401, "authentication_error", "x")),
      /（401）: .+。API の認証情報を用意し、すでに設定しているときはその設定を確かめてください（`ant auth login`、ANTHROPIC_API_KEY、ANTHROPIC_AUTH_TOKEN など）$/,
    );
  });

  it("a rate limit says to wait, unless the reason is a monthly or contract cap", () => {
    assert.match(
      messageFor(statusError(429, "rate_limit_error", "x")),
      /。少し待ってからやり直してください（上の理由が月や契約の上限のときは、待っても直りません）$/,
    );
  });

  it("a server error says to wait, and other rejections to read the reason", () => {
    assert.match(
      messageFor(statusError(529, "overloaded_error", "x")),
      /（529）: .+。少し待ってから、もう一度実行してください$/,
    );
    assert.match(
      messageFor(statusError(413, "request_too_large", "x")),
      /（413）: .+。上に出ている理由を確かめてください$/,
    );
    assert.match(
      messageFor(statusError(404, "not_found_error", "x")),
      /（404）: .+。上に出ている理由を確かめてください$/,
    );
  });

  it("anything else says to read the reason, and to tell the maker if it repeats", () => {
    assert.equal(
      messageFor(new SyntaxError("broken")),
      "Claude API（m-1）の呼び出しに失敗しました: 答えを受け取れませんでした: broken。上に出ている理由を確かめてから、もう一度実行してください（同じことが続くときは、作った人に知らせてください）",
    );
  });
});

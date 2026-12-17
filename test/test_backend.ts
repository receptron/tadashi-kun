import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { z } from "zod";
import { chooseBackend, extractJsonText, isBackendRequest } from "../src/core/backend.js";
import { parseClaudeOutput } from "../src/core/claudeOutput.js";

describe("chooseBackend", () => {
  it("uses what was asked for", () => {
    assert.deepEqual(chooseBackend("api", {}, false), { ok: true, backend: "api" });
    assert.deepEqual(chooseBackend("claude", {}, true), { ok: true, backend: "claude" });
    assert.equal(chooseBackend("claude", {}, false).ok, false);
  });

  it("prefers the API when a credential is set, then the claude command", () => {
    assert.deepEqual(chooseBackend("auto", { ANTHROPIC_API_KEY: "k" }, true), {
      ok: true,
      backend: "api",
    });
    assert.deepEqual(chooseBackend("auto", { ANTHROPIC_AUTH_TOKEN: "t" }, false), {
      ok: true,
      backend: "api",
    });
    assert.deepEqual(chooseBackend("auto", { ANTHROPIC_API_KEY: "" }, true), {
      ok: true,
      backend: "claude",
    });
    ["ANTHROPIC_API_KEY", "ANTHROPIC_AUTH_TOKEN"].forEach((name) =>
      assert.deepEqual(chooseBackend("auto", { [name]: " \t\n" }, true), {
        ok: true,
        backend: "claude",
      }),
    );
    assert.equal(chooseBackend("auto", {}, false).ok, false);
  });

  it("says, when nothing is found, only what makes the default choice work", () => {
    const choice = chooseBackend("auto", {}, false);
    assert.equal(choice.ok, false);
    const message = choice.ok ? "" : choice.message;
    ["ANTHROPIC_API_KEY", "ANTHROPIC_AUTH_TOKEN", "Claude Code", "--llm api"].forEach((part) =>
      assert.ok(message.includes(part), part),
    );
    // A saved login is not read by the default choice, and --no-llm cannot check a new document.
    assert.ok(!/ant auth login か|--no-llm/.test(message), message);
  });

  it("recognizes only the three requests", () => {
    assert.deepEqual(["auto", "api", "claude", "openai", ""].map(isBackendRequest), [
      true,
      true,
      true,
      false,
      false,
    ]);
  });
});

describe("extractJsonText", () => {
  it("finds JSON in fences, in prose, or alone", () => {
    assert.equal(extractJsonText('```json\n{"a":1}\n```'), '{"a":1}');
    assert.equal(extractJsonText('答えです: {"a":{"b":2}} 以上'), '{"a":{"b":2}}');
    assert.equal(extractJsonText("{}"), "{}");
  });

  it("returns null without braces", () => {
    assert.equal(extractJsonText("no json"), null);
    assert.equal(extractJsonText("} {"), null);
  });
});

describe("parseClaudeOutput", () => {
  const schema = z.object({ answer: z.number() });

  it("reads the result field of the claude command's JSON", () => {
    assert.deepEqual(parseClaudeOutput(schema, JSON.stringify({ result: '{"answer": 42}' })), {
      ok: true,
      value: { answer: 42 },
    });
  });

  it("explains each way the output can be wrong", () => {
    assert.equal(parseClaudeOutput(schema, "not json").ok, false);
    assert.equal(parseClaudeOutput(schema, JSON.stringify({ other: 1 })).ok, false);
    assert.equal(parseClaudeOutput(schema, JSON.stringify({ result: "none" })).ok, false);
    assert.equal(parseClaudeOutput(schema, JSON.stringify({ result: "{broken" + "}" })).ok, false);
    assert.equal(
      parseClaudeOutput(schema, JSON.stringify({ result: '{"answer": "x"}' })).ok,
      false,
    );
  });
});

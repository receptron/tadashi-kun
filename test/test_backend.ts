import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { z } from "zod";
import {
  chooseBackend,
  extractJsonText,
  isBackendRequest,
  type CommandCheck,
} from "../src/core/backend.js";
import { parseClaudeOutput } from "../src/core/claudeOutput.js";

const present =
  (...commands: string[]): CommandCheck =>
  (command) =>
    commands.includes(command);

describe("chooseBackend", () => {
  it("uses what was asked for", () => {
    assert.deepEqual(chooseBackend("api", {}, present()), { ok: true, backend: "api" });
    assert.deepEqual(chooseBackend("claude", {}, present("claude")), {
      ok: true,
      backend: "claude",
    });
    assert.equal(chooseBackend("claude", {}, present()).ok, false);
  });

  it("prefers the API when a credential is set, then the claude command", () => {
    assert.deepEqual(chooseBackend("auto", { ANTHROPIC_API_KEY: "k" }, present("claude")), {
      ok: true,
      backend: "api",
    });
    assert.deepEqual(chooseBackend("auto", { ANTHROPIC_AUTH_TOKEN: "t" }, present()), {
      ok: true,
      backend: "api",
    });
    assert.deepEqual(chooseBackend("auto", { ANTHROPIC_API_KEY: "" }, present("claude")), {
      ok: true,
      backend: "claude",
    });
    ["ANTHROPIC_API_KEY", "ANTHROPIC_AUTH_TOKEN"].forEach((name) =>
      assert.deepEqual(chooseBackend("auto", { [name]: " \t\n" }, present("claude")), {
        ok: true,
        backend: "claude",
      }),
    );
    assert.equal(chooseBackend("auto", {}, present()).ok, false);
  });

  it("says, when nothing is found, only what makes the default choice work", () => {
    const choice = chooseBackend("auto", {}, present());
    assert.equal(choice.ok, false);
    const message = choice.ok ? "" : choice.message;
    [
      "ANTHROPIC_API_KEY",
      "ANTHROPIC_AUTH_TOKEN",
      "Claude Code",
      "--llm api",
      "OPENAI_API_KEY",
      "Codex",
    ].forEach((part) => assert.ok(message.includes(part), part));
    // A saved login is not read by the default choice, and --no-llm cannot check a new document.
    assert.ok(!/ant auth login か|--no-llm/.test(message), message);
  });

  it("recognizes only the five requests", () => {
    assert.deepEqual(
      ["auto", "api", "claude", "openai", "codex", "", "gpt", "Claude"].map(isBackendRequest),
      [true, true, true, true, true, false, false, false],
    );
  });
});

describe("extractJsonText", () => {
  it("finds JSON in fences, in prose, or alone", () => {
    assert.equal(extractJsonText('```json\n{"a":1}\n```'), '{"a":1}');
    assert.equal(extractJsonText('答えです: {"a":{"b":2}} 以上'), '{"a":{"b":2}}');
    assert.equal(extractJsonText("{}"), "{}");
  });

  it("keeps backticks quoted inside the answer, alone or in a fenced block", () => {
    const answer = '{"u":["```abc```"]}';
    assert.equal(extractJsonText(answer), answer);
    assert.equal(extractJsonText(`~~~\n${answer}`), answer);
    assert.equal(extractJsonText(`答えです\n\`\`\`json\n${answer}\n\`\`\`\n注: {a}`), answer);
    const braces = '{"u":["```{x}```"]}';
    assert.equal(extractJsonText(braces), braces);
  });

  it("still reads a fence written on one line", () => {
    assert.equal(extractJsonText('```json {"a":1}```'), '{"a":1}');
    assert.equal(extractJsonText('```{"a":1}```}'), '{"a":1}');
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

  it("cuts the answer out of the prose around it, as the schema gives it back", () => {
    const result = 'こたえです:\n```json\n{"answer": 42, "extra": 1}\n```';
    assert.deepEqual(parseClaudeOutput(schema, JSON.stringify({ result })), {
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

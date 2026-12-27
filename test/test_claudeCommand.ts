import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { z } from "zod";
import { claudeArgs, rejectsJsonSchemaOption } from "../src/core/claudeCommand.js";
import type { CommandFailure } from "../src/core/commandFailure.js";
import { parseClaudeStructuredOutput } from "../src/core/claudeOutput.js";

describe("claudeArgs", () => {
  it("adds the format and the model only when given", () => {
    assert.deepEqual(claudeArgs(null, null), ["-p", "--output-format", "json"]);
    assert.deepEqual(claudeArgs("m", null), ["-p", "--output-format", "json", "--model", "m"]);
    assert.deepEqual(claudeArgs("m", '{"type":"object"}'), [
      "-p",
      "--output-format",
      "json",
      "--json-schema",
      '{"type":"object"}',
      "--model",
      "m",
    ]);
  });
});

describe("rejectsJsonSchemaOption", () => {
  it("is true only when the command does not know the option", () => {
    const exit = (stderr: string): CommandFailure => ({ kind: "exit", code: 1, stderr });
    const timedOut: CommandFailure = { kind: "timed-out", timeout_ms: 1 };
    const notStarted: CommandFailure = {
      kind: "not-started",
      detail: "unknown option --json-schema",
    };
    assert.equal(rejectsJsonSchemaOption(exit("error: unknown option '--json-schema'")), true);
    assert.equal(rejectsJsonSchemaOption(exit("Unrecognized argument: --json-schema")), true);
    [
      exit("Error: --json-schema is not valid JSON"),
      exit("error: unknown option '--model'"),
      exit("Error: unrecognized argument 'foo' in --json-schema"),
      exit("error: unknown option '--json-schema-file'"),
      exit(""),
      timedOut,
      notStarted,
    ].forEach((failure) =>
      assert.equal(rejectsJsonSchemaOption(failure), false, JSON.stringify(failure)),
    );
  });
});

const schema = z.object({ answer: z.number() });
const read = (envelope: unknown) => parseClaudeStructuredOutput(schema, JSON.stringify(envelope));

describe("parseClaudeStructuredOutput", () => {
  it("reads structured_output, even without result or with result null", () => {
    assert.deepEqual(read({ structured_output: { answer: 2 }, result: null }), {
      ok: true,
      value: { answer: 2 },
    });
    assert.deepEqual(read({ structured_output: { answer: 1 }, stop_reason: "tool_use" }), {
      ok: true,
      value: { answer: 1 },
    });
  });

  it("does not look in result for the answer", () => {
    const reading = read({ result: '{"answer":1}' });
    assert.equal(reading.ok, false);
    assert.ok(!("refused" in reading));
  });

  it("names a refusal or an error the command reports, whatever else it carries", () => {
    assert.deepEqual(read({ is_error: true, result: " 失敗 ", structured_output: { answer: 1 } }), {
      ok: false,
      refused: "失敗",
    });
    assert.deepEqual(read({ stop_reason: "refusal" }), { ok: false, refused: "" });
    assert.deepEqual(read({ stop_reason: "refusal", result: null }), { ok: false, refused: "" });
    assert.deepEqual(read({ is_error: true, result: null }), { ok: false, refused: "" });
    assert.deepEqual(read({ is_error: true, result: { text: "x" } }), { ok: false, refused: "" });
  });

  it("says why a value or an output does not fit", () => {
    const wrong = read({ structured_output: { answer: "x" } });
    assert.ok(!wrong.ok && "error" in wrong && /expected number/u.test(wrong.error));
    const hintOf = (reading: ReturnType<typeof read>) =>
      !reading.ok && "retryHint" in reading ? reading.retryHint : null;
    assert.equal(
      hintOf(parseClaudeStructuredOutput(schema, "読めない")),
      "答えを JSON として読めませんでした。",
    );
    assert.equal(hintOf(read([1])), "コマンドの出力が決まった形ではありませんでした。");
    assert.equal(hintOf(read({ result: "x" })), "コマンドの出力が決まった形ではありませんでした。");
    assert.equal(hintOf(wrong), "答えが JSON スキーマに合いませんでした。");
  });
});

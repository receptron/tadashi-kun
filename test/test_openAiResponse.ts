import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { readOpenAiResponse } from "../src/core/openAiResponse.js";

const text = (value: string) => ({ type: "output_text", text: value });
const message = (content: object[], extra: object = {}) => ({
  type: "message",
  status: "completed",
  content,
  ...extra,
});
const response = (output: object[], extra: object = {}) => ({
  status: "completed",
  output,
  ...extra,
});

describe("readOpenAiResponse", () => {
  it("reads the text of the answer", () => {
    assert.deepEqual(readOpenAiResponse(response([message([text('{"a":'), text("1}")])])), {
      kind: "answer",
      text: '{"a":1}',
    });
  });

  it("reads only the final answer when the model also sent commentary", () => {
    const output = [
      message([text("途中 {a}")], { phase: "commentary" }),
      message([text('{"a":1}')], { phase: "final_answer" }),
    ];
    assert.deepEqual(readOpenAiResponse(response(output)), { kind: "answer", text: '{"a":1}' });
  });

  it("reads no unmarked message once any message is marked", () => {
    const output = [message([text("{")], { phase: "commentary" }), message([text('{"a":1}')])];
    assert.deepEqual(readOpenAiResponse(response(output)), { kind: "answer", text: "" });
  });

  it("finds no answer in commentary alone", () => {
    const output = [message([text('{"a":1}')], { phase: "commentary" })];
    assert.deepEqual(readOpenAiResponse(response(output)), { kind: "answer", text: "" });
  });

  it("reads every message when the server marks no phase", () => {
    const output = [message([text("{")], { phase: null }), message([text("}")])];
    assert.deepEqual(readOpenAiResponse(response(output)), { kind: "answer", text: "{}" });
  });

  it("passes over items that are not messages", () => {
    const output = [{ type: "reasoning", summary: [] }, message([text("{}")])];
    assert.deepEqual(readOpenAiResponse(response(output)), { kind: "answer", text: "{}" });
  });
});

describe("readOpenAiResponse, when there is no usable answer", () => {
  it("reports a refusal before anything else", () => {
    const output = [
      message([{ type: "refusal", refusal: "できません" }], { status: "incomplete" }),
    ];
    assert.deepEqual(readOpenAiResponse(response(output, { status: "incomplete" })), {
      kind: "refused",
      refusal: "できません",
    });
  });

  it("reports an answer that did not finish, from the response or any message", () => {
    const cases: [object, string][] = [
      [
        response([], { status: "incomplete", incomplete_details: { reason: "max_output_tokens" } }),
        "max_output_tokens",
      ],
      [response([], { status: "failed" }), "failed"],
      [response([message([text("{}")], { status: "in_progress" })]), "in_progress"],
      [{ output: [message([text("{}")], { status: "incomplete" })] }, "incomplete"],
      [
        { incomplete_details: { reason: "max_output_tokens" }, output: [message([text("{}")])] },
        "max_output_tokens",
      ],
      [{ incomplete_details: {}, output: [message([text("{}")])] }, "incomplete"],
    ];
    cases.forEach(([raw, reason]) =>
      assert.deepEqual(readOpenAiResponse(raw), { kind: "unfinished", reason }),
    );
  });

  it("does not throw on a response it cannot read", () => {
    [
      {},
      null,
      "x",
      42,
      { output: null },
      { output: "x" },
      { output: [null] },
      { output: [{ type: 1 }] },
    ].forEach((raw) =>
      assert.deepEqual(readOpenAiResponse(raw), { kind: "unreadable" }, JSON.stringify(raw)),
    );
    assert.deepEqual(
      readOpenAiResponse(
        response([
          message([text("{}")], { phase: "final_answer" }),
          { type: "message", status: "completed", phase: "final_answer" },
        ]),
      ),
      { kind: "unreadable" },
    );
    assert.deepEqual(
      readOpenAiResponse(response([message([{ type: "output_text" }, text("{}")])])),
      { kind: "unreadable" },
    );
    assert.deepEqual(readOpenAiResponse({ output: [{ type: "message" }] }), {
      kind: "unreadable",
    });
  });
});

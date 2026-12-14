import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { COMMANDS, isCommand, planSteps } from "../src/core/plan.js";
import { emptyState, type State } from "../src/core/state.js";
import { loadExampleState } from "./helpers.js";

const empty = emptyState("x.txt");
const full = loadExampleState("出張規程.tadashi.json");
const answeredOnly: State = { ...full, formalization: null };

describe("planSteps", () => {
  it("runs every step of check on a new file", () => {
    assert.deepEqual(planSteps("check", empty), {
      ask: true,
      formalize: true,
      verify: true,
      discards: [],
    });
  });

  it("reuses saved work in check and never discards it", () => {
    assert.deepEqual(planSteps("check", answeredOnly), {
      ask: false,
      formalize: true,
      verify: true,
      discards: [],
    });
    assert.deepEqual(planSteps("check", full), {
      ask: false,
      formalize: false,
      verify: true,
      discards: [],
    });
  });

  it("names what ask and formalize would throw away", () => {
    assert.deepEqual(planSteps("ask", full).discards, ["保存済みの答え 3 件", "保存済みの論理式"]);
    assert.deepEqual(planSteps("ask", answeredOnly).discards, ["保存済みの答え 3 件"]);
    assert.deepEqual(planSteps("formalize", full).discards, ["保存済みの論理式"]);
    assert.deepEqual(planSteps("formalize", answeredOnly).discards, []);
    assert.deepEqual(planSteps("ask", empty).discards, []);
  });

  it("runs only verification for verify", () => {
    assert.deepEqual(planSteps("verify", full), {
      ask: false,
      formalize: false,
      verify: true,
      discards: [],
    });
  });
});

describe("isCommand", () => {
  it("accepts the four commands and nothing else", () => {
    assert.ok(COMMANDS.every(isCommand));
    assert.deepEqual(["", "Check", "help", undefined, 1].map(isCommand), [
      false,
      false,
      false,
      false,
      false,
    ]);
  });
});

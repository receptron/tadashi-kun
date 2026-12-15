import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { COMMANDS, isCommand, isUnfinished, planSteps, type Command } from "../src/core/plan.js";
import type { SourceStatus } from "../src/core/sourceChange.js";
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

  it("starts check over, naming what it discards, once the text has changed", () => {
    assert.deepEqual(planSteps("check", full, "changed"), {
      ask: true,
      formalize: true,
      verify: true,
      discards: ["保存済みの答え 3 件", "保存済みの論理式"],
    });
    assert.deepEqual(planSteps("check", answeredOnly, "changed"), {
      ask: true,
      formalize: true,
      verify: true,
      discards: ["保存済みの答え 3 件"],
    });
    assert.deepEqual(planSteps("check", { ...full, answers: [] }, "changed"), {
      ask: true,
      formalize: true,
      verify: true,
      discards: ["保存済みの論理式"],
    });
  });

  it("keeps reusing saved work when the text is unchanged or cannot be compared", () => {
    const sources: SourceStatus[] = ["unchanged", "unknown"];
    sources.forEach((source) => {
      assert.deepEqual(planSteps("check", full, source), planSteps("check", full));
      assert.deepEqual(planSteps("check", answeredOnly, source), planSteps("check", answeredOnly));
    });
  });

  it("does not let a changed text alter what ask, formalize and verify do", () => {
    const commands: Command[] = ["ask", "formalize", "verify"];
    commands.forEach((command) =>
      assert.deepEqual(planSteps(command, full, "changed"), planSteps(command, full)),
    );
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

describe("planSteps with questions stopped partway", () => {
  const stopped: State = {
    ...empty,
    answers: answeredOnly.answers.slice(0, 1),
    progress: { questions: [], sectionsRead: 1 },
  };

  it("check and ask continue the questions without discarding the answers", () => {
    assert.deepEqual(planSteps("check", stopped, "unchanged"), {
      ask: true,
      formalize: true,
      verify: true,
      discards: [],
    });
    assert.deepEqual(planSteps("ask", stopped, "unchanged").discards, []);
    assert.deepEqual(planSteps("ask", stopped, "unknown").discards, []);
    assert.equal(isUnfinished(stopped), true);
    assert.equal(isUnfinished(answeredOnly), false);
  });

  it("starts over, naming the answers it discards, once the text has changed", () => {
    assert.deepEqual(planSteps("ask", stopped, "changed").discards, ["保存済みの答え 1 件"]);
    assert.deepEqual(planSteps("check", stopped, "changed").discards, ["保存済みの答え 1 件"]);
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

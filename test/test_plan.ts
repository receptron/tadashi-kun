import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  canContinue,
  COMMANDS,
  isCommand,
  isUnfinished,
  planSteps,
  type Command,
} from "../src/core/plan.js";
import type { SourceStatus } from "../src/core/sourceChange.js";
import { emptyState, type State } from "../src/core/state.js";
import { loadExampleState } from "./helpers.js";

const empty = emptyState("x.txt");
const full = loadExampleState("出張規程.tadashi.json");
const answeredOnly: State = { ...full, formalization: null };
const formalizationOfNothing = {
  entity: "x",
  predicates: [],
  rules: [],
  assumptions: [],
  limitations: [],
};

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
    progress: { questions: [], sectionsRead: 1, sectionCount: 2, byModel: true },
  };

  it("check and ask continue the questions without discarding the answers", () => {
    assert.deepEqual(planSteps("check", stopped, "unchanged"), {
      ask: true,
      formalize: true,
      verify: true,
      discards: [],
    });
    assert.deepEqual(planSteps("ask", stopped, "unchanged").discards, []);
    assert.deepEqual(planSteps("ask", stopped, "unknown").discards, [
      "保存済みの答え 1 件",
      "作りかけの質問（2 区切りのうち 1 区切り分）",
    ]);
    assert.equal(isUnfinished(stopped), true);
    assert.equal(isUnfinished(answeredOnly), false);
  });
});

describe("planSteps discarding questions stopped partway", () => {
  const stopped: State = {
    ...empty,
    answers: answeredOnly.answers.slice(0, 1),
    progress: { questions: [], sectionsRead: 1, sectionCount: 2, byModel: true },
  };

  it("names the answers it discards when the questions were half made the other way", () => {
    const withoutModel = (command: Command) => planSteps(command, stopped, "unchanged", false);
    assert.deepEqual(withoutModel("ask").discards, [
      "保存済みの答え 1 件",
      "作りかけの質問（2 区切りのうち 1 区切り分）",
    ]);
    assert.deepEqual(withoutModel("check").discards, [
      "保存済みの答え 1 件",
      "作りかけの質問（2 区切りのうち 1 区切り分）",
    ]);
    const madeAll: State = {
      ...stopped,
      progress: { questions: [], sectionsRead: 2, sectionCount: 2, byModel: true },
    };
    assert.deepEqual(planSteps("ask", madeAll, "unchanged", false).discards, []);
    assert.equal(canContinue(madeAll, false), true);
    assert.equal(canContinue(stopped, false), false);
  });

  it("names half-made questions it discards even before any answer was given", () => {
    const firstSave: State = { ...stopped, answers: [] };
    const withoutModel = (command: Command) => planSteps(command, firstSave, "unchanged", false);
    assert.deepEqual(withoutModel("ask").discards, ["作りかけの質問（2 区切りのうち 1 区切り分）"]);
    assert.deepEqual(withoutModel("check").discards, [
      "作りかけの質問（2 区切りのうち 1 区切り分）",
    ]);
    assert.deepEqual(planSteps("check", firstSave, "unknown").discards, [
      "作りかけの質問（2 区切りのうち 1 区切り分）",
    ]);
    assert.deepEqual(planSteps("ask", firstSave, "unchanged").discards, []);
  });

  it("makes the formula again when a saved one sits beside unfinished questions", () => {
    const mixed: State = { ...stopped, formalization: full.formalization };
    assert.equal(planSteps("check", mixed, "unchanged").formalize, true);
  });

  it("starts over, naming the answers it discards, once the text has changed", () => {
    const discarded = ["保存済みの答え 1 件", "作りかけの質問（2 区切りのうち 1 区切り分）"];
    assert.deepEqual(planSteps("ask", stopped, "changed").discards, discarded);
    assert.deepEqual(planSteps("check", stopped, "changed").discards, discarded);
  });
});

describe("planSteps with a formula stopped partway", () => {
  const halfFormalized: State = {
    ...answeredOnly,
    formalizing: {
      formalization: full.formalization ?? formalizationOfNothing,
      sectionsDone: 1,
      sectionCount: 3,
    },
  };
  const madeFormula = "作りかけの論理式（3 区切りのうち 1 区切り分）";

  it("continues it on check without asking again", () => {
    const plan = planSteps("check", halfFormalized, "unchanged");
    assert.deepEqual([plan.ask, plan.formalize, plan.discards], [false, true, []]);
  });

  it("continues it on check even when there were no questions to answer", () => {
    const noAnswers: State = { ...halfFormalized, answers: [] };
    const plan = planSteps("check", noAnswers, "unchanged");
    assert.deepEqual([plan.ask, plan.formalize, plan.discards], [false, true, []]);
  });

  it("names it among what is discarded when the text is not known to be the same", () => {
    (["changed", "unknown"] as const).forEach((source) => {
      assert.ok(planSteps("formalize", halfFormalized, source).discards.includes(madeFormula));
      assert.ok(planSteps("check", halfFormalized, source).discards.includes(madeFormula));
    });
  });

  it("leaves it to formalize to offer continuing", () => {
    assert.deepEqual(planSteps("formalize", halfFormalized, "unchanged").discards, []);
  });

  it("names it among what asking again discards", () => {
    assert.deepEqual(planSteps("ask", halfFormalized, "unchanged").discards, [
      "保存済みの答え 3 件",
      madeFormula,
    ]);
    assert.ok(planSteps("check", halfFormalized, "changed").discards.includes(madeFormula));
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

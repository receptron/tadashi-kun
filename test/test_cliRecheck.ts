import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  existsSync,
  linkSync,
  mkdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { splitArticles } from "../src/core/articles.js";
import { UNFORMALIZED_HEADING } from "../src/core/coverage.js";
import { lineMarks } from "../src/core/lineMarks.js";
import { sourceDigest } from "../src/core/sourceChange.js";
import { SENT_UNHIDDEN_NOTICE } from "../src/core/secrets.js";
import { STATE_VERSION, stateSchema } from "../src/core/state.js";
import { assertInOrder, claudeReplyLine, envWith, inTempDir, SHEBANG_SKIP } from "./cliFakes.js";
import { cli } from "./cliRun.js";
import { lit } from "./helpers.js";

const BEFORE = "第1条 社員は出張の前に申請する。\n第2条 日帰りの出張には日当を支払わない。\n";
const AFTER = "第1条 社員は出張の後に届け出る。\n第2条 日帰りの出張には日当を支払わない。\n";

const savedState = {
  version: STATE_VERSION,
  sourceFile: "規程.txt",
  sourceDigest: sourceDigest(BEFORE),
  lines: lineMarks(splitArticles(BEFORE)),
  answers: [{ questionId: "q1", articles: ["第2条"], question: "日帰りとは？", answer: "当日中" }],
  formalization: {
    entity: "出張",
    predicates: [
      { id: "Apply", label: "申請する" },
      { id: "DayTrip", label: "日帰りである" },
      { id: "Allowance", label: "日当を支払う" },
    ],
    rules: [
      {
        id: "rule1",
        article: "第1条",
        source: "社員は出張の前に申請する。",
        when: [],
        then: { kind: "all", literals: [lit("Apply")] },
      },
      {
        id: "rule2",
        article: "第2条",
        source: "日帰りの出張には日当を支払わない。",
        when: [lit("DayTrip")],
        then: { kind: "all", literals: [lit("Allowance", true)] },
      },
    ],
    assumptions: [{ id: "asm1", description: "日帰りの出張がある", literals: [lit("DayTrip")] }],
    limitations: [],
  },
};

const questions = { questions: [] };
const reading = {
  entity: "出張",
  predicates: [{ id: "Report", label: "届け出る" }],
  rules: [
    {
      id: "rule1b",
      article: "第1条",
      source: "社員は出張の後に届け出る。",
      when: [],
      then: { kind: "all", literals: [lit("Report")] },
    },
  ],
  assumptions: [],
  limitations: [],
};

// Answers a question request or a reading request, and keeps every prompt it was sent; with no
// reading given it fails on the reading request, as a model that stops partway would.
const answeringClaude = (
  dir: string,
  givenReading: object | null = reading,
  meanwhile: string[] = [],
): string => {
  const bin = path.join(dir, "bin");
  const replies = JSON.stringify({ questions, reading: givenReading });
  const script = [
    "#!/usr/bin/env node",
    'if (process.argv.includes("--version")) process.exit(0);',
    'const fs = process.getBuiltinModule("node:fs");',
    'const prompt = fs.readFileSync(0, "utf8");',
    `fs.appendFileSync(${JSON.stringify(path.join(dir, "prompts.txt"))}, prompt + "\\n----\\n");`,
    `const replies = ${replies};`,
    'const reply = prompt.includes("## 怪しい箇所の候補") ? replies.questions : replies.reading;',
    "if (reply === null) process.exit(3);",
    ...meanwhile,
    claudeReplyLine("reply"),
  ].join("\n");
  mkdirSync(bin, { recursive: true });
  writeFileSync(path.join(bin, "claude"), script, { mode: 0o755 });
  return bin;
};

const prepare = (dir: string) => {
  const source = path.join(dir, "規程.txt");
  const state = path.join(dir, "規程.tadashi.json");
  writeFileSync(source, AFTER);
  writeFileSync(state, JSON.stringify(savedState));
  return { source, state };
};

// A closing line no rule copies, saved with the rest, so a recheck keeps it as it was.
const CLOSING = "この規程は四月から施行する。\n";

const withKeptClosing = (dir: string) => {
  const { source, state } = prepare(dir);
  const text = `${BEFORE}${CLOSING}`;
  const lines = lineMarks(splitArticles(text));
  writeFileSync(state, JSON.stringify({ ...savedState, sourceDigest: sourceDigest(text), lines }));
  return { source, state };
};

const runWith = (dir: string, givenReading: object | null, ...args: string[]) =>
  spawnSync(process.execPath, ["--import", "tsx", cli, ...args], {
    encoding: "utf8",
    env: envWith(answeringClaude(dir, givenReading)),
  });

const run = (dir: string, ...args: string[]) => runWith(dir, reading, ...args);

// A second run saving the answers file while this one waits for the model.
const runWhileAnotherSaves = (dir: string, state: string, ...args: string[]) =>
  spawnSync(process.execPath, ["--import", "tsx", cli, ...args], {
    encoding: "utf8",
    env: envWith(
      answeringClaude(dir, reading, [`fs.appendFileSync(${JSON.stringify(state)}, "\\n");`]),
    ),
  });

// The new reading of 第1条 pays the allowance a kept rule forbids on a day trip.
const conflictingReading = {
  ...reading,
  predicates: [
    { id: "DayTrip", label: "日帰りである" },
    { id: "Allowance", label: "日当を支払う" },
  ],
  rules: [
    {
      id: "rule1b",
      article: "第1条",
      source: "社員は出張の後に届け出る。",
      when: [lit("DayTrip")],
      then: { kind: "all", literals: [lit("Allowance")] },
    },
  ],
};

// Not read by these runs; only whether every write keeps it is checked.
const SEEDED_PERMISSIONS = { version: 1, basisDigest: "seeded", predicates: [], permissions: [] };

const withSeededPermissions = (state: string): void => {
  const saved: unknown = JSON.parse(readFileSync(state, "utf8"));
  assert.ok(typeof saved === "object" && saved !== null);
  writeFileSync(state, JSON.stringify({ ...saved, permissions: SEEDED_PERMISSIONS }));
};

const keptPermissions = (state: string): unknown =>
  stateSchema.parse(JSON.parse(readFileSync(state, "utf8"))).permissions;

describe("check on a changed text keeps the saved permissions", SHEBANG_SKIP, () => {
  it("when the changed lines are read again", () => {
    inTempDir((dir) => {
      const { source, state } = prepare(dir);
      withSeededPermissions(state);
      const result = run(dir, "check", source, "--llm", "claude", "--no-lean", "--yes");
      assert.equal(result.status, 0, result.stderr);
      assert.equal(
        stateSchema.parse(JSON.parse(readFileSync(state, "utf8"))).sourceDigest,
        sourceDigest(AFTER),
      );
      assert.deepEqual(keptPermissions(state), SEEDED_PERMISSIONS);
    });
  });

  it("when only a line was removed", () => {
    inTempDir((dir) => {
      const { source, state } = prepare(dir);
      withSeededPermissions(state);
      const shorter = "第2条 日帰りの出張には日当を支払わない。\n";
      writeFileSync(source, shorter);
      const result = run(dir, "check", source, "--no-llm", "--no-lean", "--yes");
      assert.equal(result.status, 0, result.stderr);
      const saved = stateSchema.parse(JSON.parse(readFileSync(state, "utf8")));
      assert.equal(saved.sourceDigest, sourceDigest(shorter));
      assert.deepEqual(keptPermissions(state), SEEDED_PERMISSIONS);
    });
  });
});

describe("check on a changed text, with a secret in a changed line", SHEBANG_SKIP, () => {
  it("says, before asking, that the hidden part is still sent as written", () => {
    inTempDir((dir) => {
      const { source } = prepare(dir);
      const result = spawnSync(
        process.execPath,
        ["--import", "tsx", cli, "check", source, "--llm", "claude", "--no-lean", "--yes"],
        {
          encoding: "utf8",
          env: { ...envWith(answeringClaude(dir, reading)), CODEX_API_KEY: "出張の後に届け出る" },
        },
      );
      assert.equal(result.status, 0, result.stderr);
      assert.ok(!result.stdout.includes("出張の後に届け出る"), result.stdout);
      assert.ok(result.stdout.includes(SENT_UNHIDDEN_NOTICE), result.stdout);
    });
  });
});

describe("check on a changed text", SHEBANG_SKIP, () => {
  it("rechecks only the changed lines and keeps the rest", () => {
    inTempDir((dir) => {
      const { source, state } = prepare(dir);
      const result = run(dir, "check", source, "--llm", "claude", "--no-lean", "--yes");
      assert.equal(result.status, 0, result.stderr);
      assert.match(result.stdout, /変わった条文だけを確かめ直せます。確かめ直すのは次の 1 行です/);
      const prompts = readFileSync(path.join(dir, "prompts.txt"), "utf8");
      assert.match(prompts, /出張の後に届け出る/);
      assert.doesNotMatch(prompts, /日帰りの出張には日当を支払わない/);
      const saved = stateSchema.parse(JSON.parse(readFileSync(state, "utf8")));
      assert.deepEqual(
        saved.formalization?.rules.map((rule) => rule.id),
        ["rule2", "rule1b"],
      );
      assert.equal(saved.sourceDigest, sourceDigest(AFTER));
      assert.deepEqual(saved.lines, lineMarks(splitArticles(AFTER)));
    });
  });

  it("a first check shows the list before confirming and once more under the result", () => {
    inTempDir((dir) => {
      const source = path.join(dir, "規程.txt");
      writeFileSync(source, AFTER);
      const result = run(dir, "check", source, "--llm", "claude", "--no-lean", "--yes");
      assert.equal(result.status, 0, result.stderr);
      assertInOrder(result.stdout, [
        "（式にしなかった条文）第2条",
        "矛盾",
        UNFORMALIZED_HEADING,
        "  - 第2条 日帰りの出張には日当を支払わない。",
      ]);
      assert.equal(result.stdout.split(UNFORMALIZED_HEADING).length, 2, result.stdout);
    });
  });

  it("with --no-llm stops before touching the saved work, so CI can catch an unchecked edit", () => {
    inTempDir((dir) => {
      const { source, state } = prepare(dir);
      const before = readFileSync(state, "utf8");
      const result = run(dir, "check", source, "--no-llm", "--no-lean", "--yes");
      assert.equal(result.status, 2);
      assert.match(result.stderr, /変わった条文を確かめ直すには言語モデルが要ります/);
      assert.equal(readFileSync(state, "utf8"), before);
    });
  });
});

const runAnswering = (dir: string, input: string, ...args: string[]) =>
  spawnSync(process.execPath, ["--import", "tsx", cli, ...args], {
    encoding: "utf8",
    input,
    env: envWith(answeringClaude(dir)),
  });

describe("check on a changed text, asked at the terminal", SHEBANG_SKIP, () => {
  it("asks again before sending, and sends nothing when that is declined", () => {
    inTempDir((dir) => {
      const { source, state } = prepare(dir);
      const before = readFileSync(state, "utf8");
      const result = runAnswering(dir, "y\nn\n", "check", source, "--llm", "claude", "--no-lean");
      assert.equal(result.status, 2, result.stdout);
      assert.match(result.stdout, /この条文を言語モデルに送って進めますか/);
      assert.equal(existsSync(path.join(dir, "prompts.txt")), false);
      assert.equal(readFileSync(state, "utf8"), before);
    });
  });

  it("falls back to asking before discarding when the recheck is declined", () => {
    inTempDir((dir) => {
      const { source, state } = prepare(dir);
      const before = readFileSync(state, "utf8");
      const result = runAnswering(dir, "n\nn\n", "check", source, "--llm", "claude", "--no-lean");
      assert.equal(result.status, 2, result.stdout);
      assert.match(result.stdout + result.stderr, /を捨てて質問からやり直しますか/);
      assert.equal(existsSync(path.join(dir, "prompts.txt")), false);
      assert.equal(readFileSync(state, "utf8"), before);
    });
  });
});

describe("check on a changed text, beyond the model", SHEBANG_SKIP, () => {
  it("with only a line removed rechecks without the model", () => {
    inTempDir((dir) => {
      const { source, state } = prepare(dir);
      writeFileSync(source, "第2条 日帰りの出張には日当を支払わない。\n");
      const result = run(dir, "check", source, "--no-llm", "--no-lean", "--yes");
      assert.equal(result.status, 0, result.stderr);
      assert.match(
        result.stdout,
        /確かめ直すのは次の 0 行です[\s\S]*今の行と一つに対応づけられなかった行（[^）]*）: 第1条[\s\S]*条文は言語モデルに送りません/,
      );
      const saved = stateSchema.parse(JSON.parse(readFileSync(state, "utf8")));
      assert.deepEqual(
        saved.formalization?.rules.map((rule) => rule.id),
        ["rule2"],
      );
    });
  });

  it("with a changed definition says why and, with --yes, still refuses to discard", () => {
    inTempDir((dir) => {
      const { source, state } = prepare(dir);
      const before = readFileSync(state, "utf8");
      writeFileSync(source, `${AFTER}第3条 「出張」とは、会社の外で働くことをいう。\n`);
      const result = run(dir, "check", source, "--llm", "claude", "--no-lean", "--yes");
      assert.equal(result.status, 2);
      assert.match(
        result.stdout,
        /変わった条文だけを確かめ直すことはできません（言葉を定めたり範囲を決めたりする文/,
      );
      assert.match(result.stderr, /上書きしないよう止めました/);
      assert.equal(readFileSync(state, "utf8"), before);
    });
  });

  it("with no change uses the saved work without the model", () => {
    inTempDir((dir) => {
      const { source } = prepare(dir);
      writeFileSync(source, BEFORE);
      const result = run(dir, "check", source, "--no-llm", "--no-lean", "--yes");
      assert.equal(result.status, 0, result.stderr);
      assert.match(result.stdout, /保存済みの論理式を使います/);
    });
  });
});

describe("check on a changed text, checked before it is saved", SHEBANG_SKIP, () => {
  it("finds a contradiction between a kept rule and a new one, and saves both", () => {
    inTempDir((dir) => {
      const { source, state } = prepare(dir);
      const result = runWith(
        dir,
        conflictingReading,
        "check",
        source,
        "--llm",
        "claude",
        "--no-lean",
        "--yes",
      );
      assert.equal(result.status, 1, result.stderr);
      const saved = stateSchema.parse(JSON.parse(readFileSync(state, "utf8")));
      assert.deepEqual(
        saved.formalization?.rules.map((rule) => rule.id),
        ["rule2", "rule1b"],
      );
    });
  });

  it("leaves the save as it was when the model stops after the questions", () => {
    inTempDir((dir) => {
      const { source, state } = prepare(dir);
      const before = readFileSync(state);
      const result = runWith(dir, null, "check", source, "--llm", "claude", "--no-lean", "--yes");
      assert.equal(result.status, 2);
      assert.deepEqual(readFileSync(state), before);
    });
  });

  it("leaves the save as it was when the merged reading cannot be checked", () => {
    inTempDir((dir) => {
      const { source, state } = prepare(dir);
      const broken = structuredClone(savedState);
      broken.formalization.rules = broken.formalization.rules.map((rule) =>
        rule.id === "rule2" ? { ...rule, when: [lit("Ghost")] } : rule,
      );
      writeFileSync(state, JSON.stringify(broken));
      writeFileSync(source, "第2条 日帰りの出張には日当を支払わない。\n");
      const before = readFileSync(state);
      const result = run(dir, "check", source, "--no-llm", "--no-lean", "--yes");
      assert.equal(result.status, 2, result.stdout);
      assert.match(result.stderr, /論理式に問題があります/);
      assert.deepEqual(readFileSync(state), before);
    });
  });
});

describe("check on a changed text, what the model is given and what is kept", SHEBANG_SKIP, () => {
  it("leaves the save as it was when Lean does not confirm the result", () => {
    inTempDir((dir) => {
      const { source, state } = prepare(dir);
      writeFileSync(source, "第2条 日帰りの出張には日当を支払わない。\n");
      const before = readFileSync(state);
      const result = run(dir, "check", source, "--no-llm", "--yes", "--lean", process.execPath);
      assert.equal(result.status, 2, result.stdout);
      assert.match(result.stdout, /答えのファイルは書き換えていません/);
      assert.deepEqual(readFileSync(state), before);
    });
  });

  it("gives the model the answers about the whole text when it reads the changed lines", () => {
    inTempDir((dir) => {
      const { source, state } = prepare(dir);
      const wholeText = { questionId: "q2", articles: [], question: "対象は？", answer: "全社員" };
      writeFileSync(
        state,
        JSON.stringify({ ...savedState, answers: [...savedState.answers, wholeText] }),
      );
      const result = run(dir, "check", source, "--llm", "claude", "--no-lean", "--yes");
      assert.equal(result.status, 0, result.stderr);
      const sent = readFileSync(path.join(dir, "prompts.txt"), "utf8").split("\n----\n");
      const reading = sent.filter(
        (prompt) => prompt.trim() !== "" && !prompt.includes("## 怪しい箇所の候補"),
      );
      assert.ok(reading.length > 0 && reading.every((prompt) => prompt.includes("全社員")));
    });
  });

  const fullRecheck = (dir: string, answers: object[]) => {
    const { source, state } = prepare(dir);
    writeFileSync(source, BEFORE);
    writeFileSync(state, JSON.stringify({ ...savedState, answers, formalization: null }));
    const formalized = run(dir, "formalize", source, "--llm", "claude", "--yes");
    const checked = run(dir, "check", source, "--no-llm", "--no-lean", "--yes");
    return { formalized, checked, sent: readFileSync(path.join(dir, "prompts.txt"), "utf8") };
  };

  it("reads every line again from the saved answers once the saved reading is removed", () => {
    inTempDir((dir) => {
      const { formalized, checked, sent } = fullRecheck(dir, savedState.answers);
      assert.equal(formalized.status, 0, formalized.stderr);
      assert.equal(checked.status, 0, checked.stderr);
      assert.match(
        sent,
        /第1条 社員は出張の前に申請する。[\s\S]*第2条 日帰りの出張には日当を支払わない。/,
      );
      assert.match(sent, /当日中/);
      assert.doesNotMatch(sent, /## 怪しい箇所の候補/);
    });
  });

  it("asks nothing new on a full recheck of a text that had no questions", () => {
    inTempDir((dir) => {
      const { formalized, checked, sent } = fullRecheck(dir, []);
      assert.equal(formalized.status, 0, formalized.stderr);
      assert.equal(checked.status, 0, checked.stderr);
      assert.doesNotMatch(sent, /## 怪しい箇所の候補/);
    });
  });
});

describe("check on a changed text, against other writers", SHEBANG_SKIP, () => {
  it("does not write the Lean file over the answers file", () => {
    inTempDir((dir) => {
      const { source, state } = prepare(dir);
      writeFileSync(source, "第2条 日帰りの出張には日当を支払わない。\n");
      const before = readFileSync(state);
      const args = ["--no-llm", "--yes", "--lean", process.execPath, "--lean-out", state];
      const result = run(dir, "check", source, ...args);
      assert.equal(result.status, 2);
      assert.match(
        result.stderr,
        /--lean-out に、文章のファイル・答えのファイル・例のファイルと同じ場所は指定できません/,
      );
      assert.deepEqual(readFileSync(state), before);
    });
  });
});

describe("check on a changed text, against links and other runs", SHEBANG_SKIP, () => {
  it("does not write the Lean file over the text through a hard link", () => {
    inTempDir((dir) => {
      const { source, state } = prepare(dir);
      const link = path.join(dir, "別名.lean");
      linkSync(source, link);
      const [textBefore, stateBefore] = [readFileSync(source), readFileSync(state)];
      const args = ["--no-llm", "--yes", "--lean", process.execPath, "--lean-out", link];
      const result = run(dir, "check", source, ...args);
      assert.equal(result.status, 2);
      assert.match(
        result.stderr,
        /--lean-out に、文章のファイル・答えのファイル・例のファイルと同じ場所/,
      );
      assert.deepEqual([readFileSync(source), readFileSync(state)], [textBefore, stateBefore]);
    });
  });

  it("does not write the Lean file through a link to the answers file a first run creates", () => {
    inTempDir((dir) => {
      const { source, state } = prepare(dir);
      rmSync(state);
      const link = path.join(dir, "別名.lean");
      symlinkSync(state, link);
      const args = ["--llm", "claude", "--yes", "--lean", process.execPath, "--lean-out", link];
      const result = run(dir, "check", source, ...args);
      assert.equal(result.status, 2, result.stderr);
      assert.match(
        result.stderr,
        /--lean-out に、文章のファイル・答えのファイル・例のファイルと同じ場所/,
      );
      assert.equal(typeof JSON.parse(readFileSync(state, "utf8")), "object");
    });
  });

  it("stops without overwriting when the answers file was saved by someone else meanwhile", () => {
    inTempDir((dir) => {
      const { source, state } = prepare(dir);
      const result = runWhileAnotherSaves(
        dir,
        state,
        "check",
        source,
        "--llm",
        "claude",
        "--no-lean",
        "--yes",
      );
      assert.equal(result.status, 2);
      assert.match(result.stderr, /ほかで書き換えられました/);
      const kept = readFileSync(state, "utf8");
      assert.ok(kept.startsWith(JSON.stringify(savedState)) && kept.endsWith("\n"));
    });
  });
});

describe("check on a changed text lists unformalized lines", SHEBANG_SKIP, () => {
  it("lists unformalized lines of the whole text after a recheck, kept and new alike", () => {
    inTempDir((dir) => {
      const { source } = withKeptClosing(dir);
      writeFileSync(source, `${AFTER}${CLOSING}第3条 附則を定める。\n`);
      const result = run(dir, "check", source, "--llm", "claude", "--no-lean", "--yes");
      assert.equal(result.status, 0, result.stderr);
      const listed = result.stdout.slice(result.stdout.lastIndexOf(UNFORMALIZED_HEADING));
      assertInOrder(listed, [
        UNFORMALIZED_HEADING,
        "  - 3行目 この規程は四月から施行する。",
        "  - 第3条 附則を定める。",
      ]);
      assert.equal(listed.includes("日帰りの出張には日当を支払わない"), false, listed);
    });
  });

  it("lists a kept unformalized line after a recheck with only a line removed", () => {
    inTempDir((dir) => {
      const { source } = withKeptClosing(dir);
      writeFileSync(source, `第2条 日帰りの出張には日当を支払わない。\n${CLOSING}`);
      const result = run(dir, "check", source, "--no-llm", "--no-lean", "--yes");
      assert.equal(result.status, 0, result.stderr);
      assertInOrder(result.stdout, [
        UNFORMALIZED_HEADING,
        "  - 2行目 この規程は四月から施行する。",
      ]);
    });
  });
});

// A save from before digests were kept: same answers and formulas, no digest and no line marks.
const withoutDigest = () => ({
  version: savedState.version,
  sourceFile: savedState.sourceFile,
  answers: savedState.answers,
  formalization: savedState.formalization,
});

describe(
  "check lists unformalized lines only from a digest made for this text",
  SHEBANG_SKIP,
  () => {
    it("lists them after making formulas from saved answers that carry no digest", () => {
      inTempDir((dir) => {
        const { source, state } = prepare(dir);
        writeFileSync(state, JSON.stringify({ ...withoutDigest(), formalization: null }));
        const result = run(dir, "check", source, "--llm", "claude", "--no-lean", "--yes");
        assert.equal(result.status, 0, result.stderr);
        const listed = result.stdout.slice(result.stdout.lastIndexOf(UNFORMALIZED_HEADING));
        assertInOrder(listed, [
          UNFORMALIZED_HEADING,
          "  - 第2条 日帰りの出張には日当を支払わない。",
        ]);
      });
    });

    it("lists nothing when saved formulas carry no digest", () => {
      inTempDir((dir) => {
        const { source, state } = prepare(dir);
        writeFileSync(state, JSON.stringify(withoutDigest()));
        writeFileSync(source, `${CLOSING}${AFTER}`);
        const result = run(dir, "check", source, "--no-llm", "--no-lean", "--yes");
        assert.equal(result.status, 0, result.stderr);
        assert.equal(result.stdout.includes(UNFORMALIZED_HEADING), false, result.stdout);
      });
    });
  },
);

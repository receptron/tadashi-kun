import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import { stateWithReadings } from "../src/core/exampleSave.js";
import { parseExamples } from "../src/core/examples.js";
import { emptyState } from "../src/core/state.js";
import { MAX_EXAMPLE_FILE_BYTES, readExampleFile } from "../src/node/exampleCheck.js";
import {
  exampleRequest,
  examplesOptionProblem,
  examplesToCheck,
  type ExampleLlm,
} from "../src/node/exampleWiring.js";
import type { GenerateJson } from "../src/node/llm.js";
import { formalizationOf, lit, rule } from "./helpers.js";
import { fakeIo } from "./pipelineFakes.js";

const TRAVEL = formalizationOf(
  ["DayTrip", "Paid"],
  [rule("r1", [lit("DayTrip")], "all", [lit("Paid", true)])],
);
const [SOURCE] = parseExamples("日帰り → 旅費は出ない").examples;
const READING = { premise: [lit("DayTrip")], expected: [lit("Paid", true)] };

describe("stateWithReadings", () => {
  const state = { ...emptyState("規程.txt"), formalization: TRAVEL };
  const fresh = SOURCE === undefined ? [] : [{ source: SOURCE, formula: READING }];

  it("keeps the readings of a check that finished", () => {
    const kept = stateWithReadings(state, fresh, true);
    assert.equal(kept?.exampleCache?.entries.length, 1);
  });

  it("keeps nothing from a check that could not finish", () => {
    assert.equal(stateWithReadings(state, fresh, false), null);
  });

  it("has nothing to keep when every reading was saved already", () => {
    assert.equal(stateWithReadings(state, [], true), null);
  });

  it("has nothing to keep without formulas", () => {
    assert.equal(stateWithReadings(emptyState("規程.txt"), fresh, true), null);
  });
});

const readingFile = async (content: string | Buffer): Promise<string> => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "tadashi-kun-examples-"));
  try {
    const file = path.join(dir, "例.txt");
    await writeFile(file, content);
    await readExampleFile(file);
    return "read";
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
};

describe("examplesToCheck and readExampleFile", () => {
  it("reads nothing without --examples", async () => {
    assert.equal(await examplesToCheck(undefined), null);
  });

  it("refuses --examples on every command but check", () => {
    ["doctor", "ask", "formalize", "verify", "rewrite", undefined].forEach((command) =>
      assert.match(examplesOptionProblem(command, "例.txt") ?? "", /check でだけ使えます/u),
    );
    assert.equal(examplesOptionProblem("check", "例.txt"), null);
    assert.equal(examplesOptionProblem("verify", undefined), null);
  });

  it("reads a file of examples", async () => {
    assert.equal(await readingFile("日帰り → 旅費は出ない\n"), "read");
  });

  it("says a file with no example has none", async () => {
    assert.match(await readingFile("# 見出しだけ\n\n"), /例が一つもありません/u);
  });

  it("lists every mistake in the file", async () => {
    const message = await readingFile("矢印なし\n日帰り → \n");
    assert.match(message, /1行目: 「→」をちょうど一つ/u);
    assert.match(message, /2行目: /u);
  });

  it("names the file it cannot read as text", async () => {
    const message = await readingFile(Buffer.from([0xff, 0xfe, 0x00]));
    assert.match(message, /例のファイル .*例\.txt を読めません/u);
  });
});

const EXAMPLE_LINE = "日帰り → 旅費は出ない\n";
const sized = (bytes: number): string =>
  `${EXAMPLE_LINE}#${"x".repeat(bytes - Buffer.byteLength(EXAMPLE_LINE) - 1)}`;

describe("readExampleFile limits", () => {
  it("reads a file exactly at the size limit and refuses one byte more", async () => {
    assert.equal(await readingFile(sized(MAX_EXAMPLE_FILE_BYTES)), "read");
    assert.match(await readingFile(sized(MAX_EXAMPLE_FILE_BYTES + 1)), /大きすぎます/u);
  });

  it("refuses something that is not a plain file", async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "tadashi-kun-examples-"));
    try {
      await assert.rejects(readExampleFile(dir), /ふつうのファイルではありません/u);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});

const generate: GenerateJson = async () => {
  throw new Error("呼ばない");
};

const counting = (llm: ExampleLlm | null) => {
  const chosen = { count: 0 };
  const chooseLlm = () => {
    chosen.count += 1;
    return llm;
  };
  return { chosen, chooseLlm };
};

describe("exampleRequest", () => {
  const sources = SOURCE === undefined ? [] : [SOURCE];

  it("chooses the model only when an example is sent, and only once", async () => {
    const { chosen, chooseLlm } = counting({ generate, exampleGate: { kind: "none" } });
    const io = fakeIo();
    const request = exampleRequest(sources, { io, offline: false, file: "dir/例.txt", chooseLlm });
    assert.equal(chosen.count, 0);
    assert.equal(request.deps.fileLabel, "例.txt");
    assert.equal(await request.deps.confirmSend(sources), true);
    request.deps.getGenerator();
    assert.equal(chosen.count, 1);
    assert.ok(io.lines.includes("  1行目: 日帰り → 旅費は出ない"), io.lines.join("\n"));
  });

  it("stops before sending when the automatically chosen agent is refused", async () => {
    const refuse = { kind: "refuse" as const, message: "止めました" };
    const { chooseLlm } = counting({ generate, exampleGate: refuse });
    const io = fakeIo();
    const request = exampleRequest(sources, { io, offline: false, file: "例.txt", chooseLlm });
    await assert.rejects(request.deps.confirmSend(sources), /止めました/u);
    assert.deepEqual(io.confirmed, []);
  });

  it("says a model is needed when none can be used", async () => {
    const { chooseLlm } = counting(null);
    const request = exampleRequest(sources, {
      io: fakeIo(),
      offline: false,
      file: "例.txt",
      chooseLlm,
    });
    await assert.rejects(request.deps.confirmSend(sources), /言語モデルが要ります/u);
  });
});

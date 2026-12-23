import assert from "node:assert/strict";
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import {
  otherDocumentsAnswers,
  renamedExample,
  withoutLastExtension,
  type AnswersOwner,
} from "../src/core/answersOwner.js";
import { markdownToReading } from "../src/core/markdownText.js";
import { sourceDigest } from "../src/core/sourceChange.js";
import { runCli, runCliWithInput } from "./cliRun.js";
import { inTempDir } from "./cliFakes.js";
import { examplePath, loadExampleState } from "./helpers.js";

const owner = (overrides: Partial<AnswersOwner>): AnswersOwner => ({
  stateName: "規程.tadashi.json",
  savedFor: "規程.md",
  current: "規程.txt",
  savedForExists: () => true,
  status: "changed",
  ...overrides,
});

describe("otherDocumentsAnswers", () => {
  it("stops when another document with other text owns the answers, and says how to go on", () => {
    const message = otherDocumentsAnswers(owner({})) ?? "";
    assert.match(
      message,
      /^規程\.tadashi\.json は 規程\.md の答えのファイルです。規程\.txt は、答えを保存したときと文章か並び方が違います/,
    );
    assert.match(message, /取り違えないように止めました/);
    assert.match(message, /名前を 規程-2\.txt などに変えてから、check を実行してください/);
  });

  it("goes on for the same text saved under another extension, or when it cannot tell", () => {
    assert.equal(otherDocumentsAnswers(owner({ status: "unchanged" })), null);
    assert.equal(otherDocumentsAnswers(owner({ status: "unknown" })), null);
  });

  it("looks the old document up only when the name and the text leave it open", () => {
    const lookedUp = { count: 0 };
    const counting = () => {
      lookedUp.count += 1;
      return true;
    };
    otherDocumentsAnswers(owner({ status: "unchanged", savedForExists: counting }));
    otherDocumentsAnswers(owner({ status: "unknown", savedForExists: counting }));
    otherDocumentsAnswers(owner({ current: "規程.md", savedForExists: counting }));
    otherDocumentsAnswers(owner({ savedFor: "", savedForExists: counting }));
    assert.equal(lookedUp.count, 0);
    otherDocumentsAnswers(owner({ savedForExists: counting }));
    assert.equal(lookedUp.count, 1);
  });

  it("goes on for the same document, however its name is spelled", () => {
    assert.equal(otherDocumentsAnswers(owner({ current: "規程.md" })), null);
    assert.equal(otherDocumentsAnswers(owner({ current: "規程.MD" })), null);
    const decomposed = "ガイド.md".normalize("NFD");
    assert.notEqual(decomposed, "ガイド.md");
    assert.equal(
      otherDocumentsAnswers(owner({ savedFor: "ガイド.md", current: decomposed })),
      null,
    );
  });

  it("goes on when the other document is gone, so a renamed document keeps its answers", () => {
    assert.equal(otherDocumentsAnswers(owner({ savedForExists: () => false })), null);
  });

  it("goes on when the answers name no document", () => {
    assert.equal(otherDocumentsAnswers(owner({ savedFor: "" })), null);
  });
});

describe("renamedExample", () => {
  it("suggests a name whose answers file is a different one", () => {
    ["規程.txt", "規程", ".規程", "a.b.txt", ".tar.gz", "x."].forEach((file) => {
      const suggested = renamedExample(file);
      assert.notEqual(withoutLastExtension(suggested), withoutLastExtension(file), file);
      assert.notEqual(withoutLastExtension(suggested), "", file);
    });
    assert.equal(renamedExample("a.b.txt"), "a.b-2.txt");
    assert.equal(renamedExample(".規程"), "文書-2.規程");
  });
});

const STATE = "e.tadashi.json";

// The digest is of the example read as Markdown, so e.md with the same text reads as unchanged.
const placeExample = (dir: string): string => {
  const state = path.join(dir, STATE);
  copyFileSync(examplePath("出張規程.txt"), path.join(dir, "e.txt"));
  const reading = markdownToReading(readFileSync(path.join(dir, "e.txt"), "utf8"));
  const saved = {
    ...loadExampleState("出張規程.tadashi.json"),
    sourceFile: "e.txt",
    sourceDigest: sourceDigest(reading.text, reading.layout),
  };
  writeFileSync(state, JSON.stringify(saved));
  return state;
};

const OTHER_TEXT = "第1条 出張には、旅費を支給する。\n";
const OWNER_MESSAGE =
  /e\.tadashi\.json は e\.txt の答えのファイルです。e\.md は、答えを保存したときと文章か並び方が違います/;

describe("a document beside another that owns the answers file", () => {
  const commands = ["ask", "formalize", "check", "verify", "rewrite"];
  commands.forEach((command) => {
    it(`${command} stops before touching the other document's answers`, () => {
      inTempDir((dir) => {
        const state = placeExample(dir);
        const before = readFileSync(state, "utf8");
        writeFileSync(path.join(dir, "e.md"), OTHER_TEXT);
        const result = runCli(command, path.join(dir, "e.md"), "--no-llm", "--yes", "--no-lean");
        assert.equal(result.status, 2, result.stdout);
        assert.match(result.stderr, OWNER_MESSAGE);
        assert.equal(readFileSync(state, "utf8"), before);
        assert.equal(existsSync(path.join(dir, "e.書き直し案.txt")), false);
      });
    });
  });

  it("stops before asking whether to discard, even when the answer would be yes", () => {
    inTempDir((dir) => {
      const state = placeExample(dir);
      const before = readFileSync(state, "utf8");
      writeFileSync(path.join(dir, "e.md"), OTHER_TEXT);
      const result = runCliWithInput("y\n".repeat(10), "ask", path.join(dir, "e.md"), "--no-llm");
      assert.equal(result.status, 2, result.stdout);
      assert.match(result.stderr, OWNER_MESSAGE);
      assert.doesNotMatch(result.stdout, /捨てて|\[Y\/n\]/);
      assert.equal(readFileSync(state, "utf8"), before);
    });
  });
});

describe("a document that may share the answers file", () => {
  const verifies = (dir: string): void => {
    const result = runCli("verify", path.join(dir, "e.md"), "--no-lean");
    assert.equal(result.status, 1, result.stderr);
    assert.match(result.stdout, /矛盾 1:/);
  };

  it("goes on when the document the answers were made for is gone, even with other text", () => {
    inTempDir((dir) => {
      placeExample(dir);
      renameSync(path.join(dir, "e.txt"), path.join(dir, "e.md"));
      verifies(dir);
      writeFileSync(path.join(dir, "e.md"), OTHER_TEXT);
      verifies(dir);
    });
  });

  it("goes on for the same text saved under another extension beside it", () => {
    inTempDir((dir) => {
      placeExample(dir);
      copyFileSync(path.join(dir, "e.txt"), path.join(dir, "e.md"));
      verifies(dir);
    });
  });

  it("does not take a folder in the old name for the old document", () => {
    inTempDir((dir) => {
      placeExample(dir);
      rmSync(path.join(dir, "e.txt"));
      writeFileSync(path.join(dir, "e.md"), OTHER_TEXT);
      mkdirSync(path.join(dir, "e.txt"));
      verifies(dir);
    });
  });

  it(
    "does not take a dangling link in the old name for the old document",
    { skip: process.platform === "win32" ? "symlinks need extra rights on Windows" : false },
    () => {
      inTempDir((dir) => {
        placeExample(dir);
        rmSync(path.join(dir, "e.txt"));
        writeFileSync(path.join(dir, "e.md"), OTHER_TEXT);
        symlinkSync(path.join(dir, "missing.txt"), path.join(dir, "e.txt"));
        verifies(dir);
      });
    },
  );

  it(
    "does not look at the old name when the text is the same, so a broken link there is no stop",
    { skip: process.platform === "win32" ? "symlinks need extra rights on Windows" : false },
    () => {
      inTempDir((dir) => {
        placeExample(dir);
        copyFileSync(path.join(dir, "e.txt"), path.join(dir, "e.md"));
        rmSync(path.join(dir, "e.txt"));
        symlinkSync(path.join(dir, "e.txt"), path.join(dir, "e.txt"));
        verifies(dir);
      });
    },
  );
});

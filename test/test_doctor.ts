import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { describe, it } from "node:test";
import type { CommandCheck } from "../src/core/backend.js";
import {
  doctorReport,
  leanVersionLine,
  MIN_NODE_MAJOR,
  type Prerequisites,
} from "../src/core/doctor.js";

const present =
  (...commands: string[]): CommandCheck =>
  (command) =>
    commands.includes(command);

const ALL_THERE: Prerequisites = {
  nodeVersion: "24.1.0",
  lean: { found: true, path: "/home/a/.elan/bin/lean", answer: "Lean (version 4.37.0, Release)" },
  request: "auto",
  env: { ANTHROPIC_API_KEY: "key" },
  commands: present("claude"),
};

const report = (change: Partial<Prerequisites>) => doctorReport({ ...ALL_THERE, ...change });

// The mark and the lines under one item, e.g. ["○", "Claude Code（claude コマンド）を使います"].
const item = (text: string, name: string): string[] => {
  const lines = text.split("\n");
  const start = lines.findIndex((line) => line.endsWith(` ${name}`));
  assert.notEqual(start, -1, `${name} is not in:\n${text}`);
  const rest = lines.slice(start + 1);
  const end = rest.findIndex((line) => !line.startsWith("    "));
  const body = (end === -1 ? rest : rest.slice(0, end)).map((line) => line.trim());
  return [lines[start]?.split(" ")[0] ?? "", ...body];
};

const READY = "使えます。必要なものはすべてそろっています。";
const NOT_READY = "このままでは調べられません。× の付いたものを用意してください。";

describe("doctorReport", () => {
  it("says first that everything is ready, then lists each item", () => {
    const { ready, text } = report({});
    assert.equal(ready, true);
    assert.equal(text.split("\n")[0], READY);
    assert.deepEqual(item(text, "Node.js"), ["○", "バージョン 24.1.0"]);
    assert.equal(item(text, "言語モデル")[0], "○");
    assert.match(item(text, "言語モデル")[1] ?? "", /^Claude の API（/);
    assert.deepEqual(item(text, "Lean"), [
      "○",
      "Lean (version 4.37.0, Release)（/home/a/.elan/bin/lean）",
    ]);
  });

  it("names the model the commands will use, as they would choose it", () => {
    const uses = (change: Partial<Prerequisites>): string => {
      const { ready, text } = report(change);
      assert.equal(ready, true, JSON.stringify(change));
      const [mark, line] = item(text, "言語モデル");
      assert.equal(mark, "○");
      return line ?? "";
    };
    assert.match(uses({ env: {} }), /^Claude Code/);
    assert.match(uses({ env: { ANTHROPIC_API_KEY: "" } }), /^Claude Code/);
    assert.match(
      uses({ env: { ANTHROPIC_AUTH_TOKEN: "t" }, commands: present() }),
      /^Claude の API/,
    );
    assert.match(uses({ request: "claude" }), /^Claude Code/);
    assert.match(uses({ request: "api", commands: present() }), /^Claude の API/);
  });
});

describe("doctorReport on the language model", () => {
  it("marks the API as unchecked when --llm api has no credential variable", () => {
    const { ready, text } = report({ request: "api", env: {}, commands: present() });
    assert.equal(ready, true);
    assert.equal(
      text.split("\n")[0],
      "たぶん使えます。？ の付いたものは、ここでは確かめていません。",
    );
    const [mark, first, second] = item(text, "言語モデル");
    assert.equal(mark, "？");
    assert.match(first ?? "", /確かめていません/);
    assert.match(
      second ?? "",
      /^止まるときは、ant auth login などで使える認証情報を用意してください$/,
    );
  });

  it("names both notes when one item is unchecked and another optional", () => {
    const { text } = report({ request: "api", env: {}, lean: { found: false } });
    assert.equal(
      text.split("\n")[0],
      "たぶん使えます。？ の付いたものは、ここでは確かめていません。△ の付いたものを用意すると、結果をもっと確かめられます。",
    );
  });

  it("treats a credential variable holding only spaces as absent, as the SDK does", () => {
    const { text } = report({ request: "api", env: { ANTHROPIC_AUTH_TOKEN: "  \t" } });
    assert.equal(item(text, "言語モデル")[0], "？");
  });

  it("never prints the credential itself", () => {
    const secret = "sk-ant-do-not-print";
    const { text } = report({ env: { ANTHROPIC_API_KEY: secret, ANTHROPIC_AUTH_TOKEN: secret } });
    assert.equal(text.includes(secret), false);
  });

  it("is not ready without a language model, and says what still works", () => {
    [
      { env: {}, commands: present() },
      { request: "claude" as const, env: { ANTHROPIC_API_KEY: "key" }, commands: present() },
    ].forEach((change) => {
      const { ready, text } = report(change);
      assert.equal(ready, false, JSON.stringify(change));
      assert.equal(text.split("\n")[0], NOT_READY);
      const [mark, ...lines] = item(text, "言語モデル");
      assert.equal(mark, "×");
      assert.ok(
        lines.some((line) => line.includes("verify")),
        text,
      );
      assert.ok(
        lines.some((line) => line.includes("ask <文章> --no-llm")),
        text,
      );
    });
  });

  it("puts the reason the model was not chosen first", () => {
    const { text } = report({ env: {}, commands: present() });
    assert.match(item(text, "言語モデル")[1] ?? "", /^言語モデルが使えません。.*--llm api/);
  });
});

describe("doctorReport on Node.js and Lean", () => {
  it("is not ready on a Node.js older than it needs, or one it cannot read", () => {
    [`${MIN_NODE_MAJOR - 1}.9.0`, "v18.0.0", "", "unknown"].forEach((nodeVersion) => {
      const { ready, text } = report({ nodeVersion });
      assert.equal(ready, false, nodeVersion);
      assert.equal(item(text, "Node.js")[0], "×", nodeVersion);
    });
    assert.equal(report({ nodeVersion: `v${MIN_NODE_MAJOR}.0.0` }).ready, true);
    assert.equal(report({ nodeVersion: `${MIN_NODE_MAJOR + 2}.0.0` }).ready, true);
  });

  it("is still ready without Lean, and says what is skipped", () => {
    const { ready, text } = report({ lean: { found: false } });
    assert.equal(ready, true);
    assert.equal(
      text.split("\n")[0],
      "使えます。△ の付いたものを用意すると、結果をもっと確かめられます。",
    );
    const [mark, first] = item(text, "Lean");
    assert.equal(mark, "△");
    assert.match(first ?? "", /^見つかりません。.*省きます$/);
  });

  it("is not ready when the Lean it would run is broken or is not Lean 4", () => {
    [
      { answer: null, says: /^\/opt\/lean を動かせませんでした/ },
      { answer: "v26.12.1", says: /Lean 4 ではないようです（「v26\.12\.1」/ },
      { answer: "Lean (version 3.51.1, commit abc, Release)", says: /Lean 4 ではない/ },
      { answer: "Not Lean (version 4.1)", says: /Lean 4 ではない/ },
    ].forEach(({ answer, says }) => {
      const { ready, text } = report({ lean: { found: true, path: "/opt/lean", answer } });
      assert.equal(ready, false, String(answer));
      assert.equal(text.split("\n")[0], NOT_READY);
      const [mark, first, skip] = item(text, "Lean");
      assert.equal(mark, "×");
      assert.match(first ?? "", says);
      assert.match(skip ?? "", /--no-lean/);
    });
  });

  it("asks for the same Node.js as the package declares", async () => {
    const packageJson: unknown = JSON.parse(await readFile("package.json", "utf8"));
    const engines =
      typeof packageJson === "object" && packageJson !== null && "engines" in packageJson
        ? packageJson.engines
        : undefined;
    const node =
      typeof engines === "object" && engines !== null && "node" in engines
        ? engines.node
        : undefined;
    assert.equal(node, `>=${MIN_NODE_MAJOR}`);
  });
});

describe("leanVersionLine", () => {
  it("takes the Lean 4 line wherever it is, else the first line said", () => {
    const cases: [string, string][] = [
      ["Lean (version 4.37.0, Release)", "Lean (version 4.37.0, Release)"],
      ["using the project toolchain\n  Lean (version 4.37.0)  \n", "Lean (version 4.37.0)"],
      ["\n\nv26.12.1\nmore", "v26.12.1"],
      ["Not Lean (version 4.1)\nLean (version 3.51.1)", "Not Lean (version 4.1)"],
      ["", ""],
    ];
    cases.forEach(([answer, line]) => assert.equal(leanVersionLine(answer), line, answer));
  });

  it("marks a Lean that ran but said nothing as unchecked, not broken", () => {
    const { ready, text } = report({ lean: { found: true, path: "/opt/lean", answer: "" } });
    assert.equal(ready, true);
    assert.match(text, /？ Lean\n {4}\/opt\/lean は動きましたが、版を答えなかった/);
  });

  it("passes a wrapper that prints a note before a real Lean 4", () => {
    const { ready, text } = report({
      lean: { found: true, path: "/opt/lean", answer: "note\nLean (version 4.37.0, Release)" },
    });
    assert.equal(ready, true);
    assert.equal(item(text, "Lean")[1], "Lean (version 4.37.0, Release)（/opt/lean）");
  });
});

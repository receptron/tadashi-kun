import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { describe, it } from "node:test";
import { doctorReport, MIN_NODE_MAJOR, type Prerequisites } from "../src/core/doctor.js";

const ALL_THERE: Prerequisites = {
  nodeVersion: "24.1.0",
  lean: { found: true, path: "/home/a/.elan/bin/lean", version: "Lean (version 4.37.0)" },
  env: { ANTHROPIC_API_KEY: "key" },
  claudeAvailable: true,
};

const report = (change: Partial<Prerequisites>) => doctorReport({ ...ALL_THERE, ...change });

describe("doctorReport", () => {
  it("says first that everything is ready, then lists each item", () => {
    const { ready, text } = report({});
    assert.equal(ready, true);
    assert.equal(text.split("\n")[0], "使えます。必要なものはすべてそろっています。");
    assert.match(text, /○ Node.js\n {4}バージョン 24\.1\.0/);
    assert.match(text, /○ 言語モデル\n {4}Claude の API（ANTHROPIC_API_KEY）を使います/);
    assert.match(text, /○ Lean\n {4}Lean \(version 4\.37\.0\)（\/home\/a\/\.elan\/bin\/lean）/);
  });

  it("names the model the commands will use, as they would choose it", () => {
    assert.match(report({ env: {} }).text, /Claude Code（claude コマンド）を使います/);
    assert.match(report({ env: { ANTHROPIC_API_KEY: "" } }).text, /Claude Code/);
    assert.match(
      report({ env: { ANTHROPIC_AUTH_TOKEN: "t" }, claudeAvailable: false }).text,
      /Claude の API/,
    );
  });

  it("is not ready without a language model, and says how to get one", () => {
    const { ready, text } = report({ env: {}, claudeAvailable: false });
    assert.equal(ready, false);
    assert.equal(text.split("\n")[0], "使う前に、× の付いたものを用意してください。");
    assert.match(text, /× 言語モデル/);
    assert.match(text, /--no-llm/);
  });

  it("is not ready on a Node.js older than it needs, or one it cannot read", () => {
    [`${MIN_NODE_MAJOR - 1}.9.0`, "v18.0.0", "", "unknown"].forEach((nodeVersion) => {
      const { ready, text } = report({ nodeVersion });
      assert.equal(ready, false, nodeVersion);
      assert.match(text, /× Node.js/, nodeVersion);
    });
    assert.equal(report({ nodeVersion: `v${MIN_NODE_MAJOR}.0.0` }).ready, true);
    assert.equal(report({ nodeVersion: `${MIN_NODE_MAJOR + 2}.0.0` }).ready, true);
  });

  it("is still ready without Lean, and says what is skipped", () => {
    const missing = report({ lean: { found: false } });
    assert.equal(missing.ready, true);
    assert.equal(
      missing.text.split("\n")[0],
      "使えます。△ の付いたものを用意すると、結果をもっと確かめられます。",
    );
    assert.match(missing.text, /△ Lean\n {4}見つかりません/);
    const broken = report({ lean: { found: true, path: "/opt/lean", version: null } });
    assert.equal(broken.ready, true);
    assert.match(broken.text, /△ Lean\n {4}\/opt\/lean を動かせませんでした/);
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

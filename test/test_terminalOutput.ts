import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { inTempDir } from "./cliFakes.js";
import { childEnv, runCli } from "./cliRun.js";

const terminalModule = pathToFileURL(
  path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "src", "node", "terminal.ts"),
).href;

const HIDING = /^[\p{Cc}\p{Bidi_Control}]$/u;
const LAID_OUT = new Set(["\n", "\t"]);
const rawControls = (text: string): string[] =>
  Array.from(text).filter((character) => !LAID_OUT.has(character) && HIDING.test(character));

// The real terminal writer, driven in a child so what reaches stdout is what a terminal would get.
const runTerminal = (assumeYes: boolean, input: string): string => {
  let stdout = "";
  inTempDir((dir) => {
    const script = path.join(dir, "run.mts");
    writeFileSync(
      script,
      [
        `import { createTerminalIo } from ${JSON.stringify(terminalModule)};`,
        `const { io, close } = createTerminalIo(${String(assumeYes)});`,
        'io.print("行\\u001b[2K");',
        'await io.choose("q", ["候補\\u202eA"]);',
        'await io.input("名前\\r");',
        'await io.confirm("確認\\u0008");',
        "close();",
      ].join("\n"),
    );
    const result = spawnSync(process.execPath, ["--import", "tsx", script], {
      encoding: "utf8",
      env: childEnv,
      input,
    });
    assert.equal(result.status, 0, result.stderr);
    stdout = result.stdout;
  });
  return stdout;
};

describe("terminal output", () => {
  it("shows control characters in lines, options and prompts as their codes", () => {
    const stdout = runTerminal(false, "1\n答え\ny\n");
    ["行<U+001B>[2K", "1. 候補<U+202E>A", "名前<U+000D>", "確認<U+0008> [Y/n]"].forEach((part) =>
      assert.ok(stdout.includes(part), stdout),
    );
    assert.deepEqual(rawControls(stdout), []);
  });

  it("shows them in the option --yes picks", () => {
    const stdout = runTerminal(true, "");
    assert.ok(stdout.includes("→ 候補<U+202E>A"), stdout);
    assert.deepEqual(rawControls(stdout), []);
  });

  it("shows them in an error, such as a file name", () => {
    const result = runCli("check", "a\u001b[2Kb.txt");
    assert.equal(result.status, 2);
    assert.ok(result.stderr.includes("a<U+001B>[2Kb.txt"), result.stderr);
    assert.deepEqual(rawControls(result.stderr), []);
  });
});

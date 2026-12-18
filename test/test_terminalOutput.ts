import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { inTempDir } from "./cliFakes.js";
import { childEnv, runCli } from "./cliRun.js";
import { pdfWith } from "./pdfFiles.js";

const moduleUrl = (name: string): string =>
  pathToFileURL(path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "src", "node", name))
    .href;

const HIDING = /^[\p{Cc}\p{Bidi_Control}]$/u;
const LAID_OUT = new Set(["\n", "\t"]);
const rawControls = (text: string): string[] =>
  Array.from(text).filter((character) => !LAID_OUT.has(character) && HIDING.test(character));

type Run = { stdout: string; stderr: string };

// The real modules, driven in a child so what reaches stdout is what a terminal would get.
const runScript = (lines: string[], input: string, env: NodeJS.ProcessEnv = childEnv): Run => {
  const run: Run = { stdout: "", stderr: "" };
  inTempDir((dir) => {
    const script = path.join(dir, "run.mts");
    writeFileSync(script, lines.join("\n"));
    const result = spawnSync(process.execPath, ["--import", "tsx", script], {
      encoding: "utf8",
      env,
      input,
    });
    assert.equal(result.status, 0, result.stderr);
    Object.assign(run, { stdout: result.stdout, stderr: result.stderr });
  });
  return run;
};

const terminalScript = (assumeYes: boolean): string[] => [
  `import { createTerminalIo } from ${JSON.stringify(moduleUrl("terminal.ts"))};`,
  `const { io, close } = createTerminalIo(${String(assumeYes)});`,
  'io.print("行\\u001b[2K");',
  'await io.choose("q", ["候補\\u202eA"]);',
  'await io.input("名前\\r");',
  'await io.confirm("確認\\u0008");',
  "close();",
];

// readline edits the line only on a terminal, so both ends claim to be one.
const asTerminal = [
  'Object.defineProperty(process.stdin, "isTTY", { value: true });',
  'Object.defineProperty(process.stdout, "isTTY", { value: true });',
  `const { createTerminalIo } = await import(${JSON.stringify(moduleUrl("terminal.ts"))});`,
  "const { io, close } = createTerminalIo(false);",
  'await io.input("名前\\r");',
  "close();",
];

describe("terminal output", () => {
  it("shows control characters in lines, options and prompts as their codes", () => {
    const { stdout } = runScript(terminalScript(false), "1\n答え\ny\n");
    ["行<U+001B>[2K", "1. 候補<U+202E>A", "名前<U+000D>", "確認<U+0008> [Y/n]"].forEach((part) =>
      assert.ok(stdout.includes(part), stdout),
    );
    assert.deepEqual(rawControls(stdout), []);
  });

  it("shows them in the option --yes picks", () => {
    const { stdout } = runScript(terminalScript(true), "");
    assert.ok(stdout.includes("→ 候補<U+202E>A"), stdout);
    assert.deepEqual(rawControls(stdout), []);
  });

  it("shows them in a prompt readline edits on a terminal", () => {
    const { stdout } = runScript(asTerminal, "答え\r");
    assert.ok(stdout.includes("名前<U+000D>"), stdout);
    assert.ok(!stdout.includes("名前\r"), stdout);
  });
});

describe("output from what the tool runs", () => {
  it("shows them in an error, such as a file name", () => {
    const result = runCli("check", "a\u001b[2Kb.txt");
    assert.equal(result.status, 2);
    assert.ok(result.stderr.includes("a<U+001B>[2Kb.txt"), result.stderr);
    assert.deepEqual(rawControls(result.stderr), []);
  });

  it("lets no PDF warning carry a name from the file", () =>
    inTempDir((dir) => {
      const file = path.join(dir, "規程.pdf");
      writeFileSync(file, pdfWith("Zz#1B#5B2K", "q Q bogus\u001b[2Kop"), "latin1");
      const result = runCli("ask", file, "--no-llm");
      assert.equal(result.status, 0, result.stderr);
      assert.ok(result.stdout.includes("Hello"), result.stdout);
      assert.deepEqual(rawControls(result.stdout + result.stderr), []);
    }));

  it("shows them in what the Claude API library logs", () => {
    const env = { ...childEnv, ANTHROPIC_LOG: "x\u202ey", ANTHROPIC_API_KEY: "test-key" };
    const lines = [
      `import { createApiGenerator } from ${JSON.stringify(moduleUrl("llm.ts"))};`,
      'createApiGenerator("test-model");',
    ];
    const { stderr } = runScript(lines, "", env);
    assert.ok(stderr.includes("x<U+202E>y"), stderr);
    assert.deepEqual(rawControls(stderr), []);
  });
});

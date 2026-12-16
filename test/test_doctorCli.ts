import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import { childEnv, cli } from "./cliRun.js";

const SECRET = "sk-ant-doctor-must-not-print";
const LEAN_4 = "Lean (version 4.37.0, Release)";

type Fakes = { dir: string; calls: string };

// A folder holding a fake `lean` that records each call; HOME points at it, so no elan Lean is found.
const withFakes = (leanOutput: string, leanStatus: number, use: (fakes: Fakes) => void): void => {
  const dir = mkdtempSync(path.join(os.tmpdir(), "tadashi-kun-doctor-"));
  const calls = path.join(dir, "calls");
  const lean = path.join(dir, "lean");
  writeFileSync(calls, "");
  writeFileSync(
    lean,
    `#!/bin/sh\necho "$@" >> "${calls}"\necho "${leanOutput}"\nexit ${leanStatus}\n`,
  );
  chmodSync(lean, 0o755);
  try {
    use({ dir, calls });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
};

const doctor = (fakes: Fakes, onPath: boolean, ...args: string[]) => {
  const env = Object.fromEntries(
    Object.entries(childEnv).filter(([name]) => name !== "TADASHI_LEAN"),
  );
  const system = ["/usr/bin", "/bin"];
  return spawnSync(process.execPath, ["--import", "tsx", cli, "doctor", ...args], {
    encoding: "utf8",
    env: {
      ...env,
      HOME: fakes.dir,
      PATH: (onPath ? [fakes.dir, ...system] : system).join(path.delimiter),
      ANTHROPIC_API_KEY: SECRET,
    },
  });
};

const callCount = (fakes: Fakes): number =>
  readFileSync(fakes.calls, "utf8")
    .split("\n")
    .filter((line) => line === "--version").length;

describe(
  "tadashi-kun doctor",
  { skip: process.platform === "win32" ? "the fake lean is a shebang script" : false },
  () => {
    it("exits 0 with a Lean 4 on PATH, asking it for its version once", () =>
      withFakes(LEAN_4, 0, (fakes) => {
        const result = doctor(fakes, true);
        assert.equal(result.status, 0, result.stdout + result.stderr);
        assert.match(
          result.stdout,
          new RegExp(`○ Lean\\n {4}${LEAN_4.replace(/[()]/g, "\\$&")}（lean）`),
        );
        assert.equal(callCount(fakes), 1);
        assert.equal(result.stdout.includes(SECRET), false);
      }));

    it("exits 2 when the given Lean answers but is not Lean 4, or does not run", () => {
      withFakes("v26.12.1", 0, (fakes) => {
        const result = doctor(fakes, false, "--lean", path.join(fakes.dir, "lean"));
        assert.equal(result.status, 2, result.stdout);
        assert.match(result.stdout, /× Lean\n {4}.*Lean 4 ではないようです/);
        assert.equal(callCount(fakes), 1);
      });
      withFakes(LEAN_4, 1, (fakes) => {
        const result = doctor(fakes, false, "--lean", path.join(fakes.dir, "lean"));
        assert.equal(result.status, 2, result.stdout);
        assert.match(result.stdout, /× Lean\n {4}.*を動かせませんでした/);
      });
    });

    it("exits 0 without any Lean, marking it as optional", () =>
      withFakes(LEAN_4, 0, (fakes) => {
        const result = doctor(fakes, false);
        assert.equal(result.status, 0, result.stdout);
        assert.match(result.stdout, /△ Lean\n {4}見つかりません/);
        assert.equal(callCount(fakes), 0);
      }));

    it("checks the model chosen with --llm, as check would", () =>
      withFakes(LEAN_4, 0, (fakes) => {
        const result = doctor(fakes, true, "--llm", "claude");
        assert.equal(result.status, 2, result.stdout);
        assert.match(result.stdout, /× 言語モデル/);
      }));

    it("prints its own usage for --help, and refuses a file or a bad --llm", () =>
      withFakes(LEAN_4, 0, (fakes) => {
        const help = doctor(fakes, true, "--help");
        assert.equal(help.status, 0);
        assert.match(help.stdout, /^使い方: tadashi-kun doctor/);
        [["somefile.txt"], ["--llm", "openai"]].forEach((args) => {
          const refused = doctor(fakes, true, ...args);
          assert.equal(refused.status, 2, args.join(" "));
          assert.match(refused.stdout, /^使い方: tadashi-kun doctor/, args.join(" "));
          assert.equal(callCount(fakes), 0, args.join(" "));
        });
      }));
  },
);

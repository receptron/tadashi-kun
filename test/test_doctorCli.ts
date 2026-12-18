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

const HOST_SETTINGS = new Set(["TADASHI_LEAN", "ANTHROPIC_API_KEY", "ANTHROPIC_AUTH_TOKEN"]);

// PATH holds only the fake folder (or an empty one), so a lean or claude on the host is never found.
const doctorWith = (
  fakes: Fakes,
  onPath: boolean,
  settings: Record<string, string>,
  args: string[],
) => {
  const env = Object.fromEntries(
    Object.entries(childEnv).filter(([name]) => !HOST_SETTINGS.has(name)),
  );
  return spawnSync(process.execPath, ["--import", "tsx", cli, "doctor", ...args], {
    encoding: "utf8",
    env: {
      ...env,
      ...settings,
      HOME: fakes.dir,
      PATH: onPath ? fakes.dir : path.join(fakes.dir, "empty"),
    },
  });
};

const doctor = (fakes: Fakes, onPath: boolean, ...args: string[]) =>
  doctorWith(fakes, onPath, { ANTHROPIC_API_KEY: SECRET }, args);

const callCount = (fakes: Fakes): number =>
  readFileSync(fakes.calls, "utf8")
    .split("\n")
    .filter((line) => line === "--version").length;

const SHEBANG_ONLY = {
  skip: process.platform === "win32" ? "the fake lean is a shebang script" : false,
};

describe("tadashi-kun doctor on Lean", SHEBANG_ONLY, () => {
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

  it("passes over a lean on PATH that fails, as findLean does", () =>
    withFakes(LEAN_4, 1, (fakes) => {
      const result = doctor(fakes, true);
      assert.equal(result.status, 0, result.stdout);
      assert.match(result.stdout, /△ Lean\n {4}見つかりません/);
      assert.equal(callCount(fakes), 1);
    }));
});

describe("tadashi-kun doctor on the model and its options", SHEBANG_ONLY, () => {
  it("marks --llm api without a credential variable as unchecked, still exiting 0", () =>
    withFakes(LEAN_4, 0, (fakes) => {
      const result = doctorWith(fakes, true, {}, ["--llm", "api"]);
      assert.equal(result.status, 0, result.stdout);
      assert.match(result.stdout, /^たぶん使えます。/);
      assert.match(result.stdout, /？ 言語モデル/);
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
});

describe("tadashi-kun doctor choosing as check does", SHEBANG_ONLY, () => {
  it("uses the claude command when no credential variable is set and claude answers", () =>
    withFakes(LEAN_4, 0, (fakes) => {
      const claude = path.join(fakes.dir, "claude");
      writeFileSync(claude, "#!/bin/sh\necho 1.0.0\n");
      chmodSync(claude, 0o755);
      const result = doctorWith(fakes, true, {}, []);
      assert.equal(result.status, 0, result.stdout);
      assert.match(result.stdout, /○ 言語モデル\n {4}Claude Code/);
    }));

  it("prefers --lean over TADASHI_LEAN", () =>
    withFakes(LEAN_4, 0, (fakes) => {
      const broken = path.join(fakes.dir, "broken-lean");
      writeFileSync(broken, "#!/bin/sh\nexit 1\n");
      chmodSync(broken, 0o755);
      const settings = { ANTHROPIC_API_KEY: SECRET, TADASHI_LEAN: broken };
      const chosen = doctorWith(fakes, false, settings, ["--lean", path.join(fakes.dir, "lean")]);
      assert.equal(chosen.status, 0, chosen.stdout);
      const fallback = doctorWith(fakes, false, settings, []);
      assert.equal(fallback.status, 2, fallback.stdout);
      assert.match(fallback.stdout, /broken-lean を動かせませんでした/);
    }));
});

describe("tadashi-kun doctor on what Lean answers", SHEBANG_ONLY, () => {
  it("shows control characters in Lean's answer as their codes", () =>
    withFakes("Lean (version 3.4.2)\u001b[2K", 0, (fakes) => {
      const result = doctor(fakes, false, "--lean", path.join(fakes.dir, "lean"));
      assert.equal(result.status, 2, result.stdout);
      assert.ok(result.stdout.includes("3.4.2)<U+001B>[2K"), result.stdout);
      assert.ok(!result.stdout.includes("\u001b"), result.stdout);
    }));
});

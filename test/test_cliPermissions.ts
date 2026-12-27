import assert from "node:assert/strict";
import { readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { PERMISSION_NOTICES, PERMISSIONS_HEADING } from "../src/core/permissionReport.js";
import { inTempDir, SHEBANG_SKIP } from "./cliFakes.js";
import { runCli } from "./cliRun.js";
import {
  bundledText,
  CLEAN,
  clearSent,
  CONFLICTING,
  ordinarySent,
  permissionsSent,
  runIn,
  savedFor,
  stateIn,
  withoutPermissions,
} from "./permissionsCliFakes.js";

const CHECK = ["--llm", "claude", "--yes", "--no-lean"];
const CLASH = "permission1";

type Twin = { status: number | null; stdout: string; file: string; ordinary: string[] };

// The same run twice on the same files, without and then with --permissions.
const twins = (name: string, extra: string[], text = bundledText(name)) => {
  const results: Twin[] = [];
  inTempDir((dir) => {
    const state = stateIn(dir, name);
    [[], ["--permissions"]].forEach((option) => {
      const source = savedFor(dir, name, text);
      clearSent(dir);
      const result = runIn(dir, ["check", source, ...extra, ...option], { state });
      results.push({
        status: result.status,
        stdout: result.stdout,
        file: readFileSync(state, "utf8"),
        ordinary: ordinarySent(dir),
      });
    });
  });
  const [off, on] = results;
  assert.ok(off !== undefined && on !== undefined);
  assert.equal(on.status, off.status, on.stdout);
  assert.ok(on.stdout.startsWith(off.stdout), `${off.stdout}\n----\n${on.stdout}`);
  assert.deepEqual(on.ordinary, off.ordinary);
  return { off, on };
};

describe("--permissions is refused outside check, formalize and verify", () => {
  ["ask", "rewrite", "doctor"].forEach((command) => {
    it(`for ${command}, before anything is read`, () => {
      const result = runCli(command, "どこにもない.txt", "--permissions");
      assert.equal(result.status, 2);
      assert.match(result.stderr, /--permissions は check・formalize・verify でだけ使えます/u);
    });
  });
});

describe("check --permissions keeps the ordinary result", SHEBANG_SKIP, () => {
  it("ends with 0, adds the report after it and only the permissions to the save", () => {
    const { off, on } = twins(CLEAN, CHECK);
    assert.equal(on.status, 0);
    assert.ok(on.stdout.slice(off.stdout.length).includes(PERMISSIONS_HEADING));
    assert.ok(on.stdout.includes(CLASH));
    assert.deepEqual(withoutPermissions(on.file), JSON.parse(off.file));
    assert.notDeepEqual(JSON.parse(on.file), JSON.parse(off.file));
  });

  it("ends with 1 when the rules conflict, and still looks for clashes", () => {
    const { on } = twins(CONFLICTING, CHECK);
    assert.equal(on.status, 1);
    assert.ok(on.stdout.includes(PERMISSIONS_HEADING));
  });

  it("ends with 2 when Lean does not pass, sending and saving nothing more", () => {
    const lean = ["--llm", "claude", "--yes", "--lean", process.execPath];
    const { off, on } = twins(CLEAN, lean);
    assert.equal(on.status, 2);
    assert.equal(on.file, off.file);
    assert.ok(on.stdout.includes(PERMISSION_NOTICES.unfinished));
  });

  it("ends with 3 for a failed example, sending the same example request", () => {
    inTempDir((dir) => {
      const examples = path.join(dir, "例.txt");
      writeFileSync(examples, "泊まりの出張 → 旅費が出る\n");
      const { on } = twins(CLEAN, [...CHECK, "--examples", examples]);
      assert.equal(on.status, 3);
      assert.equal(on.ordinary.length, 1);
    });
  });
});

describe("check --permissions on a new document", SHEBANG_SKIP, () => {
  it("sends the same ordinary requests, then reads the permissions of the formulas it made", () => {
    inTempDir((dir) => {
      const results = [[], ["--permissions"]].map((option) => {
        const source = path.join(dir, `${CLEAN}.txt`);
        writeFileSync(source, bundledText(CLEAN));
        rmSync(stateIn(dir, CLEAN), { force: true });
        clearSent(dir);
        const state = stateIn(dir, CLEAN);
        const result = runIn(dir, ["check", source, ...CHECK, ...option], { state });
        return { result, ordinary: ordinarySent(dir), permissions: permissionsSent(dir) };
      });
      const [off, on] = results;
      assert.ok(off !== undefined && on !== undefined);
      assert.equal(on.result.status, off.result.status, on.result.stdout + on.result.stderr);
      assert.deepEqual(on.ordinary, off.ordinary);
      assert.equal(on.permissions, 1);
      assert.ok(on.result.stdout.includes(CLASH));
    });
  });
});

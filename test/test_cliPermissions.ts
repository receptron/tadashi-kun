import assert from "node:assert/strict";
import { readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { PERMISSION_NOTICES, PERMISSIONS_HEADING } from "../src/core/permissionReport.js";
import { READ_BACK_HEADING } from "../src/core/readBackReport.js";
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
const CLASH = "許可 1: 第3条（permission1）";
const NONE_FOUND = "  調べた場面では、規則とぶつかる許可は見つかりませんでした。";
const UNEXAMINED = "  次の許可は、調べられる場面がなかったため、ぶつかりを調べていません。";

type Twin = {
  status: number | null;
  stdout: string;
  file: string;
  ordinary: string[];
  permissions: number;
};
type TwinRun = { name: string; command?: string; args: string[]; fresh?: boolean; dir?: string };

const prepared = (dir: string, run: TwinRun): string => {
  if (run.fresh !== true) return savedFor(dir, run.name, bundledText(run.name));
  const source = path.join(dir, `${run.name}.txt`);
  writeFileSync(source, bundledText(run.name));
  rmSync(stateIn(dir, run.name), { force: true });
  return source;
};

const twinsIn = (dir: string, run: TwinRun): Twin[] =>
  [[], ["--permissions"]].map((option) => {
    const state = stateIn(dir, run.name);
    const source = prepared(dir, run);
    clearSent(dir);
    const result = runIn(dir, [run.command ?? "check", source, ...run.args, ...option], { state });
    return {
      status: result.status,
      stdout: result.stdout,
      file: readFileSync(state, "utf8"),
      ordinary: ordinarySent(dir),
      permissions: permissionsSent(dir),
    };
  });

// The same run twice on the same files, without and then with --permissions.
const twins = (run: TwinRun): { off: Twin; on: Twin } => {
  const results: Twin[] = [];
  if (run.dir === undefined) inTempDir((dir) => results.push(...twinsIn(dir, run)));
  else results.push(...twinsIn(run.dir, run));
  const [off, on] = results;
  assert.ok(off !== undefined && on !== undefined);
  assert.equal(on.status, off.status, on.stdout + on.file);
  assert.ok(on.stdout.startsWith(off.stdout), `${off.stdout}\n----\n${on.stdout}`);
  assert.deepEqual(on.ordinary, off.ordinary);
  assert.equal(off.permissions, 0);
  return { off, on };
};

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

// Only the permissions are added, and the rest is written back as the ordinary save left it.
const assertOnlyPermissionsAdded = ({ off, on }: { off: Twin; on: Twin }): void => {
  const before: unknown = JSON.parse(off.file);
  const after: unknown = JSON.parse(on.file);
  assert.deepEqual(withoutPermissions(on.file), before);
  assert.ok(isRecord(before) && isRecord(after));
  const added = { ...before, permissions: after.permissions };
  assert.equal(on.file, `${JSON.stringify(added, null, 2)}\n`);
};

const reportOf = (twin: Twin): string =>
  twin.stdout.slice(twin.stdout.indexOf(PERMISSIONS_HEADING));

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
  it("ends with 0, reads once, reports the clash and adds only the permissions", () => {
    const pair = twins({ name: CLEAN, args: CHECK });
    assert.equal(pair.on.status, 0);
    assert.equal(pair.on.permissions, 1);
    assert.ok(reportOf(pair.on).includes(CLASH), pair.on.stdout);
    assertOnlyPermissionsAdded(pair);
  });

  it("ends with 1 when the rules conflict, and still searches", () => {
    const pair = twins({ name: CONFLICTING, args: CHECK });
    assert.equal(pair.on.status, 1);
    assert.equal(pair.on.permissions, 1);
    const report = reportOf(pair.on);
    // The day-trip permission only applies where the rules already conflict.
    assert.ok(report.includes(UNEXAMINED), report);
    assert.ok(!report.includes(NONE_FOUND), report);
    assert.ok(!report.includes(PERMISSION_NOTICES.unfinished));
    assertOnlyPermissionsAdded(pair);
  });

  it("ends with 2 when Lean does not pass, sending and saving nothing more", () => {
    const lean = ["--llm", "claude", "--yes", "--lean", process.execPath];
    const { off, on } = twins({ name: CLEAN, args: lean });
    assert.equal(on.status, 2);
    assert.equal(on.permissions, 0);
    assert.equal(on.file, off.file);
    assert.equal(reportOf(on), `${PERMISSIONS_HEADING}\n  ${PERMISSION_NOTICES.unfinished}\n`);
  });

  it("ends with 3 for a failed example, keeping the example readings it saved", () => {
    inTempDir((dir) => {
      const examples = path.join(dir, "例.txt");
      writeFileSync(examples, "泊まりの出張 → 旅費が出る\n");
      const pair = twins({ name: CLEAN, args: [...CHECK, "--examples", examples], dir });
      assert.equal(pair.on.status, 3);
      assert.equal(pair.on.ordinary.length, 1);
      assert.equal(pair.on.permissions, 1);
      assert.ok(reportOf(pair.on).includes(CLASH));
      assert.ok("exampleCache" in JSON.parse(pair.off.file));
      assertOnlyPermissionsAdded(pair);
    });
  });
});

describe("--permissions on a new document", SHEBANG_SKIP, () => {
  it("check sends the same ordinary requests, then reads the formulas it made", () => {
    const { on } = twins({ name: CLEAN, args: CHECK, fresh: true });
    assert.equal(on.status, 0);
    assert.equal(on.permissions, 1);
    assert.ok(reportOf(on).includes(CLASH));
  });

  it("formalize reads and counts, without searching", () => {
    const { on } = twins({ name: CLEAN, command: "formalize", args: CHECK, fresh: true });
    assert.equal(on.status, 0);
    assert.equal(on.permissions, 1);
    assert.equal(
      reportOf(on),
      `${PERMISSIONS_HEADING}\n  許可を 1 個読み取り、答えのファイルに保存しました。\n`,
    );
  });
});

describe("check --read-back --permissions", SHEBANG_SKIP, () => {
  it("reports the read-back first, then the permissions", () => {
    const { on } = twins({ name: CLEAN, args: [...CHECK, "--read-back"] });
    const readBack = on.stdout.indexOf(READ_BACK_HEADING);
    assert.ok(readBack >= 0, on.stdout);
    assert.ok(readBack < on.stdout.indexOf(PERMISSIONS_HEADING));
  });
});

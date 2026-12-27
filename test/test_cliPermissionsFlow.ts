import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { PERMISSION_NOTICES, PERMISSIONS_HEADING } from "../src/core/permissionReport.js";
import { READ_BACK_HEADING } from "../src/core/readBackReport.js";
import { stateSchema } from "../src/core/state.js";
import { PERMISSIONS_SEND_QUESTION } from "../src/node/permissionsExtract.js";
import { inTempDir, SHEBANG_SKIP } from "./cliFakes.js";
import {
  bundledText,
  CLEAN,
  clearSent,
  permissionsSent,
  runIn,
  savedFor,
  sentIn,
  stateIn,
} from "./permissionsCliFakes.js";

const CHECK = ["--llm", "claude", "--yes", "--no-lean", "--permissions"];
const CLASH = "permission1";

const savedPermissions = (state: string): unknown =>
  stateSchema.parse(JSON.parse(readFileSync(state, "utf8"))).permissions;

describe("check --permissions reads once and then reuses", SHEBANG_SKIP, () => {
  it("sends nothing the second time, and verify reports from the save", () => {
    inTempDir((dir) => {
      const state = stateIn(dir, CLEAN);
      const source = savedFor(dir, CLEAN, bundledText(CLEAN));
      assert.equal(runIn(dir, ["check", source, ...CHECK], { state }).status, 0);
      assert.equal(permissionsSent(dir), 1);
      assert.notEqual(savedPermissions(state), undefined);
      [
        ["check", source, ...CHECK],
        ["verify", source, "--no-lean", "--permissions"],
      ].forEach((args) => {
        clearSent(dir);
        const again = runIn(dir, args, { state });
        assert.equal(again.status, 0, again.stderr);
        assert.equal(permissionsSent(dir), 0);
        assert.ok(again.stdout.includes(CLASH), again.stdout);
      });
    });
  });
});

const changed = (text: string): string =>
  text
    .split("\n")
    .filter((line) => !line.startsWith("第2条"))
    .join("\n");

describe("check --permissions after the text changed", SHEBANG_SKIP, () => {
  it("reads the whole current text again and saves the new permissions", () => {
    inTempDir((dir) => {
      const state = stateIn(dir, CLEAN);
      const source = savedFor(dir, CLEAN, bundledText(CLEAN));
      runIn(dir, ["check", source, ...CHECK], { state });
      const before = savedPermissions(state);
      writeFileSync(source, changed(bundledText(CLEAN)));
      clearSent(dir);
      const result = runIn(dir, ["check", source, ...CHECK], { state });
      assert.notEqual(result.status, 2, result.stdout + result.stderr);
      assert.equal(permissionsSent(dir), 1, result.stdout);
      const sent = sentIn(dir).find((request) => request.kind === "permissions");
      assert.ok(sent !== undefined);
      assert.ok(sent.prompt.includes("第5条 日帰りの出張の旅費は支給する。"));
      assert.ok(!sent.prompt.includes("第2条 承認は"));
      assert.notDeepEqual(savedPermissions(state), before);
    });
  });

  it("with --no-llm, says the saved ones are out of date and sends nothing", () => {
    inTempDir((dir) => {
      const state = stateIn(dir, CLEAN);
      const source = savedFor(dir, CLEAN, bundledText(CLEAN));
      runIn(dir, ["check", source, ...CHECK], { state });
      writeFileSync(source, changed(bundledText(CLEAN)));
      clearSent(dir);
      const args = ["check", source, "--no-llm", "--yes", "--no-lean", "--permissions"];
      const result = runIn(dir, args, { state });
      assert.equal(permissionsSent(dir), 0);
      assert.ok(result.stdout.includes(PERMISSION_NOTICES.stale), result.stdout + result.stderr);
      assert.ok(result.stdout.includes(PERMISSION_NOTICES.offline));
    });
  });
});

describe("check --permissions after the text changed, with other steps", SHEBANG_SKIP, () => {
  it("reports the read-back first, then the permissions", () => {
    inTempDir((dir) => {
      const state = stateIn(dir, CLEAN);
      const source = savedFor(dir, CLEAN, bundledText(CLEAN));
      writeFileSync(source, changed(bundledText(CLEAN)));
      const result = runIn(dir, ["check", source, ...CHECK, "--read-back"], { state });
      const readBack = result.stdout.indexOf(READ_BACK_HEADING);
      assert.ok(readBack >= 0, result.stdout + result.stderr);
      assert.ok(readBack < result.stdout.indexOf(PERMISSIONS_HEADING), result.stdout);
    });
  });

  it("when Lean does not pass, sends nothing and says the clashes were not looked for", () => {
    inTempDir((dir) => {
      const state = stateIn(dir, CLEAN);
      const source = savedFor(dir, CLEAN, bundledText(CLEAN));
      writeFileSync(source, changed(bundledText(CLEAN)));
      const before = readFileSync(state, "utf8");
      const args = ["check", source, "--llm", "claude", "--yes", "--permissions"];
      const result = runIn(dir, [...args, "--lean", process.execPath], { state });
      assert.equal(result.status, 2, result.stdout + result.stderr);
      assert.equal(readFileSync(state, "utf8"), before);
      assert.equal(permissionsSent(dir), 0);
      assert.ok(result.stdout.includes(PERMISSION_NOTICES.unfinished), result.stdout);
    });
  });
});

const LONG_LINE = `第6条 ${"出張の報告書は、帰ってから一週間以内に出す。".repeat(200)}`;

describe("check --permissions cut short", SHEBANG_SKIP, () => {
  it("saves nothing when the second of two requests fails, and verify then sends nothing", () => {
    inTempDir((dir) => {
      const state = stateIn(dir, CLEAN);
      const source = savedFor(dir, CLEAN, `${bundledText(CLEAN).trimEnd()}\n${LONG_LINE}\n`);
      const before = readFileSync(state, "utf8");
      const cut = runIn(dir, ["check", source, ...CHECK], { state, mode: "fail-second" });
      assert.equal(cut.status, 0, cut.stdout + cut.stderr);
      assert.equal(permissionsSent(dir), 2);
      assert.ok(cut.stdout.includes(PERMISSION_NOTICES.failed));
      assert.equal(savedPermissions(state), undefined);
      assert.equal(
        JSON.stringify(JSON.parse(readFileSync(state, "utf8"))),
        JSON.stringify(JSON.parse(before)),
      );
      clearSent(dir);
      const verify = runIn(dir, ["verify", source, "--no-lean", "--permissions"], { state });
      assert.equal(permissionsSent(dir), 0);
      assert.ok(verify.stdout.includes(PERMISSION_NOTICES.absent));
    });
  });

  it("leaves an out-of-date save as it was, and verify still calls it out of date", () => {
    inTempDir((dir) => {
      const state = stateIn(dir, CLEAN);
      const source = savedFor(dir, CLEAN, bundledText(CLEAN));
      assert.equal(runIn(dir, ["check", source, ...CHECK], { state }).status, 0);
      const block = savedPermissions(state);
      assert.notEqual(block, undefined);
      savedFor(dir, CLEAN, `${bundledText(CLEAN).trimEnd()}\n${LONG_LINE}\n`);
      const fresh: unknown = JSON.parse(readFileSync(state, "utf8"));
      assert.ok(typeof fresh === "object" && fresh !== null);
      writeFileSync(state, JSON.stringify({ ...fresh, permissions: block }));
      const before = JSON.stringify(block);
      clearSent(dir);
      const cut = runIn(dir, ["check", source, ...CHECK], { state, mode: "fail-second" });
      assert.equal(permissionsSent(dir), 2, cut.stdout + cut.stderr);
      assert.ok(cut.stdout.includes(PERMISSION_NOTICES.failed), cut.stdout);
      assert.equal(JSON.stringify(savedPermissions(state)), before);
      clearSent(dir);
      const verify = runIn(dir, ["verify", source, "--no-lean", "--permissions"], { state });
      assert.equal(permissionsSent(dir), 0);
      assert.ok(verify.stdout.includes(PERMISSION_NOTICES.stale), verify.stdout + verify.stderr);
    });
  });
});

describe("check --permissions asks before sending", SHEBANG_SKIP, () => {
  it("sends and saves nothing when the user says no, keeping the exit code", () => {
    inTempDir((dir) => {
      const state = stateIn(dir, CLEAN);
      const source = savedFor(dir, CLEAN, bundledText(CLEAN));
      const args = ["check", source, "--llm", "claude", "--no-lean", "--permissions"];
      const result = runIn(dir, args, { state, input: "n\n" });
      assert.equal(result.status, 0, result.stdout + result.stderr);
      assert.ok(result.stdout.includes(PERMISSIONS_SEND_QUESTION));
      assert.equal(permissionsSent(dir), 0);
      assert.equal(savedPermissions(state), undefined);
      assert.ok(result.stdout.includes(PERMISSION_NOTICES.declined));
    });
  });

  [[], ["--llm", "auto"]].forEach((choice) => {
    it(`with --yes, does not hand them to an agent it chose by itself (${choice.join(" ") || "no --llm"})`, () => {
      inTempDir((dir) => {
        const state = stateIn(dir, CLEAN);
        const source = savedFor(dir, CLEAN, bundledText(CLEAN));
        const args = ["check", source, ...choice, "--yes", "--no-lean", "--permissions"];
        const result = runIn(dir, args, { state });
        assert.equal(result.status, 0, result.stdout + result.stderr);
        assert.equal(permissionsSent(dir), 0);
        assert.match(
          result.stdout,
          /--yes のため、手元で動く .*に条文・質問と答え・述語の一覧を渡す前に止めました/u,
        );
      });
    });
  });
});

describe("check --permissions with an agent chosen by itself, asking first", SHEBANG_SKIP, () => {
  it("names the agent and what it would get before the preview and the question", () => {
    inTempDir((dir) => {
      const state = stateIn(dir, CLEAN);
      const source = savedFor(dir, CLEAN, bundledText(CLEAN));
      const args = ["check", source, "--no-lean", "--permissions"];
      const result = runIn(dir, args, { state, input: "n\n" });
      assert.equal(result.status, 0, result.stdout + result.stderr);
      assert.deepEqual(sentIn(dir), []);
      const out = result.stdout;
      const named = out.search(
        /言語モデルには、手元で動く claude（Claude Code）を使います（自動で選びました）。条文・質問と答え・述語の一覧はそのまま/u,
      );
      const preview = out.indexOf("次の内容を言語モデルに送り");
      const asked = out.indexOf(PERMISSIONS_SEND_QUESTION);
      assert.ok(named >= 0 && named < preview && preview < asked, out);
      assert.ok(out.includes(PERMISSION_NOTICES.declined), out);
    });
  });
});

const breakSaved = (state: string): void => {
  const saved: unknown = JSON.parse(readFileSync(state, "utf8"));
  assert.ok(typeof saved === "object" && saved !== null);
  writeFileSync(state, JSON.stringify({ ...saved, permissions: { version: "壊れた" } }));
};

describe("check --permissions over a broken save", SHEBANG_SKIP, () => {
  it("replaces it with one that verify then uses without sending", () => {
    inTempDir((dir) => {
      const state = stateIn(dir, CLEAN);
      const source = savedFor(dir, CLEAN, bundledText(CLEAN));
      breakSaved(state);
      const result = runIn(dir, ["check", source, ...CHECK], { state });
      assert.equal(result.status, 0, result.stdout + result.stderr);
      assert.equal(permissionsSent(dir), 1);
      assert.notEqual(savedPermissions(state), undefined);
      clearSent(dir);
      const verify = runIn(dir, ["verify", source, "--no-lean", "--permissions"], { state });
      assert.equal(permissionsSent(dir), 0);
      assert.ok(verify.stdout.includes(CLASH), verify.stdout + verify.stderr);
      assert.ok(!verify.stdout.includes(PERMISSION_NOTICES.invalid), verify.stdout);
    });
  });
});

describe("check --permissions when the answer file changes meanwhile", SHEBANG_SKIP, () => {
  it("leaves the other save in place and says the permissions were not saved", () => {
    inTempDir((dir) => {
      const state = stateIn(dir, CLEAN);
      const source = savedFor(dir, CLEAN, bundledText(CLEAN));
      const result = runIn(dir, ["check", source, ...CHECK], { state, mode: "touch-state" });
      assert.equal(result.status, 0, result.stdout + result.stderr);
      assert.ok(result.stdout.includes(PERMISSION_NOTICES.changed), result.stdout);
      assert.ok(readFileSync(state, "utf8").endsWith(" "));
    });
  });
});

describe("check --permissions declined after the ordinary send", SHEBANG_SKIP, () => {
  it("keeps the formulas it saved and sends no permissions", () => {
    inTempDir((dir) => {
      const state = stateIn(dir, CLEAN);
      const source = path.join(dir, `${CLEAN}.txt`);
      writeFileSync(source, bundledText(CLEAN));
      const args = ["check", source, "--llm", "claude", "--no-lean", "--permissions"];
      const result = runIn(dir, args, { state, input: "y\ny\nn\n" });
      assert.equal(result.status, 0, result.stdout + result.stderr);
      assert.ok(sentIn(dir).some((sent) => sent.kind === "formalize"));
      assert.equal(permissionsSent(dir), 0);
      const saved = stateSchema.parse(JSON.parse(readFileSync(state, "utf8")));
      assert.notEqual(saved.formalization, null);
      assert.equal(saved.permissions, undefined);
      assert.ok(result.stdout.includes(PERMISSION_NOTICES.declined));
    });
  });
});

describe("verify --permissions after the text was edited", SHEBANG_SKIP, () => {
  it("still uses the permissions read with the saved formulas, sending nothing", () => {
    inTempDir((dir) => {
      const state = stateIn(dir, CLEAN);
      const source = savedFor(dir, CLEAN, bundledText(CLEAN));
      runIn(dir, ["check", source, ...CHECK], { state });
      writeFileSync(source, `${bundledText(CLEAN).trimEnd()}\n第6条 報告してもよい。\n`);
      clearSent(dir);
      const result = runIn(dir, ["verify", source, "--no-lean", "--permissions"], { state });
      assert.equal(permissionsSent(dir), 0);
      assert.ok(result.stdout.includes(CLASH), result.stdout + result.stderr);
    });
  });
});

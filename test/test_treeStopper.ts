import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { treeStopper, type StopSignal, type StopperDeps } from "../src/core/treeStopper.js";

const ROOT = 100;

type Recorded = { listed: number[]; sent: string[]; trees: number[] };

// A process table that changes between reads, and a record of every signal sent.
const fakeDeps = (
  tables: number[][],
  windows = false,
): { deps: StopperDeps; recorded: Recorded } => {
  const recorded: Recorded = { listed: [], sent: [], trees: [] };
  const deps: StopperDeps = {
    listBelow: (root) => {
      recorded.listed.push(root);
      return tables[Math.min(recorded.listed.length - 1, tables.length - 1)] ?? [];
    },
    signal: (pid: number, signal: StopSignal) => recorded.sent.push(`${signal} ${pid}`),
    killTree: windows ? (root) => recorded.trees.push(root) : null,
  };
  return { deps, recorded };
};

describe("treeStopper", () => {
  it("asks the root and everything below it, then kills them all", () => {
    const { deps, recorded } = fakeDeps([
      [101, 102],
      [101, 102],
    ]);
    const stopper = treeStopper(ROOT, deps);
    stopper.askToStop();
    assert.deepEqual(recorded.sent, ["SIGTERM 100", "SIGTERM 101", "SIGTERM 102"]);
    stopper.kill();
    assert.deepEqual(recorded.sent.slice(3), ["SIGKILL 100", "SIGKILL 101", "SIGKILL 102"]);
  });

  it("still kills one found earlier whose parent has gone, and one started since", () => {
    const { deps, recorded } = fakeDeps([[101, 102], [103]]);
    const stopper = treeStopper(ROOT, deps);
    stopper.askToStop();
    stopper.kill();
    assert.deepEqual(recorded.sent.slice(3), [
      "SIGKILL 100",
      "SIGKILL 101",
      "SIGKILL 102",
      "SIGKILL 103",
    ]);
  });

  it("never looks up or signals the root once it has exited", () => {
    const { deps, recorded } = fakeDeps([[101]]);
    const stopper = treeStopper(ROOT, deps);
    stopper.askToStop();
    stopper.rootExited();
    const before = recorded.listed.length;
    stopper.askToStop();
    stopper.kill();
    assert.equal(recorded.listed.length, before);
    assert.deepEqual(recorded.sent, ["SIGTERM 100", "SIGTERM 101", "SIGTERM 101", "SIGKILL 101"]);
  });
});

describe("treeStopper, after the root has exited", () => {
  it("kills a process it found at most once", () => {
    const { deps, recorded } = fakeDeps([[101]]);
    const stopper = treeStopper(ROOT, deps);
    stopper.askToStop();
    stopper.rootExited();
    stopper.kill();
    stopper.kill();
    assert.deepEqual(
      recorded.sent.filter((line) => line.startsWith("SIGKILL")),
      ["SIGKILL 101"],
    );
  });

  it("stops nothing it never found once the root has exited", () => {
    const { deps, recorded } = fakeDeps([[101]]);
    const stopper = treeStopper(ROOT, deps);
    stopper.rootExited();
    stopper.askToStop();
    stopper.kill();
    assert.deepEqual(recorded, { listed: [], sent: [], trees: [] });
  });

  it("stops the whole tree in one step where it can, and not after the root has exited", () => {
    const { deps, recorded } = fakeDeps([[101]], true);
    const stopper = treeStopper(ROOT, deps);
    stopper.askToStop();
    stopper.kill();
    stopper.rootExited();
    stopper.askToStop();
    stopper.kill();
    assert.deepEqual(recorded, { listed: [], sent: [], trees: [ROOT, ROOT] });
  });
});

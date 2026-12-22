import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { descendantsOf, parseProcessTable } from "../src/core/processTree.js";

describe("parseProcessTable", () => {
  it("reads two whole numbers per line, with any spacing", () => {
    assert.deepEqual(parseProcessTable("    1     0\n  157     1\n\t200 157  \n"), [
      { pid: 1, ppid: 0 },
      { pid: 157, ppid: 1 },
      { pid: 200, ppid: 157 },
    ]);
  });

  it("skips what is not a process", () => {
    const text = ["", "PID PPID", "12", "1 2 3", "0 1", "-4 1", "5 -1", "1.5 1", "x 1", "9 8"];
    assert.deepEqual(parseProcessTable(text.join("\n")), [{ pid: 9, ppid: 8 }]);
  });

  it("reads Windows line ends", () => {
    assert.deepEqual(parseProcessTable("3 1\r\n4 3\r\n"), [
      { pid: 3, ppid: 1 },
      { pid: 4, ppid: 3 },
    ]);
  });
});

describe("descendantsOf", () => {
  const rows = [
    { pid: 10, ppid: 1 },
    { pid: 11, ppid: 10 },
    { pid: 12, ppid: 10 },
    { pid: 13, ppid: 11 },
    { pid: 20, ppid: 1 },
    { pid: 21, ppid: 20 },
  ];

  it("finds every process below the root, nearest first, and not the root", () => {
    assert.deepEqual(descendantsOf(10, rows), [11, 12, 13]);
  });

  it("leaves other trees alone", () => {
    assert.deepEqual(descendantsOf(20, rows), [21]);
    assert.deepEqual(descendantsOf(13, rows), []);
    assert.deepEqual(descendantsOf(99, rows), []);
  });

  it("ends on a loop in the table", () => {
    const loop = [
      { pid: 2, ppid: 3 },
      { pid: 3, ppid: 2 },
      { pid: 4, ppid: 3 },
    ];
    assert.deepEqual(descendantsOf(2, loop), [3, 4]);
  });

  it("finds a chain as deep as the table goes, and a wide family", () => {
    const depth = 100_000;
    const chain = Array.from({ length: depth }, (_, index) => ({
      pid: index + 2,
      ppid: index + 1,
    }));
    assert.equal(descendantsOf(1, chain).length, depth);
    const wide = Array.from({ length: depth }, (_, index) => ({ pid: index + 2, ppid: 1 }));
    assert.equal(descendantsOf(1, wide).length, depth);
  });
});

import assert from "node:assert/strict";
import path from "node:path";
import { describe, it } from "node:test";
import { withAbsoluteSearchPath } from "../src/core/searchPath.js";

const resolveFrom = (entry: string): string => path.posix.resolve("/work", entry);

describe("withAbsoluteSearchPath", () => {
  it("makes relative and empty entries absolute against where the command was found", () => {
    assert.deepEqual(
      withAbsoluteSearchPath({ PATH: "bin::/usr/bin:../x", HOME: "h" }, ":", resolveFrom),
      {
        PATH: "/work/bin:/work:/usr/bin:/x",
        HOME: "h",
      },
    );
  });

  it("finds the variable however it is spelled, and leaves every other one alone", () => {
    assert.deepEqual(
      withAbsoluteSearchPath({ Path: "b", PATHEXT: ".EXE", OTHER: undefined }, ";", resolveFrom),
      {
        Path: "/work/b",
        PATHEXT: ".EXE",
        OTHER: undefined,
      },
    );
  });
});

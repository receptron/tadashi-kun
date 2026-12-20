import assert from "node:assert/strict";
import path from "node:path";
import { describe, it } from "node:test";
import { withAbsoluteSearchPath } from "../src/core/searchPath.js";

const posix = (env: Record<string, string | undefined>, delimiter = ":") =>
  withAbsoluteSearchPath(env, delimiter, path.posix.isAbsolute, (entry) =>
    path.posix.resolve("/work", entry),
  );

describe("withAbsoluteSearchPath", () => {
  it("makes relative and empty entries absolute against where the command was found", () => {
    assert.deepEqual(posix({ PATH: "bin::../x", HOME: "h" }), {
      PATH: "/work/bin:/work:/x",
      HOME: "h",
    });
  });

  it("passes an absolute entry on untouched, '..' and all", () => {
    assert.deepEqual(posix({ PATH: "/a/link/../bin:/usr/bin" }), {
      PATH: "/a/link/../bin:/usr/bin",
    });
  });

  it("passes a quoted Windows entry on untouched", () => {
    const env = { Path: '"C:\\Program Files\\Codex";C:\\bin;rel' };
    const shown = withAbsoluteSearchPath(env, ";", path.win32.isAbsolute, (entry) =>
      path.win32.resolve("C:\\work", entry),
    );
    assert.deepEqual(shown, { Path: '"C:\\Program Files\\Codex";C:\\bin;C:\\work\\rel' });
  });

  it("finds the variable however it is spelled, and leaves every other one alone", () => {
    assert.deepEqual(posix({ Path: "b", PATHEXT: ".EXE", OTHER: undefined }, ";"), {
      Path: "/work/b",
      PATHEXT: ".EXE",
      OTHER: undefined,
    });
  });
});

import assert from "node:assert/strict";
import {
  chmodSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
  symlinkSync,
  lstatSync,
  writeFileSync,
} from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, it } from "node:test";
import { nodeFileOps, replaceFile, type FileOps } from "../src/node/stateFile.js";

const PERMISSION_BITS = 0o777;
const OWNER_ONLY = 0o600;
// Wider than a usual umask (022) lets a new file be, so only copying the mode keeps it.
const SHARED_WITH_ALL = 0o666;
const ON_WINDOWS = process.platform === "win32";

describe("replaceFile", () => {
  const state: { dir: string } = { dir: "" };
  beforeEach(() => {
    state.dir = mkdtempSync(path.join(os.tmpdir(), "tadashi-kun-state-"));
  });
  afterEach(() => rmSync(state.dir, { recursive: true, force: true }));

  it("writes a new file, and replaces an existing one leaving nothing beside it", async () => {
    const file = path.join(state.dir, "r.tadashi.json");
    await replaceFile(file, "first");
    await replaceFile(file, "second");
    assert.equal(readFileSync(file, "utf8"), "second");
    assert.deepEqual(readdirSync(state.dir), ["r.tadashi.json"]);
  });

  it("keeps the previous bytes, and no temp file, when the swap fails", async () => {
    const file = path.join(state.dir, "r.tadashi.json");
    writeFileSync(file, "before");
    const failing: FileOps = {
      ...nodeFileOps,
      rename: async () => {
        throw new Error("disk full");
      },
    };
    await assert.rejects(replaceFile(file, "after", failing), /disk full/);
    assert.equal(readFileSync(file, "utf8"), "before");
    assert.deepEqual(readdirSync(state.dir), ["r.tadashi.json"]);
  });

  it("is not blocked by a temp file a stopped run left behind", async () => {
    const file = path.join(state.dir, "r.tadashi.json");
    writeFileSync(path.join(state.dir, `.r.tadashi.json.${process.pid}.tmp`), "stale");
    await replaceFile(file, "fresh");
    assert.equal(readFileSync(file, "utf8"), "fresh");
    assert.deepEqual(readdirSync(state.dir), ["r.tadashi.json"]);
  });

  it(
    "keeps the file's permissions, private or wider than new files get",
    { skip: ON_WINDOWS },
    async () => {
      const file = path.join(state.dir, "r.tadashi.json");
      writeFileSync(file, "before");
      const check = async (mode: number): Promise<void> => {
        chmodSync(file, mode);
        await replaceFile(file, "after");
        assert.equal(statSync(file).mode & PERMISSION_BITS, mode);
      };
      await check(OWNER_ONLY);
      await check(SHARED_WITH_ALL);
    },
  );

  it("writes through a link, keeping the link", { skip: ON_WINDOWS }, async () => {
    const target = path.join(state.dir, "saved.json");
    const link = path.join(state.dir, "r.tadashi.json");
    writeFileSync(target, "before");
    symlinkSync(target, link);
    await replaceFile(link, "after");
    assert.equal(lstatSync(link).isSymbolicLink(), true);
    assert.equal(readFileSync(target, "utf8"), "after");
  });
});

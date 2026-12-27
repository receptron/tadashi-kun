import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  chmodSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
  symlinkSync,
  linkSync,
  lstatSync,
  mkdirSync,
  writeFileSync,
} from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, it } from "node:test";
import {
  nodeFileOps,
  replaceFile,
  replaceFileBySwap,
  type FileOps,
} from "../src/node/stateFile.js";

const PERMISSION_BITS = 0o777;
const OWNER_ONLY = 0o600;
// Wider than a usual umask (022) lets a new file be, so only copying the mode keeps it.
const SHARED_WITH_ALL = 0o666;
const ON_WINDOWS = process.platform === "win32";
const SEGMENT = "d".repeat(100);
const stateFilePath = path.join(
  path.dirname(fileURLToPath(import.meta.url)),
  "..",
  "src",
  "node",
  "stateFile.ts",
);

const failure = (code: string): Error => Object.assign(new Error(code), { code });
const neverInPlace = async (): Promise<void> => {
  throw new Error("wrote in place after a failure");
};
const READ_ONLY = 0o444;
const READ_AND_ENTER = 0o555;
const FULL_ACCESS = 0o755;
const LONGEST_NAME = 255;
// Root may write a read-only file anyway, and Windows does not use these permission bits.
const CANNOT_DENY = ON_WINDOWS || process.getuid?.() === 0;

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

  it("saves beside a name as long as the folder allows", async () => {
    const file = path.join(
      state.dir,
      `${"a".repeat(LONGEST_NAME - ".tadashi.json".length)}.tadashi.json`,
    );
    await replaceFile(file, "first");
    await replaceFile(file, "second");
    assert.equal(readFileSync(file, "utf8"), "second");
  });
});

describe("replaceFile on files that are not plain", () => {
  const state: { dir: string } = { dir: "" };
  beforeEach(() => {
    state.dir = mkdtempSync(path.join(os.tmpdir(), "tadashi-kun-state-"));
  });
  afterEach(() => rmSync(state.dir, { recursive: true, force: true }));

  it("writes through a link to a file that does not exist yet", { skip: ON_WINDOWS }, async () => {
    const target = path.join(state.dir, "saved.json");
    const link = path.join(state.dir, "r.tadashi.json");
    symlinkSync(target, link);
    await replaceFile(link, "first");
    assert.equal(lstatSync(link).isSymbolicLink(), true);
    assert.equal(readFileSync(target, "utf8"), "first");
  });

  it(
    "refuses a file it may not write, as before, leaving it unchanged",
    { skip: CANNOT_DENY },
    async () => {
      const file = path.join(state.dir, "r.tadashi.json");
      writeFileSync(file, "before");
      chmodSync(file, READ_ONLY);
      await assert.rejects(replaceFile(file, "after"), /EACCES|EPERM/);
      assert.equal(readFileSync(file, "utf8"), "before");
    },
  );

  it("updates every name of a file that has two", { skip: ON_WINDOWS }, async () => {
    const file = path.join(state.dir, "r.tadashi.json");
    const other = path.join(state.dir, "copy.json");
    writeFileSync(file, "before");
    linkSync(file, other);
    await replaceFile(file, "after");
    assert.equal(readFileSync(other, "utf8"), "after");
  });

  it(
    "puts the first save in the real folder when the path goes through a folder link",
    { skip: ON_WINDOWS },
    async () => {
      const real = path.join(state.dir, "real", "sub");
      mkdirSync(real, { recursive: true });
      symlinkSync(real, path.join(state.dir, "link"));
      // Joined by hand: path.join would fold link/.. away, while the system follows the link first.
      const throughLink = [state.dir, "link", "..", "r.tadashi.json"].join(path.sep);
      await replaceFile(throughLink, "first");
      assert.equal(readFileSync(path.join(state.dir, "real", "r.tadashi.json"), "utf8"), "first");
      assert.deepEqual(readdirSync(state.dir).sort(), ["link", "real"]);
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

describe("replaceFile never touching a file that was already there", () => {
  const state: { dir: string } = { dir: "" };
  beforeEach(() => {
    state.dir = mkdtempSync(path.join(os.tmpdir(), "tadashi-kun-state-"));
  });
  afterEach(() => rmSync(state.dir, { recursive: true, force: true }));
  const namesFrom =
    (names: string[]): (() => string) =>
    () =>
      names.shift() ?? "unused.tmp";

  it("passes over a name another file has, and leaves that file as it was", async () => {
    const file = path.join(state.dir, "r.tadashi.json");
    const taken = path.join(state.dir, "taken.tmp");
    writeFileSync(taken, "someone's document");
    const ops = { ...nodeFileOps, uniqueName: namesFrom(["taken.tmp", "fresh.tmp"]) };
    await replaceFile(file, "saved", ops);
    assert.equal(readFileSync(taken, "utf8"), "someone's document");
    assert.equal(readFileSync(file, "utf8"), "saved");
  });

  it("gives up, still leaving that file as it was, when every name is taken", async () => {
    const file = path.join(state.dir, "r.tadashi.json");
    const taken = path.join(state.dir, "taken.tmp");
    writeFileSync(taken, "someone's document");
    const ops = { ...nodeFileOps, uniqueName: () => "taken.tmp" };
    await assert.rejects(replaceFile(file, "saved", ops), /EEXIST/);
    assert.equal(readFileSync(taken, "utf8"), "someone's document");
  });

  it("writes in place when the new file would get another owner or group", async () => {
    const file = path.join(state.dir, "r.tadashi.json");
    writeFileSync(file, "before");
    const ops: FileOps = {
      ...nodeFileOps,
      lstat: async (target) => {
        const info = await nodeFileOps.lstat(target);
        return target === file ? info : { ...info, isFile: () => true, gid: info.gid + 1 };
      },
    };
    const before = statSync(file).ino;
    await replaceFile(file, "after", ops);
    assert.equal(readFileSync(file, "utf8"), "after");
    assert.equal(statSync(file).ino, before);
    assert.deepEqual(readdirSync(state.dir), ["r.tadashi.json"]);
  });

  it("writes in place when the folder takes no new file", { skip: CANNOT_DENY }, async () => {
    const file = path.join(state.dir, "r.tadashi.json");
    writeFileSync(file, "before");
    chmodSync(state.dir, READ_AND_ENTER);
    try {
      await replaceFile(file, "after");
      assert.equal(readFileSync(file, "utf8"), "after");
    } finally {
      chmodSync(state.dir, FULL_ACCESS);
    }
  });
});

describe("replaceFile when the disk fails", () => {
  const state: { dir: string } = { dir: "" };
  beforeEach(() => {
    state.dir = mkdtempSync(path.join(os.tmpdir(), "tadashi-kun-state-"));
  });
  afterEach(() => rmSync(state.dir, { recursive: true, force: true }));

  it("keeps the last good save when the disk fills partway through the new one", async () => {
    const file = path.join(state.dir, "r.tadashi.json");
    writeFileSync(file, "before");
    const ops: FileOps = {
      ...nodeFileOps,
      writeInPlace: neverInPlace,
      createExclusive: async (target, mode) => {
        const opened = await nodeFileOps.createExclusive(target, mode);
        return {
          write: async (text) => {
            await opened.write(text.slice(0, 1));
            throw failure("ENOSPC");
          },
          close: opened.close,
        };
      },
    };
    await assert.rejects(replaceFile(file, "after", ops), /ENOSPC/);
    assert.equal(readFileSync(file, "utf8"), "before");
    assert.deepEqual(readdirSync(state.dir), ["r.tadashi.json"]);
  });

  it("does not fall back to writing in place when the temp file fails for another reason", async () => {
    const file = path.join(state.dir, "r.tadashi.json");
    writeFileSync(file, "before");
    const ops: FileOps = {
      ...nodeFileOps,
      writeInPlace: neverInPlace,
      createExclusive: async () => {
        throw failure("EIO");
      },
    };
    await assert.rejects(replaceFile(file, "after", ops), /EIO/);
    assert.equal(readFileSync(file, "utf8"), "before");
  });
});

describe("replaceFile when checking the file fails", () => {
  const state: { dir: string } = { dir: "" };
  beforeEach(() => {
    state.dir = mkdtempSync(path.join(os.tmpdir(), "tadashi-kun-state-"));
  });
  afterEach(() => rmSync(state.dir, { recursive: true, force: true }));

  it("stops, writing nothing, when checking whether the file is writable fails", async () => {
    const file = path.join(state.dir, "r.tadashi.json");
    writeFileSync(file, "before");
    const ops: FileOps = {
      ...nodeFileOps,
      writeInPlace: neverInPlace,
      writable: async () => {
        throw failure("EIO");
      },
    };
    await assert.rejects(replaceFile(file, "after", ops), /EIO/);
    assert.equal(readFileSync(file, "utf8"), "before");
  });

  it(
    "calls only a refusal not writable, and passes any other error on",
    { skip: CANNOT_DENY },
    async () => {
      const file = path.join(state.dir, "r.tadashi.json");
      writeFileSync(file, "before");
      chmodSync(file, READ_ONLY);
      assert.equal(await nodeFileOps.writable(file), false);
      await assert.rejects(nodeFileOps.writable(path.join(state.dir, "missing.json")), /ENOENT/);
    },
  );

  it("writes in place a file that may be written but not replaced", async () => {
    const file = path.join(state.dir, "r.tadashi.json");
    writeFileSync(file, "before");
    const before = statSync(file).ino;
    const ops: FileOps = {
      ...nodeFileOps,
      rename: async () => {
        throw failure("EACCES");
      },
    };
    await replaceFile(file, "after", ops);
    assert.equal(readFileSync(file, "utf8"), "after");
    assert.equal(statSync(file).ino, before);
    assert.deepEqual(readdirSync(state.dir), ["r.tadashi.json"]);
  });
});

// The longest path the system accepts; a working folder this deep still takes a short relative name.
const PATH_LIMIT: Partial<Record<NodeJS.Platform, number>> = { darwin: 1024, linux: 4096 };
const HEADROOM = 10;
const RELATIVE_NAME = "r.tadashi.json";

describe("replaceFile from a working folder near the path limit", () => {
  const limit = PATH_LIMIT[process.platform];
  it("saves a relative name, first time and again", { skip: limit === undefined }, () => {
    const root = mkdtempSync(path.join(os.tmpdir(), "tadashi-kun-deep-"));
    try {
      const deep = [root];
      const length = (): number => Buffer.byteLength(deep.join(path.sep));
      const target = (limit ?? 0) - HEADROOM;
      while (length() + SEGMENT.length + 1 < target) deep.push(SEGMENT);
      deep.push("d".repeat(target - length() - 1));
      const cwd = deep.join(path.sep);
      mkdirSync(cwd, { recursive: true });
      const writer = path.join(root, "write.mts");
      writeFileSync(
        writer,
        [
          `import { replaceFile } from ${JSON.stringify(stateFilePath)};`,
          `await replaceFile(${JSON.stringify(RELATIVE_NAME)}, "first");`,
          `await replaceFile(${JSON.stringify(RELATIVE_NAME)}, "second");`,
        ].join("\n"),
      );
      const result = spawnSync(process.execPath, ["--import", import.meta.resolve("tsx"), writer], {
        cwd,
        encoding: "utf8",
      });
      assert.equal(result.status, 0, result.stderr);
      assert.deepEqual(readdirSync(cwd), [RELATIVE_NAME]);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});

describe("replaceFile in a folder whose name has a colon", () => {
  const state: { dir: string } = { dir: "" };
  beforeEach(() => {
    state.dir = mkdtempSync(path.join(os.tmpdir(), "tadashi-kun-state-"));
  });
  afterEach(() => rmSync(state.dir, { recursive: true, force: true }));
  const LONGEST_FOLDER_NAME = 255;

  it(
    "keeps the temp file inside that folder, first save and again",
    { skip: ON_WINDOWS },
    async () => {
      const folder = path.join(state.dir, "private:");
      mkdirSync(folder);
      const file = path.join(folder, "r.tadashi.json");
      const temps: string[] = [];
      const ops: FileOps = {
        ...nodeFileOps,
        createExclusive: async (target, mode) => {
          temps.push(target);
          return nodeFileOps.createExclusive(target, mode);
        },
      };
      await replaceFile(file, "first", ops);
      await replaceFile(file, "second", ops);
      assert.equal(temps.length, 2);
      temps.forEach((temp) => assert.equal(path.dirname(temp), folder));
      assert.deepEqual(readdirSync(state.dir), ["private:"]);
    },
  );

  it(
    "saves in a folder whose name is as long as allowed and ends in a colon",
    { skip: ON_WINDOWS },
    async () => {
      const folder = path.join(state.dir, `${"d".repeat(LONGEST_FOLDER_NAME - 1)}:`);
      mkdirSync(folder);
      const file = path.join(folder, "r.tadashi.json");
      await replaceFile(file, "first");
      await replaceFile(file, "second");
      assert.equal(readFileSync(file, "utf8"), "second");
    },
  );
});

const wanted = async (): Promise<boolean> => true;

const swapDir = { dir: "" };

const freshSwapDir = (): void => {
  beforeEach(() => {
    swapDir.dir = mkdtempSync(path.join(os.tmpdir(), "tadashi-swap-"));
  });
  afterEach(() => rmSync(swapDir.dir, { recursive: true, force: true }));
};

const savedBefore = (): string => {
  const file = path.join(swapDir.dir, "r.tadashi.json");
  writeFileSync(file, "before");
  return file;
};

const spying = (overrides: Partial<FileOps> = {}) => {
  const inPlace: string[] = [];
  const ops: FileOps = {
    ...nodeFileOps,
    writeInPlace: async (target) => {
      inPlace.push(target);
    },
    ...overrides,
  };
  return { ops, inPlace };
};

describe("replaceFileBySwap", () => {
  freshSwapDir();

  it("replaces a plain file whole, without writing in place", async () => {
    const file = savedBefore();
    const { ops, inPlace } = spying();
    assert.equal(await replaceFileBySwap(file, "after", wanted, ops), true);
    assert.equal(readFileSync(file, "utf8"), "after");
    assert.deepEqual(inPlace, []);
    assert.deepEqual(readdirSync(swapDir.dir), ["r.tadashi.json"]);
  });

  it("leaves a file it may not swap exactly as it was, and never writes in place", async () => {
    const file = savedBefore();
    const refusals: Partial<FileOps>[] = [
      { rename: async () => Promise.reject(failure("EPERM")) },
      { writable: async () => false },
    ];
    await Promise.all(
      refusals.map(async (overrides) => {
        const { ops, inPlace } = spying(overrides);
        assert.equal(await replaceFileBySwap(file, "after", wanted, ops), false);
        assert.deepEqual(inPlace, []);
      }),
    );
    assert.equal(readFileSync(file, "utf8"), "before");
    assert.deepEqual(readdirSync(swapDir.dir), ["r.tadashi.json"]);
  });

  it("does not create a file that is not there", async () => {
    const file = path.join(swapDir.dir, "missing.tadashi.json");
    assert.equal(await replaceFileBySwap(file, "after", wanted), false);
    assert.deepEqual(readdirSync(swapDir.dir), []);
  });

  it("does not swap a link or a second name", { skip: ON_WINDOWS }, async () => {
    const real = path.join(swapDir.dir, "real.json");
    const link = path.join(swapDir.dir, "link.json");
    const second = path.join(swapDir.dir, "second.json");
    writeFileSync(real, "before");
    symlinkSync(real, link);
    linkSync(real, second);
    assert.equal(await replaceFileBySwap(link, "after", wanted), false);
    assert.equal(await replaceFileBySwap(second, "after", wanted), false);
    assert.equal(readFileSync(real, "utf8"), "before");
    assert.ok(lstatSync(link).isSymbolicLink());
  });
});

describe("replaceFileBySwap when the file changes meanwhile", () => {
  freshSwapDir();

  it("asks once more just before the swap, and leaves the file alone when no longer wanted", async () => {
    const file = savedBefore();
    const asked: string[] = [];
    const changedMeanwhile = async (): Promise<boolean> => {
      asked.push(readdirSync(swapDir.dir).sort().join(","));
      writeFileSync(file, "edited meanwhile");
      return false;
    };
    assert.equal(await replaceFileBySwap(file, "after", changedMeanwhile), false);
    assert.equal(asked.length, 1);
    assert.ok(
      (asked[0] ?? "").split(",").length === 2,
      "asked once the new text was written beside",
    );
    assert.equal(readFileSync(file, "utf8"), "edited meanwhile");
    assert.deepEqual(readdirSync(swapDir.dir), ["r.tadashi.json"]);
  });
});

describe("replaceFileBySwap when the owner or the text changes meanwhile", () => {
  freshSwapDir();

  it("asks whether it is still wanted only after the new text is written and closed", async () => {
    const file = savedBefore();
    const ops: FileOps = {
      ...nodeFileOps,
      chmod: async (target, mode) => {
        await nodeFileOps.chmod(target, mode);
        writeFileSync(file, "edited after the new text was written");
      },
    };
    const stillBefore = async (): Promise<boolean> => readFileSync(file, "utf8") === "before";
    assert.equal(await replaceFileBySwap(file, "after", stillBefore, ops), false);
    assert.equal(readFileSync(file, "utf8"), "edited after the new text was written");
    assert.deepEqual(readdirSync(swapDir.dir), ["r.tadashi.json"]);
  });

  it(
    "does not undo a change of permissions made while the new one was written",
    { skip: ON_WINDOWS },
    async () => {
      const file = savedBefore();
      chmodSync(file, SHARED_WITH_ALL);
      const ops: FileOps = {
        ...nodeFileOps,
        createExclusive: async (target, mode) => {
          const opened = await nodeFileOps.createExclusive(target, mode);
          chmodSync(file, OWNER_ONLY);
          return opened;
        },
      };
      assert.equal(await replaceFileBySwap(file, "after", wanted, ops), false);
      assert.equal(statSync(file).mode & PERMISSION_BITS, OWNER_ONLY);
      assert.equal(readFileSync(file, "utf8"), "before");
      assert.deepEqual(readdirSync(swapDir.dir), ["r.tadashi.json"]);
    },
  );
});

describe("replaceFileBySwap when the owner changes or the file goes meanwhile", () => {
  freshSwapDir();

  it("does not swap a file whose owner changed while the new one was written", async () => {
    const file = savedBefore();
    const looks = { atFile: 0 };
    const ops: FileOps = {
      ...nodeFileOps,
      lstat: async (target) => {
        const info = await nodeFileOps.lstat(target);
        if (target !== file) return info;
        looks.atFile += 1;
        return looks.atFile === 1
          ? info
          : { ...info, isFile: () => info.isFile(), uid: info.uid + 1 };
      },
    };
    assert.equal(await replaceFileBySwap(file, "after", wanted, ops), false);
    assert.equal(readFileSync(file, "utf8"), "before");
    assert.deepEqual(readdirSync(swapDir.dir), ["r.tadashi.json"]);
  });

  it("does not bring back a file removed while the new one was written", async () => {
    const file = savedBefore();
    const ops: FileOps = {
      ...nodeFileOps,
      createExclusive: async (target, mode) => {
        const opened = await nodeFileOps.createExclusive(target, mode);
        rmSync(file);
        return opened;
      },
    };
    assert.equal(await replaceFileBySwap(file, "after", wanted, ops), false);
    assert.deepEqual(readdirSync(swapDir.dir), []);
  });
});

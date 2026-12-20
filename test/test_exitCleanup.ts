import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

const module = pathToFileURL(
  path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "src", "node", "exitCleanup.ts"),
).href;

type Ending = { status: number | null; signal: NodeJS.Signals | null };

// Ends the way given, with the folder registered (and maybe released) first. The child gets a
// process group of its own, so a signal sent to "the group" reaches only it.
const endWith = (folder: string, release: boolean, ending: string): Promise<Ending> =>
  new Promise((resolve, reject) => {
    const child = spawn(
      process.execPath,
      [
        "--import",
        "tsx",
        "--input-type=module",
        "-e",
        [
          `import { removeOnExit } from ${JSON.stringify(module)};`,
          `const release = removeOnExit(${JSON.stringify(folder)});`,
          release ? "release();" : "",
          ending,
        ].join("\n"),
      ],
      { detached: true, stdio: "ignore" },
    );
    child.on("error", reject);
    child.on("exit", (status, signal) => resolve({ status, signal }));
  });

// As the CLI does on Ctrl+C at a question: the whole group is interrupted, then it exits.
const AT_A_QUESTION = 'process.kill(0, "SIGINT"); process.exit(130);';
const signalled = (signal: string): string =>
  `process.kill(process.pid, "${signal}"); setTimeout(() => {}, 5000);`;

const withFolder = async (use: (folder: string) => Promise<void>): Promise<void> => {
  const folder = mkdtempSync(path.join(os.tmpdir(), "tadashi-exit-"));
  writeFileSync(path.join(folder, "answer.json"), "{}");
  try {
    await use(folder);
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
};

const POSIX_ONLY = { skip: process.platform === "win32" ? "signals to a group are POSIX" : false };

describe("removeOnExit", POSIX_ONLY, () => {
  it("removes the folder when Ctrl+C at a question interrupts the group and exits", () =>
    withFolder(async (folder) => {
      assert.deepEqual(await endWith(folder, false, AT_A_QUESTION), { status: 130, signal: null });
      assert.equal(existsSync(folder), false);
    }));

  it("removes the folder when a signal stops the process, with the code the signal means", async () => {
    const cases: [NodeJS.Signals, number][] = [
      ["SIGINT", 130],
      ["SIGTERM", 143],
    ];
    await Promise.all(
      cases.map(([signal, status]) =>
        withFolder(async (folder) => {
          assert.deepEqual(await endWith(folder, false, signalled(signal)), {
            status,
            signal: null,
          });
          assert.equal(existsSync(folder), false, signal);
        }),
      ),
    );
  });

  it("leaves the folder, and the signal's own way of ending, alone once released", () =>
    withFolder(async (folder) => {
      assert.deepEqual(await endWith(folder, true, signalled("SIGINT")), {
        status: null,
        signal: "SIGINT",
      });
      assert.equal(existsSync(folder), true);
    }));
});

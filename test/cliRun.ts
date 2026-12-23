import { spawnSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const cli = path.join(
  path.dirname(fileURLToPath(import.meta.url)),
  "..",
  "src",
  "node",
  "cli.ts",
);

// No API credentials reach the child; tests that need a model put a fake `claude` first on PATH.
// FORCE_COLOR is dropped too: beside NO_COLOR it makes Node warn on stderr.
export const childEnv = Object.fromEntries(
  Object.entries(process.env).filter(
    ([name]) =>
      name !== "FORCE_COLOR" &&
      !["ANTHROPIC_", "OPENAI_", "CODEX_"].some((prefix) => name.startsWith(prefix)),
  ),
);

export const runCli = (...args: string[]) =>
  spawnSync(process.execPath, ["--import", "tsx", cli, ...args], {
    encoding: "utf8",
    env: childEnv,
  });

export const ENOUGH_REPLIES = 100;

export const runCliWithInput = (input: string, ...args: string[]) =>
  spawnSync(process.execPath, ["--import", "tsx", cli, ...args], {
    encoding: "utf8",
    env: childEnv,
    input,
  });

export const replies = (first: string): string => `${first}\n${"1\n".repeat(ENOUGH_REPLIES)}`;

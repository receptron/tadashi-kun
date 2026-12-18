import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { z } from "zod";
import type { RewriteReply } from "../src/core/rewrite.js";
import { rewriteStep, type RewriteDeps } from "../src/node/rewrite.js";
import { checkedState, NEW_ARTICLE3, SOURCE } from "./rewriteCliRun.js";

type Recorded = { printed: string[]; written: string[]; checked: number };

const reply: RewriteReply = {
  changes: [{ article: "第3条", after: NEW_ARTICLE3, reason: "r" }],
};

const fakeDeps = (recorded: Recorded, overrides: Partial<RewriteDeps>): RewriteDeps => ({
  io: {
    print: (line) => recorded.printed.push(line),
    choose: () => Promise.reject(new Error("no question expected")),
    confirm: () => Promise.resolve(true),
    input: () => Promise.resolve(""),
  },
  generate: async <Schema extends z.ZodType>(schema: Schema): Promise<z.infer<Schema>> =>
    schema.parse(reply),
  yes: true,
  existing: () => Promise.resolve([]),
  writeNew: (file) => {
    recorded.written.push(file);
    return Promise.resolve();
  },
  unreadable: () => null,
  check: () => {
    recorded.checked += 1;
    return Promise.resolve(0);
  },
  countsAfter: () => Promise.resolve(null),
  ...overrides,
});

const run = async (overrides: Partial<RewriteDeps>) => {
  const recorded: Recorded = { printed: [], written: [], checked: 0 };
  const outcome = await rewriteStep(
    { file: "d/規程.txt", text: SOURCE },
    checkedState(),
    fakeDeps(recorded, overrides),
  )
    .then((code) => ({ code, error: null }))
    .catch((error: unknown) => ({ code: null, error }));
  return { ...recorded, ...outcome };
};

describe("rewriteStep saves", () => {
  it("creates the rewrite, the table and a fresh answers file, in that order", async () => {
    const result = await run({});
    assert.equal(result.code, 0);
    assert.deepEqual(result.written, [
      "d/規程.書き直し案.txt",
      "d/規程.変更点.md",
      "d/規程.書き直し案.tadashi.json",
    ]);
    assert.equal(result.checked, 1);
  });

  it("says what was saved when a later file cannot be created, and checks nothing", async () => {
    const written: string[] = [];
    const writeNew = (file: string) => {
      if (file.endsWith(".md")) return Promise.reject(new Error("書けない"));
      written.push(file);
      return Promise.resolve();
    };
    const result = await run({ writeNew });
    assert.match(String(result.error), /書けない/);
    assert.ok(
      result.printed.includes("途中まで保存しました: d/規程.書き直し案.txt"),
      result.printed.join("\n"),
    );
    assert.deepEqual(written, ["d/規程.書き直し案.txt"]);
    assert.equal(result.checked, 0);
  });

  it("writes nothing when the rewrite would not read back", async () => {
    const result = await run({ unreadable: () => "読めない" });
    assert.match(String(result.error), /読めない。書き直し案は保存していません/);
    assert.deepEqual(result.written, []);
  });
});

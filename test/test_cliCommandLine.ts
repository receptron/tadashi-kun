import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { runCli } from "./cliRun.js";
import { examplePath } from "./helpers.js";

describe("a command line the CLI cannot run", () => {
  it("says in Japanese what is wrong with the command line, and runs nothing", () => {
    const state = examplePath("出張規程.tadashi.json");
    const cases: [string[], string][] = [
      [["chek", state], "知らないコマンドです: chek"],
      [["verify", state, state], "一度に調べられる文章は一つです"],
      [["verify", state, "--yess"], "知らないオプションです: --yess"],
      [["verify", state, "--llm"], "--llm のあとに値を書いてください"],
    ];
    cases.forEach(([args, message]) => {
      const result = runCli(...args);
      assert.equal(result.status, 2, args.join(" "));
      assert.ok(result.stderr.includes(message), result.stderr);
      assert.equal(result.stdout, "", args.join(" "));
    });
  });
});

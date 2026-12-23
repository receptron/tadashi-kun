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
      [["check"], "check には調べる文章のファイルを一つ指定してください。"],
      [["check", ""], "check には調べる文章のファイルを一つ指定してください。"],
      [["check", "無い.txt", "もう一つ.txt"], "一度に調べられる文章は一つです"],
    ];
    cases.forEach(([args, message]) => {
      const result = runCli(...args);
      assert.equal(result.status, 2, args.join(" "));
      assert.ok(result.stderr.includes(message), result.stderr);
      assert.equal(result.stdout, "", args.join(" "));
    });
  });

  it("shows the usage for --help even with a wrong command or extra files", () => {
    const result = runCli("chek", "a.txt", "b.txt", "--help");
    assert.equal(result.status, 0);
    assert.match(result.stdout, /^使い方: tadashi-kun/);
    assert.equal(result.stderr, "");
  });
});

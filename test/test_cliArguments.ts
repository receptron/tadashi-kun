import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { parseArgs } from "node:util";
import { argumentErrorMessage, commandLineProblem } from "../src/core/cliArguments.js";

const OPTIONS = {
  llm: { type: "string" },
  model: { type: "string" },
  lean: { type: "string" },
  "lean-out": { type: "string" },
  yes: { type: "boolean" },
  help: { type: "boolean", short: "h" },
} as const;

const parseError = (args: string[]): unknown => {
  try {
    parseArgs({ args, options: OPTIONS, allowPositionals: true });
    return null;
  } catch (error) {
    return error;
  }
};

const firstLine = (message: string | null): string => (message ?? "").split("\n")[0];

describe("argumentErrorMessage", () => {
  it("names an option it does not know, in Japanese", () => {
    assert.equal(
      firstLine(argumentErrorMessage(parseError(["--yess"]))),
      "知らないオプションです: --yess",
    );
    assert.equal(firstLine(argumentErrorMessage(parseError(["-x"]))), "知らないオプションです: -x");
    assert.equal(
      firstLine(argumentErrorMessage(parseError(["--yes,"]))),
      "知らないオプションです: --yes,",
    );
    assert.equal(
      firstLine(argumentErrorMessage(parseError(["--llm api"]))),
      "知らないオプションです: --llm api",
    );
    assert.ok(
      (argumentErrorMessage(parseError(["--yes,\r"])) ?? "").startsWith(
        "知らないオプションです: --yes,\r",
      ),
    );
  });

  it("asks for the value an option needs, with an example that fits it", () => {
    const cases: [string[], string][] = [
      [["--llm"], "--llm のあとに値を書いてください（例: --llm api）。"],
      [["--llm", "--yes"], "--llm のあとに値を書いてください（例: --llm api）。"],
      [["--model"], "--model のあとに値を書いてください（例: --model <モデル名>）。"],
      [["--lean"], "--lean のあとに値を書いてください（例: --lean ~/.elan/bin/lean）。"],
      [
        ["--lean-out", "-x.lean"],
        "--lean-out のあとに値を書いてください（例: --lean-out proof.lean）。",
      ],
    ];
    cases.forEach(([args, start]) => {
      const message = firstLine(argumentErrorMessage(parseError(args)));
      assert.ok(message.startsWith(start), message);
      assert.ok(message.endsWith(`${args[0]}=値 と書きます`), message);
    });
  });

  it("says when an option takes no value", () => {
    assert.equal(
      firstLine(argumentErrorMessage(parseError(["--yes=1"]))),
      "--yes には値を付けません",
    );
    assert.equal(
      firstLine(argumentErrorMessage(parseError(["--help=1"]))),
      "--help には値を付けません",
    );
  });

  it("points to the help", () => {
    assert.match(argumentErrorMessage(parseError(["--yess"])) ?? "", /tadashi-kun --help/);
  });

  it("leaves other errors alone", () => {
    assert.equal(argumentErrorMessage(new Error("boom")), null);
    assert.equal(argumentErrorMessage(null), null);
    assert.equal(argumentErrorMessage("ERR_PARSE_ARGS_UNKNOWN_OPTION"), null);
    assert.equal(argumentErrorMessage({ code: "ERR_PARSE_ARGS_UNKNOWN_OPTION" }), null);
  });
});

describe("commandLineProblem", () => {
  it("accepts one command and one file", () => {
    ["check", "ask", "formalize", "rewrite", "verify"].forEach((command) => {
      assert.equal(commandLineProblem([command, "a.txt"]), null, command);
    });
    assert.equal(commandLineProblem(["doctor"]), null);
    assert.equal(commandLineProblem([]), null);
  });

  it("names a command it does not know", () => {
    assert.equal(firstLine(commandLineProblem(["chek", "a.txt"])), "知らないコマンドです: chek");
    assert.equal(
      firstLine(commandLineProblem(["出張規程.txt"])),
      "知らないコマンドです: 出張規程.txt",
    );
  });

  it("asks for the file a command needs", () => {
    assert.equal(
      firstLine(commandLineProblem(["check"])),
      "check には調べる文章のファイルを一つ指定してください。",
    );
    ["", " "].forEach((empty) => {
      assert.equal(
        firstLine(commandLineProblem(["check", empty])),
        "check には調べる文章のファイルを一つ指定してください。",
      );
    });
  });

  it("stops at a second file instead of dropping it", () => {
    assert.equal(
      commandLineProblem(["check", "出張規程.txt", "就業規則.txt"]),
      "一度に調べられる文章は一つです（余分: 就業規則.txt）。ファイルごとに実行してください。",
    );
  });
});

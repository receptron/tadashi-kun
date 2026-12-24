import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { parseArgs } from "node:util";
import { commandLineProblem, optionProblem } from "../src/core/cliArguments.js";

const OPTIONS = {
  llm: { type: "string" },
  model: { type: "string" },
  lean: { type: "string" },
  "lean-out": { type: "string" },
  examples: { type: "string" },
  yes: { type: "boolean" },
  help: { type: "boolean", short: "h" },
} as const;

const problemOf = (args: string[]): string | null =>
  optionProblem(
    parseArgs({ args, options: OPTIONS, allowPositionals: true, strict: false, tokens: true })
      .tokens,
    OPTIONS,
  );

const strictAccepts = (args: string[]): boolean => {
  try {
    parseArgs({ args, options: OPTIONS, allowPositionals: true });
    return true;
  } catch {
    return false;
  }
};

const firstLine = (message: string | null): string => (message ?? "").split("\n")[0];

const MISSING_VALUE: [string[], string][] = [
  [["--llm"], "--llm のあとに値を書いてください（例: --llm api）。"],
  [["--llm", "--yes"], "--llm のあとに値を書いてください（例: --llm api）。"],
  [["--model"], "--model のあとに値を書いてください（例: --model <モデル名>）。"],
  [["--lean"], "--lean のあとに値を書いてください（例: --lean ~/.elan/bin/lean）。"],
  [
    ["--lean-out", "-x.lean"],
    "--lean-out のあとに値を書いてください（例: --lean-out proof.lean）。",
  ],
];

const UNKNOWN_OPTIONS = [
  "--yess",
  "-x",
  "--yes,",
  "--llm api",
  "--yes,\r",
  "--bad'. name",
  "--constructor",
  "--toString",
  "--__proto__",
];

const STRICT_PARITY_LINES: string[][] = [
  ...MISSING_VALUE.map(([args]) => args),
  ["--yess"],
  ["--yes=1"],
  ["--help=1"],
  ["check", "a.txt", "--llm", "api", "--yes"],
  ["--llm=-x"],
  ["--lean-out", "-"],
  ["--constructor"],
  ["--constructor=x"],
  ["--toString=x"],
  ["--__proto__=x"],
  ["-h"],
  ["--", "--yes"],
  ["check", "a.txt"],
  [],
];

describe("optionProblem for an option given twice", () => {
  it("refuses --examples given twice, in either spelling", () => {
    [
      ["--examples", "a.txt", "--examples", "b.txt"],
      ["--examples=a.txt", "--examples", "b.txt"],
      ["--examples", "a.txt", "--examples=a.txt"],
    ].forEach((args) =>
      assert.equal(
        firstLine(problemOf(args)),
        "--examples は一度だけ指定できます。例は一つのファイルにまとめてください",
      ),
    );
  });

  it("accepts --examples once and other options repeated", () => {
    assert.equal(problemOf(["--examples", "a.txt"]), null);
    assert.equal(problemOf(["--llm", "api", "--llm", "claude"]), null);
  });
});

describe("optionProblem", () => {
  it("names an option it does not know, whole", () => {
    UNKNOWN_OPTIONS.forEach((option) => {
      assert.equal(firstLine(problemOf([option])), `知らないオプションです: ${option}`, option);
    });
  });

  it("asks for the value an option needs, with an example that fits it", () => {
    MISSING_VALUE.forEach(([args, start]) => {
      const message = firstLine(problemOf(args));
      assert.ok(message.startsWith(start), message);
      assert.ok(message.endsWith(`${args[0]}=値 と書きます`), message);
    });
  });

  it("names an inherited object property given a value as an unknown option", () => {
    ["--constructor=x", "--toString=x", "--__proto__=x"].forEach((args) => {
      assert.equal(
        firstLine(problemOf([args])),
        `知らないオプションです: ${args.split("=")[0]}`,
        args,
      );
    });
  });

  it("takes - alone as a value, as parseArgs does", () => {
    assert.equal(problemOf(["--lean-out", "-"]), null);
  });

  it("says when an option takes no value, by its long or short name", () => {
    assert.equal(firstLine(problemOf(["--yes=1"])), "--yes には値を付けません");
    assert.equal(firstLine(problemOf(["--help=1"])), "--help には値を付けません");
  });

  it("points to the help", () => {
    assert.match(problemOf(["--yess"]) ?? "", /tadashi-kun --help/);
  });

  it("finds a problem exactly when the strict parse refuses the line", () => {
    STRICT_PARITY_LINES.forEach((args) => {
      assert.equal(problemOf(args) === null, strictAccepts(args), args.join(" "));
    });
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

// Messages for command lines the CLI cannot run, in words a reader of the usage text knows.
const HELP_HINT = "使い方は tadashi-kun --help で見られます。";

const KNOWN_COMMANDS = ["doctor", "check", "ask", "formalize", "rewrite", "verify"];

// Node names an option with a short alias as '-h, --help'; the long name is the one to show.
const OPTION_IN_MESSAGE = /'(?:-[^-', ]+, )?(-{1,2}[^' <,]+)/;

const VALUE_EXAMPLES: Record<string, string> = {
  "--llm": "--llm api",
  "--model": "--model <モデル名>",
  "--lean": "--lean ~/.elan/bin/lean",
  "--lean-out": "--lean-out proof.lean",
};

const missingValue = (option: string): string => {
  const example = VALUE_EXAMPLES[option];
  const shown = example === undefined ? "" : `（例: ${example}）`;
  return `${option} のあとに値を書いてください${shown}。- で始まる値は ${option}=値 と書きます`;
};

// An unknown option is quoted whole ('--yes,' or '--llm api'), so it is taken up to the closing quote.
const UNKNOWN_OPTION_IN_MESSAGE = /^Unknown option '(.*)'\. /s;

const optionNamed = (message: string): string =>
  (UNKNOWN_OPTION_IN_MESSAGE.exec(message) ?? OPTION_IN_MESSAGE.exec(message))?.[1] ?? "";

const PARSE_PROBLEMS: Record<string, (option: string, message: string) => string> = {
  ERR_PARSE_ARGS_UNKNOWN_OPTION: (option) => `知らないオプションです: ${option}`,
  ERR_PARSE_ARGS_INVALID_OPTION_VALUE: (option, message) =>
    message.includes("does not take an argument")
      ? `${option} には値を付けません`
      : missingValue(option),
};

const codeOf = (error: unknown): string =>
  typeof error === "object" && error !== null && "code" in error && typeof error.code === "string"
    ? error.code
    : "";

// node:util parseArgs reports problems in English; null for anything else, which stays as it is.
export const argumentErrorMessage = (error: unknown): string | null => {
  const problem = PARSE_PROBLEMS[codeOf(error)];
  if (problem === undefined || !(error instanceof Error)) return null;
  return `${problem(optionNamed(error.message), error.message)}\n${HELP_HINT}`;
};

// What is wrong with the command and its files, or null when it can run.
export const commandLineProblem = (positionals: readonly string[]): string | null => {
  const [command, file, ...extra] = positionals;
  if (command === undefined) return null;
  if (!KNOWN_COMMANDS.includes(command)) return `知らないコマンドです: ${command}\n${HELP_HINT}`;
  if (command === "doctor") return null;
  if (file === undefined || file.trim() === "")
    return `${command} には調べる文章のファイルを一つ指定してください。\n${HELP_HINT}`;
  if (extra.length > 0)
    return `一度に調べられる文章は一つです（余分: ${extra.join(" ")}）。ファイルごとに実行してください。`;
  return null;
};

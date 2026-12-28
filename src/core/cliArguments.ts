// Messages for command lines the CLI cannot run, in words a reader of the usage text knows.
const HELP_HINT = "使い方は tadashi-kun --help で見られます。";

const KNOWN_COMMANDS = ["doctor", "check", "ask", "formalize", "rewrite", "verify"];

const VALUE_EXAMPLES: Record<string, string> = {
  "--llm": "--llm api",
  "--model": "--model <モデル名>",
  "--lean": "--lean ~/.elan/bin/lean",
  "--lean-out": "--lean-out proof.lean",
  "--readings": "--readings 3",
};

const missingValue = (option: string): string => {
  const example = VALUE_EXAMPLES[option];
  const shown = example === undefined ? "" : `（例: ${example}）`;
  return `${option} のあとに値を書いてください${shown}。- で始まる値は ${option}=値 と書きます`;
};

// The shape of node:util parseArgs tokens that this reads.
export type ArgumentToken = {
  kind: string;
  name?: string | undefined;
  rawName?: string | undefined;
  value?: string | undefined;
  inlineValue?: boolean | undefined;
};

export type OptionTypes = Record<string, { type: "string" | "boolean" }>;

// As parseArgs decides it: a value after a space that starts with - (and is not - alone) is the
// next option, not a value.
const takesNextOption = (token: ArgumentToken): boolean =>
  token.inlineValue !== true &&
  token.value !== undefined &&
  token.value.length > 1 &&
  token.value.startsWith("-");

const tokenProblem = (token: ArgumentToken, options: OptionTypes): string | null => {
  const option = token.rawName ?? "";
  const declared =
    token.name !== undefined && Object.hasOwn(options, token.name)
      ? options[token.name]
      : undefined;
  if (declared === undefined) return `知らないオプションです: ${option}`;
  if (declared.type === "boolean")
    return token.value === undefined ? null : `${option} には値を付けません`;
  return token.value === undefined || takesNextOption(token) ? missingValue(option) : null;
};

// Read from the tokens a lenient parse gives, not from parseArgs' English messages, whose wording
// is not ours to rely on.
// parseArgs keeps only the last of a repeated option; for these that would drop a check unseen.
const ONCE_ONLY: Record<string, string> = {
  examples: "--examples は一度だけ指定できます。例は一つのファイルにまとめてください",
  readings: "--readings は一度だけ指定できます。読み比べる回数を一つにしてください",
};

const repeatedProblem = (tokens: readonly ArgumentToken[]): string | null => {
  const names = tokens.filter((token) => token.kind === "option").map((token) => token.name ?? "");
  const repeated = Object.keys(ONCE_ONLY).find(
    (name) => names.filter((given) => given === name).length > 1,
  );
  return repeated === undefined ? null : (ONCE_ONLY[repeated] ?? null);
};

export const optionProblem = (
  tokens: readonly ArgumentToken[],
  options: OptionTypes,
): string | null => {
  const problems = [
    ...tokens
      .filter((token) => token.kind === "option")
      .map((token) => tokenProblem(token, options)),
    repeatedProblem(tokens),
  ].filter((problem) => problem !== null);
  return problems.length === 0 ? null : `${problems[0]}\n${HELP_HINT}`;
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

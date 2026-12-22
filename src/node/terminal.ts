import { createInterface, type Interface } from "node:readline/promises";
import { parseYesNo } from "../core/reply.js";
import { terminalText } from "../core/terminalText.js";
import type { Io } from "./pipeline.js";
import { writeOut } from "./terminalWrite.js";
import { stopRunningCommands } from "./commandRun.js";

const OTHER_OPTION = "その他（自分で書く）";

const parseChoice = (reply: string, options: string[]): number | null => {
  const index = Number.parseInt(reply.trim(), 10);
  return Number.isInteger(index) && index >= 1 && index <= options.length ? index - 1 : null;
};

type Ask = (prompt: string) => Promise<string>;

export const INPUT_ENDED =
  "入力が終わったので止めました。もう一度実行して、聞かれたことに答えてください";
const NO_OPTION_FOR_YES =
  "答えの候補がない質問があり、--yes では答えられません。--yes を外して、答えを書いてください";
const INTERRUPTED_EXIT_CODE = 130;

// readline rejects with an English "Aborted with Ctrl+D" when the terminal closes its input.
const askTerminal = async (readline: Interface, prompt: string): Promise<string> => {
  try {
    return await readline.question(terminalText(prompt));
  } catch (error) {
    throw new Error(INPUT_ENDED, { cause: error });
  }
};

// readline edits lines only when both ends are a terminal; otherwise question() can stay pending
// after Ctrl+D, so only that mode uses it. The line iterator buffers piped lines and ends on EOF.
const isInteractive = (): boolean => Boolean(process.stdin.isTTY && process.stdout.isTTY);

const createAsk = (readline: Interface): Ask => {
  if (isInteractive()) return (prompt) => askTerminal(readline, prompt);
  const lines = readline[Symbol.asyncIterator]();
  return async (prompt) => {
    writeOut(prompt);
    const next = await lines.next();
    if (next.done === true) throw new Error(INPUT_ENDED);
    return String(next.value);
  };
};

const chooseInteractively = async (ask: Ask, options: string[]): Promise<string> => {
  const all = [...options, OTHER_OPTION];
  all.forEach((option, index) => writeOut(`    ${index + 1}. ${option}\n`));
  const reply = await ask("  番号を選んでください: ");
  const choice = parseChoice(reply, all);
  if (choice === null) return chooseInteractively(ask, options);
  if (all[choice] === OTHER_OPTION) return (await ask("  答えを書いてください: ")).trim();
  return all[choice];
};

const confirmInteractively = async (ask: Ask, message: string): Promise<boolean> => {
  const answer = parseYesNo(await ask(`${message} [Y/n]: `));
  if (answer !== null) return answer;
  writeOut("  y か n で答えてください。\n");
  return confirmInteractively(ask, message);
};

// readline takes Ctrl+C as a key, so nothing stops: send it on as the terminal would have, to this
// process and the model process it started (a process group of 0 is our own), then make sure.
// What the model process started is stopped first, while it can still be found.
// On Windows the console already sends Ctrl+C to every process in it, and kill(0) would end this
// one with code 1 (which means "contradiction found"), so only POSIX passes it on.
export type InterruptSteps = {
  stopCommands: () => void;
  interruptGroup: () => void;
  exit: () => void;
};

export const interruptWith = (steps: InterruptSteps): void => {
  steps.stopCommands();
  try {
    steps.interruptGroup();
  } finally {
    steps.exit();
  }
};

export const terminalInterrupt: InterruptSteps = {
  stopCommands: stopRunningCommands,
  interruptGroup: () => {
    if (process.platform !== "win32") process.kill(0, "SIGINT");
  },
  exit: () => process.exit(INTERRUPTED_EXIT_CODE),
};

const interrupt = (): void => {
  writeOut("\n");
  interruptWith(terminalInterrupt);
};

export const createTerminalIo = (assumeYes: boolean): { io: Io; close: () => void } => {
  const readline = assumeYes
    ? null
    : createInterface({ input: process.stdin, output: process.stdout, terminal: isInteractive() });
  readline?.on("SIGINT", interrupt);
  const ask = readline === null ? null : createAsk(readline);
  const print = (line: string) => writeOut(`${line}\n`);
  const io: Io = {
    print,
    choose: async (__question, options) => {
      if (ask === null) {
        const [first] = options;
        if (first === undefined) throw new Error(NO_OPTION_FOR_YES);
        print(`    → ${first}（--yes のため最初の候補を選びました）`);
        return first;
      }
      return chooseInteractively(ask, options);
    },
    confirm: async (message) => (ask === null ? true : confirmInteractively(ask, message)),
    input: async (message) => (ask === null ? "" : (await ask(`${message} `)).trim()),
  };
  return { io, close: () => readline?.close() };
};

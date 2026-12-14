import { createInterface, type Interface } from "node:readline/promises";
import type { Io } from "./pipeline.js";

const OTHER_OPTION = "その他（自分で書く）";

const parseChoice = (reply: string, options: string[]): number | null => {
  const index = Number.parseInt(reply.trim(), 10);
  return Number.isInteger(index) && index >= 1 && index <= options.length ? index - 1 : null;
};

type Ask = (prompt: string) => Promise<string>;

// readline's question() drops lines that arrive before it is called, so piped answers are read
// from the line iterator, which buffers them in order.
const createAsk = (readline: Interface): Ask => {
  const lines = readline[Symbol.asyncIterator]();
  return async (prompt) => {
    process.stdout.write(prompt);
    const next = await lines.next();
    if (next.done === true) throw new Error("入力が終わったので止めました");
    return String(next.value);
  };
};

const chooseInteractively = async (ask: Ask, options: string[]): Promise<string> => {
  const all = [...options, OTHER_OPTION];
  all.forEach((option, index) => process.stdout.write(`    ${index + 1}. ${option}\n`));
  const reply = await ask("  番号を選んでください: ");
  const choice = parseChoice(reply, all);
  if (choice === null) return chooseInteractively(ask, options);
  if (all[choice] === OTHER_OPTION) return (await ask("  答えを書いてください: ")).trim();
  return all[choice];
};

export const createTerminalIo = (assumeYes: boolean): { io: Io; close: () => void } => {
  const readline = assumeYes
    ? null
    : createInterface({ input: process.stdin, output: process.stdout });
  const ask = readline === null ? null : createAsk(readline);
  const print = (line: string) => process.stdout.write(`${line}\n`);
  const io: Io = {
    print,
    choose: async (__question, options) => {
      if (ask === null) {
        print(`    → ${options[0]}（--yes のため最初の候補を選びました）`);
        return options[0];
      }
      return chooseInteractively(ask, options);
    },
    confirm: async (message) => {
      if (ask === null) return true;
      const reply = await ask(`${message} [Y/n]: `);
      return !/^n/i.test(reply.trim());
    },
    input: async (message) => (ask === null ? "" : (await ask(`${message} `)).trim()),
  };
  return { io, close: () => readline?.close() };
};

import { createInterface, type Interface } from "node:readline/promises";
import type { Io } from "./pipeline.js";

const OTHER_OPTION = "その他（自分で書く）";

const parseChoice = (reply: string, options: string[]): number | null => {
  const index = Number.parseInt(reply.trim(), 10);
  return Number.isInteger(index) && index >= 1 && index <= options.length ? index - 1 : null;
};

const chooseInteractively = async (readline: Interface, options: string[]): Promise<string> => {
  const all = [...options, OTHER_OPTION];
  all.forEach((option, index) => process.stdout.write(`    ${index + 1}. ${option}\n`));
  const reply = await readline.question("  番号を選んでください: ");
  const choice = parseChoice(reply, all);
  if (choice === null) return chooseInteractively(readline, options);
  if (all[choice] === OTHER_OPTION)
    return (await readline.question("  答えを書いてください: ")).trim();
  return all[choice];
};

export const createTerminalIo = (assumeYes: boolean): { io: Io; close: () => void } => {
  const readline = assumeYes
    ? null
    : createInterface({ input: process.stdin, output: process.stdout });
  const print = (line: string) => process.stdout.write(`${line}\n`);
  const io: Io = {
    print,
    choose: async (__question, options) => {
      if (readline === null) {
        print(`    → ${options[0]}（--yes のため最初の候補を選びました）`);
        return options[0];
      }
      return chooseInteractively(readline, options);
    },
    confirm: async (message) => {
      if (readline === null) return true;
      const reply = await readline.question(`${message} [Y/n]: `);
      return !/^n/i.test(reply.trim());
    },
    input: async (message) =>
      readline === null ? "" : (await readline.question(`${message} `)).trim(),
  };
  return { io, close: () => readline?.close() };
};

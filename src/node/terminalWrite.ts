import { terminalText } from "../core/terminalText.js";

export const writeOut = (text: string): void => {
  process.stdout.write(terminalText(text));
};

export const writeError = (text: string): void => {
  process.stderr.write(terminalText(text));
};

import { hideSecrets, secretsIn } from "../core/secrets.js";
import { terminalText } from "../core/terminalText.js";

export const writeOut = (text: string): void => {
  process.stdout.write(terminalText(text));
};

// Errors and SDK logs repeat what a server or a command said, which can include a key.
export const writeError = (text: string): void => {
  process.stderr.write(terminalText(hideSecrets(text, secretsIn(process.env))));
};

import { hideSecrets, secretsIn } from "../core/secrets.js";
import { terminalText } from "../core/terminalText.js";

// A model's answer, an error or an SDK log can repeat what a server or command said, key included;
// every line this CLI prints goes through here.
export const writeOut = (text: string): void => {
  process.stdout.write(terminalText(hideSecrets(text, secretsIn(process.env))));
};

export const writeError = (text: string): void => {
  process.stderr.write(terminalText(hideSecrets(text, secretsIn(process.env))));
};

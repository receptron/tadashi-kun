import { format } from "node:util";
import { writeError } from "./terminalWrite.js";

// The SDKs log to the console by default, which would pass control characters to the terminal.
const logEscaped = (message: string, ...rest: unknown[]): void => {
  writeError(`${format(message, ...rest)}\n`);
};

export const SDK_LOGGER = {
  error: logEscaped,
  warn: logEscaped,
  info: logEscaped,
  debug: logEscaped,
};

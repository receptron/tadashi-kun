import { format } from "node:util";
import { hideSecrets, secretsIn } from "../core/secrets.js";
import { writeError } from "./terminalWrite.js";

type LogLine = (message: string, ...rest: unknown[]) => void;
type SdkLogger = { error: LogLine; warn: LogLine; info: LogLine; debug: LogLine };

// The SDKs log to the console by default, which would pass control characters to the terminal.
// The credentials a client was given are hidden too, since they need not be in process.env.
export const sdkLoggerFor = (env: Record<string, string | undefined>): SdkLogger => {
  const log: LogLine = (message, ...rest) => {
    writeError(`${hideSecrets(format(message, ...rest), secretsIn(env))}\n`);
  };
  return { error: log, warn: log, info: log, debug: log };
};

export const SDK_LOGGER = sdkLoggerFor({});

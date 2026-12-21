import { secretsIn } from "../core/secrets.js";
import { sdkLogLine } from "../core/sdkLogLine.js";
import { writeError } from "./terminalWrite.js";

type LogLine = (message: string, ...details: unknown[]) => void;
type SdkLogger = { error: LogLine; warn: LogLine; info: LogLine; debug: LogLine };

// The SDKs log to the console by default, which would pass control characters to the terminal.
// The secrets are taken when the client is made, as the client keeps what it was given then;
// writeError adds those in process.env when the line is written.
export const sdkLoggerFor = (env: Record<string, string | undefined>): SdkLogger => {
  const secrets = secretsIn({ ...env });
  const log: LogLine = (message) => {
    writeError(`${sdkLogLine(String(message), secrets)}\n`);
  };
  return { error: log, warn: log, info: log, debug: log };
};

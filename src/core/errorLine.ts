import { urlsCutToOriginAndPath } from "./urlsInText.js";

// The last line a failed run prints. The message may hold a server's or a command's own words, so
// any URL in it is cut to where it points, as SDK log lines are.
export const errorLine = (error: unknown): string =>
  `エラー: ${urlsCutToOriginAndPath(error instanceof Error ? error.message : String(error))}\n`;

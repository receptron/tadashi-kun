import { hideSecrets } from "./secrets.js";

const URL_IN_TEXT = /\b[a-z][a-z0-9+.-]*:\/\/[^\s"'<>]+/gi;
const UNREADABLE_URL = "（URL）";

const originAndPath = (written: string): string => {
  if (!URL.canParse(written)) return UNREADABLE_URL;
  const url = new URL(written);
  return `${url.origin}${url.pathname}`;
};

// What an SDK log line may show, and nothing else: the message alone (the details passed beside it
// hold headers and bodies), with every URL cut to where it points. Secrets were found to leak in a
// new form each time a form was listed, so the rule names what is shown instead.
export const sdkLogLine = (message: string, secrets: string[]): string =>
  hideSecrets(message.replace(URL_IN_TEXT, originAndPath), secrets);

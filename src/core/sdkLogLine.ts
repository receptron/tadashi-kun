import { hideSecrets } from "./secrets.js";
import { urlsCutToOriginAndPath } from "./urlsInText.js";

// What an SDK log line may show, and nothing else: the message alone (the details passed beside it
// hold headers and bodies), with every URL cut to where it points. Secrets were found to leak in a
// new form each time a form was listed, so the rule names what is shown instead.
export const sdkLogLine = (message: string, secrets: string[]): string =>
  hideSecrets(urlsCutToOriginAndPath(message), secrets);

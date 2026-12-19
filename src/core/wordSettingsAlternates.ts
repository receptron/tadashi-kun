import { MARKUP_COMPATIBILITY, someElement, walkXmlTree, xmlName } from "./wordXmlTree.js";

export const SETTINGS_ALTERNATE_MESSAGE =
  "Word ファイルの書式や番号の付け方の設定の中に、互換のための指定（代替の内容や、Word だけが中まで読む囲みなど）があり、ただし君は Word と同じように読めません。Word で開いて保存し直してから使ってください";

export const COMPATIBILITY_RULE_MESSAGE =
  "Word ファイルの本文や注・コメントの中に、互換のための指定（Word だけが中まで読む囲みなど）があり、ただし君は Word と同じように読めません。Word で開いて保存し直してから使ってください";

// Word drops what mc:Ignorable names; any other rule, such as ProcessContent, unwraps content only it reads.
const carriesCompatibilityRule = (attributes: Record<string, string>): boolean =>
  Object.keys(attributes).some((key) => {
    const attribute = xmlName(key);
    return attribute.namespace === MARKUP_COMPATIBILITY && attribute.local !== "Ignorable";
  });

// Word reads a choice and mammoth a fallback, and the story checks that compare the two do not run
// on styles or numbering; Word files seen so far have no alternate content there.
export const hasSettingsAlternate = (part: unknown): boolean => {
  const found = { any: false };
  walkXmlTree(part, {
    onOpen: (name, attributes) => {
      if (name.namespace === MARKUP_COMPATIBILITY || carriesCompatibilityRule(attributes))
        found.any = true;
    },
    onClose: () => undefined,
    onText: () => undefined,
  });
  return found.any;
};

// Stories keep their alternate content, which other checks compare; only the rules are refused here.
export const hasCompatibilityRule = (part: unknown): boolean =>
  someElement(part, (_, attributes) => carriesCompatibilityRule(attributes));

import { createRequire } from "node:module";
import path from "node:path";
import kuromoji from "kuromoji";
import type { Token, Tokenize } from "../core/detect.js";
import { dictionaryMessage } from "../core/fileMessages.js";

const codeOf = (error: Error): string | null =>
  "code" in error && typeof error.code === "string" ? error.code : null;

const dictionaryPath = (): string => {
  const require = createRequire(import.meta.url);
  return path.join(path.dirname(require.resolve("kuromoji/package.json")), "dict");
};

export const createTokenizer = async (): Promise<Tokenize> => {
  const dicPath = dictionaryPath();
  const tokenizer = await new Promise<kuromoji.Tokenizer<kuromoji.IpadicFeatures>>(
    (resolve, reject) => {
      kuromoji.builder({ dicPath }).build((error, built) => {
        if (error)
          reject(
            new Error(dictionaryMessage(dicPath, error.message, codeOf(error)), { cause: error }),
          );
        else resolve(built);
      });
    },
  );
  return (text: string): Token[] =>
    tokenizer.tokenize(text).map((feature) => ({
      surface: feature.surface_form,
      pos: feature.pos,
      posDetail1: feature.pos_detail_1,
      posDetail2: feature.pos_detail_2,
      basicForm: feature.basic_form,
    }));
};

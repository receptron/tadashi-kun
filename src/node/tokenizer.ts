import { createRequire } from "node:module";
import path from "node:path";
import kuromoji from "kuromoji";
import type { Token, Tokenize } from "../core/detect.js";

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
            new Error(
              `形態素解析の辞書を読めませんでした（${dicPath}）: ${error.message}。tadashi-kun を入れ直してください`,
            ),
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

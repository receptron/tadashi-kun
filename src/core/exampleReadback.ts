import type { Translated } from "./exampleCache.js";
import type { ExampleTranslation } from "./exampleTranslation.js";
import type { ExampleSource } from "./examples.js";
import { describeLiteral } from "./explain.js";
import type { Formalization, Literal } from "./schema.js";

export const exampleText = (source: ExampleSource): string =>
  `${source.premise} → ${source.expected.join("、")}`;

const literalList = (formalization: Formalization, literals: Literal[]): string =>
  literals.map((literal) => describeLiteral(formalization, literal)).join("、");

// How an example was read, for the person to check before it is used.
export const describeReading = (
  formalization: Formalization,
  { source, formula }: Translated,
  saved: boolean,
): string[] => [
  `${source.line}行目: ${exampleText(source)}${saved ? "（保存した読み方）" : ""}`,
  `  場面: ${literalList(formalization, formula.premise)}`,
  `  結果: ${literalList(formalization, formula.expected)}`,
];

const problemLine = (translation: ExampleTranslation): string => {
  if (translation.kind === "unsupported")
    return `  ${translation.phrases.map((phrase) => `「${phrase}」`).join("・")}を今の述語で表せません。例の書き方か、条文の読み方を見直してください`;
  if (translation.kind === "invalid")
    return `  言語モデルの答えを使えません: ${translation.problem}`;
  if (translation.kind === "missing") return "  言語モデルから、この例の答えが返ってきませんでした";
  return "";
};

export const describeTranslationProblem = (
  source: ExampleSource,
  translation: ExampleTranslation,
): string[] =>
  translation.kind === "translated"
    ? []
    : [`確かめられません ${source.line}行目: ${exampleText(source)}`, problemLine(translation)];

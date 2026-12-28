import type { Carried } from "./carryOver.js";
import { comparisonsOf, quantitiesOf } from "./quantities.js";

const removedLine = (carried: Carried): string[] =>
  carried.removed.length === 0
    ? []
    : [
        `前の文章の行のうち、今の行と一つに対応づけられなかった行（消した行・書き換えた行と、同じ文が重なっていて決められない行を含みます）: ${carried.removed.join("、")}`,
      ];

export const CARRIED_COMPARISONS_SENT =
  "保存してある式に量の比較があるので、量の名前と単位、比較の量・比べ方・値と、比較を条件に持つ規則の番号・条件・結論も送ります。";

const carriesComparisons = ({ formalization }: Carried): boolean =>
  comparisonsOf(formalization).length > 0 || quantitiesOf(formalization).length > 0;

const sentLines = (carried: Carried): string[] =>
  carried.redo.length === 0
    ? ["確かめ直す行はないので、条文は言語モデルに送りません。"]
    : [
        "言語モデルに送るのは、この行と、保存してある対象・性質（述語）の名前と説明・規則と例の状況（前提）の名前と、新しく答えた内容と、文章全体についての答えです。",
        ...(carriesComparisons(carried) ? [CARRIED_COMPARISONS_SENT] : []),
      ];

// What a recheck will read again, what is gone, and what leaves the machine, shown before asking.
export const recheckLines = (carried: Carried): string[] => [
  `変わった条文だけを確かめ直せます。確かめ直すのは次の ${carried.redo.length} 行です（変わっていない条文の答え ${carried.answers.length} 件と式は使い回します）。`,
  ...carried.redo.map((article) => `  ${article.label} ${article.text}`),
  ...removedLine(carried),
  ...sentLines(carried),
];

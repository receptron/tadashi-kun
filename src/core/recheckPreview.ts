import type { Carried } from "./carryOver.js";

const removedLine = (carried: Carried): string[] =>
  carried.removed.length === 0
    ? []
    : [
        `前の文章の行のうち、今の行と一つに対応づけられなかった行（消した行・書き換えた行と、同じ文が重なっていて決められない行を含みます）: ${carried.removed.join("、")}`,
      ];

const sentLine = (carried: Carried): string =>
  carried.redo.length === 0
    ? "確かめ直す行はないので、言語モデルには何も送りません。"
    : "言語モデルに送るのは、この行と、保存してある対象・性質（述語）の名前と説明・規則と例の状況（前提）の名前と、新しく答えた内容と、文章全体についての答えです。";

// What a recheck will read again, what is gone, and what leaves the machine, shown before asking.
export const recheckLines = (carried: Carried): string[] => [
  `変わった条文だけを確かめ直せます。確かめ直すのは次の ${carried.redo.length} 行です（変わっていない条文の答え ${carried.answers.length} 件と式は使い回します）。`,
  ...carried.redo.map((article) => `  ${article.label} ${article.text}`),
  ...removedLine(carried),
  sentLine(carried),
];

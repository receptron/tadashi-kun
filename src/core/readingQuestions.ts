import { describeRule } from "./explain.js";
import type { ArticleSplit, ReadingGroup } from "./readingSplits.js";
import type { Formalization } from "./schema.js";
import type { Answer } from "./state.js";

export const UNFORMALIZED_READING = "式にしない（決まりを述べていないと読む）";

const groupText = (readings: readonly Formalization[], group: ReadingGroup): string => {
  const reading = readings[group.members[0] ?? 0];
  if (reading === undefined || group.rules.length === 0) return UNFORMALIZED_READING;
  return group.rules.map((rule) => describeRule(reading, rule)).join(" ");
};

const share = (group: ReadingGroup, total: number): string =>
  `（${total} 回のうち ${group.members.length} 回）`;

// Kept the same each time, so a later comparison of the same article replaces its earlier answer.
export const splitQuestionText = (article: string): string =>
  `${article}は、式に直すたびに読み方が分かれました。どの読み方が合っていますか？`;

export const SPLIT_REASON =
  "同じ条文から違う式ができたので、書き方が一通りに読めないおそれがあります";

export type SplitQuestion = {
  article: string;
  quoted: string | null;
  question: string;
  readings: string[];
  options: string[];
};

export const splitQuestion = (
  split: ArticleSplit,
  readings: readonly Formalization[],
): SplitQuestion => {
  const texts = split.groups.map((group) => groupText(readings, group));
  return {
    article: split.article,
    quoted: split.line?.text ?? null,
    question: splitQuestionText(split.article),
    readings: texts,
    options: texts.map((text, index) => {
      const group = split.groups[index];
      return group === undefined ? text : `${text}${share(group, readings.length)}`;
    }),
  };
};

// An option is saved as the reading alone; anything else is what the reader wrote.
export const chosenReading = (question: SplitQuestion, chosen: string): string => {
  const index = question.options.indexOf(chosen);
  return index === -1 ? chosen.trim() : (question.readings[index] ?? chosen);
};

export const choseFirst = (question: SplitQuestion, chosen: string): boolean =>
  question.options.indexOf(chosen) === 0;

export const splitAnswer = (question: SplitQuestion, reading: string): Answer => ({
  questionId: "",
  articles: [question.article],
  question: question.question,
  answer: reading,
});

const replaces = (earlier: Answer, fresh: Answer): boolean =>
  earlier.question === fresh.question &&
  earlier.articles.length === fresh.articles.length &&
  earlier.articles.every((article, index) => fresh.articles[index] === article);

// Answers from an earlier comparison of the same article go, so two readings are never both asked for.
export const withoutReplaced = (kept: readonly Answer[], fresh: readonly Answer[]): Answer[] =>
  kept.filter((earlier) => !fresh.some((answer) => replaces(earlier, answer)));

export const SPLITS_WARNING_HEADING =
  "読み方が分かれた条文があります（--yes のため、一つ目の読みを使いました。答えは保存していません）:";

export const splitWarningLines = (questions: readonly SplitQuestion[]): string[] =>
  questions.length === 0
    ? []
    : [
        "",
        SPLITS_WARNING_HEADING,
        ...questions.flatMap((question) => [
          `  ${question.article}${question.quoted === null ? "" : ` ${question.quoted}`}`,
          ...question.options.map(
            (option, index) => `    ${index === 0 ? "使った読み" : "ほかの読み"}: ${option}`,
          ),
        ]),
      ];

export const questionLines = (question: SplitQuestion): string[] => [
  "",
  `[${question.article}] ${question.question}`,
  ...(question.quoted === null ? [] : [`  条文: ${question.quoted}`]),
  `  （${SPLIT_REASON}）`,
];

export const noSplitLine = (compared: number): string =>
  `読み比べ: ${compared} 回の読みで、読み方の分かれた条文はありませんでした。`;

export const NOT_COMPARED_LINE =
  "読み比べ: 二つ目からの読みがどれも作れなかったので、比べていません（分かれなかったという意味ではありません）。";

export const droppedLine = (dropped: number, reasons: readonly string[]): string =>
  `読み比べ: ${dropped} 回の読みは作れなかったので、比べていません（${[...new Set(reasons)].join(" / ")}）。`;

export type ReadingsPlan = { count: number; sections: number; chars: number };

export const readingsConsentLines = (plan: ReadingsPlan): string[] => {
  const extra = plan.count - 1;
  return [
    "",
    `--readings ${plan.count}: 式に直すとき、区切りごとに同じ内容をあと ${extra} 回言語モデルに送って式に直させ、条文ごとに読み比べます。読み方が分かれた条文は質問にします。`,
    `増える問い合わせは ${plan.sections * extra} 回の予定です（区切り ${plan.sections} つ × ${extra} 回。形が合わないときは聞き直すことがあり、一つ目と違う読みを選んだ区切りは、もう一度式に直します）。`,
    `送る内容は、式に直すときと同じ条文と答え（と先の区切りで決めた述語、直しの指摘）で、決まった指示を除いて合計約 ${plan.chars * extra} 文字です。`,
  ];
};

export const READINGS_SEND_QUESTION =
  "読み比べのために、同じ内容を言語モデルにもう一度送りますか？";

export const READINGS_DECLINED_LINE = "読み比べはしません。ふだんどおり式に直します。";

export const READINGS_UNUSED_LINE =
  "読み比べ: 今回は式を新しく作らないので、読み比べていません（比べるには formalize に --readings を付けて実行してください）。";

export const READINGS_RECHECK_LINE =
  "読み比べ: 変わった条文だけを確かめ直すときは、読み比べていません（全部を比べるには formalize に --readings を付けて実行してください）。";

export const resumedSectionsLine = (done: number): string =>
  `読み比べ: 前回までに式に直した ${done} 区切りは、読み比べていません。`;

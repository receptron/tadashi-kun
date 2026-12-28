import { describeRule } from "./explain.js";
import type { ArticleSplit, LeftOut, ReadingGroup } from "./readingSplits.js";
import { splitQuestionText, type SplitWhere } from "./splitPlaces.js";
import type { Formalization } from "./schema.js";
import type { Answer } from "./state.js";

export const NO_RULE_READING = "この条文に対応する規則の式はありません";

const groupText = (readings: readonly Formalization[], group: ReadingGroup): string => {
  const reading = readings[group.members[0] ?? 0];
  if (reading === undefined || group.rules.length === 0) return NO_RULE_READING;
  return group.rules.map((rule) => describeRule(reading, rule)).join(" ");
};

const share = (group: ReadingGroup, total: number): string =>
  `（${total} 回のうち ${group.members.length} 回）`;

const NOWHERE: SplitWhere = { note: "", quoted: null };

export const SPLIT_REASON =
  "同じ条文から違う式ができたので、書き方が一通りに読めないおそれがあります";

export type SplitQuestion = {
  article: string;
  named: string;
  quoted: string | null;
  question: string;
  readings: string[];
  options: string[];
};

// Two groups can read alike in Japanese (all and any of one thing); each option is still its own.
const distinct = (options: readonly string[]): string[] =>
  options.map((option, index) =>
    options.indexOf(option) === index && options.lastIndexOf(option) === index
      ? option
      : `${option}［${index + 1} つ目の読み方］`,
  );

export const splitQuestion = (
  split: ArticleSplit,
  readings: readonly Formalization[],
  where: SplitWhere = NOWHERE,
): SplitQuestion => {
  const texts = split.groups.map((group) => groupText(readings, group));
  return {
    article: split.article,
    named: `${split.article}${where.note}`,
    quoted: where.quoted,
    question: splitQuestionText(split.article, where.note),
    readings: texts,
    options: distinct(
      texts.map((text, index) => {
        const group = split.groups[index];
        return group === undefined ? text : `${text}${share(group, readings.length)}`;
      }),
    ),
  };
};

// The option chosen, by its place in the list, or -1 for what the reader wrote.
export const chosenIndex = (question: SplitQuestion, chosen: string): number =>
  question.options.indexOf(chosen);

// An option is saved as the reading alone; anything else is what the reader wrote.
export const chosenReading = (question: SplitQuestion, chosen: string): string => {
  const index = chosenIndex(question, chosen);
  return index === -1 ? chosen.trim() : (question.readings[index] ?? chosen);
};

export const choseFirst = (question: SplitQuestion, chosen: string): boolean =>
  chosenIndex(question, chosen) === 0;

export const splitAnswer = (question: SplitQuestion, reading: string): Answer => ({
  questionId: "",
  articles: [question.article],
  question: question.question,
  answer: reading,
});

const sameArticles = (earlier: Answer, fresh: Answer): boolean =>
  earlier.articles.length === fresh.articles.length &&
  earlier.articles.every((article, index) => fresh.articles[index] === article);

const replaces = (earlier: Answer, fresh: Answer): boolean =>
  sameArticles(earlier, fresh) && earlier.question === fresh.question;

// Answers from an earlier comparison of the same line go, so two readings are never both asked for.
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
          `  ${question.named}${question.quoted === null ? "" : ` ${question.quoted}`}`,
          ...question.options.map(
            (option, index) => `    ${index === 0 ? "使った読み" : "ほかの読み"}: ${option}`,
          ),
        ]),
      ];

export const questionLines = (question: SplitQuestion): string[] => [
  "",
  `[${question.named}] ${question.question}`,
  ...(question.quoted === null ? [] : [`  条文: ${question.quoted}`]),
  `  （${SPLIT_REASON}）`,
];

export const noSplitLine = (compared: number): string =>
  `読み比べ: ${compared} 回の読みで、読み方の分かれた条文はありませんでした。`;

export const leftOutLine = ({ article, leftOut, compared }: LeftOut): string =>
  compared
    ? `読み比べ: ${article}は、どの行の式か決められなかった ${leftOut} 回の読みを外して比べました。`
    : `読み比べ: ${article}は、どの行の式か決められなかった読み（${leftOut} 回）があり、一つ目の読みを含めて二つ以上の読みが残らないので、比べていません。`;

export const PARTLY_COMPARED_LINE =
  "読み比べ: 比べられなかった読みがあるので、ほかに読み方の分かれた条文がないとは言えません。";

export const NOT_COMPARED_LINE =
  "読み比べ: 二つ目からの読みがどれも作れなかったので、比べていません（分かれなかったという意味ではありません）。";

export const droppedLine = (dropped: number, reasons: readonly string[]): string =>
  `読み比べ: ${dropped} 回の読みは作れなかったので、比べていません（${[...new Set(reasons)].join(" / ")}）。`;

// carriesQuantities: what is already decided has quantities or comparisons, sent with every request.
export type ReadingsPlan = {
  count: number;
  sections: number;
  chars: number;
  yes: boolean;
  carriesQuantities: boolean;
};

const EARLIER_COMPARISONS_SENT =
  "先の区切りで量を決めたときは量の名前と単位を、量の比較があれば比較の量・比べ方・値と、比較を条件に持つ規則の番号・条件・結論も送ります。";

const LATER_ESTIMATE =
  "あとの区切りの分は、今決まっている述語までで数えています（これから決まる述語と、あとで足される答えの分は入っていません）。";

const sentExtras = (plan: ReadingsPlan): string =>
  [
    plan.sections > 1 || plan.carriesQuantities ? EARLIER_COMPARISONS_SENT : "",
    plan.sections > 1 ? LATER_ESTIMATE : "",
  ].join("");

const splitOutcome = (yes: boolean): string =>
  yes
    ? "読み方が分かれた条文は、--yes のため質問にせず、一つ目の読みを使って警告として出します。"
    : "読み方が分かれた条文は質問にします。";

export const readingsConsentLines = (plan: ReadingsPlan): string[] => {
  const extra = plan.count - 1;
  return [
    "",
    `--readings ${plan.count}: 式に直すとき、区切りごとに同じ内容をあと ${extra} 回言語モデルに送って式に直させ、条文ごとに読み比べます。${splitOutcome(plan.yes)}`,
    `増える問い合わせは ${plan.sections * extra} 回の予定です（区切り ${plan.sections} つ × ${extra} 回。形が合わないときは聞き直すことがあり、一つ目と違う読みを選んだ区切りは、もう一度式に直します）。`,
    `送る内容は、式に直すときと同じ条文と答え（と先の区切りで決めた述語、直しの指摘）で、決まった指示を除いて合計約 ${plan.chars * extra} 文字です。${sentExtras(plan)}`,
  ];
};

export const outsideLine = (labels: readonly string[]): string =>
  `読み比べ: ${labels.join("・")}は、この区切りにない番号の式で読み方が分かれましたが、どの行のことか決められないので、質問にせず答えも保存していません。`;

export const READINGS_SEND_QUESTION =
  "読み比べのために、同じ内容を言語モデルにもう一度送りますか？";

export const READINGS_DECLINED_LINE = "読み比べはしません。ふだんどおり式に直します。";

export const READINGS_UNUSED_LINE =
  "読み比べ: 今回は式を新しく作らないので、読み比べていません（比べるには formalize に --readings を付けて実行してください）。";

export const READINGS_RECHECK_LINE =
  "読み比べ: 変わった条文だけを確かめ直すときは、読み比べていません（全部を比べるには formalize に --readings を付けて実行してください）。";

export const resumedSectionsLine = (done: number): string =>
  `読み比べ: 前回までに式に直した ${done} 区切りは、読み比べていません。`;

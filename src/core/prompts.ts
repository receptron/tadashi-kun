import type { Article } from "./articles.js";
import type { Candidate } from "./detect.js";
import type { Answer } from "./state.js";

export const MAX_QUESTIONS = 8;

export type Prompt = { system: string; user: string };

const REFINE_SYSTEM = [
  "あなたは日本語の社内規程を読み、論理として二通りに読める箇所を見つける校閲者です。",
  "入力は条文の一覧と、機械的に拾った「怪しい箇所」の候補です。",
  "候補のうち、読み方によって条文の論理（誰が・いつ・どの場合に・何をする／しない）が変わるものだけを、書いた人への質問にしてください。",
  "読み方が一つに決まるもの、論理に関係しない言い回しの問題は捨ててください。",
  "候補にない曖昧さでも、条文どうしの関係（ある条文が別の条文の例外か、範囲が重なっていないか）が二通りに読めるなら、質問を足してください。",
  `質問は多くても ${MAX_QUESTIONS} 個、選択肢は 2〜4 個、平易な日本語で書いてください。`,
  "id は q1, q2, ... と順に振ってください。",
].join("\n");

const FORMALIZE_SYSTEM = [
  "あなたは日本語の規程を、決まった形の論理式のデータに直す担当者です。",
  "",
  "データの意味:",
  "- entity: 条文が語っている対象（例: 出張）。対象は一種類だけです。",
  "- predicates: 対象一つについての性質。id は英字で始まる英語（例: DayTrip）、label は日本語の文（例: 日帰りである）。",
  "- rules: 条文ごとの式。「すべての対象 t について、when のリテラルを全部満たすなら、then のリテラルを all なら全部、any なら一つ以上満たす」。",
  "  when が空なら常に効きます。禁止（〜しない）は then に negated: true のリテラルを置きます。",
  "  一つの条文が二つの式になるときは rule3a, rule3b のように id を分けます。article と source には、もとの条文の番号と文章をそのまま入れます。",
  "- assumptions: 「このような対象が少なくとも一つある」という前提。条文が特別扱いしている場合（例: 日帰りの出張）と、その反対の場合（例: 泊まりの出張）について、それぞれ足してください。",
  "- limitations: 式に表せなかったこと（数や日付の比較、時間の前後、対象どうしの関係、義務と許可の区別など）。",
  "",
  "直し方の決まり:",
  "- 書いた人の答えがあれば、答えに合う読み方を必ず選びます。",
  "- 「してもよい」「しなくてよい」（許可）は条件を足さないので、式にしないで limitations に書きます。",
  "- 条文の文面にない条件を足さないでください。矛盾があっても直さず、そのまま式にしてください。矛盾を見つけるのは後の段階の仕事です。",
].join("\n");

const articleLines = (articles: Article[]): string =>
  articles.map((article) => `${article.label} ${article.text}`).join("\n");

const candidateLines = (candidates: Candidate[]): string =>
  candidates.length === 0
    ? "（候補なし）"
    : candidates
        .map(
          (candidate) =>
            `- [${candidate.articles.join("・")}] ${candidate.kind}: ${candidate.question}（${candidate.reason}）`,
        )
        .join("\n");

const answerLines = (answers: Answer[]): string =>
  answers.length === 0
    ? "（答えなし）"
    : answers
        .map((answer) => `- [${answer.articles.join("・")}] ${answer.question} → ${answer.answer}`)
        .join("\n");

export const buildRefinePrompt = (articles: Article[], candidates: Candidate[]): Prompt => ({
  system: REFINE_SYSTEM,
  user: `## 条文\n${articleLines(articles)}\n\n## 怪しい箇所の候補\n${candidateLines(candidates)}`,
});

export const buildFormalizePrompt = (
  articles: Article[],
  answers: Answer[],
  feedback: string[] = [],
): Prompt => {
  const sections = [
    `## 条文\n${articleLines(articles)}`,
    `## 書いた人の答え\n${answerLines(answers)}`,
  ];
  const correction =
    feedback.length > 0
      ? [`## 前回の式への書いた人の指摘\n${feedback.map((line) => `- ${line}`).join("\n")}`]
      : [];
  return { system: FORMALIZE_SYSTEM, user: [...sections, ...correction].join("\n\n") };
};

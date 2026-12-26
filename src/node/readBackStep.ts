import type { AgentGate } from "../core/agentGate.js";
import { visibleText } from "../core/articleList.js";
import type { Article } from "../core/articles.js";
import { readBackBatches, readBackPlan, type ReadBackItem } from "../core/readBack.js";
import {
  buildReadBackPrompt,
  readBackReplySchema,
  readBackVerdicts,
  type ReadBackVerdict,
} from "../core/readBackPrompt.js";
import { describeReadBack, READ_BACK_HEADING } from "../core/readBackReport.js";
import type { Formalization } from "../core/schema.js";
import { withSentNotice } from "./articleShow.js";
import type { GenerateJson } from "./llm.js";
import type { Io } from "./pipeline.js";

export const READ_BACK_SEND_QUESTION = "条文と式の読みを言語モデルに送って比べますか？";

export type ReadBackLlm = { generate: GenerateJson; readBackGate: AgentGate };

export type ReadBackDeps = {
  io: Io;
  offline: boolean;
  chooseLlm: () => ReadBackLlm | null;
};

const errorText = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

const skipped = (reason: string): string[] => ["", READ_BACK_HEADING, `  ${reason}`];

const NO_TEXT =
  "元の文章が読めないか、式を作ったときの文章と同じだと確かめられないため、読み戻しは比べていません。";
const OFFLINE = "--no-llm のため、読み戻しは比べていません。";
const DECLINED = "送らなかったので、読み戻しは比べていません。";
const NO_MODEL = "読み戻しを比べるには言語モデルが要ります";

const charsOf = (batches: ReadBackItem[][]): number =>
  batches.flat().reduce((sum, item) => sum + Array.from(JSON.stringify(item)).length, 0);

const consentLines = (batches: ReadBackItem[][]): string[] =>
  withSentNotice([
    "次の条文と、そこから作った式を日本語に戻した文を、対象と述語の名前・説明といっしょに言語モデルに送り、同じ意味かを比べます（答えは保存しないので、次に --read-back を付けたときも送ります）。",
    `問い合わせは ${batches.length} 回、送る文章は合計約 ${charsOf(batches)} 文字です。`,
    ...batches.flat().map((item) => `  ${item.line}`),
  ]).map(visibleText);

// Asked on its own: agreeing to send the articles to make formulas is not agreeing to this.
const consented = async (llm: ReadBackLlm, batches: ReadBackItem[][], io: Io): Promise<boolean> => {
  if (llm.readBackGate.kind === "refuse") throw new Error(llm.readBackGate.message);
  if (llm.readBackGate.kind === "notice") io.print(llm.readBackGate.line);
  consentLines(batches).forEach((line) => io.print(line));
  return io.confirm(READ_BACK_SEND_QUESTION);
};

type BatchResult = { verdicts: ReadBackVerdict[]; failure: string | null };

// One request failing leaves the others' answers standing.
const compareBatch = async (
  formalization: Formalization,
  batch: ReadBackItem[],
  generate: GenerateJson,
): Promise<BatchResult> => {
  try {
    const reply = await generate(readBackReplySchema, buildReadBackPrompt(formalization, batch));
    return { verdicts: readBackVerdicts(batch.length, reply), failure: null };
  } catch (error) {
    return {
      verdicts: batch.map((): ReadBackVerdict => ({ kind: "unchecked" })),
      failure: errorText(error),
    };
  }
};

const compareAll = async (
  formalization: Formalization,
  batches: ReadBackItem[][],
  generate: GenerateJson,
): Promise<BatchResult[]> => {
  const results: BatchResult[] = [];
  await batches.reduce(async (previous, batch) => {
    await previous;
    results.push(await compareBatch(formalization, batch, generate));
  }, Promise.resolve());
  return results;
};

const compared = async (
  formalization: Formalization,
  articles: readonly Article[],
  deps: ReadBackDeps,
): Promise<string[]> => {
  const plan = readBackPlan(formalization, articles);
  const batches = readBackBatches(plan.items);
  if (batches.length === 0)
    return describeReadBack({ items: [], verdicts: [], unmatched: plan.unmatched, failures: [] });
  const llm = deps.chooseLlm();
  if (llm === null) throw new Error(NO_MODEL);
  if (!(await consented(llm, batches, deps.io))) return skipped(DECLINED);
  const results = await compareAll(formalization, batches, llm.generate);
  return describeReadBack({
    items: batches.flat(),
    verdicts: results.flatMap((result) => result.verdicts),
    unmatched: plan.unmatched,
    failures: results.flatMap((result) => (result.failure === null ? [] : [result.failure])),
  });
};

// A warning only: whatever happens here is printed, never thrown, so the check's result and exit
// value stay as they were.
export const readBackStep = async (
  formalization: Formalization,
  articles: readonly Article[],
  deps: ReadBackDeps,
): Promise<void> => {
  const lines = await (async (): Promise<string[]> => {
    if (formalization.rules.length > 0 && articles.length === 0) return skipped(NO_TEXT);
    if (formalization.rules.length > 0 && deps.offline) return skipped(OFFLINE);
    try {
      return await compared(formalization, articles, deps);
    } catch (error) {
      return skipped(`読み戻しを確かめきれませんでした: ${visibleText(errorText(error))}`);
    }
  })();
  lines.forEach((line) => deps.io.print(line));
};

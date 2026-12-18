import type { SourceStatus } from "./sourceChange.js";
import type { State } from "./state.js";
import type { Formalization } from "./schema.js";
import { validateFormalization } from "./validate.js";

const RUN_CHECK_FIRST = "先に、同じ文章のファイルを指定して check を実行してください";

export type RewriteInput = {
  state: State;
  status: SourceStatus;
  sourceProblem: string | null;
  usesModel: boolean;
};

// A rewrite rests on the answers and conflicts of this very text, so only a finished check will do.
export const rewriteRefusal = (input: RewriteInput): string | null => {
  if (input.sourceProblem !== null) return input.sourceProblem;
  if (!input.usesModel) return "書き直し案を作るには言語モデルが要ります（--no-llm は使えません）";
  if (input.state.progress !== undefined || input.state.formalizing !== undefined)
    return `調べる途中で止まっているので、書き直し案を作れません。${RUN_CHECK_FIRST}`;
  if (input.state.formalization === null)
    return `まだ調べていないので、書き直し案を作れません。${RUN_CHECK_FIRST}`;
  if (input.status !== "unchanged")
    return `文章が、調べたときから変わっているか、変わったかどうかを確かめられません。${RUN_CHECK_FIRST}`;
  return null;
};

// The saved formula is checked before it is trusted; validateFormalization says what is wrong.
export const checkedFormalization = (state: State): Formalization | null => {
  const formalization = state.formalization;
  if (formalization === null) return null;
  return validateFormalization(formalization).length === 0 ? formalization : null;
};

export type RewriteFiles = { rewrite: string; changes: string };

const EXTENSION = /\.[^./\\]+$/;

export const rewriteFiles = (source: string): RewriteFiles => {
  const base = source.replace(EXTENSION, "");
  return { rewrite: `${base}.書き直し案.txt`, changes: `${base}.変更点.md` };
};

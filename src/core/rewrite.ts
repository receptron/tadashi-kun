import { z } from "zod";
import { splitArticles, type Article } from "./articles.js";

export const rewriteSchema = z.object({
  changes: z.array(
    z.object({
      article: z.string().describe("直す条文の、条文の一覧の行頭にある番号（一字も変えない）"),
      after: z.string().describe("直したあとの条文の文。番号は書かず、一行に収める"),
      reason: z.string().describe("何をどう直したか、なぜか（答えのどれ・矛盾のどれのためか）"),
    }),
  ),
});

export type RewriteReply = z.infer<typeof rewriteSchema>;
export type ProposedChange = RewriteReply["changes"][number];
export type Change = ProposedChange & { before: string };
export type Skipped = { article: string; why: string };
export type Rewrite = { text: string; changes: Change[]; skipped: Skipped[] };

type Line = { raw: string; article: Article | null };

// Non-empty lines line up one to one with splitArticles, in order; empty lines carry no article.
const linesOf = (text: string): Line[] => {
  const articles = splitArticles(text);
  const lines = text.split(/\r?\n/);
  const starts = lines.reduce<number[]>(
    (counts, line) => [...counts, counts[counts.length - 1] + (line.trim().length > 0 ? 1 : 0)],
    [0],
  );
  return lines.map((raw, index) => ({
    raw,
    article: raw.trim().length > 0 ? articles[starts[index]] : null,
  }));
};

const labelCounts = (lines: Line[]): Map<string, number> =>
  lines.reduce((counts, line) => {
    if (line.article === null) return counts;
    const label = line.article.label;
    return counts.set(label, (counts.get(label) ?? 0) + 1);
  }, new Map<string, number>());

const withoutLabel = (after: string, label: string): string => {
  const trimmed = after.trim();
  return trimmed.startsWith(label) ? trimmed.slice(label.length).trim() : trimmed;
};

type Judged = { change: Change } | { skipped: Skipped };

const skipReason = (change: ProposedChange, count: number, before: string): string | null => {
  if (count === 0) return "この番号の条文が見つかりません";
  if (count > 1) return "この番号の条文が二つ以上あり、どれを直すか決められません";
  if (/[\r\n]/.test(change.after)) return "直した文が一行に収まっていません";
  const after = withoutLabel(change.after, change.article);
  if (after.length === 0) return "直した文が空です";
  return after === before ? "もとの文と同じです" : null;
};

const judge = (lines: Line[], counts: Map<string, number>, change: ProposedChange): Judged => {
  const before = lines.find((line) => line.article?.label === change.article)?.article?.text ?? "";
  const why = skipReason(change, counts.get(change.article) ?? 0, before);
  if (why !== null) return { skipped: { article: change.article, why } };
  return { change: { ...change, after: withoutLabel(change.after, change.article), before } };
};

type Sorted = { accepted: Change[]; skipped: Skipped[] };

const DUPLICATE_CHANGE = "同じ条文への直しが二つあります";

const addJudged = (sorted: Sorted, judged: Judged): Sorted => {
  if ("skipped" in judged) return { ...sorted, skipped: [...sorted.skipped, judged.skipped] };
  const { article } = judged.change;
  if (sorted.accepted.some((done) => done.article === article))
    return { ...sorted, skipped: [...sorted.skipped, { article, why: DUPLICATE_CHANGE }] };
  return { ...sorted, accepted: [...sorted.accepted, judged.change] };
};

const sortChanges = (lines: Line[], proposed: ProposedChange[]): Sorted => {
  const counts = labelCounts(lines);
  return proposed
    .map((change) => judge(lines, counts, change))
    .reduce<Sorted>(addJudged, { accepted: [], skipped: [] });
};

// The number and the indent stay as written; only the text after the number is replaced.
const rewrittenLine = (line: Line, change: Change | undefined): string => {
  if (line.article === null || change === undefined) return line.raw;
  const trimmed = line.raw.trim();
  const indent = line.raw.slice(0, line.raw.indexOf(trimmed));
  const head = trimmed.slice(0, trimmed.length - line.article.text.length);
  const gap = line.article.text.length === 0 && head.length > 0 ? " " : "";
  return `${indent}${head}${gap}${change.after}`;
};

export const applyRewrite = (text: string, proposed: ProposedChange[]): Rewrite => {
  const lines = linesOf(text);
  const { accepted, skipped } = sortChanges(lines, proposed);
  const changeOf = (line: Line) =>
    accepted.find((change) => change.article === line.article?.label);
  const rewritten = lines.map((line) => rewrittenLine(line, changeOf(line))).join("\n");
  return { text: rewritten, changes: accepted, skipped };
};

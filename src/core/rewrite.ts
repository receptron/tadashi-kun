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
  const lines: Line[] = [];
  text.split(/\r?\n/).reduce((next, raw) => {
    const filled = raw.trim().length > 0;
    lines.push({ raw, article: filled ? articles[next] : null });
    return filled ? next + 1 : next;
  }, 0);
  return lines;
};

// The number as written on the line (「第 1 条」「1.」) and what follows it, kept as they were.
// An empty heading keeps the spaces after its number, as they are its gap.
const headOf = (line: Line): string => {
  if (line.article === null) return "";
  if (line.article.text.length === 0) return line.raw.trimStart();
  const trimmed = line.raw.trim();
  return trimmed.slice(0, trimmed.length - line.article.text.length);
};
const markerOf = (line: Line): string => headOf(line).trim();

const compact = (text: string): string => text.replace(/[\s\u3000]/g, "");
// Line numbers move with position, so two headings match when all but the line number agree.
const sameHeading = (a: string, b: string): boolean =>
  a.replace(/[0-9]+行目/, "") === b.replace(/[0-9]+行目/, "");

// A leading echo is this clause's own heading as the parser reads it, followed by a space or
// the end; 「第1条に定める」 has no space and stays as text. Repeated echoes are all removed.
const withoutEcho = (after: string, line: Line): string => {
  const label = line.article?.label ?? "";
  const echoes = [label, markerOf(line)].filter((echo) => echo.length > 0).map(compact);
  const strip = (text: string): string => {
    const trimmed = text.trim();
    if (echoes.includes(compact(trimmed))) return "";
    const parsed = splitArticles(trimmed)[0];
    if (parsed === undefined || !sameHeading(parsed.label, label)) return trimmed;
    if (!trimmed.endsWith(parsed.text)) return trimmed;
    const head = trimmed.slice(0, trimmed.length - parsed.text.length);
    return head.trim().length > 0 && /[\s\u3000]$/.test(head) ? strip(parsed.text) : trimmed;
  };
  return strip(after);
};

// Spaces and characters that show nothing (zero-width spaces, joiners) do not make a text.
const isBlank = (text: string): boolean =>
  text.replace(/[\s\p{Default_Ignorable_Code_Point}]/gu, "").length === 0;

// The number and its gap stay as written; a space is added where there was none.
const lineWith = (line: Line, after: string): string => {
  const trimmed = line.raw.trim();
  const indent = line.raw.slice(0, line.raw.indexOf(trimmed));
  const marker = markerOf(line);
  if (marker.length === 0) return `${indent}${after}`;
  const gap = headOf(line).slice(marker.length);
  return `${indent}${marker}${gap.length > 0 ? gap : " "}${after}`;
};

// U+2028 and U+2029 show as line breaks though splitArticles reads one line.
const LINE_BREAK = /[\r\n\u2028\u2029]/;
// Tab aside, control characters cannot be read back from a text file or hide text on screen.
const CONTROL = /[\p{Cc}\p{Bidi_Control}]/u;
const TAB_FREE = /\t/g;

const skipReason = (line: Line | undefined, count: number, proposed: string): string | null => {
  if (line === undefined || count === 0) return "この番号の条文が見つかりません";
  if (count > 1) return "この番号の条文が二つ以上あり、どれを直すか決められません";
  if (LINE_BREAK.test(proposed)) return "直した文が一行に収まっていません";
  if (CONTROL.test(proposed.replace(TAB_FREE, "")))
    return "直した文に、文字として読めない記号が入っています";
  const after = withoutEcho(proposed, line);
  if (isBlank(after)) return "直した文が空です";
  if (after === line.article?.text) return "もとの文と同じです";
  return relabels(line, after) ? "直した文では、条文の番号の読み方が変わってしまいます" : null;
};

// A new text can turn 「1.」 into 「1.3日」 or start with another number; the label must survive.
const relabels = (line: Line, after: string): boolean => {
  const label = line.article?.label ?? "";
  const reread = splitArticles(lineWith(line, after))[0];
  const lineNumbered = /^[0-9]+行目$/.test(label) || label.includes("行目）");
  return lineNumbered ? !sameHeading(reread.label, label) : reread.label !== label;
};

type Index = { byLabel: Map<string, Line>; counts: Map<string, number> };

const indexOf = (lines: Line[]): Index =>
  lines.reduce<Index>(
    (index, line) => {
      if (line.article === null) return index;
      const label = line.article.label;
      index.byLabel.set(label, line);
      index.counts.set(label, (index.counts.get(label) ?? 0) + 1);
      return index;
    },
    { byLabel: new Map(), counts: new Map() },
  );

type Sorted = { accepted: Map<string, Change>; skipped: Skipped[] };

const DUPLICATE_CHANGE = "同じ条文への直しが二つあります";
// The reader decides from the reason which rule was kept, so an edit without one is not applied.
const NO_REASON = "直した理由が書かれていません";

const addChange =
  (index: Index) =>
  (sorted: Sorted, change: ProposedChange): Sorted => {
    const line = index.byLabel.get(change.article);
    const why = sorted.accepted.has(change.article)
      ? DUPLICATE_CHANGE
      : (skipReason(line, index.counts.get(change.article) ?? 0, change.after) ??
        (isBlank(change.reason) ? NO_REASON : null));
    if (why !== null || line === undefined) {
      sorted.skipped.push({ article: change.article, why: why ?? DUPLICATE_CHANGE });
      return sorted;
    }
    const after = withoutEcho(change.after, line);
    sorted.accepted.set(change.article, { ...change, after, before: line.article?.text ?? "" });
    return sorted;
  };

export const applyRewrite = (text: string, proposed: ProposedChange[]): Rewrite => {
  const lines = linesOf(text);
  const index = indexOf(lines);
  const { accepted, skipped } = proposed.reduce(addChange(index), {
    accepted: new Map(),
    skipped: [],
  });
  const rewrittenLine = (line: Line): string => {
    const change = line.article === null ? undefined : accepted.get(line.article.label);
    return change === undefined ? line.raw : lineWith(line, change.after);
  };
  return { text: lines.map(rewrittenLine).join("\n"), changes: [...accepted.values()], skipped };
};

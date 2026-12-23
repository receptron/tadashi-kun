// A stretch of a text, from start up to (not including) end, in UTF-16 code units.
export type TextSpan = { start: number; end: number };

// Sorted, with overlapping spans joined; spans that only touch stay apart.
export const mergedSpans = (spans: readonly TextSpan[]): TextSpan[] =>
  spans
    .filter((span) => span.end > span.start)
    .sort((left, right) => left.start - right.start || left.end - right.end)
    .reduce<TextSpan[]>((merged, span) => {
      const last = merged.at(-1);
      if (last === undefined || span.start >= last.end) merged.push(span);
      else merged[merged.length - 1] = { start: last.start, end: Math.max(last.end, span.end) };
      return merged;
    }, []);

// Each span, which must be sorted and apart, replaced by mark.
export const replaceSpans = (text: string, spans: readonly TextSpan[], mark: string): string => {
  const pieces: string[] = [];
  const end = spans.reduce((from, span) => {
    pieces.push(text.slice(from, span.start), mark);
    return span.end;
  }, 0);
  pieces.push(text.slice(end));
  return pieces.join("");
};

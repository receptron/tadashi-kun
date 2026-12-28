import type { Quantity } from "./schema.js";

export type Span = { start: number; end: number };

// Every place `needle` starts in `text`, overlapping ones included.
export const occurrences = (text: string, needle: string): Span[] =>
  needle.length === 0
    ? []
    : Array.from({ length: text.length }, (_unused, start) => start)
        .filter((start) => text.startsWith(needle, start))
        .map((start) => ({ start, end: start + needle.length }));

// For each start, the furthest end of any outer span starting there or before: a span lies inside
// some outer span exactly when that reach covers its end. Built once, then each test is constant.
export const insideAnyOf = (
  outers: readonly Span[],
  textLength: number,
): ((span: Span) => boolean) => {
  const endAt = Array.from({ length: textLength + 1 }, () => -1);
  outers.forEach(({ start, end }) => {
    endAt[start] = Math.max(endAt[start] ?? -1, end);
  });
  const reach = endAt.reduce<number[]>((sofar, end) => {
    sofar.push(Math.max(sofar.at(-1) ?? -1, end));
    return sofar;
  }, []);
  return (span) => (reach[span.start] ?? -1) >= span.end;
};

type Named = Span & { id: string };

const byStartThenLongest = (one: Span, other: Span): number =>
  one.start - other.start || other.end - one.end;

// A name found only inside a longer name (交通費 in 往復交通費) names the longer quantity alone.
// One sweep in start order: a span ending no further than an earlier, longer one lies inside it.
export const quantitiesNamedIn = (label: string, quantities: readonly Quantity[]): Set<string> => {
  const found = quantities
    .flatMap(({ id, label: name }) =>
      occurrences(label, name.trim()).map((span): Named => ({ ...span, id })),
    )
    .sort(byStartThenLongest);
  const sweep = found.reduce(
    (state, named) => {
      const inside =
        named.end < state.furthest || (named.end === state.furthest && named.start > state.from);
      if (!inside) state.named.add(named.id);
      if (named.end > state.furthest)
        Object.assign(state, { furthest: named.end, from: named.start });
      return state;
    },
    { named: new Set<string>(), furthest: -1, from: -1 },
  );
  return sweep.named;
};

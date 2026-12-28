import type { Quantity } from "./schema.js";

export type Span = { start: number; end: number };

// Every place `needle` starts in `text`, overlapping ones included.
export const occurrences = (text: string, needle: string): Span[] =>
  needle.length === 0
    ? []
    : Array.from({ length: text.length }, (_unused, start) => start)
        .filter((start) => text.startsWith(needle, start))
        .map((start) => ({ start, end: start + needle.length }));

export const within = (inner: Span, outer: Span): boolean =>
  outer.start <= inner.start && inner.end <= outer.end;

type Named = Span & { id: string };

// A name found only inside a longer name (交通費 in 往復交通費) names the longer quantity alone.
export const quantitiesNamedIn = (label: string, quantities: readonly Quantity[]): Set<string> => {
  const found = quantities.flatMap(({ id, label: name }) =>
    occurrences(label, name.trim()).map((span): Named => ({ ...span, id })),
  );
  const longer = (one: Named, other: Named): boolean =>
    other.end - other.start > one.end - one.start && within(one, other);
  return new Set(
    found.filter((named) => !found.some((other) => longer(named, other))).map((named) => named.id),
  );
};

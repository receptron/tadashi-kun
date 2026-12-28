import { labelWithComparison } from "./explain.js";
import type { Formalization, Predicate } from "./schema.js";

type Described = { id: string; raw: string; sent: string };

const describedAs = (formalization: Formalization, predicate: Predicate): Described => ({
  id: predicate.id,
  raw: predicate.label.trim(),
  sent: labelWithComparison(formalization, predicate).trim(),
});

const groupedBySent = (described: readonly Described[]): Described[][] => [
  ...described
    .reduce((groups, entry) => {
      groups.set(entry.sent, [...(groups.get(entry.sent) ?? []), entry]);
      return groups;
    }, new Map<string, Described[]>())
    .values(),
];

// Pairs whose plain descriptions already agree are left to sameDescriptions, so no pair is told twice.
const pairsApart = (group: readonly Described[]): [Described, Described][] =>
  group.flatMap((first, index) =>
    group
      .slice(index + 1)
      .filter((second) => second.raw !== first.raw)
      .map((second): [Described, Described] => [first, second]),
  );

// The model tells properties apart only by the description it reads, formula included, so every
// description sent or newly declared must name one property. Some vocabularies that could never be
// confused in practice are refused too; telling them apart would take a guess at what the model reads.
export const sentDescriptionCollisions = (
  formalization: Formalization,
  declared: readonly Predicate[],
): string[] =>
  groupedBySent(
    [...formalization.predicates, ...declared].map((predicate) =>
      describedAs(formalization, predicate),
    ),
  )
    .flatMap(pairsApart)
    .map(
      ([first, second]) =>
        `述語 ${first.id} と ${second.id} は、式を添えて送る説明が同じ「${first.sent}」になります。同じ性質なら一つの名前にまとめ、違う性質なら説明を分けてください`,
    );

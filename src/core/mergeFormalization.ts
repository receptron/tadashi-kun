import type { Formalization, Predicate } from "./schema.js";
import { sameDescriptions, validateFormalization } from "./validate.js";

const samePredicate = (left: Predicate, right: Predicate): boolean =>
  left.id === right.id && left.label === right.label;

// A section may repeat a predicate it was handed, so an identical one is kept once; any other
// repeat stays in, where validateFormalization reports the name used twice.
export const mergeFormalizations = (known: Formalization, next: Formalization): Formalization => ({
  entity: known.entity,
  predicates: [
    ...known.predicates,
    ...next.predicates.filter(
      (predicate) => !known.predicates.some((k) => samePredicate(k, predicate)),
    ),
  ],
  rules: [...known.rules, ...next.rules],
  assumptions: [...known.assumptions, ...next.assumptions],
  limitations: [...known.limitations, ...next.limitations],
});

const relabeled = (known: Formalization, next: Formalization): string[] =>
  next.predicates.flatMap((predicate) => {
    const earlier = known.predicates.find(
      (k) => k.id === predicate.id && k.label !== predicate.label,
    );
    return earlier === undefined
      ? []
      : [
          `述語「${predicate.id}」は先の区切りで「${earlier.label}」としています。同じ性質なら同じ意味のまま使い、違う性質なら別の名前にしてください`,
        ];
  });

// Two names for one property get separate truth values, which hides every conflict between them.
const renamed = (known: Formalization, next: Formalization): string[] =>
  next.predicates.flatMap((predicate) => {
    const earlier = known.predicates.find(
      (k) => k.label.trim() === predicate.label.trim() && k.id !== predicate.id,
    );
    return earlier === undefined
      ? []
      : [
          `述語「${predicate.id}」（${predicate.label}）は、先の区切りの「${earlier.id}」と同じ説明です。同じ性質なら「${earlier.id}」を使い、違う性質なら説明を分けてください`,
        ];
  });

// A changed section's rules belong to its own lines; a label outside them is a misnumbering.
export const rulesOutside = (labels: readonly string[], next: Formalization): string[] =>
  next.rules
    .filter((rule) => !labels.includes(rule.article))
    .map(
      (rule) =>
        `規則「${rule.id}」の条文「${rule.article}」は、この区切りにありません。${labels.join("・")} のどれかにしてください`,
    );

const otherEntity = (known: Formalization, next: Formalization): string[] =>
  next.entity === known.entity
    ? []
    : [
        `対象は先の区切りと同じ「${known.entity}」にしてください（「${next.entity}」になっています）`,
      ];

// What a section's reading must fix before it is added to the sections read before it.
export const sectionProblems = (known: Formalization | null, next: Formalization): string[] =>
  known === null
    ? [...validateFormalization(next), ...sameDescriptions(next)]
    : [
        ...sameDescriptions(next),
        ...otherEntity(known, next),
        ...relabeled(known, next),
        ...renamed(known, next),
        ...validateFormalization(mergeFormalizations(known, next)),
      ];

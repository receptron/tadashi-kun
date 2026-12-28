import type { Comparison, Formalization, Predicate, Quantity } from "./schema.js";
import { quantitiesOf } from "./quantities.js";
import { findDuplicates, sameDescriptions, validateFormalization } from "./validate.js";

const sameComparison = (left?: Comparison, right?: Comparison): boolean =>
  left?.quantity === right?.quantity &&
  left?.operator === right?.operator &&
  left?.value === right?.value;

const samePredicate = (left: Predicate, right: Predicate): boolean =>
  left.id === right.id &&
  left.label === right.label &&
  sameComparison(left.comparison, right.comparison);

const sameQuantity = (left: Quantity, right: Quantity): boolean =>
  left.id === right.id && left.label === right.label && left.unit === right.unit;

// Absent on both sides stays absent, so a formalization without quantities is unchanged.
const mergedQuantities = (
  known: Formalization,
  next: Formalization,
): Pick<Formalization, "quantities"> => {
  if (known.quantities === undefined && next.quantities === undefined) return {};
  const earlier = known.quantities ?? [];
  const later = (next.quantities ?? []).filter(
    (quantity) => !earlier.some((k) => sameQuantity(k, quantity)),
  );
  return { quantities: [...earlier, ...later] };
};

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
  ...mergedQuantities(known, next),
  rules: [...known.rules, ...next.rules],
  assumptions: [...known.assumptions, ...next.assumptions],
  limitations: [...known.limitations, ...next.limitations],
});

// A section shown or compared on its own still needs every name the earlier sections declared;
// its rules and assumptions stay its own.
export const withKnownNames = (known: Formalization | null, next: Formalization): Formalization => {
  if (known === null) return next;
  const merged = mergeFormalizations(known, next);
  return {
    ...next,
    predicates: merged.predicates,
    ...(merged.quantities === undefined ? {} : { quantities: merged.quantities }),
  };
};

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

const recompared = (known: Formalization, next: Formalization): string[] =>
  next.predicates.flatMap((predicate) => {
    const earlier = known.predicates.find(
      (k) =>
        k.id === predicate.id &&
        k.label === predicate.label &&
        !sameComparison(k.comparison, predicate.comparison),
    );
    return earlier === undefined
      ? []
      : [
          `述語「${predicate.id}」は先の区切りと比べ方が違います。同じ性質なら同じ比べ方のまま使い、違う性質なら別の名前にしてください`,
        ];
  });

const requantified = (known: Formalization, next: Formalization): string[] =>
  (next.quantities ?? []).flatMap((quantity) => {
    const earlier = (known.quantities ?? []).find(
      (k) => k.id === quantity.id && !sameQuantity(k, quantity),
    );
    return earlier === undefined
      ? []
      : [
          `量「${quantity.id}」は先の区切りで「${earlier.label}」（単位「${earlier.unit}」）としています。同じ量なら同じ名前と単位のまま使い、違う量なら別の名前にしてください`,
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

// Checked before merging, which would keep a quantity repeated within the section only once.
const repeatedQuantities = (next: Formalization): string[] =>
  findDuplicates(quantitiesOf(next).map((quantity) => quantity.id)).map(
    (id) => `量「${id}」がこの区切りの中で二つあります。一つにしてください`,
  );

// What a section's reading must fix before it is added to the sections read before it.
export const sectionProblems = (known: Formalization | null, next: Formalization): string[] =>
  known === null
    ? [...validateFormalization(next), ...sameDescriptions(next)]
    : [
        ...sameDescriptions(next),
        ...repeatedQuantities(next),
        ...otherEntity(known, next),
        ...relabeled(known, next),
        ...recompared(known, next),
        ...requantified(known, next),
        ...renamed(known, next),
        ...validateFormalization(mergeFormalizations(known, next)),
      ];

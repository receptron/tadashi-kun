import type { PermissionReply } from "./permissionExtraction.js";
import type { Predicate, Quantity } from "./schema.js";

export type Declarations = { predicates: Predicate[]; quantities: Quantity[] };

type ReplyPredicate = PermissionReply["predicates"][number];

// The saved shape: a property that compares nothing has no comparison key, as before comparisons.
export const savedPredicate = ({ id, label, comparison }: ReplyPredicate): Predicate =>
  comparison === null
    ? { id, label }
    : {
        id,
        label,
        comparison: {
          quantity: comparison.quantity,
          operator: comparison.operator,
          value: comparison.value,
        },
      };

const predicateDisagreement = (known: Predicate, other: Predicate): string | null => {
  if (known.label !== other.label)
    return `述語 ${other.id} の説明が区切りによって違います（「${known.label}」と「${other.label}」）`;
  return JSON.stringify(known.comparison) === JSON.stringify(other.comparison)
    ? null
    : `述語 ${other.id} の比較が区切りによって違います`;
};

const quantityDisagreement = (known: Quantity, other: Quantity): string | null =>
  known.label === other.label && known.unit === other.unit
    ? null
    : `量 ${other.id} の名前か単位が区切りによって違います`;

type Once<Item> = { items: Item[]; problems: string[] };

// The same declaration may come more than once, in one section or several; only a disagreeing one
// is a problem.
const declaredOnceEach = <Item extends { id: string }>(
  declarations: readonly Item[],
  disagreement: (known: Item, other: Item) => string | null,
): Once<Item> => {
  const byId = new Map<string, Item>();
  const problems: string[] = [];
  declarations.forEach((item) => {
    const known = byId.get(item.id);
    if (known === undefined) byId.set(item.id, item);
    const told = known === undefined ? null : disagreement(known, item);
    if (told !== null) problems.push(told);
  });
  return { items: [...byId.values()], problems };
};

export type DeclaredOnce = { ok: true; declared: Declarations } | { ok: false; problems: string[] };

export const declaredOnce = (replies: readonly PermissionReply[]): DeclaredOnce => {
  const predicates = declaredOnceEach(
    replies.flatMap((reply) => reply.predicates.map(savedPredicate)),
    predicateDisagreement,
  );
  const quantities = declaredOnceEach(
    replies.flatMap((reply) => reply.quantities),
    quantityDisagreement,
  );
  const problems = [...predicates.problems, ...quantities.problems];
  return problems.length > 0
    ? { ok: false, problems }
    : { ok: true, declared: { predicates: predicates.items, quantities: quantities.items } };
};

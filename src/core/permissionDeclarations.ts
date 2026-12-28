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

type Declared<Item> = { item: Item; section: number };

// The label wording predates comparisons and is kept as it was, for one reply or several.
const predicateDisagreement = (
  known: Declared<Predicate>,
  other: Declared<Predicate>,
): string | null => {
  const { id, label, comparison } = other.item;
  if (known.item.label !== label)
    return `述語 ${id} の説明が区切りによって違います（「${known.item.label}」と「${label}」）`;
  if (JSON.stringify(known.item.comparison) === JSON.stringify(comparison)) return null;
  return known.section === other.section
    ? `述語 ${id} に、違う比較が二つあります`
    : `述語 ${id} の比較が区切りによって違います`;
};

const quantityDisagreement = (
  known: Declared<Quantity>,
  other: Declared<Quantity>,
): string | null => {
  const { id, label, unit } = other.item;
  if (known.item.label === label && known.item.unit === unit) return null;
  return known.section === other.section
    ? `量 ${id} に、違う名前か単位が二つあります`
    : `量 ${id} の名前か単位が区切りによって違います`;
};

type Once<Item> = { items: Item[]; problems: string[] };

// The same declaration may come more than once, in one section or several; only a disagreeing one
// is a problem.
const declaredOnceEach = <Item extends { id: string }>(
  declarations: readonly Declared<Item>[],
  disagreement: (known: Declared<Item>, other: Declared<Item>) => string | null,
): Once<Item> => {
  const byId = new Map<string, Declared<Item>>();
  const problems: string[] = [];
  declarations.forEach((declared) => {
    const known = byId.get(declared.item.id);
    if (known === undefined) byId.set(declared.item.id, declared);
    const told = known === undefined ? null : disagreement(known, declared);
    if (told !== null) problems.push(told);
  });
  return { items: [...byId.values()].map(({ item }) => item), problems };
};

export type DeclaredOnce = { ok: true; declared: Declarations } | { ok: false; problems: string[] };

export const declaredOnce = (replies: readonly PermissionReply[]): DeclaredOnce => {
  const predicates = declaredOnceEach(
    replies.flatMap((reply, section) =>
      reply.predicates.map((predicate) => ({ item: savedPredicate(predicate), section })),
    ),
    predicateDisagreement,
  );
  const quantities = declaredOnceEach(
    replies.flatMap((reply, section) => reply.quantities.map((item) => ({ item, section }))),
    quantityDisagreement,
  );
  const problems = [...predicates.problems, ...quantities.problems];
  return problems.length > 0
    ? { ok: false, problems }
    : { ok: true, declared: { predicates: predicates.items, quantities: quantities.items } };
};

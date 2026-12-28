import type { Formalization, FormalizationReply, Predicate } from "./schema.js";

type ReplyPredicate = FormalizationReply["predicates"][number];

const savedPredicate = ({ id, label, comparison }: ReplyPredicate): Predicate =>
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

// The saved shape leaves out what a reply must always send: no quantities, no comparison.
export const savedFromReply = (reply: FormalizationReply): Formalization => ({
  entity: reply.entity,
  predicates: reply.predicates.map(savedPredicate),
  ...(reply.quantities.length === 0
    ? {}
    : { quantities: reply.quantities.map(({ id, label, unit }) => ({ id, label, unit })) }),
  rules: reply.rules,
  assumptions: reply.assumptions,
  limitations: reply.limitations,
});

import type { Head } from "./articleHeads.js";

type Indexed = Pick<Head, "section" | "number" | "label">;
type HeadIndex = { byNumber: Map<string, number[]>; byLabel: Map<string, number[]> };

const pushTo = (groups: Map<string, number[]>, key: string, index: number): void => {
  const group = groups.get(key) ?? [];
  group.push(index);
  groups.set(key, group);
};

const numberKey = (section: number, number: number): string => `${section}:${number}`;

// Built once per list of heads: a long text asks for its heads once per line that names one.
const indexes = new WeakMap<readonly Indexed[], HeadIndex>();
const indexOf = (heads: readonly Indexed[]): HeadIndex => {
  const known = indexes.get(heads);
  if (known !== undefined) return known;
  const built: HeadIndex = { byNumber: new Map(), byLabel: new Map() };
  heads.forEach((head, index) => {
    pushTo(built.byNumber, numberKey(head.section, head.number), index);
    pushTo(built.byLabel, head.label, index);
  });
  indexes.set(heads, built);
  return built;
};

// Indexes of the heads with this section and number, in written order. NaN matches nothing.
export const headsNumbered = (
  heads: readonly Indexed[],
  section: number,
  number: number,
): readonly number[] =>
  Number.isNaN(number) ? [] : (indexOf(heads).byNumber.get(numberKey(section, number)) ?? []);

// Indexes of the heads carrying any of these labels, in written order, each once.
export const headsLabelled = (
  heads: readonly Indexed[],
  labels: readonly string[],
): readonly number[] =>
  [...new Set(labels.flatMap((label) => indexOf(heads).byLabel.get(label) ?? []))].sort(
    (a, b) => a - b,
  );

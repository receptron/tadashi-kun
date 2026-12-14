import type { LeanTheorem } from "./lean.js";

export const STANDARD_AXIOMS = new Set(["propext", "Classical.choice", "Quot.sound"]);

export type LeanRun = {
  exitCode: number | null;
  stdout: string;
  stderr: string;
  timedOut: boolean;
};

export type TheoremVerdict = { name: string; ok: boolean; reason: string };

export type LeanVerdict = { ok: boolean; theorems: TheoremVerdict[]; problems: string[] };

const AXIOM_LINE = /^'([^']+)' depends on axioms: \[([^\]]*)\]/;
const NO_AXIOM_LINE = /^'([^']+)' does not depend on any axioms/;

export const parseAxioms = (output: string): Map<string, string[]> => {
  const entries = output.split("\n").flatMap((line): [string, string[]][] => {
    const withAxioms = AXIOM_LINE.exec(line.trim());
    if (withAxioms)
      return [
        [
          withAxioms[1],
          withAxioms[2]
            .split(",")
            .map((axiom) => axiom.trim())
            .filter(Boolean),
        ],
      ];
    const without = NO_AXIOM_LINE.exec(line.trim());
    return without ? [[without[1], []]] : [];
  });
  return new Map(entries);
};

const runProblems = (run: LeanRun): string[] => {
  const output = `${run.stdout}\n${run.stderr}`;
  const errorLines = output.split("\n").filter((line) => /:\d+:\d+: error/.test(line));
  return [
    ...(run.timedOut ? ["Lean が時間内に終わりませんでした"] : []),
    ...(run.exitCode !== 0 && !run.timedOut ? [`Lean の終了値が ${run.exitCode} でした`] : []),
    ...errorLines,
    ...(/declaration uses ['`]sorry['`]/.test(output) ? ["証明に sorry が残っています"] : []),
  ];
};

const judgeTheorem = (theorem: LeanTheorem, axioms: Map<string, string[]>): TheoremVerdict => {
  const used = axioms.get(theorem.name);
  if (used === undefined)
    return { name: theorem.name, ok: false, reason: "公理の一覧が出力にありません" };
  const unexpected = used.filter((axiom) => !STANDARD_AXIOMS.has(axiom));
  return unexpected.length === 0
    ? { name: theorem.name, ok: true, reason: "検査を通りました" }
    : {
        name: theorem.name,
        ok: false,
        reason: `標準でない公理に頼っています: ${unexpected.join(", ")}`,
      };
};

export const judgeLeanRun = (run: LeanRun, theorems: LeanTheorem[]): LeanVerdict => {
  const problems = runProblems(run);
  const axioms = parseAxioms(run.stdout);
  const verdicts = theorems.map((theorem) => judgeTheorem(theorem, axioms));
  return {
    ok: problems.length === 0 && verdicts.every((verdict) => verdict.ok),
    theorems: verdicts,
    problems,
  };
};

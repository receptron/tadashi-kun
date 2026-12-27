import { visibleText } from "./articleList.js";
import type { ReadBackItem } from "./readBack.js";
import type { ReadBackVerdict } from "./readBackPrompt.js";

export const READ_BACK_HEADING =
  "式の読み戻し（--read-back。式を機械的に日本語へ戻し、条文と同じ意味かを言語モデルに比べさせた結果。警告で、結果と終了値には数えません）:";

export type ReadBackOutcome = {
  items: ReadBackItem[];
  verdicts: ReadBackVerdict[];
  unmatched: string[];
  failures: string[];
};

type Checked = { item: ReadBackItem; verdict: ReadBackVerdict };

const itemLines = ({ item, verdict }: Checked): string[] => {
  if (verdict.kind !== "different" && verdict.kind !== "uncertain") return [];
  const label = verdict.kind === "different" ? "違い" : "判断できない理由";
  return [
    `  ${visibleText(item.line)}`,
    `    ${label}: ${visibleText(verdict.note)}`,
    ...item.readings.map((reading) => `    ${reading.id}: ${visibleText(reading.text)}`),
  ];
};

const count = (checked: Checked[], kind: ReadBackVerdict["kind"]): number =>
  checked.filter(({ verdict }) => verdict.kind === kind).length;

const summary = (checked: Checked[], unmatched: string[]): string[] => {
  const different = count(checked, "different");
  const left = count(checked, "uncertain") + count(checked, "unchecked") + unmatched.length;
  if (different === 0 && left === 0)
    return ["  式にした条文について、意味の違いは見つかりませんでした。"];
  return [
    `  比べた条文 ${checked.length} 件のうち、意味の違いが疑われるもの ${different} 件、判断できなかったもの ${count(checked, "uncertain")} 件、答えが得られなかったもの ${count(checked, "unchecked")} 件。`,
    ...(different === 0
      ? ["  確かめきれなかった条文があるため、全体については判断できません。"]
      : []),
  ];
};

const unmatchedLines = (unmatched: string[]): string[] =>
  unmatched.length === 0
    ? []
    : [
        `  どの行から作ったか一つに決められない式 ${unmatched.length} 個（${unmatched.map(visibleText).join("・")}）は比べていません。`,
      ];

export const describeReadBack = (outcome: ReadBackOutcome): string[] => {
  const checked = outcome.items.map((item, index) => ({
    item,
    verdict: outcome.verdicts[index] ?? { kind: "unchecked" as const },
  }));
  return [
    "",
    READ_BACK_HEADING,
    ...(checked.length === 0
      ? ["  読み戻しを確かめられる条文がありませんでした。"]
      : [...checked.flatMap(itemLines), ...summary(checked, outcome.unmatched)]),
    ...unmatchedLines(outcome.unmatched),
    ...outcome.failures.map(
      (failure) => `  読み戻しを確かめきれませんでした: ${visibleText(failure)}`,
    ),
  ];
};

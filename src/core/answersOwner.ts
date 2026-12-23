import type { SourceStatus } from "./sourceChange.js";

// The answers file is named after the document without its last extension, so 規程.md and
// 規程.txt share one; the name recorded inside says which of them it was made for.
const LAST_EXTENSION = /\.[^./\\]+$/;

export const withoutLastExtension = (file: string): string => file.replace(LAST_EXTENSION, "");

export type AnswersOwner = {
  stateName: string;
  savedFor: string;
  current: string;
  savedForExists: boolean;
  status: SourceStatus;
};

// macOS hands out decomposed kana and ignores case, so those differences name the same file.
const sameName = (left: string, right: string): boolean =>
  left.normalize("NFC").toLowerCase() === right.normalize("NFC").toLowerCase();

// The same text saved under another extension shares the answers safely, and a document that is
// gone was renamed or replaced; only two different texts side by side would take each other's.
export const otherDocumentsAnswers = (owner: AnswersOwner): string | null => {
  if (owner.savedFor === "" || sameName(owner.savedFor, owner.current)) return null;
  if (!owner.savedForExists || owner.status !== "changed") return null;
  return [
    `${owner.stateName} は ${owner.savedFor} の答えのファイルで、${owner.current} とは文章が違います。`,
    "取り違えないように止めました。",
    `${owner.current} を調べるには、名前を ${renamedExample(owner.current)} などに変えて、もう一度実行してください。`,
  ].join("");
};

const RENAME_MARK = "-2";
const PLACEHOLDER_STEM = "文書";

// A name that is all extension (.規程) keeps an empty stem whatever is appended, so one is given.
export const renamedExample = (file: string): string => {
  const stem = withoutLastExtension(file);
  const extension = file.slice(stem.length);
  return stem === ""
    ? `${PLACEHOLDER_STEM}${RENAME_MARK}${file}`
    : `${stem}${RENAME_MARK}${extension}`;
};

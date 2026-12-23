import type { SourceStatus } from "./sourceChange.js";

// The answers file is named after the document without its last extension, so 規程.md and
// 規程.txt share one; the name recorded inside says which of them it was made for.
const LAST_EXTENSION = /\.[^./\\]+$/;

export const withoutLastExtension = (file: string): string => file.replace(LAST_EXTENSION, "");

export type AnswersOwner = {
  stateName: string;
  savedFor: string;
  current: string;
  savedForExists: () => boolean;
  status: SourceStatus;
};

// macOS hands out decomposed kana and ignores case, so those differences name the same file.
const sameName = (left: string, right: string): boolean =>
  left.normalize("NFC").toLowerCase() === right.normalize("NFC").toLowerCase();

// The saved reading may be shared by the same text under another extension, and a document that
// is gone was renamed or replaced; the old name is looked up only when neither already decides.
export const otherDocumentsAnswers = (owner: AnswersOwner): string | null => {
  if (owner.savedFor === "" || sameName(owner.savedFor, owner.current)) return null;
  if (owner.status !== "changed" || !owner.savedForExists()) return null;
  return [
    `${owner.stateName} は ${owner.savedFor} の答えのファイルです。`,
    `${owner.current} は、答えを保存したときと文章か並び方が違います。`,
    "取り違えないように止めました。",
    `${owner.current} を調べるには、名前を ${renamedExample(owner.current)} などに変えてから、check を実行してください。`,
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

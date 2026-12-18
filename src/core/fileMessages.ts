import { sentences } from "./sentences.js";
// What to do when a file cannot be read depends on why; a code not listed here gets a plain retry.
const ACCESS_CODES = new Set(["EACCES", "EPERM"]);
const PATH_CODES = new Set(["ENOENT", "ENOTDIR", "EISDIR", "ELOOP", "ENAMETOOLONG"]);

const PERMISSION_ADVICE = "ファイルの読み取りの許可を確かめてください";
const PATH_ADVICE = "ファイルの名前と場所を確かめてください";
const RETRY_ADVICE = "もう一度実行してください";

// A converter's own message already says how to fix the document, so nothing is added to it.
export const fileErrorAdvice = (code: string | null): string => {
  if (code === null) return "";
  if (ACCESS_CODES.has(code)) return PERMISSION_ADVICE;
  return PATH_CODES.has(code) ? PATH_ADVICE : RETRY_ADVICE;
};

const START_FRESH =
  "新しく始めるときは文章のファイルを指定し、質問だけなら ask、検査までなら check を実行してください";

export const unreadableStateMessage = (file: string, reason: string, code: string | null) =>
  sentences(`保存ファイルを読み込めません: ${file}（${reason}）`, fileErrorAdvice(code));

export const missingStateMessage = (file: string): string =>
  sentences(
    `保存ファイルが見つかりません: ${file}`,
    "保存ファイルの名前と場所を確かめてください",
    START_FRESH,
  );

// A same-named save remembers the old text, so a re-saved document needs a name of its own.
export const RESAVE_NOTE =
  "保存し直した文章を調べるときは、.txt などの前の部分も新しい名前にして、そのファイルを指定してください（質問だけなら ask、検査までなら check を実行します）";

export const unreadableDocumentMessage = (problem: string): string =>
  sentences(problem, RESAVE_NOTE);

export const notAFileMessage = (file: string): string =>
  sentences(
    `文章のファイルではありません: ${file}`,
    "文章を保存したファイル（.txt・.docx・.pdf など）を指定してください",
  );

export const missingSourceMessage = (file: string): string =>
  sentences(`文章のファイルが見つかりません: ${file}`, PATH_ADVICE);

export const unreadableSourceMessage = (file: string, reason: string, code: string | null) =>
  sentences(`文章のファイルを読み込めません: ${file}（${reason}）`, fileErrorAdvice(code));

const REINSTALL_ADVICE = "tadashi-kun を入れ直してください";

// A missing file, or one that does not decompress, means the installed dictionary is incomplete.
const DAMAGED_DICTIONARY_CODES = new Set(["ENOENT", "Z_DATA_ERROR", "Z_BUF_ERROR"]);

export const dictionaryMessage = (place: string, reason: string, code: string | null): string => {
  const damaged = code === null || DAMAGED_DICTIONARY_CODES.has(code);
  const advice = damaged ? REINSTALL_ADVICE : fileErrorAdvice(code);
  return sentences(`形態素解析の辞書を読めませんでした（${place}）: ${reason}`, advice);
};

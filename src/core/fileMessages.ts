// What to do when a file cannot be read depends on why: only an access error is about permissions.
const ACCESS_CODES = new Set(["EACCES", "EPERM"]);

const PERMISSION_ADVICE = "ファイルの読み取りの許可を確かめてください";
const PATH_ADVICE = "ファイルの名前と場所を確かめてください";

// A converter's own message already says how to fix the document, so nothing is added to it.
const adviceFor = (code: string | null): string => {
  if (code === null) return "";
  return `。${ACCESS_CODES.has(code) ? PERMISSION_ADVICE : PATH_ADVICE}`;
};

export const unreadableStateMessage = (file: string, reason: string, code: string | null) =>
  `保存ファイルを読み込めません: ${file}（${reason}）${adviceFor(code)}`;

export const missingStateMessage = (file: string): string =>
  `保存ファイルが見つかりません: ${file}。先に、文章のファイルを指定して check を実行してください`;

export const notAFileMessage = (file: string): string =>
  `文章のファイルではありません: ${file}。文章を保存したファイル（.txt・.docx・.pdf など）を指定してください`;

export const missingSourceMessage = (file: string): string =>
  `文章のファイルが見つかりません: ${file}。${PATH_ADVICE}`;

export const unreadableSourceMessage = (file: string, reason: string, code: string | null) =>
  `文章のファイルを読み込めません: ${file}（${reason}）${adviceFor(code)}`;

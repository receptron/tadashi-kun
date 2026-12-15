export type DocumentFormat = "text" | "markdown" | "html" | "docx" | "pdf";

const FORMATS: Record<string, DocumentFormat> = {
  ".md": "markdown",
  ".markdown": "markdown",
  ".html": "html",
  ".htm": "html",
  ".docx": "docx",
  ".pdf": "pdf",
};

const UNSUPPORTED: Record<string, string> = {
  ".doc": "古い形式の Word のファイル",
  ".docm": "マクロ付きの Word のファイル",
  ".rtf": "リッチテキストのファイル",
  ".pages": "Pages のファイル",
  ".odt": "OpenDocument のファイル",
  ".xls": "Excel のファイル",
  ".xlsx": "Excel のファイル",
  ".xlsm": "Excel のファイル",
  ".ppt": "PowerPoint のファイル",
  ".pptx": "PowerPoint のファイル",
  ".pptm": "PowerPoint のファイル",
};

const extensionOf = (fileName: string): string => {
  const match = /\.[^./\\]+$/.exec(fileName);
  return match === null ? "" : match[0].toLowerCase();
};

export type FormatChoice = { ok: true; format: DocumentFormat } | { ok: false; message: string };

// Anything not listed is read as text, which is what the tool always did.
export const chooseFormat = (fileName: string): FormatChoice => {
  const extension = extensionOf(fileName);
  const unsupported = UNSUPPORTED[extension];
  if (unsupported !== undefined)
    return {
      ok: false,
      message: `${unsupported}（${extension}）は読めません。Word なら .docx、または .pdf か .txt で保存し直してから使ってください`,
    };
  return { ok: true, format: FORMATS[extension] ?? "text" };
};

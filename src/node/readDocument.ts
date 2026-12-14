import { readFile } from "node:fs/promises";
import mammoth from "mammoth";
import { extractText, getDocumentProxy } from "unpdf";
import { decodeText } from "../core/decodeText.js";
import { chooseFormat, type DocumentFormat } from "../core/documentFormat.js";
import { htmlToText } from "../core/htmlText.js";
import { markdownToText } from "../core/markdownText.js";
import { joinWrappedLines } from "../core/pdfText.js";

// A document the tool understands the format of but cannot use; the message is for the reader.
export class UnreadableDocument extends Error {}

const textOf = (bytes: Uint8Array, file: string): string => {
  const text = decodeText(bytes);
  if (text === null)
    throw new UnreadableDocument(
      `文字のファイルとして読めません: ${file}（UTF-8 でも Shift_JIS でもありません）`,
    );
  return text;
};

const pdfText = async (bytes: Uint8Array): Promise<string> => {
  const pdf = await getDocumentProxy(bytes);
  const { text } = await extractText(pdf, { mergePages: true });
  return joinWrappedLines(text);
};

const docxText = async (bytes: Uint8Array): Promise<string> => {
  const { value } = await mammoth.convertToHtml({ buffer: Buffer.from(bytes) });
  return htmlToText(value);
};

const convert = async (
  format: DocumentFormat,
  bytes: Uint8Array,
  file: string,
): Promise<string> => {
  if (format === "pdf") return pdfText(bytes);
  if (format === "docx") return docxText(bytes);
  const text = textOf(bytes, file);
  if (format === "markdown") return markdownToText(text);
  return format === "html" ? htmlToText(text) : text;
};

const requireWords = (text: string, format: DocumentFormat, file: string): string => {
  if (format === "text" || text.trim().length > 0) return text;
  const hint = format === "pdf" ? "（画像だけの PDF かもしれません）" : "";
  throw new UnreadableDocument(`文章から文字を取り出せませんでした: ${file}${hint}`);
};

export const readDocumentText = async (file: string): Promise<string> => {
  const choice = chooseFormat(file);
  if (!choice.ok) throw new UnreadableDocument(choice.message);
  const bytes = new Uint8Array(await readFile(file));
  return requireWords(await convert(choice.format, bytes, file), choice.format, file);
};

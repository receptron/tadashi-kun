import { DocumentProblem } from "./documentProblem.js";
import MarkdownItParser, { type MarkdownIt, type StateBlock, type Token } from "markdown-it";
import { htmlToReading, type HtmlReading } from "./htmlText.js";
import { cellsInTableRow } from "./markdownTableRow.js";

export const EXTRA_CELLS_MESSAGE =
  "Markdown の表に、見出しの行よりマスの多い行があります。多い分のマスは読めないので、見出しの行と、その下の区切りの行（---）の両方にマスを足してから使ってください。マスの中の文字として縦棒（|）を書くときは、前に逆斜線を付けて \\| と書いてください";

type BlockRule = (
  state: StateBlock,
  startLine: number,
  endLine: number,
  silent: boolean,
) => boolean;

const lineOf = (state: StateBlock, line: number): string =>
  state.src.slice(state.bMarks[line] + state.tShift[line], state.eMarks[line]);

const bodyRowLines = (tokens: Token[]): number[] =>
  tokens.flatMap((token) => (token.type === "tr_open" && token.map !== null ? [token.map[0]] : []));

// markdown-it pads a short row but drops the cells of a long one, so a mark there would vanish.
const checkTableWidth = (state: StateBlock, tokens: Token[]): void => {
  const columns = tokens.filter((token) => token.type === "th_open").length;
  const rows = bodyRowLines(tokens).slice(1);
  if (rows.some((line) => cellsInTableRow(lineOf(state, line)) > columns)) {
    throw new DocumentProblem(EXTRA_CELLS_MESSAGE);
  }
};

const refusingExtraCells =
  (table: BlockRule): BlockRule =>
  (state, startLine, endLine, silent) => {
    const start = state.tokens.length;
    const matched = table(state, startLine, endLine, silent);
    if (matched && !silent) checkTableWidth(state, state.tokens.slice(start));
    return matched;
  };

const withTableWidthCheck = (markdown: MarkdownIt): MarkdownIt => {
  const table = markdown.block.ruler.__rules__.find((rule) => rule.name === "table");
  if (table === undefined) throw new Error("markdown-it has no table rule to check");
  markdown.block.ruler.at("table", refusingExtraCells(table.fn), { alt: table.alt });
  return markdown;
};

// `breaks` keeps each source line a line of its own, as the tool's text input expects;
// raw HTML stays literal text so a tag in a rule is read as written.
const markdown = withTableWidthCheck(
  new MarkdownItParser({ html: false, breaks: true, linkify: false }),
);

export const markdownToReading = (source: string): HtmlReading =>
  htmlToReading(markdown.render(source));

export const markdownToText = (source: string): string => markdownToReading(source).text;

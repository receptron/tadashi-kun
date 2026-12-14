import MarkdownIt from "markdown-it";
import { htmlToText } from "./htmlText.js";

// `breaks` keeps each source line a line of its own, as the tool's text input expects;
// raw HTML stays literal text so a tag in a rule is read as written.
const markdown = new MarkdownIt({ html: false, breaks: true, linkify: false });

export const markdownToText = (source: string): string => htmlToText(markdown.render(source));

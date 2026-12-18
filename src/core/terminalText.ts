import { visibleText } from "./articleList.js";

// A line break ends a line on every terminal, so it stays; any other control is shown as its code.
export const terminalText = (text: string): string => text.split("\n").map(visibleText).join("\n");

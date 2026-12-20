// Lean ends a line comment at a line break, so prose put in one must stay on a single line.
const LINE_BREAKS = /[\r\n\v\f\u0085\u2028\u2029]+/g;

export const commentText = (text: string): string => text.replace(LINE_BREAKS, " ");

export const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const INTEGER_SOURCE = /^-?(0|[1-9][0-9]*)$/;

const sourceOf = (context: unknown): string | null =>
  isRecord(context) && typeof context.source === "string" ? context.source : null;

const isComparison = (holder: unknown): boolean =>
  isRecord(holder) && "quantity" in holder && "operator" in holder;

// JSON.parse rounds 5.9999999999999999 to 6 before any schema sees it, so a compared value is
// judged by the text written in the file. Without the source (an older engine) it is not checked.
export const parseSavedJson = (text: string): unknown =>
  JSON.parse(
    text,
    function exactComparisonValue(
      this: unknown,
      key: string,
      value: unknown,
      context?: unknown,
    ): unknown {
      const source = sourceOf(context);
      if (
        key === "value" &&
        typeof value === "number" &&
        source !== null &&
        !INTEGER_SOURCE.test(source) &&
        isComparison(this)
      )
        throw new Error(`保存した比較の値「${source}」は整数ではありません`);
      return value;
    },
  );

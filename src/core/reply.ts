const YES = new Set(["", "y", "yes", "はい"]);
const NO = new Set(["n", "no", "いいえ"]);

// Only an explicit answer counts, so a piped choice number can never approve discarding work.
export const parseYesNo = (reply: string): boolean | null => {
  const normalized = reply.trim().toLowerCase();
  if (YES.has(normalized)) return true;
  if (NO.has(normalized)) return false;
  return null;
};

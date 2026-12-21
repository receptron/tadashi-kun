export type CommandFailure =
  | { kind: "not-started"; detail: string }
  | { kind: "timed-out"; timeout_ms: number }
  | { kind: "exit"; code: number | null; stderr: string };

const MS_PER_MINUTE = 60 * 1000;

const detailOf = (stderr: string): string => {
  const text = stderr.trim();
  return text.length > 0 ? `: ${text}` : "";
};

// Follows the command name: "claude コマンド" + this.
export const commandFailureText = (failure: CommandFailure): string => {
  if (failure.kind === "not-started") return `を実行できませんでした: ${failure.detail}`;
  if (failure.kind === "timed-out")
    return `が ${Math.round(failure.timeout_ms / MS_PER_MINUTE)} 分たっても終わらなかったので止めました`;
  return `が終了値 ${failure.code} で終わりました${detailOf(failure.stderr)}`;
};

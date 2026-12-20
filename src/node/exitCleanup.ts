import { rmSync } from "node:fs";

const INTERRUPTED_EXIT_CODE = 130;
const TERMINATED_EXIT_CODE = 143;
const STOP_SIGNALS: [NodeJS.Signals, number][] = [
  ["SIGINT", INTERRUPTED_EXIT_CODE],
  ["SIGTERM", TERMINATED_EXIT_CODE],
];

// A finally never runs when the CLI ends through process.exit or a signal, so the folder is also
// removed, synchronously, as the process exits. Catching the signals turns their default "end at
// once" into an exit that runs this, with the code the signal would have meant.
export const removeOnExit = (folder: string): (() => void) => {
  const remove = (): void => {
    try {
      rmSync(folder, { recursive: true, force: true });
    } catch {
      // Nothing more can be done while exiting.
    }
  };
  const exits = STOP_SIGNALS.map(([signal, code]): [NodeJS.Signals, () => void] => [
    signal,
    () => process.exit(code),
  ]);
  process.on("exit", remove);
  exits.forEach(([signal, exit]) => process.on(signal, exit));
  return () => {
    process.off("exit", remove);
    exits.forEach(([signal, exit]) => process.off(signal, exit));
  };
};

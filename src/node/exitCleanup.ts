import { rmSync } from "node:fs";

const STOP_SIGNALS: [NodeJS.Signals, number][] = [
  ["SIGINT", 130],
  ["SIGTERM", 143],
  ["SIGHUP", 129],
];

// A finally never runs when the process ends through process.exit, so the folder is also removed,
// synchronously, as the process exits.
export const removeOnExit = (folder: string): (() => void) => {
  const remove = (): void => {
    try {
      rmSync(folder, { recursive: true, force: true });
    } catch {
      // Nothing more can be done while exiting.
    }
  };
  process.on("exit", remove);
  return () => {
    process.off("exit", remove);
  };
};

// For the CLI only: a signal's default action ends the process without running exit handlers, so
// it is turned into an exit with the code the signal stands for. A program using the library keeps
// its own handling of these signals.
export const exitOnStopSignals = (): void => {
  STOP_SIGNALS.forEach(([signal, code]) => process.on(signal, () => process.exit(code)));
};

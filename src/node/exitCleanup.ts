import { rmSync } from "node:fs";

// The async cleanup in a finally never runs when the CLI ends through process.exit (Ctrl+C at a
// question exits 130), so the folder is also removed, synchronously, as the process exits.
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

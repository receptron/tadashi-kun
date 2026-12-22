export type StopSignal = "SIGTERM" | "SIGKILL";

export type StopperDeps = {
  // The processes below the root now, read before anything is stopped.
  listBelow: (root: number) => number[];
  signal: (pid: number, signal: StopSignal) => void;
  // Where a whole tree can be stopped in one step (Windows), and so nothing is listed.
  killTree: ((root: number) => void) | null;
};

export type TreeStopper = {
  // The command itself has ended: its number may now belong to someone else, and what it started
  // has moved to another parent, so from here on only the processes already found are stopped.
  rootExited: () => void;
  askToStop: () => void;
  kill: () => void;
};

// Stops a command with what it started. A process found once is signalled at most once more, by
// the kill: a number may be reused after its process is gone.
export const treeStopper = (root: number, deps: StopperDeps): TreeStopper => {
  const state = { rootGone: false };
  const found = new Set<number>();
  const killTree = (): boolean => {
    if (deps.killTree === null) return false;
    if (!state.rootGone) deps.killTree(root);
    return true;
  };
  const askToStop = (): void => {
    if (killTree()) return;
    const below = state.rootGone ? [...found] : deps.listBelow(root);
    below.forEach((pid) => found.add(pid));
    if (!state.rootGone) deps.signal(root, "SIGTERM");
    below.forEach((pid) => deps.signal(pid, "SIGTERM"));
  };
  // Those found earlier are kept: one whose parent has since gone no longer shows below the root.
  const kill = (): void => {
    if (killTree()) return;
    const targets = state.rootGone ? [...found] : [root, ...found, ...deps.listBelow(root)];
    found.clear();
    new Set(targets).forEach((pid) => deps.signal(pid, "SIGKILL"));
  };
  return {
    rootExited: () => {
      state.rootGone = true;
    },
    askToStop,
    kill,
  };
};

// The files a search by name tries, in order, written as the search writes them: relative entries
// stay relative to the folder it starts in, and an empty entry is that folder.
export const programCandidates = (command: string, pathValue: string): string[] =>
  pathValue
    .split(":")
    .map((entry) => (entry.length === 0 ? `./${command}` : `${entry}/${command}`));

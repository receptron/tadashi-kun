export type DeclineFiles = {
  before: string | null;
  lastWritten: string | null;
  current: string | null;
  choicesMade: number;
};

// Put back only what this run wrote, and only if nobody has changed the file since.
export const textToRestore = ({
  before,
  lastWritten,
  current,
  choicesMade,
}: DeclineFiles): string | null =>
  before !== null && lastWritten !== null && current === lastWritten && choicesMade === 0
    ? before
    : null;

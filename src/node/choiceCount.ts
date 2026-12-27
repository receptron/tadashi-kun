import type { Io } from "./pipeline.js";

export const countingChoices = (io: Io): { io: Io; choicesMade: () => number } => {
  const counter = { made: 0 };
  const choose: Io["choose"] = async (question, options) => {
    const choice = await io.choose(question, options);
    counter.made += 1;
    return choice;
  };
  return { io: { ...io, choose }, choicesMade: () => counter.made };
};

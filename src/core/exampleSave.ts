import { rememberTranslations, type Translated } from "./exampleCache.js";
import type { State } from "./state.js";

// Readings are kept only from a check that finished (exit 0, 1 or 3): a failed example is the one
// most worth reproducing offline, and a check that could not finish keeps nothing new.
export const stateWithReadings = (
  state: State,
  fresh: readonly Translated[],
  finished: boolean,
): State | null => {
  if (!finished || fresh.length === 0 || state.formalization === null) return null;
  return {
    ...state,
    exampleCache: rememberTranslations(state.exampleCache, state.formalization, [...fresh]),
  };
};

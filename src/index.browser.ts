// Takes plain JSON-representable data only: a getter or any value that changes between reads is not supported.
export { splitArticles, splitSentences, type Article } from "./core/articles.js";
export {
  chooseBackend,
  extractJsonText,
  type BackendName,
  type BackendRequest,
} from "./core/backend.js";
export { parseClaudeOutput } from "./core/claudeOutput.js";
export { detectCandidates, type Candidate, type Token, type Tokenize } from "./core/detect.js";
export { describeAnalysis, describeFormalization, describeRule } from "./core/explain.js";
export { generateLean, type LeanDocument } from "./core/lean.js";
export { judgeLeanRun, type LeanRun, type LeanVerdict } from "./core/leanOutput.js";
export { buildFormalizePrompt, buildRefinePrompt } from "./core/prompts.js";
export { candidatesToQuestions } from "./core/questions.js";
export * from "./core/schema.js";
export {
  analyze,
  findWitness,
  minimizeConflict,
  type Analysis,
  type Conflict,
} from "./core/solve.js";
export { type Assignment } from "./core/search.js";
export * from "./core/state.js";
export { validateFormalization } from "./core/validate.js";

#!/usr/bin/env node
import { exitOnStopSignals } from "./exitCleanup.js";
import { sentences } from "../core/sentences.js";
import { statSync } from "node:fs";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { parseArgs, type ParseArgsOptionsConfig } from "node:util";
import { isBackendRequest } from "../core/backend.js";
import {
  isCommand,
  isUnfinished,
  planSteps,
  UNFINISHED_MESSAGE,
  type Command,
  type StepPlan,
} from "../core/plan.js";
import {
  articlesReadFrom,
  compareSource,
  hasStaleAnswers,
  STALE_ANSWERS_MESSAGE,
  type SourceStatus,
} from "../core/sourceChange.js";
import { emptyState, stateSchema, type State } from "../core/state.js";
import { otherDocumentsAnswers, withoutLastExtension } from "../core/answersOwner.js";
import {
  missingSourceMessage,
  missingStateMessage,
  notAFileMessage,
  unreadableSourceMessage,
  unreadableDocumentMessage,
  unreadableStateMessage,
} from "../core/fileMessages.js";
import { doctorReport, type LeanFound } from "../core/doctor.js";
import { splitArticles } from "../core/articles.js";
import { NOTHING_SENT_MESSAGE, visibleText } from "../core/articleList.js";
import { locateLean } from "./lean.js";
import { shownArticleLines, withSentNotice } from "./articleShow.js";
import { createLeanRunner, refuseLeanOutClash } from "./leanRunner.js";
import { readDocument, UnreadableDocument } from "./readDocument.js";
import { siblingSourcePath } from "./sourcePath.js";
import { replaceFile } from "./stateFile.js";
import { isCommandAvailable } from "./llm.js";
import { isSendDeclined } from "./sendGate.js";
import { textToRestore } from "../core/declineRestore.js";
import {
  askStep,
  exitCodeFor,
  formalizeStep,
  NEEDS_MODEL_FOR_CHANGE,
  recheckStep,
  verifyStep,
  type Deps,
  type Io,
} from "./pipeline.js";
import { carryOver, type Carried } from "../core/carryOver.js";
import { recheckLines } from "../core/recheckPreview.js";
import { createTerminalIo } from "./terminal.js";
import { writeError, writeOut } from "./terminalWrite.js";
import { CANCELLED_REWRITE_EXIT_CODE, rewriteStep, type RewriteDeps } from "./rewrite.js";
import { countsAfter, existingOutputs, unreadableDraft, writeNewFile } from "./rewriteOutputs.js";
import { rewriteRefusal } from "../core/rewritePlan.js";
import { commandLineProblem, optionProblem } from "../core/cliArguments.js";
import { createTokenizer } from "./tokenizer.js";
import type { ExampleSource } from "../core/examples.js";
import type { ExampleRequest } from "./exampleCheck.js";
import { exampleRequest, examplesToCheck, withReadings } from "./exampleWiring.js";
import { createLlm, gatedLlm, type Llm } from "./llmChoice.js";

const STATE_SUFFIX = ".tadashi.json";
// A check that was cancelled has verified nothing, so it must not report 0 (no conflict).
const CANCELLED_CHECK_EXIT_CODE = 2;

const USAGE = `使い方: tadashi-kun <コマンド> <ファイル> [オプション]

コマンド:
  doctor              使う前に要るものがそろっているかを確かめる（ファイルは要らない。詳しくは doctor --help）
  check <文章>        ask → formalize → verify を続けて行う（文章が変わっていなければ保存済みの答えと論理式を使い回す）
  ask <文章>          曖昧な箇所を拾って質問し、答えを保存する
  formalize <文章>    答えをもとに論理式に直し、読み方を確かめる
  rewrite <文章>      check で集めた答えと見つかった矛盾をもとに書き直し案を作り、続けて書き直し案を check する
  verify <文章>       保存した論理式で矛盾を探し、Lean で確かめる（言語モデルは使わない）

オプション:
  --llm auto|api|claude|openai|codex
                          使う言語モデル（既定: auto。api と claude は Claude、openai と codex は OpenAI）
  --model <名前>          モデル名（api の既定: claude-opus-5-5、openai の既定: gpt-6.3-astra）
  --no-llm                言語モデルを使わない（ask は辞書の質問をそのまま出す。言語モデルで作り終えた質問の途中なら、その続きを聞く）
  --lean <パス>           lean コマンドの場所
  --no-lean               Lean での確認を省く
  --lean-out <ファイル>   作った Lean のファイルを保存する（rewrite では使えない）
  --examples <ファイル>   「場面 → 結果」の例を規則で確かめる（check だけ。一行に一つ）
  --yes                   質問に最初の候補で答え、確認を「はい」にする（全部やり直すときに捨てる答え・読み方・途中の作業があれば止まる。変わった条文だけを確かめ直すときは止まらず、その行の答えは捨てて新しく作った質問に答える。--llm を付けずに claude か codex が選ばれたときは、条文を送る前に止まる）
  -h, --help              この説明を出す

終了値（doctor 以外）: 0 矛盾なし（調べる規則がない場合も含む） / 1 矛盾あり / 2 エラー、Lean の検査に失敗、例を確かめられない、または check・rewrite の取りやめ / 3 矛盾はないが、--examples の例に合わないものがある`;

const OPTIONS = {
  llm: { type: "string", default: "auto" },
  model: { type: "string" },
  "no-llm": { type: "boolean", default: false },
  lean: { type: "string" },
  "no-lean": { type: "boolean", default: false },
  "lean-out": { type: "string" },
  examples: { type: "string" },
  yes: { type: "boolean", default: false },
  help: { type: "boolean", short: "h", default: false },
} satisfies ParseArgsOptionsConfig;

type Options = ReturnType<
  typeof parseArgs<{ options: typeof OPTIONS; allowPositionals: true }>
>["values"];

type Paths = { source: string; state: string };

const resolvePaths = (file: string): Paths => {
  if (file.endsWith(STATE_SUFFIX)) return { source: "", state: file };
  return { source: file, state: `${withoutLastExtension(file)}${STATE_SUFFIX}` };
};

const isMissing = (error: unknown): boolean =>
  error instanceof Error && "code" in error && error.code === "ENOENT";

const errorCode = (error: unknown): string | null =>
  error instanceof Error && "code" in error && typeof error.code === "string" ? error.code : null;

const errorReason = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

const readStateText = async (paths: Paths): Promise<string | null> => {
  try {
    return await readFile(paths.state, "utf8");
  } catch (error) {
    if (!isMissing(error)) {
      const message = unreadableStateMessage(paths.state, errorReason(error), errorCode(error));
      throw new Error(message, { cause: error });
    }
    if (paths.source === "") throw new Error(missingStateMessage(paths.state), { cause: error });
    return null;
  }
};

const parseState = (paths: Paths, raw: string | null): State =>
  raw === null ? emptyState(path.basename(paths.source)) : stateSchema.parse(JSON.parse(raw));

// A folder or a dangling link in the old name is not the document the answers were made for.
const isDocument = (file: string): boolean => {
  try {
    return statSync(file).isFile();
  } catch (error) {
    if (isMissing(error) || errorCode(error) === "ENOTDIR") return false;
    throw new Error(`ファイルを確かめられません: ${file}（${errorReason(error)}）`, {
      cause: error,
    });
  }
};

const refuseOtherDocumentsAnswers = (
  paths: Paths,
  state: State,
  saved: { raw: string | null; status: SourceStatus },
): void => {
  if (saved.raw === null || paths.source === "") return;
  const refusal = otherDocumentsAnswers({
    stateName: path.basename(paths.state),
    savedFor: path.basename(state.sourceFile),
    current: path.basename(paths.source),
    savedForExists: () =>
      isDocument(siblingSourcePath(paths.state, state.sourceFile, path, process.cwd())),
    status: saved.status,
  });
  if (refusal !== null) throw new Error(refusal);
};

type Written = { text: string | null; before: string | null };

const saveState = (paths: Paths, state: State, written: Written): Promise<void> => {
  const text = `${JSON.stringify(state, null, 2)}\n`;
  written.text = text;
  return replaceFile(paths.state, text);
};

const sourcePath = (paths: Paths, state: State): string =>
  paths.source !== ""
    ? paths.source
    : siblingSourcePath(paths.state, state.sourceFile, path, process.cwd());

type SourceRead = {
  file: string;
  text: string | null;
  layout: string | null;
  problem: string | null;
  missing: boolean;
};

const unread = (file: string, problem: string, missing = false): SourceRead => ({
  file,
  text: null,
  layout: null,
  problem,
  missing,
});

const readSource = async (file: string): Promise<SourceRead> => {
  try {
    if (!statSync(file).isFile()) return unread(file, notAFileMessage(file));
    return { file, ...(await readDocument(file)), problem: null, missing: false };
  } catch (error) {
    if (error instanceof UnreadableDocument)
      return unread(file, unreadableDocumentMessage(error.message));
    if (isMissing(error)) return unread(file, missingSourceMessage(file), true);
    return unread(file, unreadableSourceMessage(file, errorReason(error), errorCode(error)));
  }
};

// check would otherwise reuse saved work for a document it could not read, and report on it
// as if it were current; verify only ever reports on the saved formula, so it just warns.
const refuseUnreadableCheck = (command: Command, source: SourceRead): void => {
  if (command === "check" && source.problem !== null && !source.missing)
    throw new Error(source.problem);
};

// A missing source is the ordinary "cannot tell"; any other read failure deserves a word.
const reportUnreadable = (source: SourceRead, io: Io): void => {
  if (source.problem !== null && !source.missing)
    io.print(sentences(`注意: ${source.problem}`, "文章が変わったかどうかは確かめていません。"));
};

const withSourceFile = (paths: Paths, state: State): State =>
  paths.source !== "" ? { ...state, sourceFile: path.basename(paths.source) } : state;

const requireText = (source: SourceRead): string => {
  if (source.text === null) throw new Error(source.problem ?? `文章がありません: ${source.file}`);
  return source.text;
};

// ask alone clears a saved formula without making a new one, which the prompt has to say.
const formulaNote = (plan: StepPlan): string =>
  plan.ask && !plan.formalize && plan.discards.some((item) => item.includes("論理式"))
    ? "（論理式は消えたままになります。作り直すには、そのあと formalize を実行してください）"
    : "";

const confirmDiscard = async (
  plan: StepPlan,
  paths: Paths,
  values: Options,
  io: Io,
): Promise<boolean> => {
  if (plan.discards.length === 0) return true;
  const what = plan.discards.join("と");
  const redo = plan.ask
    ? { plain: "質問からやり直す", question: "質問からやり直しますか？" }
    : { plain: "作り直す", question: "作り直しますか？" };
  if (values.yes)
    throw new Error(
      `${what}を上書きしないよう止めました（${paths.state}）。${redo.plain}なら --yes を外して実行してください`,
    );
  return io.confirm(`${what}を捨てて${redo.question}${formulaNote(plan)}`);
};

const reportSourceChange = (status: SourceStatus, command: Command, state: State, io: Io): void => {
  if (status !== "changed") return;
  if (command === "check")
    io.print(
      "文章か並び方が、保存したときから変わっています。保存済みのものは前の文章についてのものです。",
    );
  if (command === "verify" && state.formalization !== null)
    io.print(
      "注意: 文章か並び方が、論理式を作ったときから変わっています。この結果は前の文章についてのものです（作り直すには check を実行）。",
    );
};

const reportReuse = (plan: StepPlan, command: Command, state: State, io: Io): void => {
  if (command !== "check") return;
  if (!plan.ask && state.answers.length > 0)
    io.print("保存済みの答えを使います（質問し直すには ask を実行）");
  if (!plan.formalize) io.print("保存済みの論理式を使います（作り直すには formalize を実行）");
};

const refuseEarly = (plan: StepPlan, state: State, source: SourceRead, values: Options): void => {
  if (plan.ask || plan.formalize) requireText(source);
  if (plan.formalize && !plan.ask && isUnfinished(state)) throw new Error(UNFINISHED_MESSAGE);
  if (plan.formalize && !plan.ask && hasStaleAnswers(state, source.text, source.layout))
    throw new Error(STALE_ANSWERS_MESSAGE);
  if (plan.formalize && values["no-llm"])
    throw new Error("論理式に直すには言語モデルが要ります（--no-llm は使えません）");
};

// With --yes, answers are chosen and saved before formulas are asked for, so a refusal at that
// later send would leave them saved. Making formulas may send nothing (all sections saved), so
// only a run that also asks is stopped here; the rest are stopped at the first send.
const refuseAgentBeforeAnswering = (plan: StepPlan, llm: Llm | null): void => {
  if (!plan.ask || !plan.formalize || llm?.gate.kind !== "refuse") return;
  throw new Error(llm.gate.message);
};

const sendsToModel = (plan: StepPlan, values: Options): boolean =>
  plan.formalize || (plan.ask && !values["no-llm"]);

// Text a converter dropped without a warning cannot be caught here, so the reader sees what was read.
const showArticles = (
  plan: StepPlan,
  command: Command,
  source: SourceRead,
  values: Options,
  io: Io,
): void => {
  if (source.text === null || (!plan.ask && !plan.formalize && command !== "check")) return;
  const mayAsk = sendsToModel(plan, values) && !values.yes;
  shownArticleLines(splitArticles(source.text), mayAsk).forEach((line) => io.print(line));
};

const stopped = (command: Command, message: string, io: Io): number => {
  io.print(message);
  return command === "check" ? CANCELLED_CHECK_EXIT_CODE : 0;
};

const llmFor = (plan: StepPlan, values: Options): Llm | null =>
  plan.ask || plan.formalize ? createLlm(values) : null;

type RunOptions = Options & { exampleSources: ExampleSource[] | null };

const examplesFor = (
  values: RunOptions & { chosenLlm: Llm | null },
  io: Io,
): { examples?: ExampleRequest } =>
  values.exampleSources === null
    ? {}
    : {
        examples: exampleRequest(values.exampleSources, {
          io,
          offline: values["no-llm"] === true,
          file: values.examples ?? "",
          chooseLlm: () => values.chosenLlm ?? createLlm(values),
        }),
      };

const buildDeps = async (
  plan: StepPlan,
  values: RunOptions & { chosenLlm: Llm | null },
  io: Io,
  paths: Paths,
  written: Written,
): Promise<Deps> => ({
  ...examplesFor(values, io),
  io,
  save: (state) => saveState(paths, withSourceFile(paths, state), written),
  tokenize: plan.ask ? await createTokenizer() : () => [],
  generate: gatedLlm(values.chosenLlm, io),
  runLean: plan.verify
    ? createLeanRunner(
        { lean: values.lean, skip: values["no-lean"] === true, out: values["lean-out"] },
        io.print,
        [paths.state, paths.source, ...(values.examples === undefined ? [] : [values.examples])],
      )
    : null,
});

const STATE_CHANGED_MEANWHILE =
  "調べている間に、答えのファイルがほかで書き換えられました。上書きせずに止めました。もう一度 check を実行してください";

type RecheckRun = {
  paths: Paths;
  source: SourceRead;
  state: State;
  carried: Carried;
  before: string | null;
};

const runRecheck = async (run: RecheckRun, deps: Deps, written: Written): Promise<number> => {
  const text = requireText(run.source);
  const rechecked = await recheckStep(text, run.state, run.carried, deps, run.source.layout);
  const kept = withSourceFile(run.paths, rechecked);
  // Checked before it is saved, so a stop, a broken reading or a failed Lean check keeps the old save.
  const articles = articlesReadFrom(kept.sourceDigest, text, run.source.layout);
  const result = await verifyStep(kept, deps, articles);
  const code = exitCodeFor(result);
  if (code === LEAN_FAILED) deps.io.print(LEAN_FAILED_KEEPS_SAVE);
  else if ((await readStateText(run.paths)) !== run.before)
    throw new Error(STATE_CHANGED_MEANWHILE);
  else await saveState(run.paths, withReadings(kept, result, code) ?? kept, written);
  return code;
};

// Only the readings are added, so another run's save in the meantime must not be overwritten.
const saveUnchanged = async (paths: Paths, state: State, written: Written): Promise<void> => {
  const expected = written.text ?? written.before;
  if ((await readStateText(paths)) !== expected) throw new Error(STATE_CHANGED_MEANWHILE);
  await saveState(paths, state, written);
};

const runSteps = async (
  plan: StepPlan,
  paths: Paths,
  source: SourceRead,
  state: State,
  deps: Deps,
  written: Written,
): Promise<number> => {
  const text = plan.ask || plan.formalize ? requireText(source) : "";
  const asked = plan.ask
    ? withSourceFile(paths, await askStep(text, state, deps, source.layout))
    : state;
  if (plan.ask) await saveState(paths, asked, written);
  const formalized = plan.formalize
    ? withSourceFile(paths, await formalizeStep(text, asked, deps, source.layout))
    : asked;
  if (plan.formalize) await saveState(paths, formalized, written);
  if (!plan.verify) return 0;
  const articles = articlesReadFrom(formalized.sourceDigest, source.text, source.layout);
  const result = await verifyStep(formalized, deps, articles);
  const code = exitCodeFor(result);
  const remembered = withReadings(formalized, result, code);
  if (remembered !== null) await saveUnchanged(paths, remembered, written);
  return code;
};

const countingChoices = (io: Io): { io: Io; choicesMade: () => number } => {
  const counter = { made: 0 };
  const choose: Io["choose"] = async (question, options) => {
    const choice = await io.choose(question, options);
    counter.made += 1;
    return choice;
  };
  return { io: { ...io, choose }, choicesMade: () => counter.made };
};

const currentText = async (paths: Paths): Promise<string | null> => {
  try {
    return await readFile(paths.state, "utf8");
  } catch {
    return null;
  }
};

type DeclinedFiles = { before: string | null; written: Written; choicesMade: number };

const declined = async (
  command: Command,
  paths: Paths,
  files: DeclinedFiles & { nothingSent: string },
  io: Io,
): Promise<number> => {
  const { before, written, choicesMade } = files;
  const current = await currentText(paths);
  const restore = textToRestore({ before, lastWritten: written.text, current, choicesMade });
  if (restore !== null) await replaceFile(paths.state, restore);
  return stopped(command, files.nothingSent, io);
};

const runChanged = async (
  run: { paths: Paths; source: SourceRead; state: State; carried: Carried },
  values: RunOptions,
  counted: { io: Io; choicesMade: () => number },
  before: string | null,
): Promise<number> => {
  const written: Written = { text: null, before };
  const plan = run.carried.redo.length > 0 ? RECHECK_PLAN : VERIFY_ONLY_PLAN;
  const llm = llmFor(plan, values);
  const deps = await buildDeps(plan, { ...values, chosenLlm: llm }, counted.io, run.paths, written);
  try {
    return await runRecheck({ ...run, before }, deps, written);
  } catch (error) {
    if (!isSendDeclined(error)) throw error;
    const files = { before, written, choicesMade: counted.choicesMade() };
    return declined(
      "check",
      run.paths,
      { ...files, nothingSent: NOTHING_SENT_MESSAGE },
      counted.io,
    );
  }
};

const RECHECK_PLAN: StepPlan = { ask: true, formalize: true, verify: true, discards: [] };
const VERIFY_ONLY_PLAN: StepPlan = { ask: false, formalize: false, verify: true, discards: [] };

const LEAN_FAILED = 2;
const LEAN_FAILED_KEEPS_SAVE =
  "確かめ終わらなかったので、答えのファイルは書き換えていません（前に保存したままです）。";

// Only check reads changed lines alone; a reason it cannot is said, and the whole is read again.
const chooseRecheck = async (
  command: Command,
  status: SourceStatus,
  state: State,
  source: SourceRead,
  run: { values: Options; io: Io },
): Promise<Carried | null> => {
  if (command !== "check" || status !== "changed" || source.text === null) return null;
  const result = carryOver(state, splitArticles(source.text));
  const needsModel = !result.ok || result.carried.redo.length > 0;
  if (run.values["no-llm"] && needsModel) throw new Error(NEEDS_MODEL_FOR_CHANGE);
  if (!result.ok) {
    run.io.print(
      `変わった条文だけを確かめ直すことはできません（${result.reason}）。質問からやり直す必要があります。`,
    );
    return null;
  }
  withSentNotice(recheckLines(result.carried)).forEach((line) => run.io.print(visibleText(line)));
  const asked = "変わった条文だけを確かめ直しますか？（いいえなら、全部やり直すか確かめます）";
  return (await run.io.confirm(asked)) ? result.carried : null;
};

const runCommand = async (
  command: Command,
  paths: Paths,
  values: Options,
  terminal: Io,
  nothingSent: string = NOTHING_SENT_MESSAGE,
): Promise<number> => {
  const before = await readStateText(paths);
  const state = parseState(paths, before);
  const { io, choicesMade } = countingChoices(terminal);
  const source = await readSource(sourcePath(paths, state));
  const status = compareSource(state.sourceDigest, source.text, source.layout);
  refuseOtherDocumentsAnswers(paths, state, { raw: before, status });
  const examplesFile = values.examples === undefined ? [] : [values.examples];
  await refuseLeanOutClash(values["lean-out"], [
    paths.state,
    sourcePath(paths, state),
    ...examplesFile,
  ]);
  const exampleSources = await examplesToCheck(command, values.examples);
  const runValues: RunOptions = { ...values, exampleSources };
  refuseUnreadableCheck(command, source);
  reportUnreadable(source, io);
  reportSourceChange(status, command, state, io);
  const carried = await chooseRecheck(command, status, state, source, { values, io });
  if (carried !== null)
    return runChanged({ paths, source, state, carried }, runValues, { io, choicesMade }, before);
  const plan = planSteps(command, state, status, !values["no-llm"]);
  refuseEarly(plan, state, source, values);
  if (!(await confirmDiscard(plan, paths, values, io)))
    return stopped(command, "やめました。保存済みのものはそのままです。", io);
  const llm = llmFor(plan, values);
  refuseAgentBeforeAnswering(plan, llm);
  reportReuse(plan, command, state, io);
  showArticles(plan, command, source, values, io);
  const written: Written = { text: null, before };
  const deps = await buildDeps(plan, { ...runValues, chosenLlm: llm }, io, paths, written);
  try {
    return await runSteps(plan, paths, source, state, deps, written);
  } catch (error) {
    if (isSendDeclined(error))
      return declined(
        command,
        paths,
        { before, written, choicesMade: choicesMade(), nothingSent },
        io,
      );
    throw error;
  }
};

// A Lean file written beside the outputs could land on one of them; verify can write it later.
const LEAN_OUT_IN_REWRITE =
  "rewrite では --lean-out は使えません。書き直し案を調べたあとで、まだ使っていない名前を指定して verify を実行してください（例: tadashi-kun verify --lean-out 出張規程.確認.lean 出張規程.書き直し案.txt）";
const RECHECK_DECLINED =
  "やめました。書き直し案は言語モデルに送っていません。書き直し案を調べるときは、書き直し案のファイルを指定して check を実行してください。";

const runRewrite = async (paths: Paths, values: Options, io: Io): Promise<number> => {
  if (values["lean-out"] !== undefined) throw new Error(LEAN_OUT_IN_REWRITE);
  const raw = await readStateText(paths);
  const state = parseState(paths, raw);
  const source = await readSource(sourcePath(paths, state));
  const status = compareSource(state.sourceDigest, source.text, source.layout);
  refuseOtherDocumentsAnswers(paths, state, { raw, status });
  const stateName = path.basename(paths.state);
  const usesModel = !values["no-llm"];
  const refusal = rewriteRefusal({
    state,
    status,
    sourceProblem: source.problem,
    usesModel,
    stateName,
  });
  if (refusal !== null) throw new Error(refusal);
  const generate = gatedLlm(createLlm(values), io);
  if (generate === null) throw new Error("書き直し案を作るには言語モデルが要ります");
  const deps: RewriteDeps = {
    io,
    generate,
    yes: values.yes,
    existing: existingOutputs,
    writeNew: writeNewFile,
    unreadable: unreadableDraft,
    countsAfter,
    check: (file) => runCommand("check", resolvePaths(file), values, io, RECHECK_DECLINED),
  };
  try {
    return await rewriteStep({ file: source.file, text: requireText(source) }, state, deps);
  } catch (error) {
    if (!isSendDeclined(error)) throw error;
    io.print(NOTHING_SENT_MESSAGE);
    return CANCELLED_REWRITE_EXIT_CODE;
  }
};

const DOCTOR_USAGE = `使い方: tadashi-kun doctor [--llm auto|api|claude|openai|codex] [--lean <パス>]

使う前に要るもの（Node.js・言語モデル・Lean）がそろっているかを確かめる。ファイルは要らない。
--llm と --lean は、調べるときと同じように選んで確かめる。ほかのオプションは使わない。

終了値: 0 × なし（？ があれば、そこはここでは確かめていない） / 2 × あり`;

const leanFor = (explicit: string | undefined): LeanFound => {
  const lean = locateLean(explicit, process.env);
  return lean === null ? { found: false } : { found: true, ...lean };
};

const runDoctor = (values: Options, extra: string[]): number => {
  if (extra.length > 0 || !isBackendRequest(values.llm)) {
    writeOut(`${DOCTOR_USAGE}\n`);
    return 2;
  }
  const report = doctorReport({
    nodeVersion: process.versions.node,
    lean: leanFor(values.lean),
    request: values.llm,
    env: process.env,
    commands: (command) => isCommandAvailable(command),
  });
  writeOut(`${report.text}\n`);
  return report.ready ? 0 : 2;
};

const parseCommandLine = () => {
  const lenient = parseArgs({
    options: OPTIONS,
    allowPositionals: true,
    strict: false,
    tokens: true,
  });
  const problem = optionProblem(lenient.tokens, OPTIONS);
  if (problem === null) return parseArgs({ options: OPTIONS, allowPositionals: true });
  writeError(`${problem}\n`);
  return null;
};

const main = async (): Promise<number> => {
  const parsed = parseCommandLine();
  if (parsed === null) return 2;
  const { values, positionals } = parsed;
  const [command, file] = positionals;
  if (command === "doctor") {
    if (values.help) writeOut(`${DOCTOR_USAGE}\n`);
    return values.help ? 0 : runDoctor(values, positionals.slice(1));
  }
  const problem = values.help ? null : commandLineProblem(positionals);
  if (problem !== null) {
    writeError(`${problem}\n`);
    return 2;
  }
  const runs = command === "rewrite" || isCommand(command);
  if (values.help || !runs || file === undefined) {
    writeOut(`${USAGE}\n`);
    return values.help ? 0 : 2;
  }
  const terminal = createTerminalIo(values.yes);
  try {
    if (command === "rewrite") return await runRewrite(resolvePaths(file), values, terminal.io);
    return await runCommand(command, resolvePaths(file), values, terminal.io);
  } finally {
    terminal.close();
  }
};

exitOnStopSignals();
main().then(
  (code) => {
    process.exitCode = code;
  },
  (error: unknown) => {
    writeError(`エラー: ${error instanceof Error ? error.message : String(error)}\n`);
    process.exitCode = 2;
  },
);

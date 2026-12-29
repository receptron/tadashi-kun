---
title: 変更の記録
nav_order: 7
---

# ChangeLog

## 1.4.0 (2026-12-30)

npm: [`tadashi-kun@1.4.0`](https://www.npmjs.com/package/tadashi-kun/v/1.4.0)

### Highlights

- **「〜しなくてよい」 stays a permission** (#233, closes #232): the question step no longer asks whether an obligation and a permission covering the same case "conflict", and formalization keeps both as written. Before, `--yes` picked "they conflict" and the permission became a rule, which hid the permission clash behind a rule-rule false alarm.
- **Permissions that could not be searched are named** (#237, closes #234): when a permission applies only where the rules already conflict, where no assumption fits, or where the act is ruled out by the scene itself, the `--permissions` report lists it instead of saying "no clash found". If no permission could be searched, the "none found" lines are dropped.
- **`yarn eval` scores permissions** (#231, #236, closes #230 and #235): cases with a `permissions` expectation run `check --permissions` and are scored as hit, miss, false alarm, different clash, set aside or ambiguous, with a warning when the search could not finish. Six permission cases were added.
- **Condition folded into an act's name** (#227, #229, closes #224): predicates like 「在宅勤務する（交通費が3万円を超える場合）」 are detected and dropped from permissions with a warning, and formalization is told to keep one predicate per act with conditions in `when`.
- **Parenthetical 「…を含む」 is not an exception** (#228, closes #221): formalization is told that 「（…の場合を含む。）」 widens the scope rather than excluding it.

### All changes since 1.3.0

#### Features
- #231 `yarn eval` scores permission reading and the permission clash search (closes #230).

#### Fixes
- #227 Act predicates with a condition folded into their name are detected and dropped from permissions with a warning (part of #224).
- #228 Formalization is told that a parenthetical 「…を含む」 widens the scope and is not an exception (closes #221).
- #229 Formalization is told to use one predicate per act and put conditions in `when` (closes #224).
- #233 「〜しなくてよい」 is kept as a permission instead of being formalized as a rule (closes #232).
- #237 Permissions that could not be searched are listed instead of being reported as "no clash found" (closes #234).

#### Tests
- #236 Tests for the eval warning when the permission search cannot finish (closes #235).

## 1.3.0 (2026-12-29)

npm: [`tadashi-kun@1.3.0`](https://www.npmjs.com/package/tadashi-kun/v/1.3.0)

### Highlights

- **Quantities and comparisons** (#214, #216, #217, #218, closes #194): a predicate can now compare a quantity with a constant, such as `交通費 > 30000円`. Formulas carry `quantities` and per-predicate `comparison`; the solver, Lean (via `omega`) and the explanations reason over integer intervals, so thresholds that never overlap no longer read as contradictions. Readings and read-back handle comparisons too, and the language model is asked to write them.
- **Permissions checked against rules** (#197, #199, #203, #205, #207): `check`, `formalize` and `verify` take `--permissions` to read what the document permits and report permissions that a rule forbids. Permissions are saved in the answer file and reused until the document, answers or formulas change.
- **Permissions with comparisons** (#223, #225, #226, closes #215): permission reading sees each comparison's formula, may declare comparisons and quantities that only permissions use, and the clash search uses them. Permissions that cannot be written safely are saved with a marker and reported on every run instead of failing the reading. Label-based checks are lexical; the reference lists their limits.
- **Several readings** (#210, #212, #213, closes #145): `--readings` formalizes the text more than once and turns clauses that were read differently into questions.
- **Read-back** (#198): `--read-back` asks the language model to read the formulas back into prose and checks they mean the same as the clauses.
- **Your own examples** (#157, #168, #170, #172, #174, #176): `check --examples` judges the cases you write under the rules and backs each verdict with Lean.
- **Rule pairs** (#195, #196): `--pairs` also searches scenes that combine two rules.
- **Evaluation** (#129): `yarn eval` runs the real language model over cases with known answers and compares the result.
- **Documentation site** (#113): a GitHub Pages guide written for people who do not program.

### All changes since 1.2.0

#### Features
- #129 `yarn eval` with labelled cases measuring how well contradictions are found.
- #139 Defined terms are offered as answer choices.
- #141 The scope of 「及び」「又は」 is looked up in the clauses by the language model.
- #146 Only explicitly stated exceptions are folded into the conditions of the rule they qualify.
- #157 Pure function that checks user-written examples under the rules.
- #164 Places where you answered "write it in" are listed at the end of the result.
- #166 Results from saved formulas also show clauses that were not formalized.
- #168 Verdicts on user examples are backed by Lean.
- #170 User examples are restated with the current predicates and remembered.
- #172 Reading that keeps words that cannot be expressed, ready for re-asking.
- #174 `check --examples` checks user examples.
- #178 The answer shape is passed to the `claude` command with `--json-schema`.
- #182 Reference targets are decided by one reading that uses only confirmed line breaks.
- #195 `--pairs` searches scenes combining two rules.
- #197 Permissions overridden by rules are detected, with warning text.
- #198 `--read-back` checks that formulas mean the same as the clauses.
- #199 Saved format for permissions and the rule for when they can be reused (part of #193).
- #203 Request shape for reading permissions and saving only permissions (part of #193).
- #205 `--permissions` on `check`, `formalize` and `verify` (closes #193).
- #210 `--readings` formalizes several times and asks about clauses read differently (closes #145).
- #214 Interval theory for comparisons between a quantity and a constant (part of #194).
- #216 Comparison predicates in the saved format, solver, Lean and explanations (part of #194).
- #217 Comparisons in readings and read-back (part of #194).
- #218 The language model writes quantities and comparisons (closes #194).
- #223 Comparison predicates are sent to permission reading with their formulas (part of #215).
- #225 Permissions that cannot be represented are saved with a marker and reported every run (part of #215).
- #226 Permission reading declares comparisons and quantities used only by permissions (closes #215).

#### Fixes
- #116 PDF page numbers and the joining of 号 and 項.
- #118 On timeout, processes started by `claude` and `codex` are stopped too.
- #119 A contradiction between one formula and the assumptions is reported separately from contradictions between formulas.
- #120 Automatically choosing a local agent is announced, and stops under `--yes`.
- #121 Organisation and project ids passed in another env are not erased by `process.env` headings.
- #122 Query values with an invalid `%` and other keys the SDK reads are masked.
- #124 `codex` runs as the same binary that `doctor` checked.
- #131 The first choice is "read as written", and `--yes` does not resolve contradictions.
- #136 Ruby (furigana) is removed from PDF text.
- #137 Overlapping secret candidates are masked together; no candidate made of `=` alone.
- #155 "What was not put in the formulas" is always shown under the result.
- #158 Answers for documents differing only in extension are not overwritten.
- #159 Terms of use and terms and conditions are read as contracts.
- #160 Choices for "who does this?" come from the people the document mentions.
- #161 Dictionary phrases できる限り・ものとする・ことがある.
- #162 Command typos are reported in Japanese and extra files stop the run.
- #165 When a referenced word or line disappears, the referring lines are rechecked.
- #171 Names passed to Lean are wrapped in «» so reserved words pass.
- #179 Misread article headings no longer drop reference targets when rechecking.
- #181 Four missed or over-matched dictionary phrases.
- #187 The extent of each article is decided once per reading, speeding up documents with many references to one article.
- #189 Rechecking only changed clauses keeps reference targets for branch-numbered articles.
- #190 前条・次条 are narrowed in parts with branch-numbered articles.
- #201 Re-asking does not include part of the previous answer.
- #204 Judgement phrases, 差し支えない and provisos, tuned on public documents (#163).
- #212 Re-formalized formulas are checked against the chosen reading.
- #220 The leading `$schema` is removed from the answer shape passed to `claude` (closes #219).

#### Performance
- #191 Reread lines are spread once each.
- #192 Headings are looked up in a table when reading references.
- #202 前各条・前N条 are counted within their own part.
- #208 Same-number headings, long sentences and deep brackets no longer slow reference reading (part of #183).
- #209 Carry-over rechecks only the changed answers and rules (closes #183).

#### Refactoring and tests
- #123 Reading answer JSON in one place.
- #128 A missing fake `codex` runs a decoy that fails at once instead of the real one.
- #135 Deferred tests and notes from review.
- #177 A wrapped answer is re-asked only once.
- #186 Item-number rollback and the next item's referring words are tested directly.
- #196 Scene search moved to `scenes.ts`.
- #207 `--permissions` output shows line breaks visibly (#206).
- #213 Gaps in the re-formalization checks.

#### Docs
- #109 ChangeLog for 1.2.0.
- #113 GitHub Pages site for people who do not program.
- #127 Explanations and plans deferred in review (#119, #120, #124).
- #176 Checking with examples.
- #222 `--llm api` reads the first text block of the reply.

## 1.2.0 (2026-12-21)

npm: [`tadashi-kun@1.2.0`](https://www.npmjs.com/package/tadashi-kun/v/1.2.0)

### Highlights

- **OpenAI as a language model** (#107, closes #106): `--llm openai` sends requests to the OpenAI Responses API with a JSON Schema for the answer. The default model is `gpt-6.3-astra` (change it with `--model`), and `OPENAI_BASE_URL` points it at a compatible endpoint. `OPENAI_ORG_ID`, `OPENAI_PROJECT_ID` and `OPENAI_CUSTOM_HEADERS` are honoured.
- **Codex as a language model** (#107): `--llm codex` runs `codex exec` inside an empty temporary folder with `--sandbox read-only` and `--ephemeral`, and removes the folder afterwards, including on Ctrl-C. Codex can still run commands that read files elsewhere, so use `--llm api` or `--llm openai` for documents you do not trust.
- **Automatic choice keeps Claude first** (#107): without `--llm`, tadashi-kun now looks for an Anthropic credential, then the `claude` command, then `OPENAI_API_KEY`, then the `codex` command. Setups that used Claude before keep using Claude. `doctor` reports which one will be used, and also checks `OPENAI_BASE_URL`.
- **Secrets kept off the screen** (#107): API keys, tokens, credentials in URLs and custom header values are masked wherever tadashi-kun prints text it read, and SDK debug log lines show only the message with URLs cut to origin and path. When text shown on screen had something masked, a note says the language model still receives the original.
- **Shared command runner** (#107): `claude` and `codex` run through one runner with a timeout, a forced stop after a grace period, and a stop of the child when tadashi-kun exits.

### All changes since 1.1.0

#### Features
- #107 OpenAI (`--llm openai`) and Codex (`--llm codex`) as language models, with the automatic choice keeping Claude first, secrets masked on screen, and one command runner for `claude` and `codex` (closes #106). Deferred follow-ups are in #108.

#### Docs
- #105 ChangeLog entry for 1.1.0.

## 1.1.0 (2026-12-20)

npm: [`tadashi-kun@1.1.0`](https://www.npmjs.com/package/tadashi-kun/v/1.1.0)

### Highlights

- **Recheck only what changed** (#102): when a document changes after its answers and formulas were saved, `check` can recheck just the changed lines and the lines tied to them. It keeps every other answer and formula, and still searches for contradictions and runs Lean over the whole document. The saved file now records a fingerprint per line (`lines`), not a copy of the text. When a change cannot be handled this way, for example a line that defines a term was edited, `check` says why and redoes everything as before. Nothing is saved until the whole recheck succeeds.
- **Running in CI** (#102): with `--no-llm`, `check` stops with exit code 2, leaving the saved file untouched, when the document has changed lines that were never rechecked. A run that only deleted lines and has nothing else to recheck finishes without a language model. The reference page has GitHub Actions samples: an offline check on every pull request, and a full recheck on `main` and on a schedule, because an incremental check can miss effects on unchanged lines.

### All changes since 1.0.0

#### Features
- #102 `check` rechecks only the changed lines and the lines tied to them, with CI samples and a full-recheck procedure in the docs (closes #101).

#### Fixes
- #104 Keep the entity name and example-situation descriptions inside their Lean comments when they contain line breaks (closes #103).

#### Docs
- #100 ChangeLog entry for 1.0.0.

## 1.0.0 (2026-12-20)

npm: [`tadashi-kun@1.0.0`](https://www.npmjs.com/package/tadashi-kun/v/1.0.0)

### Highlights

- **Reads real documents**: Markdown, HTML, Word (`.docx`) and PDF, not only plain text (#33). Word checkboxes, merged cells and nested tables are read; anything the converter would silently drop makes the run stop with a reason and a fix, instead of checking a document with missing text.
- **Any kind of document**: regulations, contracts, procedures, specifications and notices, each with its own focus when asking questions (#36).
- **Long documents**: questions and formalization work section by section and resume where they stopped (#37, #38). The search for contradictions now handles many more predicates (#15).
- **`rewrite`**: proposes a corrected text from your answers and the contradictions found, then checks the proposal (#67).
- **`doctor`**: checks that Node.js, a language model and Lean are ready before you start (#47).
- **Safer sending**: the articles read from the file are shown before anything is sent to the language model, and you confirm first (#60).
- **Documentation for non-programmers**: a step-by-step guide (#20) and a reference page for the fine print (#99).


### All changes since 0.1.0

#### Features
- #13 After a document is edited, `check` no longer reports results from the old formulas; it asks before discarding saved work.
- #15 Replace the exhaustive search with a bounded search so documents with many predicates can be checked.
- #33 Read Markdown, HTML, Word and PDF documents.
- #36 Check contracts, procedures, specifications and notices as well as regulations.
- #37 Ask about a long document section by section, and continue where the questions stopped.
- #38 Formalize a long document section by section and resume from the last confirmed section.
- #47 Add the `doctor` command.
- #53 Notice a checkbox moved to another table cell even when the read text is the same (layout fingerprint).
- #60 Show the read articles and ask before sending them to the language model.
- #63 Print the result summary first.
- #67 Add `rewrite`: a proposed corrected text and a table of changes, checked again automatically.

#### Fixes: Lean certificates
- #18 Prove each part of the consistency theorem with its own `decide`.
- #22 Nest the consistency theorem as a balanced tree.
- #23 Let the consistency theorem pass for very long articles.

#### Fixes: reading documents
- #40 Read Word checkboxes and merged cells; skip hidden parts.
- #44 Parse web pages the way browsers do (parse5).
- #46 Stop instead of silently dropping extra cells in Markdown tables.
- #49 Stop crafted Word files from inflating the work needed to read them.
- #55 Word follow-ups from #53's review.
- #56 Find Word hidden text and styled scripts by namespace, not prefix.
- #58 Read Word shapes whose old-style form only gives an outline or a line.
- #68 Refuse Word text the reader drops without a warning.
- #71 Refuse a Word part with more elements than reading can hold.
- #72 Refuse Word files that repeat a setting the reader takes only once.
- #78 Read Word tables whose rows set their own margins or borders.
- #81 Read Word files whose superscript style marks only note references.
- #82 Read Word files whose deleted paragraph mark leaves nothing to carry.
- #83 Refuse Word files with two relationships pointing at the body or styles.
- #84 Refuse Word numbering definitions written twice.
- #86 Refuse a Word element with one attribute in both namespace forms.
- #87 Refuse alternate content whose branches describe images differently.
- #88 Refuse a paragraph style tied to different kinds of numbering.
- #91 Refuse Word paragraphs whose style numbering the reader would read differently from Word.
- #95 Accept direct paragraph numbering only in forms Word and the reader read alike.
- #96 Refuse Word files whose part locations could make Word and the reader open different parts.
- #97 Refuse a numbered table style when the document has a table.

#### Fixes: messages and terminal output
- #64 Add the next step to error messages.
- #66 Do not end an error message with a doubled full stop.
- #70 Show control characters as visible codes in everything written to the terminal.

#### Documentation
- #2 ChangeLog for 0.1.0.
- #4 Repository CLAUDE.md.
- #20 Guide for people who do not write programs.
- #99 Readable README and guide; details moved to `docs/reference.md`.

#### Tests
- #42 Check the per-section instructions line by line, and find duplicate names in one pass.
- #61 Sibling hidden-text and script marks, and `specVanish` turned off.

#### Tooling and CI
- #6 Secret scanning with gitleaks.
- #8 ever-better: type-aware lint rules and a ceiling on violations.
- #25 Pin workflow actions by SHA.
- #27 Dependabot for workflow actions.
- #34 Bump the actions group.

## 0.1.0 (2026-12-14)

First release. npm: [`tadashi-kun@0.1.0`](https://www.npmjs.com/package/tadashi-kun/v/0.1.0)

- Initial CLI (`check`, `ask`, `formalize`, `verify`):
  - kuromoji-based detection of ambiguous wording, refined into questions by a language model.
  - Formalization into monadic rules, read back in Japanese for confirmation.
  - Exhaustive contradiction search with minimal conflicting article sets.
  - Lean 4 certificates for each conflict or for consistency; `sorry` and non-standard axioms are rejected.
  - Two LLM backends (Claude API or the `claude` CLI); `--no-llm` for offline detection.
  - `check` reuses saved work, and `ask`/`formalize` never discard it silently.
- #1 Make the package publishable to npm:
  - MIT license, package metadata, examples included in the package.
  - `prepublishOnly` build, and npm install instructions in the README.

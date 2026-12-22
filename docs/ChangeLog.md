---
title: 変更の記録
nav_order: 7
---

# ChangeLog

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

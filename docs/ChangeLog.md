# ChangeLog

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

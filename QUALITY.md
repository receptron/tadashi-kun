# Quality

Maintained by [ever-better](https://github.com/isamu/ever-better). Numbers are rendered from
`.ever-better/state.json`; edits outside the notes block are overwritten on the next run.

> **The diagnosis below is stale** — never diagnosed — run `ever-better diagnose --write` first.
> Numbers and file names may describe code that has since moved.

- Phase: **drain**
- Frozen: 2026-12-14T20:30:10.438Z
- Open violations: **31**
- Rules improved since the ceiling: **0**
- Everything is at or below its ceiling.

## Worklist

Top to bottom. An unattended run works this list and nothing else.

- [ ] **P0 diagnose** — not yet run
- [ ] **P1 bootstrap** — nothing missing
- [x] **P2 freeze** — frozen 2026-12-14T20:30:10.438Z
- [ ] **P3 drain** — 31 violations across 4 rules
  - [ ] `@typescript-eslint/no-unsafe-assignment` — 3 left
  - [ ] `max-lines-per-function` — 6 left
  - [ ] `@typescript-eslint/no-unsafe-argument` — 10 left
  - [ ] `@typescript-eslint/no-unsafe-member-access` — 12 left
- [ ] **P4 tighten** — add the next rule tier, then freeze and drain again
- [ ] **P5 duplication and dead code** — report-only scans; extraction is judgment, not a threshold

## Carried over

Refactors left undone, with the commit each was seen at. Re-check before acting on an old one.

- [ ] `noUncheckedIndexedAccess` — 有効にすると型エラー 26 件。型エラーには据え置きの仕組みがないので、直してから別の PR で有効にする  _(2026-12-14, ecde20ec)_
- [ ] `noPropertyAccessFromIndexSignature` — 有効にすると型エラー 3 件。同上  _(2026-12-14, ecde20ec)_
- [ ] `sonarjs/cognitive-complexity` — eslint-plugin-sonarjs を入れていない。入れるかは別に決める  _(2026-12-14, ecde20ec)_

## Ratchet

Ceiling is the count at the last freeze. It may fall and must never rise.

| Rule | Ceiling | Now | Change | Status |
| --- | ---: | ---: | ---: | --- |
| `@typescript-eslint/no-unsafe-member-access` | 12 | 12 | 0 | draining |
| `@typescript-eslint/no-unsafe-argument` | 10 | 10 | 0 | draining |
| `max-lines-per-function` | 6 | 6 | 0 | draining |
| `@typescript-eslint/no-unsafe-assignment` | 3 | 3 | 0 | draining |

## Other counters

| Counter | Ceiling | Now |
| --- | ---: | ---: |
| eslint:warnings | 0 | 0 |

## Outstanding

Nothing outstanding.

## Work log

| Date | Commit | Kind | Rule | What |
| --- | --- | --- | --- | --- |
| 2026-12-14 | ecde20ec | note |  | 訂正: 直前の記録の規則の数は誤り。diagnose が挙げた規則のうち sonarjs/cognitive-complexity 以外をすべて有効にした |
| 2026-12-14 | ecde20ec | deferred | sonarjs/cognitive-complexity | eslint-plugin-sonarjs を入れていない。入れるかは別に決める |
| 2026-12-14 | ecde20ec | deferred | noPropertyAccessFromIndexSignature | 有効にすると型エラー 3 件。同上 |
| 2026-12-14 | ecde20ec | deferred | noUncheckedIndexedAccess | 有効にすると型エラー 26 件。型エラーには据え置きの仕組みがないので、直してから別の PR で有効にする |
| 2026-12-14 | ecde20ec | note |  | 型を見る lint 規則 16 個と、費用 0 の型設定 6 個を有効にした。no-floating-promises は node:test の test()/describe() を安全な呼び出しとして登録（94 件はすべてこれ）。上限は 0 |

## Notes

<!-- ever-better:notes:start -->
_Anything written between these markers survives a re-render._
<!-- ever-better:notes:end -->

# tadashi-kun

## 確認の手順

変更のあとはこの順に走らせ、それぞれ終了値で判定する（`| tail` などでつなぐと最後の段の終了値しか残らない）。

```
yarn format && yarn lint && yarn typecheck && yarn build && yarn test
```

- `yarn build` は `src/` だけ（`tsconfig.build.json`）。`test/` の型は `yarn typecheck` でしか見ない。
- CI は lint・typecheck・build を ubuntu で一度、test を ubuntu・windows・macos で走らせる。Lean を入れているのは ubuntu だけ。

## テスト

- `test/test_*.ts` に置き、`node:test` で走らせる（`tsx` 経由）。共通の道具は `test/helpers.ts`。
- 言語モデルは呼ばない（偽の応答を使う）。API キーなしで通ること。
- Lean があれば生成した証明を本当に検査し、なければ飛ばす。手元で Lean の検査まで通したいときは `~/.elan/bin/lean` か `TADASHI_LEAN` を用意する。
- 乱数の試験は種を表示する。`TADASHI_TEST_SEED=<種> yarn test` で再現できる。
- `yarn eval` は本物の言語モデルで `eval/cases/` の例を調べ、正解と比べる（CI では走らせない）。読み取りや質問・式の作り方を変えたら、前後で走らせて比べる。

## 層の分け方

- `src/core/` は純粋関数だけ（fs・ネットワーク・時計・プロセスを使わない）。`tadashi-kun/browser` としてブラウザ向けにも公開しているので、ここに Node の API を持ち込むと壊れる。
- 外とのやりとりは `src/node/` に置く。

## 緩めてはいけないところ

- Lean の判定は終了値 0 だけで通さない。`sorry` があっても 0 で終わるため、`#print axioms` の一覧まで見ている（`src/core/leanOutput.ts`）。
- 規則の仮定は `∀ t : Entity, …` と型を書く。述語を一つも含まない規則で型が推論できなくなるため。
- TypeScript は 6 系に固定している。`typescript-eslint` が 7 系に対応するまで上げない。

## 生成物・手で触らないもの

- `lib/` は `yarn build` の出力。
- `QUALITY.md`・`.ever-better/state.json`・`eslint-suppressions.json` は ever-better が書く。手で直さない。
- `examples/*.tadashi.json` は同梱の例。`ask`・`formalize` を直接かけると上書きされるので、試すときはコピーしてから使う。

## ever-better

- lint の違反数の上限は `eslint-suppressions.json` にある。CI の `ever-better check` は、上限を超える違反が出ると落ちる。
- 違反を直したら `ever-better prune` で上限を下げる。`freeze` をもう一度走らせて上限を上げない。

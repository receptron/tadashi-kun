# リポジトリ用の CLAUDE.md を追加する

issue: #3

## なぜ

ever-better で品質の道具を整える。`ever-better diagnose` はエージェント向けの指示ファイルがないことを最初の不足として挙げた。以後の段階（bootstrap・freeze・drain）はエージェントが指示を読んで進めるので、コードからは読み取れない約束を先に書く。

## 書くこと

- 確認の手順（format → lint → typecheck → build → test）と、終了値で判定すること
- テストの置き場所、言語モデルを呼ばないこと、Lean がないときは飛ばすこと、乱数の種の再現
- `src/core` は純粋関数だけ（ブラウザ向けにも公開しているため）
- 緩めてはいけない判定（Lean の公理の一覧、`∀ t : Entity` の型、TypeScript 6 系の固定）と、その理由
- 生成物（`lib/`、ever-better が書く 3 つのファイル、例の `.tadashi.json`）

## 書かないこと

グローバルの CLAUDE.md にある一般的な約束は繰り返さない。

## このあと（別の PR）

1. bootstrap: 秘密情報の検査を入れる
2. freeze: 型を見る lint 規則を入れて、今の違反数を上限として記録する
3. CI で `ever-better check` を走らせる

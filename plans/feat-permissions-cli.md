# --permissions を check・formalize・verify につなぐ（#193 の三つ目の後半）

## ねらい

前半（#203）で作った許可の読み取りと保存を、`--permissions` で使えるようにする。ふだんの検査の結果・保存・終了値は変えず、付けないときは前と同じに動く。決めたことと Codex との相談は #193 のコメントにある。

## 作るもの

- `src/node/permissionsWiring.ts`: `--permissions` を check・formalize・verify 以外で止める（ファイルを読む前）。付けたときだけ、ふだんの段のあとで動く手順を `Deps.permissions` に入れる。言語モデルは送るときになって初めて選ぶ。
- `src/node/permissionsStep.ts`: この実行が最後に保存した文字列（書かなかったときは読み込んだもの）を、次の実行と同じように読み直して判断する。
  - 使える保存があれば送らずに調べる（formalize は数だけ）。
  - なければ、verify と `--no-llm` は理由と手がかりを出すだけ。指紋のない古い保存と、式を作ったときと同じ文章だと確かめられないときも送らない。
  - check と formalize は読み取りを申し出て、そろったときだけ保存し、保存したものと同じ形で調べる。
  - ふだんの検査が終わらなかったとき（終了値 2）は調べない。何が起きても投げずに出すだけにし、終了値を守る。
- `src/node/permissionsExtract.ts`: 式を作るときと同じ区切り・答えの割り振りで依頼を作り、それから表示も作る。自動で選んだ claude・codex に `--yes` で渡さない。ほかの問い合わせとは別に聞き、断ったら何も送らない（ふだんの取りやめの戻し方は通らない）。一つでも失敗したら全体を捨てる。
- `src/core/permissionPreview.ts`: 送る内容を見せる行（送るものから作る）。
- `src/core/permissionReport.ts`: 「見つかりませんでした」に調べた範囲の文を足す。知らせの文をまとめる。
- `src/node/llmChoice.ts`: `permissionsGate`（材料は「条文・質問と答え・述語の一覧」）。
- `src/node/cli.ts`: 二つの道（ふだんの段と変わった条文の確かめ直し）の、ふだんの保存と読み戻しのあとに呼ぶだけ。
- 説明書: `src/node/usage.ts`・README・`docs/guide.md`・`docs/reference.md`。

## 試験

- `test/test_permissionsStep.ts`: 偽の依存で、使える保存・送らない場合・断る・自動の claude と `--yes`・保存の失敗・二つの区切りの二つ目の失敗。
- `test/test_cliPermissions.ts`: 付けたとき・付けないときを並べ、終了値 0・1・2・3、画面の前半、ふだんの依頼、保存（許可の欄のほか）が同じこと。新しい文章で式を作ったあとにも読み取ること。
- `test/test_cliPermissionsFlow.ts`: 二度目は送らない・verify は保存から調べる、文章を変えたあと（全体を読み直す・`--no-llm` では古いと出す）、二つの区切りの二つ目で失敗したあと verify は送らない、断る、自動で選んだ agent と `--yes`、読み取り中に答えのファイルが変わる。
- `test/test_permissionExtractionPrompt.ts`: #203 で残した、指示文の一文・二つの答え（一つは二つの条文を名指し）の往復・二つの区切りの新しい述語二つをまとめた全体。
- 上の判定を一つずつ壊して、試験が落ちることを確かめた（壊し方は PR に書く）。

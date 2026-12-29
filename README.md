# tadashi-kun（ただし君）

規程やルール、契約書・手順書・仕様書・お知らせなどの文章を読んで、**曖昧なところを質問**し、**矛盾を探して**、見つけた矛盾（または矛盾がないこと）を **Lean 4 で証明として確かめる** コマンドです。

- 説明のサイト: https://receptron.github.io/tadashi-kun/ （プログラムを書かない方向けに、何ができるか・使い方の例・よくある質問をまとめています）
- プログラムを書いたことがない方は、[はじめての方へ](https://github.com/receptron/tadashi-kun/blob/main/docs/guide.md) から読んでください。できること、用意するもの、使い方、結果の読み方を順に説明しています。
- 読める文章と読めない文章、保存と使い回しなどの細かい決まりは、[細かい決まり](https://github.com/receptron/tadashi-kun/blob/main/docs/reference.md) にまとめています。

```
$ tadashi-kun check 出張規程.txt
ファイルから読み取った条文（5 件）:
  第1条 出張する場合は、事前に申請する。
  第2条 承認は、申請された出張に対してだけ行う。
  ...
文章の種類: 規程（言葉の手がかりから判断しました）
この条文を言語モデルに送って進めますか？ [Y/n]: y
曖昧な箇所が 6 つあります。

（1/6） [第1条] 「申請する」のは誰ですか？
  （誰がするかを確かめられない）
    1. 会社
    2. 本人
    3. その他（自分で書く）
  番号を選んでください: 2
...
Lean で結果を確かめています……

結果: 式にした範囲で、矛盾が 1 件見つかりました。
この結果は Lean でも確かめました。

矛盾 1: 前提「日帰りの出張が少なくとも一件ある」のもとで、次の式は同時に成り立ちません。
  第2条（rule2）: 出張について「承認されている」が成り立つならば、…
  ...
  この矛盾を示すのに、第1条（rule1）は要りません。

Lean: 検査を通りました（sorry なし、標準の公理だけ）。
```

## 流れ

`check` は、次の三つを続けて行います。それぞれを一つずつ実行することもできます。

1. **ask** — 二通りに読める言い回しを見つけて、質問します。答えは `<名前>.tadashi.json` に保存します。
2. **formalize** — 本文と答えから、言語モデルが論理式を作ります（「交通費が3万円を超える」のような、一つの量と整数の比較も式にします）。それを日本語に読み戻して見せるので、読み方が合っているかを人が確かめます。
3. **verify** — 論理式の矛盾を探し、その結果を Lean 4 で確かめます。この段階では言語モデルを使いません。

`rewrite` は、`check` を終えた文章について、答えと矛盾をもとに書き直し案を作り、続けて書き直し案を `check` します。

言語モデルに条文を送る前に、読み取った条文の一覧（変わった条文だけを確かめ直すときは、確かめ直す行）を出して「この条文を言語モデルに送って進めますか？」と聞きます。保存済みの答えと論理式があれば使い回し、文章が変わっていればそれを知らせてやり直します。詳しくは [細かい決まり](https://github.com/receptron/tadashi-kun/blob/main/docs/reference.md) を見てください。

## 入れ方

Node.js 24 以上が要ります。確認用の Lean 4 は無くても動きます（無いときは確認を省いて、そう表示します）。

```
npm install -g tadashi-kun
# または入れずに: npx tadashi-kun verify <ファイル>
```

手元で作る場合:

```
git clone https://github.com/receptron/tadashi-kun.git
cd tadashi-kun
yarn install && yarn build
yarn link   # tadashi-kun コマンドとして使う場合
```

Lean 4 は [elan](https://lean-lang.org/install/) で入れます（Mathlib は要りません）。`--lean` で指定したパス、環境変数 `TADASHI_LEAN`、`~/.elan/bin/lean`、`PATH` 上の `lean` の順に探します。

## 言語モデル

`--llm` で選びます（既定は `auto`）。

| 指定 | 使うもの | 準備 |
| --- | --- | --- |
| `api` | Claude API（`@anthropic-ai/sdk`） | `ant auth login`、または `ANTHROPIC_API_KEY` か `ANTHROPIC_AUTH_TOKEN` を設定 |
| `claude` | Claude Code の `claude -p` | `claude` コマンドが使えること |
| `openai` | OpenAI API（`openai`。既定のモデルは `gpt-6.3-astra`） | `OPENAI_API_KEY` を設定。互換の接続先を使うときは `OPENAI_BASE_URL` も |
| `codex` | Codex の `codex exec` | `codex` コマンドが使えること（`codex login` など） |
| `auto` | Claude を先に探す。`ANTHROPIC_API_KEY` か `ANTHROPIC_AUTH_TOKEN` があれば `api`、なければ `claude`。どちらも無ければ、`OPENAI_API_KEY` があれば `openai`、なければ `codex`（`ant auth login` だけでは `api` を選ばない）。`claude` と `codex` は、このコンピューターのファイルを読める道具として動くので、信頼できない文章では `api` か `openai` を指定する。`claude` か `codex` が自動で選ばれたときは送る前に知らせ、`--yes` のときは止まる（使うなら `--llm claude`／`--llm codex` を明示） | — |

`OPENAI_BASE_URL` で、OpenAI と同じ形で答える別の接続先（手元の言語モデルなど）を指せます。OpenAI の Responses API（`POST /responses`）と、決まった形の答え（JSON スキーマ）に対応している接続先が前提です。互換の接続先での動きは確かめていません。

`--no-llm` を付けると言語モデルを使いません。`ask` は辞書で拾った質問をそのまま出します。`formalize` と `check` は言語モデルが要ります（`check` は、作り終えた論理式が保存されていて、保存したときから文章が変わっていないか、行を消しただけでほかに確かめ直す行がなければ、言語モデルなしで調べられます。`--examples` の例は、読み方が保存されていれば言語モデルなしで確かめられます）。

## 使い方

```
tadashi-kun doctor [--llm …] [--lean <パス>]   調べるのに要るものがそろっているかを確かめる（ファイルは要らない）
tadashi-kun check <文章>        ask → formalize → verify
tadashi-kun ask <文章>
tadashi-kun formalize <文章>
tadashi-kun verify <文章 または .tadashi.json>
tadashi-kun rewrite <文章>      答えと矛盾をもとに書き直し案を作り、続けて書き直し案を check する

  --llm auto|api|claude|openai|codex   --model <名前>   --no-llm
  --lean <パス>   --no-lean   --lean-out <ファイル>（rewrite では使えない）
  --examples <ファイル>   「場面 → 結果」の例を規則で確かめる（check だけ）
  --pairs                 条件つきの規則を二つずつ組み合わせた場面も調べ、同時に効くと矛盾する組を警告に出す（check と verify。結果と終了値には数えない）
  --read-back             式を日本語に読み戻し、元の条文と同じ意味かを言語モデルに比べさせて、違いを警告に出す（check だけ。結果と終了値には数えない。答えは保存せず、付けるたびに送る）
  --permissions           条文と答えから「してもよい」という許可を読み取って保存し、規則とぶつかる許可を警告に出す（結果と終了値には数えない。check は、使える保存がなければ文章全体を区切りごとに送って読み取る。formalize は読み取って数だけ出す。verify は送らずに保存したものだけで調べる）
  --readings <回数>       式に直すとき、同じ条文を何回か（回数は一つ目を含める）式に直させて条文ごとに読み比べ、読み方が分かれた条文を質問にする（check と formalize。送る前に増える問い合わせの回数を見せて聞く。--yes では一つ目の読みを使い、分かれた条文を警告に出す）
  --yes                   質問に最初の候補で答え、確認を「はい」にする（全部やり直すときに捨てる答え・読み方・途中の作業があれば止まる。変わった条文だけを確かめ直すときは止まらず、その行の答えは捨てて新しく作った質問に答える。`--llm` を付けずに claude か codex が選ばれたときは、条文を送る前に止まる）
```

文章を直してから `check` すると、変わった条文だけを確かめ直します（言葉を定める条文を変えたときなどは、全部やり直します）。規程と答えのファイル（`.tadashi.json`）を git で一緒に管理すれば、CI で調べられます。手順とサンプルは [CI で調べる](https://github.com/receptron/tadashi-kun/blob/main/docs/reference.md#ci-で調べる) にあります。

終了値:

| 終了値 | 意味 |
| --- | --- |
| 0 | 矛盾なし（式にした規則が一つもなく、調べるものがなかったときも 0）。`doctor` は × が無いとき |
| 1 | 矛盾あり |
| 2 | エラー・Lean の検査に失敗・`--examples` の例を確かめられない・`check` や `rewrite` の取りやめ。`doctor` は × があるとき |
| 3 | 矛盾は無いが、`--examples` の例に合わないものがある |

読める文章は、テキスト・Markdown・Web ページ（HTML）・Word（`.docx`）・PDF です。`.doc`・Excel・PowerPoint などは、保存し直すよう伝えて止まります。Word や PDF でも、文字が抜けるおそれのあるファイルは止まります。どんなときに止まるかは [細かい決まり](https://github.com/receptron/tadashi-kun/blob/main/docs/reference.md) を見てください。

試すなら、論理式まで入った例があります（言語モデルなしで動きます）。`examples/` はリポジトリと npm パッケージの両方に入っています。

```
tadashi-kun verify examples/出張規程.tadashi.json          # 矛盾あり（終了値 1）
tadashi-kun verify examples/出張規程-修正版.tadashi.json   # 矛盾なし（終了値 0）
```

「こうなるはず」という例を書いたファイルで、規則がそのとおりかも確かめられます（例の読み方も保存してあるので、言語モデルなしで動きます。書き方は [例で確かめる](https://github.com/receptron/tadashi-kun/blob/main/docs/guide.md#例で確かめる)）。

```
tadashi-kun check examples/出張規程-修正版.txt --examples examples/出張規程.例.txt --no-llm
```

## Lean の検査で「通った」とみなす条件

終了値が 0、エラー行がない、`sorry` の警告がない、そして `#print axioms` の結果が標準の公理（`propext`、`Classical.choice`、`Quot.sound`）だけであること。`sorry` で穴を開けた証明でも Lean は終了値 0 で終わるので、公理の一覧まで見ています。

## 扱えないこと

- 論理式は「一つの対象についての性質」だけです。数量は、一つの量と整数の比較（「3日以上」「3万円を超える」）だけ表せます。「AさんがBさんに申請する」のような二者の関係、量どうしの比較や合計、小数、日付の計算、時間の前後は表せません。言語モデルが表せなかったと知らせた点は `limitations` に書かれ、formalize のときに表示されます。知らせなかった点は表示されないので、読み戻した日本語と見比べてください。
- 「してもよい」（許可）は論理式に入れず、`limitations` に回すよう言語モデルに伝えています。許可が規則とぶつからないかは、`--permissions` で別に調べます（警告だけです）。
- 矛盾が見つかったとき、それが文章の矛盾か、読み方（論理式）の誤りかは人が判断します。読み戻した日本語を確かめるのはそのためです。
- 述語や条文が多すぎて組み合わせを調べ終えられないときは、検査を終えずに止まります。文書を分けて検査すると、分けた部分どうしにまたがる矛盾は見つけられません。

## 開発

```
yarn format && yarn lint && yarn typecheck && yarn build && yarn test
```

テストは言語モデルを呼びません（偽の応答を使います）。Lean が入っていれば生成した証明を実際に検査し、なければその部分を飛ばします。乱数で作る規則の試験は種を表示するので、`TADASHI_TEST_SEED=<種> yarn test` で再現できます。

矛盾を見つける力は `yarn eval` で測ります。`eval/cases/` の正解付きの例を、言語モデルを使って `check --yes --no-lean` で一つずつ調べ、例ごとに「当たり・質問で当たり・見逃し・別の矛盾・誤検出」と合計を出します（「質問で当たり」は、正解の条文を全部含む矛盾は無かったが、正解の条文を全部挙げた質問が一つあったもの。`--yes` は最初の候補で答えるので、その答えで矛盾が解けることがある）。`--llm`・`--model` は `check` と同じで、`--runs <回数>` で同じ例を何回か通し、`--out <ファイル>` で結果を JSON に書きます。例の名前を並べると、その例だけを調べます。言語モデルを使うので CI では走らせません。正解に許可の欄がある例は `--permissions` を付けて走らせ、許可と禁止のぶつかりを「当たり・見逃し・誤検出・別のぶつかり・表せなかった・あいまい」と「許可の合計」で別に出します。正解の `lines` は許可の条文を先頭に書きます。「表せなかった」は、その許可の条文に式に表せないものとして外した印があり、調べられなかったもの。同じ条文に別の許可もあって、どれが外されたか分からなければ「あいまい」です。`check` が場面を調べきれなかったときや、調べる場面が作れない許可があったときは、判定は変えずに注意を出します。例の出典と足し方は `eval/SOURCES.md` にあります。

## ライセンス

MIT

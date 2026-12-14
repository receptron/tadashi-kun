# tadashi-kun（ただし君）

規程やルールの文章を読んで、**曖昧なところを質問**し、**矛盾を探して**、見つけた矛盾（または矛盾がないこと）を **Lean 4 で証明として確かめる** コマンドです。

プログラムを書いたことがない方は、[はじめての方へ](docs/guide.md) から読んでください。できること、用意するもの、使い方、結果の読み方を順に説明しています。

```
$ tadashi-kun check 出張規程.txt
曖昧な箇所が 3 つあります。
[第1条] 誰が申請しますか？
    1. 社員
    2. 会社
    ...
矛盾 1: 前提「日帰りの出張が少なくとも一件ある」のもとで、次の条文は同時に成り立ちません。
  [第2条 rule2] 出張について「事前に申請されている」が成り立たないならば、…
  ...
  この矛盾を示すのに、第1条（rule1）は要りません。
Lean 4 での確認: 通りました（conflict_1）
```

## 流れ

1. **ask** — 形態素解析（kuromoji）で「主語がない」「申請先がない」「原則として」「ただし」などを拾い、言語モデルが質問に整えます。答えは `<名前>.tadashi.json` に保存されます。
2. **formalize** — 本文と答えから、言語モデルが論理式（「どの出張も、AならばB」の形）を作ります。それを日本語に読み戻して見せるので、読み方が合っているかを人が確かめます。違えば直したい点を書くと作り直します。
3. **verify** — 論理式の総当たりで矛盾を探し、矛盾に要る最小の条文の組を出します。矛盾があれば「矛盾する」ことの証明を、なければ「全部を同時に満たす例がある」ことの証明を Lean 4 のファイルにして検査します。この段階では言語モデルを使いません。

`check` は 1〜3 を続けて行います。保存済みの答えと論理式があればそれを使い回します。答えや論理式を作ったあとに文章の条文が変わっていたら、それを知らせて質問からやり直します。捨てる前に確認し、取りやめたら終了値 2 で終わります。`--yes` のときは、捨てるものがあれば上書きせずに止まります。`verify` は、文章が変わっていれば、結果が前の文章についてのものだと注意を出します。

比べるために、保存ファイルには条文の指紋（`sourceDigest`）だけを足します。ただし、保存した論理式には条文の原文が含まれます。指紋のない古い保存ファイルや、文章のファイルが見つからないときは、変わったかどうかがわからないので、今までどおり使い回します。

## 入れ方

Node.js 24 以上と、確認用に Lean 4 が要ります。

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

Lean 4 は [elan](https://lean-lang.org/install/) で入れます（Mathlib は要りません）。`~/.elan/bin/lean`、環境変数 `TADASHI_LEAN`、`PATH` 上の `lean` の順に探します。

## 言語モデル

`--llm` で選びます（既定は `auto`）。

| 指定 | 使うもの | 準備 |
| --- | --- | --- |
| `api` | Claude API（`@anthropic-ai/sdk`） | `ant auth login`、または `ANTHROPIC_API_KEY` を設定 |
| `claude` | Claude Code の `claude -p` | `claude` コマンドが使えること |
| `auto` | 認証情報があれば `api`、なければ `claude` | — |

`--no-llm` を付けると言語モデルを使いません。`ask` は辞書で拾った質問をそのまま出します。`formalize` は言語モデルが要ります。

## 使い方

```
tadashi-kun check <文章>        ask → formalize → verify
tadashi-kun ask <文章>
tadashi-kun formalize <文章>
tadashi-kun verify <文章 または .tadashi.json>

  --llm auto|api|claude   --model <名前>   --no-llm
  --lean <パス>   --no-lean   --lean-out <ファイル>
  --yes                   質問に最初の候補で答え、確認を「はい」にする（保存済みのものを捨てる場面では止まる）
```

終了値は、矛盾なし 0、矛盾あり 1、エラー・Lean の検査に失敗・`check` の取りやめ 2 です。

試すなら、論理式まで入った例があります（言語モデルなしで動きます）。`examples/` はリポジトリと npm パッケージの両方に入っています。

```
tadashi-kun verify examples/出張規程.tadashi.json          # 矛盾あり（終了値 1）
tadashi-kun verify examples/出張規程-修正版.tadashi.json   # 矛盾なし（終了値 0）
```

## Lean の検査で「通った」とみなす条件

終了値が 0、エラー行がない、`sorry` の警告がない、そして `#print axioms` の結果が標準の公理（`propext`、`Classical.choice`、`Quot.sound`）だけであること。`sorry` で穴を開けた証明でも Lean は終了値 0 で終わるので、公理の一覧まで見ています。

## 扱えないこと

- 論理式は「一つの対象についての性質」だけです。「AさんがBさんに申請する」のような二者の関係、数量（「3日以上」）、時間の前後は表せません。言語モデルが表せなかった点は `limitations` に書かれ、formalize のときに表示されます。
- 「してもよい」（許可）は論理式に入れず、`limitations` に回します。
- 矛盾が見つかったとき、それが文章の矛盾か、読み方（論理式）の誤りかは人が判断します。読み戻した日本語を確かめるのはそのためです。

## 開発

```
yarn format && yarn lint && yarn typecheck && yarn build && yarn test
```

テストは言語モデルを呼びません（偽の応答を使います）。Lean が入っていれば生成した証明を実際に検査し、なければその部分を飛ばします。乱数で作る規則の試験は種を表示するので、`TADASHI_TEST_SEED=<種> yarn test` で再現できます。

## ライセンス

MIT

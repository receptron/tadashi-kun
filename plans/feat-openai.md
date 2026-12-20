# OpenAI（API と Codex）でも使えるようにする

issue: #106

## 目的

条文を式にする言語モデルとして、Claude（Anthropic の API・`claude -p`）に加えて、OpenAI の API と Codex の `codex exec` を選べるようにする。

## 決めたこと

- `--llm` に `openai`（OpenAI API）と `codex`（`codex exec`）を足す。今の `api`・`claude` はそのまま。
- `auto` は Claude を優先する。順は Anthropic の鍵 → `claude` コマンド → `OPENAI_API_KEY` → `codex` コマンド。今 `auto` で決まる結果は変えない。
- OpenAI API の既定のモデルは `gpt-6.3-astra`。`--model` で変えられる。
- 接続先は `OPENAI_BASE_URL`（`openai` パッケージが読む既定の変数）で変えられる。確かめるのは OpenAI 本体だけで、互換の接続先は決まった形の出力に対応していることが前提。

## 作り

- `src/core/backend.ts`（純粋関数）
  - `BackendName` に `openai`・`codex` を足す。
  - コマンドがあるかは、`chooseBackend` に関数で渡す。要るときだけ調べる（`codex --version` は Claude が見つからなかったときだけ動かす）。
  - `OPENAI_API_KEY` があるかを見る関数を足す。
- `src/core/apiFailure.ts`
  - 失敗の文を、Anthropic と OpenAI で分ける（見出しの「Claude API」と、認証情報・接続先の助言）。
- `src/node/llmOpenAi.ts`
  - `client.responses.parse` と `zodTextFormat`（`openai/helpers/zod`）。指示は `instructions`、本文は `input`。
  - 拒否は応答の中の `refusal` で見る。決まった形として読めないとき（`output_parsed` が無い）は、今の Claude と同じ文を出す。
  - SDK の記録は、今の Claude と同じく、制御文字を見える形にしてから出す。
- `src/node/llmCodex.ts`
  - `codex exec` に、指示を標準入力で渡す。`--output-schema` にスキーマ、`-o` に最後の答えのファイルを指す。
  - `--sandbox read-only`・`--ephemeral`・`--skip-git-repo-check`、作業場所は空の一時ディレクトリ（`-C`）。今いるディレクトリのファイルを読ませないため。
  - 答えが形に合わないときは、理由を添えて一度だけ聞き直す（今の `claude -p` と同じ）。
- `src/node/llm.ts`: `createGenerator` が四つを選ぶ。
- `src/core/doctor.ts`・`src/node/cli.ts`: 選び方・説明・エラーの文を直す。

## 確かめること

- 三つのスキーマ（質問・式・書き直し）を `zodTextFormat` に通し、OpenAI の決まりに合うことを試験にする。
- `chooseBackend` を、鍵とコマンドのあり・なしの全部の組み合わせで確かめる。`api`・`claude` だけだったときの結果が変わらないことも確かめる。
- OpenAI API は偽の応答（SDK の `fetch` を差し替える）、Codex は偽の `codex` コマンドで確かめる。鍵なしで通る。
- 手元で `codex exec` を一度通しで動かす。OpenAI API は鍵が無ければ動かさず、そう書く。

## 扱わないこと

- 言語モデルによって読み方が違うこと（読み戻しを人が確かめる仕組みはそのまま）。
- 互換の接続先ごとの動作確認。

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
  - `client.responses.create` に `zodTextFormat`（`openai/helpers/zod`）の形を付けて送り、本文は生のまま受け取る（SDK の `parse` は形の合わない答えで先に例外を出し、理由を見られないため）。指示は `instructions`、本文は `input`。
  - 応答の読み取りは `src/core/openAiResponse.ts` の純粋関数にする（拒否・失敗・途中で切れた・読めない・答え）。答えは全体が一つの JSON であることを求める（`parseWholeAnswer`）。
  - 本文を読み終えるまでを覆う自前の期限を持つ。接続先は `src/core/openAiBaseUrl.ts` で判定し、http(s) で利用者名・パスワードを含まないものだけを使う。
  - 渡された env を設定として使い、`process.env` にあるカスタムヘッダー・organization・project は送らない（`src/core/openAiHeaders.ts`）。
- 端末に出す文
  - SDK のログ行は、メッセージ本文だけを出し、中の URL は宛先と道筋までに切る（`src/core/sdkLogLine.ts`）。
  - 端末に出す文からは、鍵・URL の利用者名とクエリ・カスタムヘッダーの値を、書き方（パーセント符号化など）によらず伏せる（`src/core/secrets.ts`）。伏せるのは画面だけで、送る条文は原文のまま。そのときは一覧のあとにそう出す。
  - 文字列を探して伏せるやり方には限りがあり、残りは #108 に回した。
- `src/node/llmCodex.ts`
  - `codex exec` に、指示を標準入力で渡す。`--output-schema` にスキーマ、`-o` に最後の答えのファイルを指す。
  - `--sandbox read-only`・`--ephemeral`・`--skip-git-repo-check`、作業場所は空の一時ディレクトリ（`-C`）。今いるディレクトリのファイルを読ませないため。
  - 答えが形に合わないときは、理由を添えて一度だけ聞き直す（今の `claude -p` と同じ）。聞き直しの文と実行は claude と共通にする（`src/node/commandAnswer.ts`・`src/node/commandRun.ts`）。
  - 一時ディレクトリは、正常終了・失敗・Ctrl+C・SIGTERM のどれでも消す（`src/node/exitCleanup.ts`）。ただし君が終わるときに動いているコマンドは止める。
  - 作業場所を移すため、`PATH` に相対の項目があると、確かめた codex と動かす codex が違うことがある。`PATH` を書き換える直しは三度続けて新しい穴が見つかったので入れず、#108 に回した。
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

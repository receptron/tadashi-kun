# claude コマンドに答えの形を渡す（#175）

## 決めたこと（Codex と相談、#175 のコメントに記録）

- Windows 以外では、答えの形を `--json-schema` で渡し、`structured_output` だけを形の検査にかける。答えの文（`result`）から JSON を探さない。
- Windows は cmd.exe を通るので、JSON を引数で安全に渡せない。今の読み方（指示の文で形を伝え、答えの文から JSON を取り出す）のまま。
- 古い claude コマンド: 終了値で失敗し、エラーの文が `--json-schema` を知らないオプションだと言うときだけ、渡さずにもう一度送り、その生成器の中で覚える（問い直しの回数に数えない）。形が正しくないというエラーでは戻らない。
- どちらの読み方を使うかは、実際に渡したかどうかで決める（出力の中身から推しはからない）。
- 答えの形を渡したときは、`is_error` や断り（`stop_reason` が `refusal`）は問い直さずに止める（ほかの欄の形が崩れていても止める）。答えの文から読む道では今までどおり。形に合わない・`structured_output` が無いときは、今までどおり一度だけ問い直す。
- 指示の文の中の形の説明は残す（両方で送る）。

## 実装

- `src/core/claudeCommand.ts`: 引数を組む `claudeArgs`、知らないオプションだと言っているかを見る `rejectsJsonSchemaOption`（どちらも純粋な関数）。
- `src/core/claudeOutput.ts`: `parseClaudeStructuredOutput`。
- `src/node/llm.ts`: `askClaude`（渡すかどうかと古いコマンドへの切り替え）、`readClaudeReply`（使った方で読む）。
- 偽の claude コマンドは、`--json-schema` があるときだけ `structured_output` を返す（`test/cliFakes.ts` の `claudeReplyLine`）。

## 試験

- `test/test_claudeCommand.ts`: 引数、知らないオプションの見分け（形が正しくないというエラー・ほかのオプション・時間切れ・起動できないは戻らない）、`structured_output` の読み方（`result` を見ない、失敗と断り、形に合わない）。
- `test/test_llmClaude.ts`: 形を渡し `structured_output` を `result` より優先する、形に合わなければ理由を付けて一度だけ問い直す、`structured_output` が無ければ `result` を見ない、失敗は問い直さない、古いコマンドでは一度だけ切り替えて覚える、形が正しくないというエラーでは切り替えない。

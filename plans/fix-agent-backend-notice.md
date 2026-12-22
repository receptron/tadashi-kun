# 自動で手元のエージェントを選んだときの確認（#111）

## 問題

`--llm` を付けないと、API の認証情報が無い環境では `claude`（Claude Code）か `codex`（Codex）が選ばれる。どちらもファイルを読める道具で、条文は指示の一部として渡る。利用者が気づかないまま使うことがあり、`--yes` では送る前の確認も「はい」になる。

## 決めたこと（issue の案 1）

- 自動（`auto`）で claude か codex に決まったとき、初めて送る直前に、そのことと避け方を一行で知らせる。
- `--yes` と一緒のときは、知らせても読む人がいないので、送る直前に止める（終了値 2）。使うなら `--llm claude`／`--llm codex` を明示する。
- 明示して選んだとき、API を使うとき、何も送らない実行では、知らせも止めもしない。CI の例は `--llm api` を明示しているので変わらない。

## 変える場所

- `src/core/agentGate.ts`: 選び方・選ばれたもの・`--yes` から、何もしない／知らせる／止めるを決める純粋関数。
- `src/node/cli.ts`: 送る前の確認（`askedBeforeFirstSend`）の中で、知らせるか止める。
- 説明書: `docs/guide.md`・`docs/reference.md`・`README.md`。
- 試験: `test/test_agentGate.ts`（全部の組み合わせ）、`test/test_cliAgentGate.ts`（偽の claude で、知らせる・止める・明示なら使う・送らないなら止めない）。

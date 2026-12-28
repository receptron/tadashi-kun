# claude コマンドに渡す答えの形から `$schema` を外す（#219）

## 困っていること

`z.toJSONSchema` は答えの形の先頭に `"$schema": "https://json-schema.org/draft/2020-12/schema"` を付ける。新しい Claude Code（2.1.358 で確かめた）は `--json-schema` の値をこの宣言で読もうとして、知らないと断る。このため `--llm claude` は、言語モデルに渡る前に必ず終了値 1 で止まる。断りの文は「知らない引数」ではないので、`--json-schema` を渡さない読み方にも切り替わらない。

## 直し方

- `src/core/` に純粋関数を置き、zod の形から claude に渡す `--json-schema` の値を作る。`z.toJSONSchema` の結果から、いちばん外側の `$schema` の欄だけを外す。入れ子の中の同じ名前の欄（形の `properties` に `$schema` という名前の欄があるときなど）は残す。
- `src/node/llm.ts` の `askClaude` で、その値を渡す。

## 変えないこと

- Codex やコマンドへの依頼文に貼る形（`commandPrompt`）、Anthropic API・OpenAI に渡す形。録ってある指紋も変わらない。
- 版を上げて公開するかは持ち主が決める。

## 確かめ

- claude に渡すどの答えの形でも、値が JSON として読め、`$schema` がなく、ほかは `z.toJSONSchema` の結果と同じこと。
- 入れ子の `$schema` という名前の欄は残ること。
- 試験用の偽の claude が受け取る `--json-schema` に `$schema` がないこと。`$schema` があれば 2.1.358 と同じ文で断る偽の claude が、直す前は落ち、直したあとは通ること。
- 外す処理を消す・どの深さの `$schema` も外す、の二通りに壊して試験が落ちることを確かめる。
- 本物の claude コマンドで、小さな例に `check --llm claude --yes --no-lean` を一度だけ走らせ、断られずに先へ進むことを確かめる。

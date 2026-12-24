# 保存した式で調べた結果にも「式にしなかった条文」を出す（#148）

## 困っていたこと

「式にしなかった条文」は formalize の途中（読み方を確かめるとき）にしか出なかった。説明書が CI に勧める `check --no-llm --yes` や `verify` は保存した式を使うので、調べていない行が見えないまま「矛盾は見つかりませんでした」と出ていた。

## 直し方

- `src/core/coverage.ts` に `describeUnformalized(articles, formalization)` を足す。formalize の途中と同じ判定（`unformalizedArticles`）で、行がなければ空、あれば見出しと行を返す純粋関数。
- `src/core/sourceChange.ts` に `articlesReadFrom(savedDigest, currentText, layout)` を足す。保存した指紋と今の条文が同じときだけ条文を分けて返し、違えば空を返す。条文が変わっていると、どの行がどの式に当たるか決められないため。
- `src/node/pipeline.ts` の `verifyStep` が条文を受け取り、結果のまとめの「式に入れていないこと」の下に一覧を出す。
- `src/node/cli.ts`: 保存した式で調べる道（`verify`・`check --no-llm`）と、変わった行だけを確かめ直す道（`runRecheck`。新しい条文と新しい指紋で比べる）から条文を渡す。

## 確かめ

- 純粋関数の表（空・一覧あり・指紋違い・null・layout 違い）。
- `verifyStep` の出力順（「式に入れていないこと」のあと）と、条文がなければ何も出ないこと。
- CLI: `verify`・`check --no-llm` で出る、条文を変えると出ない、確かめ直しのあと新しい行が出る。
- 結果の変わる配線を一つずつ外すと、それぞれの試験が落ちることを確かめた（確かめ直しで条文の段組みを渡すのをやめても、直前に同じ文章と段組みから指紋を作っているので結果は変わらない）。

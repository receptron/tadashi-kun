# ワークフローの action を SHA で固定し、report の段を結果に響かせない（#24）

PR #8 の Codex レビューで出た、止めない指摘二つ。

## 直し方

- `ever-better.yml` の report の段に `continue-on-error: true` を付ける。`if: always()` は走る条件だけで、起動の失敗（npx の取得失敗など）はジョブを赤にできた。check の段はこれまでどおり結果を決める
- `ci.yml`・`ever-better.yml`・`secret-scan.yml` の `actions/checkout`・`actions/setup-node` を、今のタグが指すコミットの SHA で固定し、版をコメントに残す。major 版は変えない（`ci.yml` は v4 のまま）

## 確かめること

- `actionlint` が通る
- PR の CI で、三つのワークフローがすべて走って通る

## 対象外

- 固定した SHA を自動で上げる仕組み（Dependabot など）は足さない。必要なら別に決める
- `ever-better.yml`・`secret-scan.yml` は ever-better が生成したファイルなので、作り直すと固定が外れる

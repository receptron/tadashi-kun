# Dependabot でワークフローの action の版を上げる（#26）

## なぜ

#25 でワークフローの action をコミットの SHA で固定した。固定した版は、誰かが手で上げない限り古いままになる。

## どうする

- `.github/dependabot.yml` を足し、`github-actions` を週に一度見させる。更新は一つの PR にまとめる
- コミットの接頭辞は、このリポジトリの決まりに合わせて `chore`
- Dependabot は SHA で固定した参照も、横の版のコメントごと上げる

## 対象外

- npm の依存。TypeScript を 6 系に固定しているなど、上げ方を別に決める必要がある

## 確かめること

- 設定が YAML として読め、GitHub の設定の検査（PR の Insights の Dependabot、またはマージ後の Dependabot のジョブ）で誤りが出ない

# ever-better の freeze

issue: #7

## なぜ

今の ESLint 設定は推奨規則だけで、型を見る規則（`no-floating-promises`、`no-unsafe-*` など）が無効だった。このまま freeze すると、上限は意味のある規則の集まりについての数にならない。

## どうする

1. `ever-better diagnose` が無効と報告した規則を、sonarjs 以外すべて有効にする（設定は ever-better の推奨値）
2. `strict` に含まれない型設定のうち、有効にしても型エラーが出ないものを有効にする
3. `ever-better freeze` で今の違反数を上限として記録する
4. `.github/workflows/ever-better.yml`（ever-better の生成器の出力）で、PR ごとに `ever-better check` を走らせる

## 決めたこと

- `no-floating-promises` は、`node:test` の `test`／`describe`／`it`／`suite` を安全な呼び出しとして登録する。これらが返す Promise はテストの実行側が待つため。テストの中の本物の取りこぼしが今も検知されることは、試しのファイルで確かめた
- `noUncheckedIndexedAccess` と `noPropertyAccessFromIndexSignature` は、有効にすると型エラーが出る。型エラーには据え置きの仕組みがないので、直してから別の PR で有効にする
- sonarjs は、プラグインを足すかどうかを別に決める
- 関数の行数の上限は ever-better の推奨値のまま

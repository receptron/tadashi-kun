# gitleaks で秘密情報の混入を検査する

issue: #5

## なぜ

公開リポジトリで npm にも出している。キーが一度コミットされると、消しても履歴とすべてのクローンに残る。直すには鍵の差し替えが要り、コミットでは直らない。

## どうする

- `.github/workflows/secret-scan.yml` を足す。中身は ever-better の生成器（`renderSecretScanWorkflow`）の出力そのまま。
- gitleaks は Action ではなく CLI を使う（Action は Organization だと利用許諾キーが要る）。取得したアーカイブは sha256 で確かめる。
- 履歴全体を読む（`fetch-depth: 0`）。見つかったときは終了値 2、gitleaks が動かなかったときは 1 で、どちらも失敗にする。
- 据え置きは作らない。最初の実行から止める。

## 確かめたこと

- 今の履歴と作業ツリーで gitleaks を走らせ、何も見つからないこと（終了値 0）
- 捨てるクローンに偽の AWS キーをコミットし、終了値 2 で止まること
- 固定した sha256 が、gitleaks の公開しているチェックサム一覧と一致すること

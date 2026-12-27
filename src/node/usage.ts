import { MAX_READINGS, MIN_READINGS } from "../core/readingSplits.js";

export const USAGE = `使い方: tadashi-kun <コマンド> <ファイル> [オプション]

コマンド:
  doctor              使う前に要るものがそろっているかを確かめる（ファイルは要らない。詳しくは doctor --help）
  check <文章>        ask → formalize → verify を続けて行う（文章が変わっていなければ保存済みの答えと論理式を使い回す）
  ask <文章>          曖昧な箇所を拾って質問し、答えを保存する
  formalize <文章>    答えをもとに論理式に直し、読み方を確かめる
  rewrite <文章>      check で集めた答えと見つかった矛盾をもとに書き直し案を作り、続けて書き直し案を check する
  verify <文章>       保存した論理式で矛盾を探し、Lean で確かめる（言語モデルは使わない）

オプション:
  --llm auto|api|claude|openai|codex
                          使う言語モデル（既定: auto。api と claude は Claude、openai と codex は OpenAI）
  --model <名前>          モデル名（api の既定: claude-opus-5-5、openai の既定: gpt-6.3-astra）
  --no-llm                言語モデルを使わない（ask は辞書の質問をそのまま出す。言語モデルで作り終えた質問の途中なら、その続きを聞く）
  --lean <パス>           lean コマンドの場所
  --no-lean               Lean での確認を省く
  --lean-out <ファイル>   作った Lean のファイルを保存する（rewrite では使えない）
  --examples <ファイル>   「場面 → 結果」の例を規則で確かめる（check だけ。一行に一つ）
  --pairs                 条件つきの規則を二つずつ組み合わせた場面も調べ、同時に効くと矛盾する組を警告に出す（check と verify。結果と終了値には数えない）
  --read-back             式を日本語に読み戻し、元の条文と同じ意味かを言語モデルに比べさせて、違いを警告に出す（check だけ。結果と終了値には数えない。毎回送る）
  --permissions           条文と答えから「してもよい」という許可を読み取って保存し、規則とぶつかる許可を警告に出す（結果と終了値には数えない。check は、使える保存がなければ文章全体を区切りごとに送って読み取る。formalize は読み取って数だけ出す。verify は送らずに保存したものだけで調べる）
  --readings <回数>       式に直すとき、区切りごとに同じ条文を何回か（一つ目を含めて ${MIN_READINGS}〜${MAX_READINGS} 回）言語モデルに式に直させ、条文ごとに読み比べて、読み方が分かれた条文を質問にする（check と formalize。問い合わせが増えるので、送る前に聞く。--yes では一つ目の読みを使い、分かれた条文を警告に出す）
  --yes                   質問に最初の候補で答え、確認を「はい」にする（全部やり直すときに捨てる答え・読み方・途中の作業があれば止まる。変わった条文だけを確かめ直すときは止まらず、その行の答えは捨てて新しく作った質問に答える。--llm を付けずに claude か codex が選ばれたときは、条文を送る前に止まる）
  -h, --help              この説明を出す

終了値（doctor 以外）: 0 矛盾なし（調べる規則がない場合も含む） / 1 矛盾あり / 2 エラー、Lean の検査に失敗、例を確かめられない、または check・rewrite の取りやめ / 3 矛盾はないが、--examples の例に合わないものがある`;

export const DOCTOR_USAGE = `使い方: tadashi-kun doctor [--llm auto|api|claude|openai|codex] [--lean <パス>]

使う前に要るもの（Node.js・言語モデル・Lean）がそろっているかを確かめる。ファイルは要らない。
--llm と --lean は、調べるときと同じように選んで確かめる。ほかのオプションは使わない。

終了値: 0 × なし（？ があれば、そこはここでは確かめていない） / 2 × あり`;

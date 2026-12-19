# 文字の中の図形の書き分けで、画像の説明が違う Word を止める（#77）

## 困っていること

文字の中の図形を、互換のための書き分け（`mc:AlternateContent`）で新しい版向け（`mc:Choice`）と古い版向け（`mc:Fallback`）に書くとき、Word は新しい版向けを、mammoth は古い版向けを読む。ただし君は二つの書き分けのテキストボックスの中身だけを比べていて、テキストボックスの外にある画像の説明（代替テキスト）は比べていない。

試し測り（`main` で）: 両方の書き分けに画像を一つずつ置き、新しい版向けの説明を A、古い版向けを B にすると、読み取りは `alt="B"`。A を C に変えても、読み取りの文字も配置の記録も変わらなかった。

## mammoth の読み方（1.13.1、`lib/docx/body-reader.js`）

- DrawingML の画像（`wp:inline`・`wp:anchor` の下の `a:graphic` → `a:graphicData` → `pic:pic` → `pic:blipFill` → `a:blip`）: その図形の最初の `wp:docPr` の `descr`、空白だけなら `title` を説明にする。
- VML の画像（`v:imagedata`）: 関係の番号（`r:id`）があるものだけ読む。説明には `o:title` を使うつもりで書かれているが、`o` の名前空間（`urn:schemas-microsoft-com:office:office`）を mammoth の名前の表が知らないので、説明はいつも空になる（mammoth で変換して確かめた）。
- 書き分けは古い版向けだけを読む。

## 直し方

- `src/core/wordAlternateImages.ts` に純粋関数 `hasAlternateImageDifference(tree)` を置く。書き分けごとに、どの新しい版向けの枝と古い版向けの枝も、mammoth が読む画像の並び（それぞれの説明）が同じであることを確かめる。ない種類の枝は画像のないものとして数える。
- 読める形だけを数え、それ以外は止める（列挙して除くのではなく、読めるものを挙げる）:
  - mammoth が子を読む要素（`wordReadPlaces.ts` の `READS_ALL`・`VML_READS_ALL`）だけをたどる。テキストボックスの中は見ない（中身の比べ方が別にある）。書き分けの中の書き分けは、最初の古い版向けの枝の子をたどる。
  - DrawingML の図形の枠（`wp:inline`・`wp:anchor`）は、mammoth の道筋の上で画像のファイルを指す（`r:embed` か `r:link` が空でない、同じ名前に読む属性は後のもの）`a:blip` を一つずつ、その枠の説明で数える。
  - VML の画像（`v:imagedata`）は、`r:id` があり `o:title` が空のものだけを、説明のない画像として数える。
  - そのほかの場所にある画像（たどらない要素の下、枠の中の道筋の外、ファイルを指さないもの）、説明のある VML の画像、説明（`alt`）のある VML の図形の中の画像は、mammoth が読まないか説明を落とすので、どの枝にあっても止める。
- `src/node/readDocument.ts` の本文・脚注・文末脚注・コメントの確かめで、当たれば `ALTERNATE_STRUCTURE_MESSAGE` で止める。文言に画像の説明を足す。

## 扱わないこと

- 画像そのもの（中身のファイル）の違い。読み取りの文字にも配置の記録にも入らない。
- テキストボックスの中の画像。中身の比べ方で、すでに説明まで比べている。

## 確かめ

- `test/test_wordAlternateImages.ts`: 説明の違い・画像の数と順・空白の `descr` と `title`・厳格な名前空間・ファイルを指さない画像・`r:link` だけの画像・まとめた図形の中の画像・知らない要素の下の画像・VML の画像の `o:title`・`r:id`・図形の `alt`・mammoth が読まない VML の図形・枝の数・書き分けの中の書き分けを、止める側と通す側の両方で試す。読み取りで止まることと、mammoth が VML の画像の説明を読まないことも試す。
- 試し測りで、画像の数と説明が mammoth の変換結果と合うことを確かめた。
- 手元の Word ファイルで、読めるかどうかが main と変わらないことを確かめる。

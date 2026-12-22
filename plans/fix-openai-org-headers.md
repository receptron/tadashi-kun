# 別の env を渡したとき、組織とプロジェクトの番号が送られなくなる（#108 の一つ目）

## 問題

OpenAI の SDK は、`process.env` の `OPENAI_CUSTOM_HEADERS` の見出しを、呼び出し側が別の env を渡しても必ず送る。ただし君はそれを止めるため、`process.env` 側の見出しを null にして消している（`src/core/openAiHeaders.ts`）。

`process.env` の見出しに `OpenAI-Organization`・`OpenAI-Project` があると、この null が、渡した env の `OPENAI_ORG_ID`・`OPENAI_PROJECT_ID` から SDK が付ける同じ名前の見出しまで消す。SDK は組織とプロジェクトの見出しを先に付け、そのあとで与えられた見出しを重ねるため（`node_modules/openai/client.js` の見出しの組み立て）。手元の SDK で、渡した番号が送られないことを確かめた（`test/test_llmOpenAi.ts` に足した試験が、直す前は null を受け取って落ちる）。

## 直し方

- `openAiHeaders` が、渡した env の組織とプロジェクトの番号も受け取る。見出しは `process.env` の見出しを消す（null）→ 渡した番号の見出し → 渡した `OPENAI_CUSTOM_HEADERS` → 最後に鍵、の順に重ねる。番号のあとに渡した見出しを重ねるのは SDK と同じ順。鍵を最後に置くのは SDK と違い、わざとそうしている（SDK では渡した見出しの `Authorization` が鍵に勝つが、渡した鍵を必ず送るため）。
- 渡した `OPENAI_CUSTOM_HEADERS` に同じ名前の見出しがあれば、SDK と同じくそちらを送る。
- 番号を渡していなければ、今までどおり `process.env` の見出しを消すだけ。

## 試験

- `test/test_openAiHeaders.ts`: 番号を渡したとき・渡さないとき・片方だけ・渡した見出しが勝つとき・ほかに何もないとき。
- `test/test_llmOpenAi.ts`: 本物の SDK に偽の fetch を渡し、`process.env` が組織とプロジェクトの見出しを持つときに、渡した番号が届き、渡さなければ何も届かないこと。

## しないこと

#108 のほかの項目（伏せる対象の追加、URL の復号、`PATH` と codex、JSON 検証の重複、SDK のログの試験）は、別の PR にする。

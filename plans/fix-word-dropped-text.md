# Word: refuse text mammoth drops without a warning (#59)

## Problem

mammoth warns about elements it does not know, and tadashi-kun stops on those warnings. But it
silently drops two other kinds of content: the contents of elements it ignores (bookmark start,
proofing marks, run and paragraph properties, …), and children its reader does not look at
(anything but `w:sdtContent` in a content control, an anchor outside a drawing, …). Characters
written straight into a paragraph instead of a `w:t` are dropped too. A crafted file can hide a
clause in any of these places, and tadashi-kun reads on without it.

## Rule (what is permitted)

`src/core/wordReadPlaces.ts` walks each story part (body, footnotes, endnotes, comments) as
mammoth's own XML reader gives it. Instead of listing bad places, it lists where mammoth reads:

- the Word elements whose every child mammoth's body reader reads (paragraph, run, link, table,
  row, cell, insertion, move-to, smart tag, custom XML, object, drawing, picture, text box content,
  content-control content, and the old-style shapes it follows);
- in a content control, only its content; in alternate content, only the fallback;
- text only inside `w:t`, `w:instrText`, `w:delText` and `w:delInstrText`;
- a deletion and a move's old place, which mammoth drops on purpose, as Word does not show them as
  text;
- a drawing's placement numbers;
- Word's own branch of alternate content, which the alternate-content check already compares with
  mammoth's.

Any other non-blank text, and any `w:sym` in a place mammoth does not read, is refused. This
rejects some files Word would show, on purpose: what is not listed fails closed.

## Order

The check runs after mammoth's own warnings, so a file with, say, ruby keeps the message that names
`w:ruby`.

## Tests

- `test/test_wordReadPlaces.ts`: each permitted place passes, and each dropped place from the issue
  (plus properties, content-control properties, a field mark, text inside `w:t`, alternate content
  outside both branches) is refused; the message order; a file Word writes still reads.
- Every real Word file the suite has, plus a local folder of real-world files, reads or is refused
  exactly as before.

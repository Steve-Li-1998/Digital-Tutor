# Notes for working on this project

## The context database uses Node's built-in SQLite

The context of a PDF (`context.db`, see `src/main/store.ts`) is read and written with `node:sqlite`, the SQLite
module built into Node. It was chosen so that the app needs no native module of its own.

Node marks this module as experimental. It works in the Node that Electron 45 ships (24.x), where the main
process loads it without a flag. Its interface may change in a later Node.

When the Electron version is raised:

- Check that `node:sqlite` still loads in the main process and that `DatabaseSync`, `prepare`, `run`, `get`,
  `all`, `exec` and `close` behave as `store.ts` uses them.
- Run `npx vitest run src/main/store.test.ts src/main/session.test.ts`. The tests run on the Node of the
  machine, not on Electron's, so also open a PDF with explanations in the built app once.
- Should the module be removed or changed beyond repair, `store.ts` is the only file that touches it: the
  `Store` class can be put on another SQLite binding without changing what the rest of the app sees.

## What does not scale to very long PDFs

The design fits PDFs of up to a few hundred pages, which is what it is used for (the longest so far have just
under 200). Two things grow with the number of pages and become a problem towards a thousand. Neither is
handled, by decision: do them when PDFs of 400 to 500 pages or more are really used, or opening one has become slow.

### What opens a segment grows by every page

A new segment opens with the summary of every explained page before it (`Session.opening` in
`src/main/session.ts`). A summary is a sentence or two, about 150 tokens. At 200 pages that is some 30,000
tokens, about what a segment's start cost before pages had summaries of their own. At 1000 pages it is some
150,000, and then:

- every new segment writes that much to the cache with its first request, once every `summary.every` pages;
- a model with a small context cannot take it at all;
- the model finds less in a list that long.

Two ways to deal with it, whichever fits better when the time comes:

- sum up the summaries of the earlier pages once more, say every 30 pages into one shorter passage, and keep a
  summary for each page only for the most recent ones;
- open a segment with the summaries of the most recent pages only, and leave the earlier ones to the tool that
  looks at a page (`view_page`).

### Every screenshot is read into memory when a PDF is opened

`Store.load` in `src/main/store.ts` reads every line whole, the `raw` column included, which holds the
screenshot of each page. A context is about 150 KB a page: 30 MB at 200 pages, read and parsed in well under a
second; about 150 MB at 1000 pages, which takes seconds to open and some hundred megabytes of memory.

The database makes the remedy possible: read what the lines say of themselves and their text when the PDF is
opened, and a screenshot only when a request is put together that sends that page.

Telling whether a segment has run out (`Session.lastSent`) goes through the lines in memory as well. That is
cheap at any of these sizes and needs nothing done; should it ever show, group the lines by page first.

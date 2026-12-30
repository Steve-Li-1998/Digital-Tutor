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
- Should the module be removed or changed beyond repair, two files touch it: `store.ts`, where the `Store`
  class can be put on another SQLite binding without changing what the rest of the app sees, and
  `src/main/usage.ts`, which keeps the token usage in a database of its own (`usage.db`, one table).

## Changing what the database holds

The database says its format in the number SQLite keeps for the app in the head of the file
(`PRAGMA user_version`), which is `STORE_VERSION` in `src/main/store.ts`. It holds for all tables at once: the
context, the vectors, and the translation tables, which are named for their languages.

Whenever a table changes (a column added, removed or renamed, a table dropped), or what a column means
changes though its name does not, do both in the same commit:

1. Raise `STORE_VERSION` by one, and say in the comment above it what the new format is.
2. Add the step to `MIGRATIONS` under the number of the format before: the statements that bring a database of
   that format to the new one. The tables named for languages have to be found by their names
   (`translation-…` in `sqlite_master`).

A new table alone needs neither, as long as an app from before it loses nothing by not knowing it: add it to
`SCHEMA`, and opening a database of the current format makes it where it is missing. The tables of the spoken
lessons (`lessons`, `lesson_lines`) came this way. Say so in the comment above `STORE_VERSION`.

Opening a database only makes tables that are missing; it never changes one that is there. So a change to a
table without these two leaves every database made before it unreadable, with nothing to tell the app why. This happened
several times while format 6 was being worked out, before it was released, and the databases of that time
(they name no format) are refused outright.

What the app then does by itself: a database of an earlier format is read-only until the reader has it
converted, and the file as it was is kept in the folder `old` first; until then it is shown as it would be once
converted, read from a copy. One of a later format is read-only. `src/main/store.test.ts` tries all of this
with made-up formats and steps; when the first real step is added, add a test of that step with a database as
the format before left it.

Contexts from before the database (`context.jsonl`, formats 3 to 5) go through `UPGRADES` and `fromLegacy`
instead. `fromLegacy` writes the format the app has now, so it has to follow every change as well.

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

## When a dark interface is added

The main process tells the system that the app is light (`nativeTheme.themeSource = 'light'` in
`src/main/index.ts`), because light is all the interface has. With a dark interface, set it to whichever the
interface is at the moment: `'light'`, `'dark'`, or `'system'` where the interface follows the system.

Why it matters: the window has no title bar of its own (`titleBarStyle: 'hidden'`), and such a window keeps a
thin edge of the system's on its left, right and bottom: one pixel at 125%, three at 150%. The system paints
it by this setting. Where it does not match the interface, the edge shows as a line of the other colour, and
the corners at the bottom look square, since the interface is a rectangle inside the rounded edge. Found on
Windows 11 in dark mode on a 4K display at 150%; a dark app such as VS Code hides it by being dark.

The same setting decides whether the system's dialogs and menus in the app are light or dark, and what
`prefers-color-scheme` says in the pages.

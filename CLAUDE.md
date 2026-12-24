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

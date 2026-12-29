# Command-line apps

Each folder here is an app as a command: a Node program that runs one command and exits.

- An app is a composition root. `src/compose.ts` is the one place that chooses adapters. The commands themselves come from `libs/server/cli`, which makes one of every method of the app's modules, with a flag for each field of its input. So a new feature needs nothing here.
- The code runs on Node, so it may use what `libs/server` may: Node's own modules, and no Bun, Electron or DOM.
- It shares its data with every other shell of the app that runs on the machine. Whichever started first holds the data, and the command asks it. Never open the data any other way.
- Standard output is the command's result, which other programs read. Write nothing else to it, and no log.
- Tests are in `test` and run with Vitest, on Node, against the built command.

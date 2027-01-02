# Kaldero

Every agent session on a machine, and one setup for every harness. This page says what is built, and what to know before changing it.

It knows four harnesses: Claude Code, Codex, GitHub Copilot and OpenCode. The desktop app, the VS Code extension, the command line and the MCP server all reach them through the same methods. A web page can't see a machine's agents, and says so.

## Sessions

The `sessions` module lists what every harness keeps about its sessions, whichever terminal started them, and starts, goes on with, stops and hands over sessions.

- **Nothing is copied.** Sessions are read where each harness keeps them, each time. Kaldero stores none and syncs none.
- **Agents outlive the app.** An agent is a process of its own. What is known of its run is in `machine/runs` in the app's data folder, so any copy of the app can follow it and stop it. `exit` there holds its exit code.
- **Nobody is there to ask.** An agent gets one of three permissions when it starts, and whatever it would have asked for beyond that is refused:

| | Claude Code | Codex | GitHub Copilot and OpenCode |
| --- | --- | --- | --- |
| `read` | its default mode, where changes are refused | the read-only sandbox | only the tools that look |
| `edit` | may change files | may write in the folder, and run commands in its sandbox | may change files, and runs no commands |
| `full` | anything | anything, with no sandbox | anything |

- **`full` is the person's alone.** An agent that reaches Kaldero over MCP can start others with `read` or `edit`. The methods that take `full`, and every method that changes the setup, are not among its tools.
- **Moving** starts a new session in the other harness with a note: what was asked first, what was said last, and which files were to change. The note is made from the session with no model. Files that Codex changed through its shell are not in it.

## Setup

The `setup` module keeps skills, MCP servers and agents once, and writes each into every harness in the form it expects. Items sync as the rest of the app's data does.

- **Only its own.** Kaldero remembers what it wrote on each machine, and replaces or removes only that. What a person changed by hand waits for them: `replace` writes over it, `keep` takes it in.
- **It stops when it can't read.** A settings file that doesn't parse is left alone, and the harness is named as a problem. Comments and settings of others stay as they were.
- **No secrets.** What looks like one is refused. `${NAME}` stands for a variable that each machine has, and is written in each harness's own way.
- **What a harness can't have is said**, with the reason, and the other harnesses get it all the same.

## Where each thing is

| | |
| --- | --- |
| Methods and rules | `libs/isomorphic/kaldero-core/src/features` |
| Ports: `Harness`, `Programs`, `MachineNotes` | `libs/isomorphic/kaldero-core/src/ports`, with a contract suite for each in `kaldero-contracts` |
| The four harnesses | `libs/server/kaldero-adapters-machine/src`, one file each |
| Stand-ins for tests | `libs/isomorphic/kaldero-adapters-memory` |

To add a harness, write an adapter for `Harness`, add its ID to `harnessIds`, and run `harnessContract` on it with a session the real program wrote.

## Not built yet

Teams, a page to sync devices from, layers of setup for a project or a team, plugins, and reaching a machine's agents from the web.

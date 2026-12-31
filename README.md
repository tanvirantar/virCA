# virCA

virCA is a virtual company of AI departments. It works as a standalone code agent.

You give it a request. The CEO plans the work. The COO runs the work across departments. Each department has workers that do the task. The result is a report you can verify.

## Install

You need Node.js 22 or newer and npm 10 or newer.

From a release folder:

```
./install.sh
virCA
```

On Termux (Android):

```
termux-setup-storage
cd ~/storage/downloads/virca
chmod +x install.sh
./install.sh
virCA
```

`virCA` with no arguments starts the local web UI and prints a token URL. Open that URL and add your provider and API key on the setup page. No other command is needed before the web UI opens.

`virCA init` and `virCA doctor` remain available.

## Build from source

```
git clone <repo>
cd virca
npm install
npm run build
npm run typecheck
npm test
```

## Current capabilities

- `virCA` opens the web UI by default; the TUI is secondary.
- Real department engines for Engineering, Models, Research, Data, Integration, Creative, Quality, Security, Infrastructure, and Experience.
- CEO and COO orchestration with multi-department plans.
- Multi-provider management with active and backup providers, key masking, and honest fallback messages. A configured provider is required; there is no silent fake provider fallback.
- Streaming assistant text and changed-file diff summaries.
- `install.sh` for Termux, Linux, and macOS.
- Real inspection, verification, preview, binary assets, asset generation, background jobs, context management, planning/resume, git, and package install helpers.

See the [v1.0.0 master roadmap](docs/roadmap/v1.0.0-master-plan.md) for the active development target and release acceptance criteria.

## Commands

- `virCA rollback <snapshotId>` restores a saved snapshot.
- `virCA inspect <path>` reads project files.
- `virCA verify` runs real verification commands.
- `virCA preview start|stop|status` manages a preview server.
- `virCA screenshot <url>` captures a screenshot when a browser is installed.
- `virCA asset image|speech` generates image or speech assets.
- `virCA job start|list|status|logs|stop` manages background jobs.
- `virCA resume <taskId>` continues a saved task.
- `virCA git status|diff|log|commit|branch` runs git operations.
- `virCA install [pkg...]` installs dependencies.

## Tests

The full suite has 2 expected environment-only failures:

- Plan 4 items 1 and 2 (Android/arm host and Node 26.12.1 runtime). They skip on other hosts.

## Termux (real phone) still to verify
- Install and run on a real Termux device: native builds, permissions, and browser preview behavior are not verified in this VM.

## Troubleshooting

- `virCA: not found`: add npm's global bin directory to PATH.
- `Cannot find module`: rebuild with `npm run build`.
- Permission errors: use `npm install -g . --prefix ~/.local`.
Hierarchy levels DH, Unit, UL, Team, and TL now have real implementations and tests.

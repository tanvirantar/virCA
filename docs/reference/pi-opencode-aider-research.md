# Pi, OpenCode, Aider — Research Notes

Research-only reference. Sources are the real repos and docs, not blog summaries. Dates: 2026-12-25.

## 1. Pi (badlogic/pi-mono, coding agent)

Source: https://github.com/badlogic/pi-mono, package `packages/coding-agent`. Docs under `packages/coding-agent/docs/`.

### Commands (slash)
From `docs/slash-commands.md`:
- Models/settings: `/settings`, `/model`, `/thinking`, `/scoped-models`, `/login`, `/logout`, `/llama`
- Sessions/context: `/new`, `/resume`, `/name`, `/session`, `/tree`, `/fork`, `/clone`, `/compact`, `/import`
- Export/share: `/copy`, `/export`, `/share`, `/bug`
- Runtime/project: `/trust`, `/mcp`, `/reload`, `/hotkeys`, `/changelog`, `/quit`
Extensions, prompt templates and skills can add more commands.

### Tool set
From `docs/cli.md` and `docs/settings.md`: `read`, `bash`, `powershell` (Windows), `edit`, `write`, `grep`, `find`, `ls`. Defaults: `read`, `bash`, `edit`, `write`. Optional extensions `codemode` and `tool_search`.

### Session model
From `docs/sessions.md`: sessions saved under `~/.pi/agent/sessions/` by working directory. History is a tree. Active branch supplies model history. `/tree` navigates branches, `/fork` and `/clone` create separate session files. `--no-session` is ephemeral. Auto-compaction near context limit keeps recent messages plus a summary; original entries remain.

### Config and permissions
From `docs/configuration.md`, `docs/settings.md`, `docs/security.md`:
- User resources in agent dir (default `~/.pi/agent`); project config under `.pi/`, trust-gated.
- No per-call approval system. Tool selection is allowlisting, not approval. Pi runs with OS user permissions. Security docs recommend OS/container/VM isolation.
- Extensions can add gates (e.g. confirm or block risky bash).

### Extension points
- Skills: self-contained capabilities, commonly `SKILL.md`, invoked as `/skill:name`. Project skills load only after trust. (`docs/skills.md`)
- Extensions: TypeScript modules can register tools, commands, providers, MCP servers, UI renderers, shortcuts, flags; intercept lifecycle/tool events; alter context/compaction; persist session entries. (`docs/extensions.md`)
- Packages: bundle extensions, skills, prompt templates, themes for npm/git distribution. (`docs/packages.md`)
- MCP: built-in servers over stdio and streamable HTTP, configured in `~/.pi/agent/mcp.json` or trusted `.pi/mcp.json`. `/mcp` manages connections and exposure modes (`direct`, `codemode`, `deferred`, `hidden`). (`docs/mcp.md`)
- Subagents: not built-in by default, but a documented extension example starts separate Pi processes with parallel/chained tasks. (`examples/extensions/subagent/README.md`)

### CLI output modes
From `docs/cli.md` and `docs/rpc.md`: `--print` writes final assistant text; `--mode json` emits JSONL events; `--mode rpc` reads JSONL commands and writes responses/events. Redirected streams default to print mode unless JSON/RPC selected.

### Git
No dedicated Git tool in the documented built-in set; shell via `bash`/`!`. Extension examples include optional git checkpoint/stash, auto-commit-on-exit, dirty-repo guard, merge/conflict workflows. No documented default auto-commit.

### Lint and tests
No dedicated lint/test tools in built-in set; agent runs project commands through shell. Pi's own dev uses `npm run check` and `./test.sh`. These are repo dev instructions, not an agent policy.

### Context in big repos
Could not verify a built-in repo map or index. Documented: file discovery, context files (`AGENTS.md`/`CLAUDE.md` variants, disable with `--no-context-files`), `@` path search, `read`/`grep`/`find`/`ls`/`bash`. (`docs/usage.md`, `docs/configuration.md`, `docs/cli.md`)

### Notable
- `pi-web-ui`: reusable `ChatPanel`/`AgentInterface` over `pi-agent-core`, streaming chat, tools, attachments, artifact rendering, IndexedDB sessions/settings/API keys. (`packages/web-ui/README.md`)
- `!command` runs shell and adds output to context; `!!command` runs without adding output.
- Pi does not ask approval before every tool call.

---

## 2. OpenCode (anomalyco/opencode, formerly sst/opencode)

Source: https://github.com/anomalyco/opencode, `dev` branch. Docs under `services/site/src/docs/content/`.

### Commands and slash commands
From `cli/tui.mdx` and `cli/commands.mdx`:
- TUI `/` shows and filters commands. Named: `/new`, `/sessions`, `/models`, `/agents`, `/undo`, `/redo`, `/editor`, `/highlights` (where available).
- Custom slash commands via Markdown files in global/project command dirs, or templates in JSON/JSONC config. Support arguments, shell-output insertion, agent/model selection. (`commands.mdx`)
- CLI commands include `run`, `session`, `mcp`, `plugin`, `models`, `stats`, `serve`, `api`, `acp`.

### Tool set
From `tools.mdx`: `read`, `glob`, `grep`, `edit`, `write`, `patch`, `shell`, `webfetch`, `websearch`, `question`, `skill`, `subagent`. Plus Code Mode `execute`, worktree utilities, browser controls. MCP tools added by connected servers.

### Session model
From `cli/tui.mdx` and `cli/commands.mdx`: each session is a separate conversation with own history and directory; sessions remain available. List, resume, export, import, delete (deletes child sessions). Scripted runs can be created archived. Subagents run in child sessions with fresh context and report to parent; tool calls can continue an existing child session by ID.

### Config and permissions
From `config.mdx` and `permissions.mdx`:
- JSON/JSONC config, user/global, project, system sources, with merge and precedence rules.
- Covers models/providers, agents, permissions, plugins, MCP, skills, commands, formatters, snapshots, worktrees, compaction.
- Permissions are ordered rules with `allow`, `deny`, `ask` effects, matched against action and resource (shell command or file path). Last matching rule wins; unmatched defaults to asking.
- CLI `run --auto` auto-approves operations not explicitly denied.

### Extension points
- Skills: reusable on-demand instructions in `SKILL.md`; project/global discovery. (`skills.mdx`)
- Plugins: packages or local directories; server plugins add tools, hooks, integrations, commands, agents. (`plugins.mdx`, `build/plugins/index.mdx`)
- MCP: local/remote servers, CLI commands to add/list/authenticate. Tools join the catalog. (`mcp-servers.mdx`, `cli/commands.mdx`)
- Subagents: custom agents with own mode, instructions, model, permissions; `subagent` agents run in child sessions. (`agents.mdx`)

### CLI output modes
From `cli/commands.mdx`: `opencode run --format json` emits newline-delimited JSON. Other commands support JSON where documented (`session list --format json`, `stats --json`). Minimal interactive mode (`opencode mini`) and server/API mode.

### Git
From `cli/tui.mdx`, `config.mdx`, `tools.mdx`: associates directories in the same Git repo (including worktrees) with one project. Worktree create/list/remove tools. Invoking Git inspection via shell. No documented automatic commit.

### Lint and tests
From `tools.mdx` and `formatters.mdx`: testing via `shell` (example `bun test`). No general built-in test runner or linting tool. Configured formatters run after file writes/edits/patches; formatter guide lists built-ins and requirements.

### Context in big repos
From `config.mdx`, `compaction.mdx`, `tools.mdx`: instruction loading (including `AGENTS.md` and configured instruction files), file search/read tools, named references to other directories or Git repos, automatic compaction of older history (lossy, retains recent tail). Could not verify a built-in Aider-style repo map or semantic index. Issue #2108 discusses the request and mentions project-tree injection, but that is not documentation of a full symbol-aware repo map.

### Notable
- Built-in `build` and `plan` agents, plus `general` subagent.
- Browser automation, image generation (experimental), worktrees, snapshots for undo/revert.
- Desktop app and web app in addition to TUI.

---

## 3. Aider (Aider-AI/aider)

Source: https://github.com/Aider-AI/aider, docs at https://aider.chat/docs.

### Commands (slash)
From `docs/usage/commands.html`: `/add`, `/architect`, `/ask`, `/chat-mode`, `/clear`, `/code`, `/commit`, `/context`, `/copy`, `/copy-context`, `/diff`, `/drop`, `/edit`, `/editor`, `/editor-model`, `/exit`, `/git`, `/help`, `/lint`, `/load`, `/ls`, `/map`, `/map-refresh`, `/model`, `/models`, `/multiline-mode`, `/ok`, `/paste`, `/quit`, `/read-only`, `/reasoning-effort`, `/report`, `/reset`, `/run`, `/save`, `/settings`, `/test`, `/think-tokens`, `/tokens`, `/undo`, `/voice`, `/weak-model`, `/web`.

### Tool set
Aider's docs present a coding workflow rather than a general tool-calling framework: edit selected files, consult read-only files and the repo map, run shell commands via `/run`, lint via `/lint`, test via `/test`, scrape webpages via `/web`. `/run` can optionally add output to chat.

### Session model
From `docs/usage.html`, `docs/config/options.html`: files named on the command line or added with `/add` are editable chat files. `/read-only` adds reference material. `/drop` removes files. Input-history and chat-history files persist; chat-history restore is opt-in with `--restore-chat-history`. `/clear` clears conversation history; `/reset` clears history and drops files. `/save` writes commands that reconstruct the current session's file selection. No server-side session service.

### Config and permissions
From `docs/config.html`, `docs/config/aider_conf.html`, `docs/config/options.html`, `docs/scripting.html`:
- Options via CLI flags, env vars, `.env`, YAML config. Config files searched in home, repo, and current directory; later files take precedence. `--config` selects a specific file.
- Provider API keys, model aliases/settings, per-model metadata.
- Safety boundaries are workflow controls: editable vs read-only files, `.aiderignore`/subtree scope, confirmation prompts, dry-run, Git commits. `--yes-always` bypasses confirmations. No comprehensive sandbox or fine-grained permission system documented.
- Customization: conventions files for custom instructions, editable formats, model settings/metadata, custom lint/test scripts, loading slash commands from a file (`--load` or `/load`). Python API via `Coder.create()`/`Coder.run()` exists but is explicitly unsupported and may change.

### CLI output modes
From `docs/config/options.html` and `docs/scripting.html`: colorized `--pretty`/`--no-pretty`, streaming `--stream`/`--no-stream`. Automation via `--message`/`--message-file` runs one request and exits. Browser GUI, copy/paste integration, showing prompts or repo map, dry-run. Could not verify a documented JSON-output mode.

### Git
From `docs/git.html` and `docs/config/options.html`: by default looks for Git and auto-commits changes. Asks about initializing a repo when needed; commits pre-existing dirty changes before editing to keep them separate. `/diff`, `/undo`, `/commit`, `/git` for review and history. Git behavior configurable, including turning off auto-commits.

### Lint and tests
From `docs/usage/lint-test.html`: can lint edited files automatically using built-in linters or `--lint-cmd`; run configured tests after edits with `--test-cmd` and `--auto-test`. `/lint`, `/test`, `/run` interactive. Failed commands report errors with nonzero exit code; Aider can then attempt fixes.

### Context in big repos (repo map)
From `docs/repomap.html`, `docs/usage/commands.html`, `docs/config/options.html`: builds a compact map of the Git repo (file names and selected key symbols/signatures), sends relevant parts with change requests. For large repos, ranks map content using a file-dependency graph and fits selection to a token budget (`--map-tokens`). `/map`, `/map-refresh`, `/tokens`, `/drop`, `/clear` inspect or reduce context.

### Notable
- Architect mode (one model proposes a plan, another edits), multiple chat modes.
- Voice input, webpage reading (`/web`), browser-based use.
- Multi-language support (100+ languages).
- No formal fine-grained permission/sandbox model documented.
- Python API explicitly unsupported.
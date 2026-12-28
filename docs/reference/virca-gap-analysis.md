# virCA Gap Analysis vs Pi, OpenCode, Aider

Status check done against the actual code in this repo (packages/, src/, web.ts, tui.ts, main.ts). No code changed in this step.

## Legend

- virCA status: **Full** = implemented and wired. **Partial** = present but limited. **None** = not present.
- Effort: small / medium / large.
- Priority: 1 = should ship in 0.2.8, 2 = later, 3 = nice to have.

## Table

| Feature | Pi | OpenCode | Aider | virCA status | Effort | Priority |
|---|---|---|---|---|---|---|
| Repo map / codebase index for big repos | None verified | None verified (tree injection discussed) | Full (git-based, token budget) | None | Large | 1 |
| Auto lint after edits | None (shell) | Formatters (config) | Full (--lint-cmd, /lint) | None | Medium | 2 |
| Auto test after edits | None (shell) | Shell only | Full (--test-cmd, --auto-test, /test) | None (verify command exists) | Medium | 2 |
| Auto git commit of agent changes | None default (ext) | None | Full (default on) | None (manual commit endpoint) | Medium | 2 |
| /undo and /redo | /tree, /fork, /clone | /undo, /redo | /undo | None | Medium | 1 |
| /diff (show diff) | shell | shell | /diff | Partial (TUI /diff, /diffs; web shows diffs) | Small | 2 |
| Plan mode vs build mode | None named | Full (build + plan agents) | /architect (plan then edit) | None | Medium | 1 |
| Permission allow/ask/deny rules | Tool allowlist only | Full (ordered rules) | Workflow controls (editable/read-only, confirm) | Partial (approvals manual/auto only) | Medium | 1 |
| Custom slash commands | Via extensions | Full (Markdown files) | /load file | Partial (TUI fixed list only) | Medium | 2 |
| Skills (SKILL.md) | Full | Full | Conventions files | None | Medium | 2 |
| MCP servers | Full (built-in) | Full | None | None | Large | 2 |
| Subagents / @mention agents | Extension example | Full (child sessions) | None | None | Large | 3 |
| Session tree (/tree, /fork, /clone) | Full | Partial (child sessions) | None | None | Large | 3 |
| Session export / import | /export, /import | export, import | /save, restore-chat-history | Partial (sessions list, restore last) | Medium | 2 |
| CLI print mode | Full (--print) | run (non-interactive) | --message / --message-file | None | Small | 1 |
| CLI JSON output mode | Full (--mode json) | --format json | None verified | Partial (--json for status only) | Small | 1 |
| CLI RPC mode | Full (--mode rpc) | server/API mode | None | None | Large | 3 |
| Image input to chat | Web UI attachments | None verified | None | None | Medium | 3 |
| Web page input (/web, scrape) | None | webfetch/websearch tools | /web | None | Medium | 2 |
| @file attach | @ path search | named references | /add, /read-only | None | Small | 2 |
| Voice input | None | None | /voice | None | Medium | 3 |
| Command palette | None verified | None verified | None | None | Small | 3 |
| GitHub issue/PR runs | None verified | None verified | None | None | Large | 3 |
| Context compaction | Full (auto) | Full (auto, lossy) | /clear, map budget | Partial (compactHistory in core) | Small | 2 |
| Git auto-commit default | None default | None | Full | None | Medium | 2 |
| /undo | None (tree) | /undo | /undo | None | Medium | 1 |
| Multi-provider / combos | Partial (models) | Full (config) | Model switching | Full (providers, combos) | - | - |
| Streaming chat | Full | Full | Full | Full | - | - |
| Provider management UI | Partial | Partial | None | Full (OmniRoute-style) | - | - |
| Session persistence | Full | Full | Partial (history files) | Full | - | - |

## What virCA already has (do not re-add)

- Multi-provider management with active/backup, key masking, combos (web UI + API).
- Streaming assistant text and changed-file diff summaries.
- Sessions: list, persist, restore last session.
- Git: status, diff, commit (manual endpoint + TUI).
- Verification command (`virCA verify`), rollback snapshots, inspect, preview, jobs, assets.
- Context compaction in core (`compactHistory`).
- Approvals: manual/auto.
- TUI slash commands: /help, /clear, /quit, /web, /status, /approvals, /verify, /rollback, /resume, /model, /providers, /provider, /diffs, /diff.
- CLI flags: --json (status), --dir, and others listed in usage.

## Priority list for 0.2.8

1. Repo map for big repos (Aider-style, git-based, token budget). virCA has none and it is the single biggest gap for large projects.
2. Plan mode vs build mode (OpenCode-style). Separate read-only planning from editing.
3. Permission allow/ask/deny rules (OpenCode-style) instead of only manual/auto approvals.
4. CLI print mode and JSON output mode (Pi-style) so virCA can run in scripts and CI.
5. /undo (and /redo) for agent changes, plus auto git commit toggle.
6. Auto lint and auto test after edits (Aider-style --lint-cmd/--test-cmd).
7. Session export/import and session tree (Pi-style /tree, /fork, /clone) for long work.
8. @file attach and web page input (Aider /web, @ path).
9. Custom slash commands and skills (SKILL.md) (OpenCode/Pi-style).
10. MCP server support (Pi/OpenCode-style).
11. Subagents and @mention of agents (OpenCode-style).
12. Image input to chat, voice input, command palette, GitHub issue/PR runs (lower priority).

## Notes

- virCA's strength is its multi-department orchestration and provider management, which none of the three tools have in the same form.
- virCA's weakness is single-shot CLI usability and repo-scale context, which all three tools handle better.
- Effort estimates are rough; repo map and MCP are the largest.
# Agent Tools

The agent run loop is the default path for a user task (Web UI chat, TUI, `virCA run`). Departments plan and report; the loop does the tool work.

Tools exposed (native function calling where supported, text protocol otherwise):

File: read_file, write_file, edit_file, list_dir, glob, grep.
Shell: run_command (permission-gated).
Skills: list_skills, read_skill, read_skill_file.
Git: git_status, git_diff, git_log, git_commit (permission-gated).
MCP: every enabled server tool, prefixed `server__tool`.

Repo map, skills list and project rules go into the system prompt. The loop has a step cap, repeated-failure stop, timeout and cancellation. Permission asks reach the web permission card and the TUI y/a/n prompt. Plan mode refuses writes and destructive commands.

Text protocol (for providers without native tool calling): `<tool_call>{"name":"tool_name","arguments":{...}}</tool_call>` or `<tool_call>tool_name {...}</tool_call>`. A malformed output retries once with a warning.

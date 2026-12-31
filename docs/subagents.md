# Subagents

Built-in: `explore` (read-only) and `general` (full tool set). Custom: `.virca/agents/<name>.md` (project) or `~/.virca/agents/<name>.md` (global), project wins.

Frontmatter: name, description, tools (comma list), mode (plan/build). Body is the agent's instructions.

The main agent calls `run_subagent` with {agent, task}. The subagent runs its own loop and returns a compact report. It cannot spawn another subagent (depth 1). `@name task` in chat hands the task to that subagent.

Explore cannot write or run destructive commands. Custom tool whitelists are enforced.

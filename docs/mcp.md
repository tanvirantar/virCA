# MCP Servers

virCA can plug in any [Model Context Protocol](https://modelcontextprotocol.io) server as extra tools.

## Config

Project: `.virca/mcp.json`. Global: `~/.virca/mcp.json`. Project overrides global on name clash.

```json
{
  "servers": [
    { "name": "github", "command": "npx", "args": ["-y", "@modelcontextprotocol/server-github"], "env": { "GITHUB_TOKEN": "..." } },
    { "name": "echo", "command": "node", "args": ["tests/mcp-echo-server.js"], "disabled": false }
  ]
}
```

Claude Desktop style (`mcpServers` object) is also accepted.

## Transport

stdio only in this version. HTTP servers are reported as failed with a clear message.

## Tools

Each server's tools are registered with the prefix `servername__toolname` (e.g. `github__create_issue`). A broken server is reported and skipped; one server never blocks a run.

## CLI

- `virCA mcp list` — servers, state, tool count.
- `virCA mcp test <name>` — connect to one server and list its tools.

## Web UI

Settings → MCP servers shows each server, state, tool count, a Test button and an enabled toggle.

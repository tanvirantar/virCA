# virCA RPC events

Start with `virca --mode rpc`.

Events are JSON lines on stdout.

- session_start: `{type, ts}`
- message_start: `{type, role, text?, ts}`
- tool_start: `{type, name, arguments, ts}`
- tool_end: `{type, name, result, ts}`
- message_end: `{type, role, text, ts}`
- error: `{type, message, ts}`
- cancel: `{type, ts}`
- done: `{type, status?, ts}`

Input on stdin:
- `{"type":"prompt","text":"..."}` or `{"type":"prompt","prompt":"..."}`
- `{"type":"cancel"}`
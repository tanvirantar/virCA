# Sessions

Branch from any earlier message to create a new session keeping history up to that point (`/tree` in TUI, branch button in Web UI). `/fork <name>` copies the current session. Sessions list shows branch parent when present. Branches persist in `.virCA/sessions/`.

Export: `virCA session export <id> --format md|json|html`. Markdown transcript, JSON full data, or standalone offline HTML.

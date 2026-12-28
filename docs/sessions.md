# Sessions

## Persistent agent sessions

With the file persistence driver enabled, CLI agent runs save their conversation history in the configured persistence directory (default: `.virca/agent_sessions.json`). Session records include messages, timestamps, lifecycle status, and revision information. Interrupted runs can be resumed by reusing the same session ID.

Start or continue a named session:

```sh
virCA run "Inspect the project architecture" --session project-review
virCA run "Continue with the API layer" --session project-review
```

List saved sessions:

```sh
virCA session list
```

Export a session as JSON, Markdown, or standalone HTML:

```sh
virCA session export project-review --format json
virCA session export project-review --format md
virCA session export project-review --format html
```

Import a JSON session export into another project:

```sh
virCA session import ./project-review.json
```

Imports preserve the session ID, lifecycle state, timestamps, revision, and messages. An existing session with the same ID is never overwritten; choose a different ID before importing if there is a conflict.

Permanently delete a saved session only with an explicit confirmation flag:

```sh
virCA session delete project-review --confirm
```

Without `--confirm`, the CLI refuses to delete it.

The CLI generates a session ID automatically when `--session` is omitted. Use `--session` when you want to continue a specific conversation. With the memory persistence driver, session data is process-local and does not survive a process restart.

## Legacy Web sessions

Existing Web UI sessions stored under `.virCA/sessions/` remain readable by the CLI list/export commands for compatibility. New CLI/RPC agent sessions use the configured persistence store.

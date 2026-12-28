# Custom Commands and Skills

## Custom Slash Commands

Add a Markdown file to `.virca/commands/` (project) or `~/.virca/commands/` (global). Project commands win on a name clash. A custom command can never override a built-in; if the name clashes, virCA warns and skips it.

File format:

```markdown
---
description: Summarize the current file
argument-hint: <file>
mode: plan
---

Summarize $ARGUMENTS in 5 bullet points.
```

- `description` (required): shown in `virCA commands` and the Web UI picker.
- `argument-hint` (optional): hint for arguments.
- `mode` (optional): `plan` runs the command read-only.

Placeholders: `$ARGUMENTS` (all args), `$1`, `$2`, ... (positional).

List commands: `virCA commands`. In the Web UI, type `/` in the composer to open the picker.

## Skills

A skill is a folder with `SKILL.md`:

```
.virca/skills/code-review/
  SKILL.md
  checklist.md
```

`SKILL.md` frontmatter:

```markdown
---
name: code-review
description: Review code for bugs, style, and security issues
---

# Code Review

Instructions here...
```

Locations: `.virca/skills/<name>/` (project) and `~/.virca/skills/<name>/` (global).

The agent sees only skill names and descriptions at the start. It loads the full body and files on demand via `read_skill` / `read_skill_file`. Broken skills (missing name/description, bad folder name, missing SKILL.md) are skipped with a warning.

Validate on load is strict: missing fields are skipped, never a crash.
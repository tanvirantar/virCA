#!/usr/bin/env bash
set -euo pipefail

INSTALLER="${1:-install.sh}"
[ -f "$INSTALLER" ] || { echo "usage: $0 path/to/install.sh" >&2; exit 2; }

bash -n "$INSTALLER"

if grep -Eq 'rm[[:space:]]+-rf[[:space:]].*virca-\\*' "$INSTALLER"; then
  echo "unsafe wildcard deletion found" >&2
  exit 1
fi

grep -Fq '.local/share/virca/releases/' "$INSTALLER"
grep -Fq 'refusing to overwrite' "$INSTALLER"
grep -Fq 'unexpected virCA archive name' "$INSTALLER"

echo "installer safety static checks passed"

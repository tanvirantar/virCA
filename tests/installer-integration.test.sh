#!/usr/bin/env bash
set -euo pipefail

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
INSTALLER="$REPO_ROOT/install.sh"
TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT

HOME_DIR="$TMP/home"
MOCK_BIN="$TMP/mock-bin"
mkdir -p "$HOME_DIR" "$MOCK_BIN" "$TMP/package/dist/packages/cli/src"
touch "$HOME_DIR/.bashrc" "$HOME_DIR/.profile"

cat > "$MOCK_BIN/node" <<'NODE'
#!/usr/bin/env bash
if [[ "${1:-}" == "--version" ]]; then
  echo "v22.0.0"
  exit 0
fi
exit 0
NODE

cat > "$MOCK_BIN/pkill" <<'PKILL'
#!/usr/bin/env bash
exit 1
PKILL

cat > "$TMP/package/dist/packages/cli/src/main.js" <<'ENTRY'
#!/bin/sh
if [ "${1:-}" = "--version" ]; then
  echo "0.3.6"
  exit 0
fi
echo "virCA test entry"
ENTRY

chmod +x "$MOCK_BIN/node" "$MOCK_BIN/pkill" "$TMP/package/dist/packages/cli/src/main.js"
cp "$INSTALLER" "$TMP/package/install.sh"

(
  cd "$TMP/package"
  HOME="$HOME_DIR" PATH="$MOCK_BIN:/usr/bin:/bin" bash ./install.sh
) >"$TMP/output.txt"

test -L "$HOME_DIR/.local/bin/virCA"
test -L "$HOME_DIR/.local/bin/virca"
test "$("$HOME_DIR/.local/bin/virCA" --version)" = "0.3.6"
grep -Fq '# virCA PATH' "$HOME_DIR/.bashrc"
grep -Fq '# virCA PATH' "$HOME_DIR/.profile"
grep -Fq 'virCA one-line installer' "$HOME_DIR/.bashrc"
grep -Fq 'virCA is installed.' "$TMP/output.txt"

echo "packaged installer integration checks passed"

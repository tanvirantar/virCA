#!/usr/bin/env bash
set -euo pipefail

# virCA one-command installer.
# Works on Termux (Android), Linux and macOS.
# Works both from a full git checkout and from a packaged (zip) release.

if ! command -v node >/dev/null 2>&1; then
  echo "Node.js is required (22 or newer). Install it first." >&2
  exit 1
fi

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$ROOT"

# Stop any previous virCA server safely.
pkill -f "virCA web UI" 2>/dev/null || true
pkill -f "virca.*main.js" 2>/dev/null || true

# Never remove arbitrary directories under $HOME during installation.
# Existing releases are preserved; upgrades should use an explicit target.

ENTRY="$ROOT/dist/packages/cli/src/main.js"
if [ ! -f "$ENTRY" ]; then
  echo "Missing $ENTRY. This package is incomplete." >&2
  exit 1
fi

# Repo (source) mode: build and install globally.
# Packaged zips ship a prebuilt dist/; prefer the fast link path when it is present.
if [ -d "$ROOT/packages" ] && [ -f "$ROOT/package.json" ] && grep -q '"build"' "$ROOT/package.json" && [ ! -d "$ROOT/dist/packages/cli/src" ]; then
  if ! command -v npm >/dev/null 2>&1; then
    echo "npm is required (10 or newer). Install it first." >&2
    exit 1
  fi
  LOG="$ROOT/.virca-install.log"
  : > "$LOG"
  echo "Installing dependencies..."
  npm install >>"$LOG" 2>&1
  echo "Building..."
  npm run build >>"$LOG" 2>&1
  echo "Installing virCA command..."
  if npm install -g . >>"$LOG" 2>&1; then
    :
  else
    echo "Global install needs a writable prefix; using ~/.local"
    mkdir -p "$HOME/.local/bin"
    if ! npm install -g . --prefix "$HOME/.local" >>"$LOG" 2>&1; then
      echo "Install failed. See $LOG" >&2
      exit 1
    fi
  fi
else
  # Packaged (zip) mode: no source, just link the prebuilt entry.
  chmod +x "$ENTRY" 2>/dev/null || true
  mkdir -p "$HOME/.local/bin"
  ln -sf "$ENTRY" "$HOME/.local/bin/virCA"
  ln -sf "$ENTRY" "$HOME/.local/bin/virca"
  chmod +x "$HOME/.local/bin/virCA" "$HOME/.local/bin/virca" 2>/dev/null || true

  # Make virCA usable in a fresh shell without manual export.
  PROFILE=""
  for f in "$HOME/.bashrc" "$HOME/.bash_profile" "$HOME/.profile"; do
    if [ -f "$f" ]; then PROFILE="$f"; break; fi
  done
  if [ -z "$PROFILE" ]; then PROFILE="$HOME/.bashrc"; fi
  mkdir -p "$(dirname "$PROFILE")"
  touch "$PROFILE"
  if ! grep -q 'virCA PATH' "$PROFILE" 2>/dev/null; then
    printf '\n# virCA PATH\nexport PATH="$HOME/.local/bin:$PATH"\n' >> "$PROFILE"
  fi
  # Also cover login shells (Termux may start a login shell).
  for pf in "$HOME/.profile"; do
    touch "$pf"
    if ! grep -q 'virCA PATH' "$pf" 2>/dev/null; then
      printf '\n# virCA PATH\nexport PATH="$HOME/.local/bin:$PATH"\n' >> "$pf"
    fi
  done
  export PATH="$HOME/.local/bin:$PATH"
fi

# Verify.
if command -v virCA >/dev/null 2>&1 && virCA --version >/dev/null 2>&1; then
  :
elif [ -x "$HOME/.local/bin/virCA" ] && "$HOME/.local/bin/virCA" --version >/dev/null 2>&1; then
  :
elif node "$ENTRY" --version >/dev/null 2>&1; then
  echo "virCA is built but the launcher is not on PATH."
else
  echo "Install verification failed." >&2
  exit 1
fi

if ! command -v virCA >/dev/null 2>&1; then
  echo ""
  echo "virCA is installed in $HOME/.local/bin, but that directory is not in PATH."
  echo "Run this now, or add it to your shell profile:"
  echo "  export PATH=\"$HOME/.local/bin:\$PATH\""
  echo "Then run: virCA"
else
  echo ""
  echo "virCA is installed. Run:"
  echo "  virCA"
fi
echo "The local web UI starts and prints a token URL. Open it and add your provider and key there."

# Add a safe one-line installer helper to the shell profile (once).
PROFILE=""
for f in "$HOME/.bashrc" "$HOME/.bash_profile" "$HOME/.profile"; do
  if [ -f "$f" ]; then PROFILE="$f"; break; fi
done
if [ -z "$PROFILE" ]; then PROFILE="$HOME/.bashrc"; fi
if ! grep -q "virCA one-line installer" "$PROFILE" 2>/dev/null; then
  mkdir -p "$(dirname "$PROFILE")"
  cat >> "$PROFILE" << 'PROFILEEOF'

# virCA one-line installer
virCA-install() {
  local z archive_name release_root extracted_root
  z=$(ls -t "$HOME"/storage/downloads/virca*.zip "$HOME"/virca*.zip 2>/dev/null | head -n1)
  [ -n "$z" ] || { echo "no virca zip found" >&2; return 1; }
  [ -f "$z" ] || { echo "selected archive is not a regular file" >&2; return 1; }
  command -v unzip >/dev/null 2>&1 || { echo "unzip is required" >&2; return 1; }

  archive_name=$(basename "$z" .zip)
  case "$archive_name" in
    virca-[0-9]* ) ;;
    *) echo "unexpected virCA archive name: $archive_name" >&2; return 1 ;;
  esac

  release_root="$HOME/.local/share/virca/releases/$archive_name"
  if [ -e "$release_root" ] || [ -L "$release_root" ]; then
    echo "release directory already exists; refusing to overwrite: $release_root" >&2
    return 1
  fi

  mkdir -p "$(dirname "$release_root")" || return 1
  mkdir "$release_root" || return 1
  if ! unzip -q "$z" -d "$release_root"; then
    echo "archive extraction failed; preserved partial directory: $release_root" >&2
    return 1
  fi

  extracted_root="$release_root/$archive_name"
  if [ ! -f "$extracted_root/install.sh" ]; then
    echo "archive layout is invalid: expected $archive_name/install.sh" >&2
    return 1
  fi

  (cd "$extracted_root" && chmod +x install.sh && ./install.sh) || return 1
  virCA
}
PROFILEEOF
fi
echo "virCA"

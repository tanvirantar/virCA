# Installation

## Requirements

- Node.js 22 or newer.
- npm 10 or newer.

Check:

```
node --version
npm --version
```

## One-command install (recommended)

Unzip the release, open the folder, and run:

```
./install.sh
```

On Termux (Android):

```
termux-setup-storage
cd ~/storage/downloads/virca   # or wherever you unzipped
chmod +x install.sh
./install.sh
```

The script installs dependencies, builds, and installs the `virCA` command.

Then run:

```
virCA
```

The local web UI starts and prints a token URL. Open it and add your provider and API key on the setup page. No other command is needed before the web UI opens.

## Linux / macOS

```
unzip virca-*.zip
cd virca
./install.sh
virCA
```

## Manual install

```
npm install
npm run build
npm install -g .
virCA
```

## Checks

```
virCA --version
virCA --help
```

Expected:

```
0.2.4
Usage: virCA <init|run|status|doctor|approvals|approve|deny|verify|version|help> [args]
```

`virCA init` and `virCA doctor` remain available.

## Optional features

- Screenshot capture needs a browser (Playwright or Chromium) installed. Without it, `virCA screenshot` reports that no browser is available.
- Image and speech generation need a provider baseUrl and API key (or saved provider auth). Without them, generation fails with a clear message.

## Troubleshooting

- `virCA: not found`: add npm's global bin directory to PATH, or run `npm install -g .` again.
- `Cannot find module`: rebuild with `npm run build`.
- Permission errors: use a local prefix: `npm install -g . --prefix ~/.local`, then add `~/.local/bin` to PATH.
- Node version errors: install Node.js 22 or newer.

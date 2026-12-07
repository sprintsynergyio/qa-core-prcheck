#!/usr/bin/env bash
# Resolves the CLI for the GitLab component and writes its path to prcheck-cli.path.
# Inputs are environment variables. This file is inlined into templates/qa-core-prcheck.yml
# because a published component ships the YAML only, not this directory.
# https://docs.gitlab.com/ci/components/

set -uo pipefail

say() { printf '%s\n' "$1"; }

root="${ROOT:-.}"
spec="${PACKAGE_SPEC:-}"

if [ -n "${PRCHECK_CLI:-}" ]; then
  printf '%s\n' "$PRCHECK_CLI" > prcheck-cli.path
  exit 0
fi

install_browsers() {
  if [ "${INSTALL_BROWSERS:-true}" = "false" ]; then
    return 0
  fi
  if [ -f "$root/node_modules/@playwright/test/package.json" ]; then
    npx --prefix "$root" playwright install --with-deps chromium
  fi
}

if [ -z "$spec" ]; then
  name="$(node -e 'try { const n = JSON.parse(require("node:fs").readFileSync(process.argv[1], "utf8")).name; process.stdout.write(typeof n === "string" ? n : ""); } catch { process.stdout.write(""); }' "$root/package.json")"
  if [ "$name" != "@sprintsynergy/qa-core-prcheck" ]; then
    say "qa-core-prcheck: package_spec is empty and ${root} is not this package. Set package_spec to @sprintsynergy/qa-core-prcheck@<version>."
    exit 1
  fi
  npm ci --prefix "$root"
  npm run build --prefix "$root"
  if [ ! -f "$root/dist/cli.js" ]; then
    say "qa-core-prcheck: the local build did not write dist/cli.js."
    exit 1
  fi
  printf '%s\n' "$root/dist/cli.js" > prcheck-cli.path
  install_browsers
  exit 0
fi

case "$spec" in
  *[$'\n\r']*)
    say "qa-core-prcheck: package_spec contains a line break."
    exit 1
    ;;
esac

if [ -f "$root/package-lock.json" ]; then
  npm ci --prefix "$root"
elif [ -f "$root/package.json" ]; then
  npm install --prefix "$root"
fi

dest="$(mktemp -d)"
npm install --prefix "$dest" --no-save --ignore-scripts "$spec"
cli="$dest/node_modules/@sprintsynergy/qa-core-prcheck/dist/cli.js"
if [ ! -f "$cli" ]; then
  say "qa-core-prcheck: ${spec} did not install dist/cli.js."
  exit 1
fi
printf '%s\n' "$cli" > prcheck-cli.path
install_browsers
exit 0

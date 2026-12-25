#!/usr/bin/env bash
# Lints a file with the built CLI and Biome, for the Node.js versions that vitest does not support.
set -euo pipefail

directory=$(mktemp -d)
trap 'rm -rf "$directory"' EXIT
mkdir "$directory/src"
echo '{ "root": true, "plugins": ["./biome-eslint.js"] }' > "$directory/biome.json"
echo "export default [{ rules: { 'no-warning-comments': 'error' } }]" > "$directory/eslint.config.mjs"
echo '// TODO' > "$directory/src/a.js"

node dist/cli.mjs --config "$directory/eslint.config.mjs" --out-file "$directory/biome-eslint.js"
biome="$PWD/node_modules/@biomejs/biome/bin/biome"
output=$(cd "$directory" && node "$biome" lint --only=plugin src 2>&1 || true)
echo "$output"
grep -q '(no-warning-comments)' <<< "$output"

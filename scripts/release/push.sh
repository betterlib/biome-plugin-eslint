#!/usr/bin/env bash
set -euo pipefail

bot_id=$(gh api "users/${APP_SLUG}%5Bbot%5D" --jq .id)
git config user.name "${APP_SLUG}[bot]"
git config user.email "${bot_id}+${APP_SLUG}[bot]@users.noreply.github.com"
git add -- package.json
if git ls-files --error-unmatch package-lock.json >/dev/null 2>&1; then
  git add -- package-lock.json
fi
if ! git diff --cached --quiet; then
  git commit -m "release: $TAG"
fi
git tag "$TAG"
# The checkout keeps no credentials, so this lets git use `GH_TOKEN`.
gh auth setup-git
git push --atomic origin HEAD:refs/heads/main "refs/tags/$TAG"

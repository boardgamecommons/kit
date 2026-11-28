#!/usr/bin/env bash
# One-time npm setup, run by a maintainer after `npm login` with account 2FA on (npm >= 11.15).
# npm trusted publishing can only be set up for a package that already exists, so this publishes an empty
# 0.0.0 placeholder of each Kit package, links each to .github/workflows/publish.yml, and deprecates the placeholder.
# Safe to re-run: it skips packages that exist and trust links that are already set.
set -euo pipefail
npm whoami >/dev/null
for k in core tabletop sandbox runtime cli; do
  n="@boardgamecommons/$k"
  if ! npm view "$n" version >/dev/null 2>&1; then
    d=$(mktemp -d)
    printf '{"name":"%s","version":"0.0.0","license":"Apache-2.0","description":"Placeholder. See https://github.com/boardgamecommons/kit"}\n' "$n" >"$d/package.json"
    npm publish "$d" --access public
    # npm processes a publish for a few minutes before the package can be deprecated or trusted.
    until npm view "$n@0.0.0" version >/dev/null 2>&1; do sleep 10; done
  fi
  if [ -z "$(npm view "$n@0.0.0" deprecated 2>/dev/null)" ]; then
    npm deprecate "$n@0.0.0" "Placeholder. Use 0.1.0 or later."
  fi
  if ! npm trust list "$n" 2>/dev/null | grep -q publish.yml; then
    npm trust github "$n" --file publish.yml --repo boardgamecommons/kit --allow-publish -y
  fi
  echo "$n ready"
done

#!/usr/bin/env bash
# One-time npm setup, run by a maintainer after `npm login` with account 2FA on (npm >= 11.15).
# npm trusted publishing can only be set up for a package that already exists, so this publishes an empty
# 0.0.0 placeholder of each Kit package and links each to .github/workflows/publish.yml. The first tag release
# replaces the placeholder as `latest`. Each publish and trust command asks for npm 2FA in the browser, so run it in
# a terminal. Pass package names to finish a partial run (`scripts/npm-bootstrap.sh cli`): `npm trust list` needs 2FA
# too, so the script can't see which links exist, and `npm trust github` stops with E409 on one that does.
set -euo pipefail
npm whoami >/dev/null
for k in ${@:-core tabletop sandbox runtime cli presentation shell host}; do
  n="@boardgamecommons/$k"
  if ! npm view "$n" version >/dev/null 2>&1; then
    d=$(mktemp -d)
    printf '{"name":"%s","version":"0.0.0","description":"Placeholder. See https://github.com/boardgamecommons/kit"}\n' "$n" >"$d/package.json"
    npm publish "$d" --access public
    # npm processes a publish for a few minutes before the package can be trusted.
    until npm view "$n@0.0.0" version >/dev/null 2>&1; do sleep 10; done
  fi
  npm trust github "$n" --file publish.yml --repo boardgamecommons/kit --allow-publish -y
  echo "$n ready"
done

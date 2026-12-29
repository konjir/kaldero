#!/usr/bin/env bash
# Publishes, from this machine, each package that is not on npm at all yet, at the current
# version. npm accepts trust settings only for a package that exists, so the release workflow
# can't publish a package's first version. Run this once for a new package, on an up-to-date
# main, logged in to npm (npm login); then `bun run release:trust`, and release as usual.
#
# What this publishes has no provenance attestation, because it does not come from the
# workflow. Every later version does.
#
#   bash tools/publish/first-publish.sh             every package that npm does not have
#   bash tools/publish/first-publish.sh --dry-run   say what would be published, and publish nothing
set -euo pipefail

cd "$(dirname "$0")/../.."
npm whoami > /dev/null || { echo 'ERROR: not logged in to npm. Run npm login first'; exit 1; }
test "$(git branch --show-current)" = main || { echo 'ERROR: publish from main'; exit 1; }
git diff --quiet HEAD || { echo 'ERROR: commit or stash your changes first'; exit 1; }

bun run pack

while IFS=$'\t' read -r name version file <&3; do
  if npm view "$name" name > /dev/null 2>&1; then
    echo "skip: $name is on npm already; the release workflow publishes it"
    continue
  fi
  echo "publish: $name@$version"
  # npm asks for a one-time password itself
  npm publish "dist/packages/$file" --access public --ignore-scripts "$@"
done 3< dist/packages/PACKAGES

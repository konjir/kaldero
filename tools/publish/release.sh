#!/usr/bin/env bash
# Makes a release, on this machine and nowhere else: checks, sets the next version, builds and
# packs every package to prove it can be, commits and tags. Nothing is pushed and nothing is
# published. `bun run release:push` does that, and the pushed tag starts .github/workflows/publish.yml.
#
#   bash tools/publish/release.sh patch|minor|major
#
# Every package is released at one version, and it is written in one place: the root package.json.
set -euo pipefail

cd "$(dirname "$0")/../.."
kind=${1:-}
case $kind in patch|minor|major) ;; *) echo 'Usage: release.sh patch|minor|major'; exit 1 ;; esac

bash tools/publish/preflight.sh

next=$(node -e '
  const [major, minor, patch] = require("./package.json").version.split(".").map(Number);
  const next = { major: [major + 1, 0, 0], minor: [major, minor + 1, 0], patch: [major, minor, patch + 1] }[process.argv[1]];
  console.log(next.join("."));
' "$kind")
git rev-parse --quiet --verify "refs/tags/v$next" > /dev/null && { echo "ERROR: the tag v$next exists already"; exit 1; }

node -e '
  const fs = require("fs");
  const manifest = JSON.parse(fs.readFileSync("package.json", "utf8"));
  manifest.version = process.argv[1];
  fs.writeFileSync("package.json", JSON.stringify(manifest, null, 2) + "\n");
' "$next"

# A package that can not be built or installed fails here, before there is a commit or a tag
bun run pack

git commit --quiet --all --message "chore(release): v$next"
git tag "v$next"
echo
echo "v$next is committed and tagged here. To publish it: bun run release:push"

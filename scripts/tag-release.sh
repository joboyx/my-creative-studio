#!/usr/bin/env bash
# Make the release commit and the tag of the checked-out main commit, in this checkout only.
#
# Usage: scripts/tag-release.sh   (from a full clone whose origin is the repository)
#
# .github/workflows/release.yml runs this for each main commit that passed every check. It then
# checks the version, writes the release notes, pushes main and the tag in one atomic push and
# publishes the GitHub Release. This script never pushes. It prints the version on stdout and
# nothing else, and prints nothing when it skips. Progress and git output go to stderr.
#
# - Skip (exit 0) when the incoming commit is a `chore(release):` commit, or when HEAD already
#   has a `v*` tag.
# - Start from the version in package.json and bump the patch until `v<version>` is not a tag,
#   local or on origin. A taken tag is skipped and left unchanged. A pull request raises the
#   minor or major version in package.json; the script releases that version while its tag is
#   free.
# - When the version changes, write it to package.json and package-lock.json in one
#   `chore(release): v<version>` commit.
# - Make the annotated tag `v<version>` on HEAD.
#
# Behaviour tests: test/release.test.ts.
set -euo pipefail

# Keep stdout for the chosen version.
exec 3>&1 1>&2

cd "$(git rev-parse --show-toplevel)"
git fetch --tags origin

msg=$(git log -1 --pretty=%s)
if [[ "$msg" == "chore(release):"* ]]; then
  echo "skip: incoming commit is already chore(release):"
  exit 0
fi

if exact=$(git describe --exact-match --tags HEAD 2>/dev/null); then
  if [[ "$exact" == v* ]]; then
    echo "skip: HEAD is already tagged $exact"
    exit 0
  fi
fi

current=$(node -p "require('./package.json').version")
if [[ ! "$current" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]]; then
  echo "package.json version \"$current\" is not X.Y.Z; set a plain X.Y.Z version" >&2
  exit 1
fi

version="$current"
while git rev-parse -q --verify "refs/tags/v${version}" >/dev/null; do
  echo "tag v${version} is taken"
  IFS=. read -r major minor patch <<<"$version"
  version="${major}.${minor}.$((patch + 1))"
done

git config user.name "github-actions[bot]"
git config user.email "41898282+github-actions[bot]@users.noreply.github.com"

if [[ "$version" != "$current" ]]; then
  # Writes package.json and both version fields of package-lock.json; no commit, tag or scripts.
  npm version "$version" --no-git-tag-version --ignore-scripts
  git add package.json package-lock.json
  git commit -m "chore(release): v${version}"
fi

git tag -a "v${version}" -m "v${version}"
echo "$version" >&3

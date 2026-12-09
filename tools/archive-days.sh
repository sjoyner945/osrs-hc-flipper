#!/usr/bin/env bash
# Long-term backtest archive (spec v2). The backtest-data branch keeps about 30 days (and the main game's five-minute
# blocks for 7), so each finished day is also copied to the "backtest-archive" GitHub release, which keeps it for good
# without growing the repo. Run by .github/workflows/backtest.yml after each save; needs GH_TOKEN and GITHUB_REPOSITORY.
#
# A day is finished once its 12h results are in: days up to two days ago (UTC). Files already in the release are skipped.
# Assets are named records-<day>-<mode>.jsonl.gz, results-<day>-<mode>.jsonl.gz and five-<mode>-<day>.json.gz.
# To fetch them: gh release download backtest-archive -R sjoyner945/osrs-hc-flipper -D <dir>
#
# Usage: tools/archive-days.sh <data-dir>
set -euo pipefail
DIR="${1:-data}"
TAG="backtest-archive"
REPO="${GITHUB_REPOSITORY:?GITHUB_REPOSITORY is not set}"
cutoff=$(date -u -d '1 day ago' +%F)   # archive days strictly before yesterday

if ! gh release view "$TAG" -R "$REPO" >/dev/null 2>&1; then
  gh release create "$TAG" -R "$REPO" --title "Backtest data archive" --latest=false \
    --notes "Finished days of backtest data (records, results, five-minute blocks), kept beyond the backtest-data branch's 30 days. Written by tools/archive-days.sh."
fi
have=$(gh release view "$TAG" -R "$REPO" --json assets --jq '.assets[].name')

stage=$(mktemp -d)
trap 'rm -rf "$stage"' EXIT
add() {   # add <file> <asset name> <day>
  [[ "$3" < "$cutoff" ]] || return 0
  grep -qxF "$2" <<<"$have" && return 0
  cp "$1" "$stage/$2"
}
for f in "$DIR"/records/*.jsonl.gz "$DIR"/results/*.jsonl.gz; do
  [ -e "$f" ] || continue
  b=$(basename "$f"); sub=$(basename "$(dirname "$f")")
  add "$f" "$sub-$b" "${b:0:10}"
done
for f in "$DIR"/archive/five-*.json.gz; do
  [ -e "$f" ] || continue
  b=$(basename "$f"); d=$(grep -oE '[0-9]{4}-[0-9]{2}-[0-9]{2}' <<<"$b")
  add "$f" "$b" "$d"
done

n=$(find "$stage" -type f | wc -l)
if [ "$n" -gt 0 ]; then
  gh release upload "$TAG" -R "$REPO" "$stage"/*
  echo "Archived $n file(s) to release $TAG."
else
  echo "Nothing new to archive."
fi

#!/usr/bin/env bash
# Long-term backtest archive (spec v2). The backtest-data branch keeps about 30 days (and the main game's five-minute
# blocks for 7), so each finished day is also copied to a GitHub release, which keeps it for good without growing the
# repo. One release per month (Dec 21): a release holds at most 1,000 files and each day adds 6. Days up to the end of
# December 2026 are in "backtest-archive"; from January 2027 a day is in "backtest-archive-<YYYY-MM>".
# Run by .github/workflows/backtest.yml after each save; needs GH_TOKEN and GITHUB_REPOSITORY.
#
# A day is finished once its 12h results are in: days up to two days ago (UTC). Files already in their release are skipped.
# Assets are named records-<day>-<mode>.jsonl.gz, results-<day>-<mode>.jsonl.gz and five-<mode>-<day>.json.gz.
# To fetch a month: gh release download backtest-archive-2027-01 -R sjoyner945/osrs-hc-flipper -D <dir>
#
# Usage: tools/archive-days.sh <data-dir>
set -euo pipefail
DIR="${1:-data}"
REPO="${GITHUB_REPOSITORY:?GITHUB_REPOSITORY is not set}"
cutoff=$(date -u -d '1 day ago' +%F)   # archive days strictly before yesterday

tag_of() {   # tag_of <day>: the release that day belongs in
  if [[ "$1" < "2027-01-01" ]]; then echo "backtest-archive"; else echo "backtest-archive-${1:0:7}"; fi
}

stage=$(mktemp -d)
trap 'rm -rf "$stage"' EXIT
add() {   # add <file> <asset name> <day>: stage a finished day's file under its release
  [[ "$3" < "$cutoff" ]] || return 0
  local tag; tag=$(tag_of "$3")
  mkdir -p "$stage/$tag"
  ln "$1" "$stage/$tag/$2" 2>/dev/null || cp "$1" "$stage/$tag/$2"   # a link, not a copy: this runs every 15 minutes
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

total=0
for d in "$stage"/*/; do
  [ -d "$d" ] || continue
  tag=$(basename "$d")
  if ! gh release view "$tag" -R "$REPO" >/dev/null 2>&1; then
    gh release create "$tag" -R "$REPO" --title "Backtest data archive${tag#backtest-archive}" --latest=false \
      --notes "Finished days of backtest data (records, results, five-minute blocks), kept beyond the backtest-data branch's 30 days. Written by tools/archive-days.sh."
  fi
  have=$(gh release view "$tag" -R "$REPO" --json assets --jq '.assets[].name')
  for f in "$d"*; do if grep -qxF "$(basename "$f")" <<<"$have"; then rm "$f"; fi; done
  n=$(find "$d" -type f | wc -l)
  [ "$n" -gt 0 ] || continue
  gh release upload "$tag" -R "$REPO" "$d"*
  echo "Archived $n file(s) to release $tag."
  total=$((total + n))
done
[ "$total" -gt 0 ] || echo "Nothing new to archive."

#!/bin/sh
# GE Value Screener: send RuneLite's saved Grand Exchange slots to the trades receiver, so the screener knows each open
# offer's real price (Flipping Utilities only saves the average price filled so far).
#
# Sends only these lines of the RuneLite settings file (~/.runelite/profiles2/<profile>.properties): the "geoffer"
# ones (item, price, quantity and state of each GE slot) and each game profile's display name, so the screener can
# pick the right account. Nothing else in the file leaves this PC. Posts only when they've changed.
#
# Setup: put the receiver URL with the write key (the same one the trades sync uses, ending in ?key=…) on the first
# line of ~/.ge-screener-url, then run this every minute (systemd timer: tools/ge-slots.timer, or cron
# "* * * * * sh ~/ge-slots.sh").
set -e
URL=$(head -n 1 "$HOME/.ge-screener-url" | tr -d '\r')
# the settings files that hold the GE slots: RuneLite keeps game-profile data in its own profile file
# ($rsprofile--1.properties), not the default one. Dec 17: every file with slots is read, so two accounts played in
# different RuneLite profiles (Hal Raiser, Flipping Hal) are both sent; each line names its game profile, and the page
# picks each account's slots by its display name.
FILES=""
for f in "$HOME"/.runelite/profiles2/*.properties; do
  grep -q '^geoffer\.rsprofile\.' "$f" 2>/dev/null || continue
  FILES="$FILES
$f"
done
[ -n "$FILES" ] || exit 0
OUT=$(printf '%s\n' "$FILES" | sed '/^$/d' | while IFS= read -r f; do grep -E '^(geoffer\.rsprofile\.|rsprofile\.rsprofile\.[^.=:]+\.displayName[=:])' "$f" || true; done | sort -u)
STATE="$HOME/.cache/ge-slots.last"; mkdir -p "$HOME/.cache"
if [ -f "$STATE" ] && [ "$(cat "$STATE")" = "$OUT" ]; then exit 0; fi
printf '%s\n' "$OUT" | python3 -c 'import sys, json, time; print(json.dumps({"at": int(time.time()), "lines": [l for l in sys.stdin.read().splitlines() if l]}))' \
  | curl -fsS -X POST -H "Content-Type: application/json" --data-binary @- "$URL&kind=flipping&name=ge-slots.json" > /dev/null
printf '%s' "$OUT" > "$STATE"

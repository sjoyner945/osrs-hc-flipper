#!/bin/sh
# GE Value Screener: send each account's Flipping Utilities file (~/.runelite/flipping/<account>.json) to the trades
# receiver, so the screener sees every account's trades (Dec 17: Hal Raiser and Flipping Hal). Each file goes under its
# own name, and only when it has changed since it was last sent.
#
# Setup: the receiver URL with the write key (ending in ?key=…) on the first line of ~/.ge-screener-url (the same file
# ge-slots.sh uses), then run this every few minutes, e.g. cron "*/5 * * * * sh ~/trades-sync.sh". It replaces a cron line
# that sent one account's file.
set -e
URL=$(head -n 1 "$HOME/.ge-screener-url" | tr -d '\r')
DIR="$HOME/.runelite/flipping"
STATE="$HOME/.cache/trades-sync"; mkdir -p "$STATE"
for f in "$DIR"/*.json; do
  [ -f "$f" ] || continue
  name=$(basename "$f")
  sum=$(cksum < "$f")
  [ -f "$STATE/$name" ] && [ "$(cat "$STATE/$name")" = "$sum" ] && continue
  enc=$(printf '%s' "$name" | python3 -c 'import sys, urllib.parse; print(urllib.parse.quote(sys.stdin.read()))')
  curl -fsS -X POST -H "Content-Type: application/json" --data-binary @"$f" "$URL&kind=flipping&name=$enc" > /dev/null && printf '%s' "$sum" > "$STATE/$name"
done

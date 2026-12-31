# GE screener: current state and handover (28 Dec 2026)

For a fresh chat. Read this first, then SPEC.md where needed (its "Changes log" is the full history, newest last; where the older sections at its
top disagree with the log or the code, the log and the code win).

## What it is
A web page that tells Sam and his brother Edd what to buy and sell on the Old School RuneScape Grand Exchange, Hardcore worlds (no GE tax there).
Aim: the most profit for the time and coins they have. Live: https://sjoyner945.github.io/osrs-hc-flipper/ (a push to main publishes it in about
80 seconds). Main game mode exists but comes second.

| Account | Played by | How its trades get in |
| --- | --- | --- |
| Hal Raiser (HR) | Edd (Sam sometimes) | RuneLite on Edd's PC, and screenshots |
| Flipping Hal (FH) | Sam, mostly on his phone | screenshots, the Done buttons |
| Hals Angel (HA), since 26 Dec | Sam | screenshots, the Done buttons, some RuneLite |

28 Dec, 21:00: all-time profit +39.1m, 1,248 flips, 81% made money. That day +4.16m from 64 flips.

## How it works now
- **Prices**: OSRS Wiki, every 5 minutes. Checks throw out bad items; the rest are ranked by weighted factors (definitions: SPEC steps 1 to 4, and
  the log for later ones). Since 31 Dec one set of weights for every account, all day, planned for a check in 30 minutes
  (index.html: oneSet, NEXT_H); "Next check in" is gone. core.js still holds the older per-gap sets, which the tests use, until the 9 Jan mix check has run.
- **Slots board**: 8 slots an account, each with advice (keep, raise, relist, cancel, what to buy next). Blue = estimated since it was last seen.
  Buttons: Done, Fully bought, Fully sold, Edit, Undo Done. The panel closes after a tap, so a double tap can't press the next offer.
- **Profit on each slot**: listings at their own price against what the stock cost; bids and suggestions "est".
- **Pump guard**: a bid 8% or more above the item's usual price (last day) is bought at half size, with a tag.
- **Screenshots**: offers and History, full screen or split screen. Unsure readings are yellow. The account name in the chat is checked.
- **What counts as true**: the game's History beats a Done guess. Saving History screenshots drops Done entries from that time that aren't in them,
  or are there at another price or in parts (Trades.settleDone, dropUnseen).
- **Unmatched lists** under the slots: last 48 hours, from 50k. Stock bought on one account and sold on another is left out as "moved".
- **Two devices at once**: slots and cash are merged account by account (Trades.mixAccounts).
- **Background jobs** (GitHub Actions): prices and picks logged about every 15 minutes (branch backtest-data); the weight lab once a night (branch
  weight-lab). Both were running fine on 28 Dec.

## Decided: don't reopen
- **Fills**: the base case is that Sam gets ALL the trading at his price. The old 30% assumption is gone.
- **Factor tests** replay Edd's and Sam's game at their real check-in intervals from every 5-minute start, each interval on its own, and look at the
  whole spread of results, not top against bottom.
- **Accounts are separate**: profit only from a buy and a sale on the same account. Side effect: stock moved between accounts counts no profit or loss.
- **No item over 25%** of an account's total money (coins plus open offers).
- **A confirmed part-fill** in a slot counts as already collected.
- **Pumped items at half size, not banned**: about the same average return, but 17 to 20% of them lost over 5%, against about 4% of normal items.
- **Black mask (10) and Black mask** are one item for matching.
- **Don't guard bids** against dumped low trades: Sam wants to catch flash sales. No changes sent to the Flipping Utilities developers.

## Open
1. **31 Dec, read first: tune one set, not six.** Sam wants a single set shaped to his real check-ins. At those, across three accounts, "Limit ROI" at 20 (below)
   lost 2% and combo 079 did no better than 0 to 3% with one fixed setting, so neither is worth switching on. Next, after the 9 Jan mix check: one search
   for the best single set, scored at the real check-ins, checked on days it hasn't seen, with the order slots are filled in tested too.
   Older notes: **Weights: the main question.** The weight lab has 4 fresh days (23 to 26 Dec), too few to switch. One change stands out in both the old and the
   fresh days: **"Limit ROI" at 20 (now 0)**. 30 min: +2.9% (12 of 13 old days) and +3.9% (4 of 4 fresh); 1 hour: +1.7% (11 of 13) and +3.6% (4 of 4).
   Look again at about 10 fresh days (from 3 Jan): `node tools/analysis/weight-lab.js report <weight-lab branch>/results`. Expect some
   winners by luck: about 280 mixes are tested. Combinations that shone on 4 fresh days (019, 185, 181) need the same patience.
2. **240 Cactus spines** bought on Flipping Hal on 25 Dec at 2,528 have no sale recorded. Sam to check his bank or say they sold.
3. **3,255 Red chinchompas** on Hals Angel: bought at 868, listing cancelled after 3,036 sold at 849, not listed again yet (28 Dec 20:53).
4. **Hal Raiser's "Sold, no buy tracked"** (9 rows, 28 Dec): the sales are real; most look like drops or things Edd made. Clear all if so.
5. **Split-screen quantities**: 4 in 200 could be wrong without going yellow. The bag's stacks and the chat's part-fills aren't read at that size.
   An easy next step: when a quantity is unsure, use the one already known for the same item, side and price (Magpie jar 113 read as 13).
6. **Pump guard** rests on one week (21 to 27 Dec); worth a second look with January's prices.

7. **Better picks**: the base case is in tools/analysis/perfect (README there). Following the screener at the real check-ins made 46m on 7 to 29 Dec, perfect
   picks from its own list 300m. Time of day, time away and
   trading jumps didn't help enough. One mix did (+12%, `mix.js`, frozen 30 Dec): not live; check it on fresh days from 30 Dec, about 10 of them, first.

## How to work on it
- Files: core.js (ranking), tools/trades.js (matching, advice), ge-shot.js (screenshot reader), tools/combine.js (item combinations), tools/sim.js
  (replays), index.html (the page). Tests: `npm test` (187 pass).
- Release: edit; raise the `?v=` tag of any changed script in index.html; `npm test`; if the ranking output changes on purpose, `node tests/golden.test.js
  --update` and say why in the commit; add a dated note to the end of SPEC.md; commit; `git pull --rebase`; push to main; wait 80 seconds; check
  the live page in Chrome (the cloud shell can't reach github.io).
- Testing on the live page: it holds real data. Block saving first (reject non-GET fetches, keep localStorage writes in memory), then close the tab.
- "Check these screenshots": run the reader on the files, compare every row, slot and cash figure by eye with the picture, then with what the live
  page saved, then look at the unmatched lists. New edits reach the shared file one at a time, so wait a minute before calling a row missing.
- Shared edits (trades added or removed, slots, cash, marks) are lines in one file; the page keeps a copy in IndexedDB `hcvalue`, store `rx`, key
  `file:views/views-1970-01-01.jsonl`, and sends from localStorage `hcvalue.outbox`.
- Heavy replays: one at a time, `--max-old-space-size=6000`.
- Sam wants short answers in plain words, no jargon, with what it means for him first.

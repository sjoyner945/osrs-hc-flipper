# Perfect play: the base case for better picks (30 Dec 2026)

How much could have been made at the real check-ins, with the money the accounts had, by someone who knew the future? New ways of ranking
are measured by how much of the gap between "following the screener" and "perfect" they close.

Rules: 8 slots an account, the real check-in times (an offer placed or a GE screenshot, within 5 minutes counts as one), a bid is collected and
listed at a check-in, no item over 25% of an account, 4-hour buy limits, never the same item on two accounts at once, all of the trading at our price.
Money is what the account had that day, so profit isn't compounded. Bids are held up to 12 hours and listings up to 24 (or to the next check-in).

| 7-29 Dec 2026 | Profit |
| --- | --- |
| Really made | 41m |
| `follow.js`: the screener's rules to the letter | 46m |
| `solve.py C Cok ok=1`: best items on its list, its prices (**the base case**) | 300m |
| the same with half the trading (`share=0.5`) | 190m |
| `solve.py C Call`: best of all items, its prices | 334m |
| `solve.py D Dband band=0.2`: best prices within 20% of the usual | 573m |
| `solve.py D Draw`: best prices, freak trades too | 838m |

Accounts are solved one after another, so the true ceiling is slightly higher. The quotes come from today's core.js, whose weights were partly fitted on
these days. Account money before 27 Dec is an estimate.

Tried on the full replay and not switched on: how an item's flips went over the last 3 days mixed into the score (-1.5 to -4%); a pool of 60 instead of
30 (-14%); a boosted-tree model trained on earlier days only (+3%, ahead on 10 of 18 days).

## Second round, 30 Dec: signals the ranking doesn't see

Models trained on earlier days only, on the live factors plus time of day, time until the next check, jumps in trading, or a recent-hours estimate: none
clearly beat the live score on their own (-2 to +2% on the full replay); mixed half and half with it, +4 to +5%, not steady.

**`mix.js`, frozen on 30 Dec:** half the live score's place, half the place by what this exact quote would have made per slot-hour at the last 24 hours'
trading, slots filled in that order. No training. 9-29 Dec, average of eight replays: 43.8m to 49.2m (+12%), ahead in 8 of 8 and on 16 of 21 days; +22% with
half the trading; shares of 0.3 to 0.7 gave +8 to +12%; less lost on losing flips (6.1m against 7.6m). It needs the new order too: with today's order
(most profit first within the top 30) the same mix did 8% worse. It was the best of nine rankings tried, so luck is part of it: judge it on days from 30 Dec only.

## Third round, 30 Dec: raising a listing while it's selling (dropped the same day)

**`raise.js`, dropped, don't switch on or re-test in the replay.** The idea: if part of a listing has sold in the last hour and the screener's list price is now
2% or more above it, re-list the rest at the screener's price. In the replay it made +4.6% on 7-29 Dec and was ahead on 20 of 23 days, but the gain isn't real.
Sam spotted why: while our listing is up, a buyer paying more is matched to ours first, at our price, so that higher price would hardly ever show. The
replay uses past prices, which don't react to our listings. Checked two ways: about 30% of part-sold listings in the replay saw trades 2%+ above them, against
5 of 194 real ones; and without the raises that relied on such trades the gain is 0%. Fresh days can't settle it, as they run through the same replay.

The same flaw may flatter anything that re-lists higher after the market rises, perfect play's 300m included (not measured). Before
trusting a new listing rule, check that its signal could appear with our own listing in the market.

## Running it
Private data goes in a work folder **outside the repo, never committed**: `raw/` with, from Sam's Drive, `<account>.json` for the three accounts,
`slots-<day>.jsonl`, and `views-1970-01-01.jsonl` saved as `edits.jsonl`; and `money.json`, `{ "from": "2026-12-07", "m": { "<account>": [millions per day, ...] } }`.

    node build.js <data> <work>          # compare its total with the page's all-time profit
    node money.js <work> <first day> <last day>   # writes money.json from the screenshots (good from 28 Dec 2026)
    node --max-old-space-size=5000 prep.js <data> <work>
    ONE=1 FROM=2026-12-30 node --max-old-space-size=5000 prep.js <data> <work2>   # the page since 31 Dec (one set); <work2> = a copy of <work>
    node --max-old-space-size=5000 follow.js <data> <work>
    node --max-old-space-size=5000 mix.js <data> <work> 2026-12-30   # the frozen mix on fresh days
    python3 solve.py <work> C Cok ok=1   # needs g++, numpy, scipy; about 6 minutes
    python3 verify.py <work> Cok         # must say: broken rules {}

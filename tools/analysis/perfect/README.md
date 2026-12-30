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

## Running it
Private data goes in a work folder **outside the repo, never committed**: `raw/` with, from Sam's Drive, `<account>.json` for the three accounts,
`slots-<day>.jsonl`, and `views-1970-01-01.jsonl` saved as `edits.jsonl`; and `money.json`, `{ "from": "2026-12-07", "m": { "<account>": [millions per day, ...] } }`.

    node build.js <data> <work>          # compare its total with the page's all-time profit
    node --max-old-space-size=5000 prep.js <data> <work>
    node --max-old-space-size=5000 follow.js <data> <work>
    python3 solve.py <work> C Cok ok=1   # needs g++, numpy, scipy; about 6 minutes
    python3 verify.py <work> Cok         # must say: broken rules {}

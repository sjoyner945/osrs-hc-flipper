# GE Value Screener: ranking spec

Kept in step with `core.js`: every change to the ranking logic updates this file in the same commit. Check numbers
(1–12) and factor numbers (1–12) are stable, so logged backtest records stay comparable across versions.

## Data

| Data | Endpoint | Window | Used for |
| --- | --- | --- | --- |
| Item metadata | `/mapping` | cached 24h | name, buy limit, members, high alch, potion doses |
| Latest trades | `/latest` | latest instant-buy and instant-sell | recency, ref, listing ceiling |
| 5-minute blocks | `/5m?timestamp=` × 48 | last 4h | interpolated prices, volumes, market VWAPs, stability checks |
| Hourly blocks | `/1h?timestamp=` × 24 | last 24h | σ, 24h spread, 24h trend, sell spike |
| Main game 24h | main `/24h` | last 24h | factor 9 (Hardcore mode only) |
| 30-day series | `/timeseries?lookback=30d` | top 40 by score, hourly | factor 8, 7-day basis (page only; the backtest Action uses 24h) |
| Sets, tax exemptions | OSRS Wiki `api.php` | cached 7 days | set recipes, main-game tax-exempt list |

Game mode: Hardcore (`/api/v2/osrs-hc/`, no tax) or main game (`/api/v2/osrs/`, 2% tax).

## Definitions

- **Instant-sell (low)** fills your buys; **instant-buy (high)** fills your listings. **VL / VH**: units of each over the 4h window.
- **VWAP**: Σ(block price × volume) ÷ Σ volume for one side over a window.
- **share**: fraction of the trading at your price that you get: all of it (100%) in both modes since Dec 11. **budget**: cash for one slot. **Q**: quantity.
- **ref** = (latest instant-buy + latest instant-sell) ÷ 2.
- **σ** = std dev of hourly mid-prices over 24h; 0.5% of ref if there's no history.
- **net(p)** = p − tax. Tax = 0 on Hardcore; main game floor(2% × p), max 5m, 0 for wiki tax-exempt items.
- **Bond fee**: Old school bonds only, 10% of ref off any resale. ref stands in for the GE guide price, which lags and isn't in the API.
- **margin** = net(list) − bond fee − buy, at the offer prices (after the queue step).
- **fill time** = max(Q ÷ (share × VL ÷ 4), Q ÷ (share × VH ÷ 4)). **fillQ** = min(Q, share × VL, share × VH). **p4h** = fillQ × margin.

Settings (defaults): cash 100k, buy slots 4, share 100% in both modes from Dec 11 (was 30%; the box is hidden), max hours to fill 4, minimum quantity 1, minimum units each side 5, minimum gp on the quieter side 50k.

## Step 1: quantity and prices

0. **One-off dumps.** On each side, if one 5-minute block holds over half of the 4h volume, that block's volume is
   weighted 0.5 × (1 − age ÷ 4h) (half when fresh, nothing at 4h old) everywhere below: VL / VH, the price walk, the
   4h and past-hour VWAPs, and so the quantity, fill time and checks 4, 5 and 7. Hourly buckets for checks 11 and 12 and
   the new-factor measures use raw volume.

1. **Interpolated limit prices.** Sort the 4h blocks of one side (instant-sells ascending for buying, instant-buys descending for selling), accumulate volume to need = Q ÷ share, and interpolate inside the crossing block: previous price + (this − previous) × (need − cumulative before) ÷ block volume. When need falls inside the first block, "previous" is that block's own price, so the result is its price. If volume never reaches need, use the last price. Results: **wb**, **ws**.
2. **Market anchors.** mkt = past-hour instant-sell VWAP; mktHi = past-hour instant-buy VWAP. A side is "thin" if it traded in fewer than 3 of the 12 five-minute blocks of the past hour, or under 25% of VL ÷ 4 (VH ÷ 4); then the 4h VWAP is used.
3. **Limit prices.** ibuy = round(max(wb, mkt)); isell = round(min(ws, mktHi)).
4. **Offer prices.** Buy: if mkt < ibuy, max(ceil(mkt), round(ibuy − 0.75 × (ibuy − mkt))), else ibuy. List: with upHi = min(latest instant-buy, mktHi), if upHi > isell, max(isell, round(min(latest instant-buy − 1, isell + 2σ, isell + 0.75 × (upHi − isell)))), else isell. **Queue step**: at 100 gp or more, buy + 1 and list − 1. **Last trade below the market** (Dec 7): at 100 gp or more, if the latest instant-sell is below mkt and + 1 would be lower, the bid is latest instant-sell + 1. The margin and check 6 use these stepped prices, so list − 1 ≤ buy + 1 always fails check 6.
5. **Quantity.** Q = floor(min(buy limit, budget ÷ price, share × min(VL, VH) × max hours ÷ 4)), sized at ref, re-sized at the resulting buy price, then capped at floor(budget ÷ buy). A typed lookup quantity is used as-is.
6. **Derived.** Limit ROI = (net(isell) − fee − ibuy) ÷ ibuy. Current ROI = (net(mktHi) − fee − mkt) ÷ mkt. 24h spread = 24h instant-buy VWAP − 24h instant-sell VWAP.

## Step 2: filters

Each failure is recorded as a reason and as its check number (`r.failed`).

| # | Check | Fails when | Default |
| --- | --- | --- | --- |
| 1 | Members | F2P-only on and item is members | off |
| 2 | Affordable | budget < buy | – |
| 3 | Minimum quantity | Q < minimum | 1 |
| 4 | Value traded | min(VL, VH) × ref < minimum gp | 50k |
| 5 | Units traded | VL or VH < minimum | 5 |
| 6 | Margin floor | margin < 2 gp or < 0.5% of buy | – |
| 7 | Fill time | fillQ < 1 or fill time > max hours | 4h |
| 8 | Recency | older of the two latest trades ≥ 2h old | 2h |
| 9 | Spread sanity | 24h spread ÷ margin < 0.5 | 2× |
| 10 | Sharp move | past-hour market differs from the 4h median block price on that side by > max(3σ, 10% of ref) | – |
| 11 | Collapse | past-hour instant-sell VWAP > 25% below the hourly VWAP 3–4h ago (2–3h if empty), drop ≥ 5 gp | 25% |
| 12 | Swing | either side's four hourly VWAPs span > 25% ((max − min) ÷ min), span ≥ 5 gp | 25% |
| 13 | Falling knife | drift > 50% of margin (see below) | 50% |
| 14 | Expected loss | evMargin ≤ 0 (see below), when check 13 hasn't already failed | 0 |

**Drift.** Over the hours in the last 24h where both sides traded (at least 8), the slope of log(mid) per hour is the
Theil–Sen estimate (median of all pairwise slopes). It counts only if the fall over the span is at least 2 std devs of
the residuals around that line, so a daily cycle on a flat item reads as 0. Hold = max(2h, fill time + 1h).
drift = max(0, −slope) × hold × list price, per unit. Rising prices add nothing. adjMargin = margin − drift;
limit ROI and margin ÷ σ are taken after drift.

**Short window** (Dec 7). The same Theil–Sen trend over the last 6 hours (`slope6`, needs 5 two-sided hours, same
2-std-dev test). When it falls more steeply than the 24h trend it is the slope used for check 13 and the drift
adjustment (`slopeWin` = "6h"). Overnight Dec 6-7, items it flagged did worse (main 8h −1.6% vs 0.0%, Hardcore 8h −0.5%
vs +0.4%). `drift6` is still logged.

**Unwind risk.** Unsold listings are re-priced at each 2h check-in (CHECKIN_H): first to the buyers' price now (mktHi),
then LADDER = 0.25, 0.5, 0.75 of the way from mktHi to the sellers' price (mkt), never raised, then sold at mkt.
chance(p) = 1 − e^(−2h × share × V(p) ÷ 4 ÷ Q), where V(p) = instant-buy volume in the last 4h in 5-minute blocks priced
at or above p. pSell = chance(list). exitIfNot = expected net proceeds per unit down the ladder (tax at each price).
evMargin = pSell × adjMargin + (1 − pSell) × (exitIfNot − fee − buy − drift).
p4h = fillQ × evMargin; limit ROI is reduced by (margin − evMargin) ÷ ibuy. Tagged "falling ~x%/h" when drift ≥ 20% of
the margin.

Picks only: a **sell spike** (isell > median + 2 × sd of the 24 hourly instant-buy VWAPs) is tagged and kept out of picks;
its score is not changed. Sharp movers and locked items are also kept out of picks. No cap on margin %; over 40% is tagged.

## Step 3: factors

| # | Factor | Weight | Value | Better |
| --- | --- | --- | --- | --- |
| 1 | Profit per 4h | 0 (was 15) | p4h (after drift and unwind risk) | higher |
| 2 | Limit ROI | 20 (was 15) | as above, less (margin − evMargin) ÷ ibuy | higher |
| 3 | Current ROI | 15 (was 10) | as above | higher |
| 4 | Margin ÷ std dev | 20 (was 15) | adjMargin ÷ σ | higher |
| 5 | 24h margin holds | 0 (was 10) | 24h spread ÷ margin, clipped to [−1, 2] | higher |
| 6 | Traded volume | 0 (was 10) | min(VL, VH) × ref | higher |
| 7 | Now below buy | 0 (was 5) | (ibuy − latest instant-sell) ÷ σ | higher |
| 8 | Cheap vs history | 5 | (ref − mean) ÷ sd: 7-day for the top 40, else 24h | lower |
| 9 | Cheap vs main game | 0 (was 5) | ref ÷ main 24h mid − 1 (Hardcore only) | lower |
| 10 | Fill speed | 5 | fill time | lower |
| 11 | 24h trend | 0 (was 5) | (mean of last 4 − mean of first 4) ÷ first 4, over hourly mids of hours where both sides traded; needs 8 such hours | higher |
| 12 | Near alch value | 0 (was 10) | (high alch − nature rune) ÷ buy − 1; −1 with no alch value | higher |

## Step 4: score

Each factor becomes a rank in [0, 1] among candidates (items passing Step 2 plus qualifying decants and set unpacks):
sorted in the "better" direction, rank = position ÷ (n − 1), with **tied values sharing the average position of their
run**. A single candidate ranks 0.5. Missing values rank 0.5.

score = 100 × Σ(weight × rank) ÷ Σ weight. If every weight is 0, no score is computed and the page shows a settings warning.

## Step 5: buy slots

Pool = candidates minus sell spikes, sharp movers and locked items, plus qualifying decants and set unpacks. For each slot,
budget = min(cap, unspent cash ÷ slots left), cap = 25% × (cash + what Edd's open GE offers hold); the pool's items are limited to the
30 with the best score (`PICK_POOL`; decants and set unpacks scoring at least the 30th's score stay in); every unused
pool item is re-run through Steps 1–2 at that budget; the highest p4h wins (Dec 7, was p4h × score); its cost comes off the cash. Then each pick is topped up with the leftover cash if it still passes, up to the cap: no pick costs more than 25% of
cash, top-ups included (Sam, Dec 9; was a third of cash or one slot's share if bigger: `MAX_PICK_SHARE`).

Decant (Bob Barter) and set unpack (GE clerk) combinations qualify when every leg traded within 2h, isn't a spike or
sharp mover, has swing and collapse ≤ 25%, meets the minimum gp and units, and the combination has profit > 0, fits the
max fill time and the minimum quantity. They're scored on profit, ROI, traded volume (smallest leg), fill speed and
trend (weakest leg); other factors rank 0.5.

## New factors (new-factors spec, Dec 6): logged, weight 0

Computed for every item, shown in the pop-out and logged with every backtest record (`nf` and `factors`); they don't
change the ranking until the backtest shows they predict realised ROI. Constants are in `NF` in core.js. Since Dec 7,
crash risk (16) carries weight 15, and since Dec 8 volume steadiness (13) weight 5; the other two stay at 0.

| # | Factor | Value | Better |
| --- | --- | --- | --- |
| 13 | Volume steadiness | min(N_eff sells, N_eff buys) ÷ 48, N_eff = 1 ÷ Σ(block share)² over the 48 five-minute blocks | higher |
| 14 | Margin persistence | share of two-sided hours in 7 days with net(avgHigh) − fee − avgLow ≥ margin; needs 24 such hours | higher |
| 15 | Flow imbalance | ΔI = I(last hour, or 2 if under 20 units) − I(24h), I = (buys − sells) ÷ (buys + sells) | higher |
| 16 | Crash risk | max(0, −5th percentile of H-hour log returns over 7 days) × buy ÷ margin, H = buy + sell time (2–24h); needs 20 returns | lower |

Also logged: market-wide time-of-day ratios ρ_L (next 2h vs last 4h, sells) and ρ_H (2–4h ahead, buys), clamped
0.25–2 (measure 1, version A); V_eff = V × min(1, N_eff ÷ 12) per side; persistence over the last 24h; the worst H-hour
move; z vs the market index. Tags: "one-off dump" (one block > 50% of a side's 4h volume), "margin rarely seen"
(persistence < 25%), "crashed this week" (a H-hour move below −20%).

Market index (F2): each hour, the gp-weighted mean change in log mid of the 300 items with the most gp traded over the
last 24h, two-sided hours only, chained from 100. The Action keeps 7 days of hourly blocks and writes
`hist7-<mode>.json.gz` (prices and index) to the backtest-data branch; the page loads it in the background.
The backtest panel compares buy-fill errors with and without ρ and V_eff. Not yet built: measure 1 version B (per-item
profile), measure 6 (track record, needs 14 days of records) and the update-day flag.

## Backtest (review spec, change 1)

`tools/backtest.js`, run every 15 minutes by `.github/workflows/backtest.yml` (full logging at most every 25 minutes), ranks both modes with this core (settings in
`tools/backtest-config.json`) and logs the picks, the ranked items (all of them on Hardcore, the top 150 on the main game) and the excluded items with their check numbers (every one that can be scored, Q ≥ 1, on Hardcore; 200 sampled on the main game; 50 sampled before Dec 8). Every five-minute price block is archived by UTC day in `archive/five-<mode>-<day>.json.gz` (Hardcore kept for good, main game 7 days), so any idea can be replayed over past prices. Each
record is evaluated at 4h, 8h and 12h using only blocks after it: buys fill from share × instant-sell volume at or below the
bid; listings fill from share × instant-buy volume at or above the list, what was bought is listed at each 2h check-in (a variant listing
as soon as bought is also recorded); from v4, unsold listings are cut down the same ladder as the ranking assumes; unsold stock is valued at the last hour's instant-sell VWAP after tax. Each result
splits into profit on sales made, stock held sold to buyers now, and stock held if the listing fills later (all after tax). Data lives on the
`backtest-data` branch and is shown in the page's Backtest panel.

Item records also carry the latest trades at ranking time (`lastLo`, `lastLoT`, `lastHi`, `lastHiT`). When the latest
instant-sell is below the past-hour sell VWAP (mkt) and the bid is 100 gp or more, the evaluator also scores an
alternative bid of lastLo + 1 gp (if lower than the real bid) and stores it as `alt: { buy, seq }` in the result. Logged
only; it tests whether the bid should follow the last trade once the bidder behind the hour's VWAP has gone.
The mirror for listings (Dec 7, logged only): when the latest instant-buy is above the past-hour buy VWAP (mktHi) and
the listing is 100 gp or more, the evaluator also scores listing at lastHi − 1 gp (if higher than the real listing),
with the real bid and the same 2h price-cut ladder, as `altList: { list, seq }`.

**Price break** (Dec 7, logged only). For each item the core looks in the 4h window for the split point where both sides
moved to a new level and stayed there: at least 30 minutes either side, trades on both sides in 3 five-minute blocks
before it, 3 blocks of sells and 1 of buys after it, the mid moved at least 2% and 3 gp, and at least 9 in 10 trades
since on the far side of the old level (below the old sellers' VWAP for a fall, above the old buyers' for a rise). The
biggest such move is kept: `lvlDir` (−1/+1), `lvlAge` (minutes), `lvlGap`, `lvlPost` (sell and buy VWAPs since), and the
prices anchored to the trades since (`lvlBuy` = post sell VWAP + 1, `lvlSell` = post buy VWAP − 1, at 100 gp or more,
never above the current buy and list). Records carry `lvl: { dir, age, gap, post, buy, list }`; the evaluator scores
those prices as `lvl: { buy, list, dir, seq }` when they differ. Nothing in the ranking or the offers changes yet.

**Long-term archive and test harness** (spec v2, Dec 9). After each save the workflow copies every finished day (up to
two days ago, UTC) of `records/`, `results/` and `archive/` to the `backtest-archive` GitHub release
(`tools/archive-days.sh`; assets `records-<day>-<mode>.jsonl.gz`, `results-<day>-<mode>.jsonl.gz`,
`five-<mode>-<day>.json.gz`; from January 2027 one release a month, `backtest-archive-<YYYY-MM>`), so data outlives the branch's 30 days and the main game's 7. `tools/analysis/table.js`
joins records and results into one row per logged item per run; `tools/analysis/report.js <data-dir> [--mode]
[--since] [--asof]` prints, per mode, the waterfall at 4h and 8h, picks by price band and trading volume, and the factor
pairs whose raw values move together (rank correlation 0.5 or more). With `--since 2026-12-07T14:00Z --asof
2026-12-09T08:30Z` it rebuilds the 9 Dec dashboard waterfall exactly (test 0). Nothing in the ranking changes.

**Fill check** (spec v2 test 2, Dec 9). In the trades step the backtest also replays its fill rule at each of Edd's
real buy offers (`tools/fillcheck.js`): from the offer's start, at its price and size, over the archived five-minute
blocks. It writes totals only to `trades/fillcheck-hc.json`: the median of predicted ÷ real hours to fill on completed
buys (pass: 0.75–1.25), the share that would make them match (`implied`), units over each offer's life, and the same
ratio by price band. Fill times come from the history of Edd's GE slots: the receiver keeps each post of RuneLite's saved slots (price, size and quantity filled per slot) as a line in `slots-<day>.jsonl`, read with `kind=slots`; the Flipping Utilities file keeps one record per offer, so it has no fill times. The file also carries a data check (`data`) and Edd's price against the pick his page showed (`vsShown`). Buys whose first fill came within five minutes are counted apart as instant buys (they most likely took sellers' existing offers); the rule is judged on waiting buys only. Offers with no fills carry no price in the plugin's file, so they are counted but not replayed.

## Changes log

- Dec 6, 2026 (phase 1): ranking moved to `core.js`; average ranks for ties; zero-weight warning; sell spike no longer
  halves the score; factor 11 uses two-sided hours; check numbers recorded; backtest log, evaluator and panel.
- Dec 6, 2026: check 13 and the drift adjustment. The first backtest losses (Dragon boots, Zombie axe) were items in a
  steady 24h fall that no 4h check saw. On the golden snapshots: Hardcore ranked 126 → 120, one pick changed;
  main ranked 623 → 588, picks unchanged.
- Dec 6, 2026: unwind risk (check 14), tax-aware on the main game. Golden: Hardcore ranked 120 → 119, picks reordered
  with one change; main ranked 588 → 561, picks unchanged. Backtest evaluator v3 adds salesPL, heldNow and heldAtList
  (same fill model as v2).
- Dec 6, 2026: the unwind assumption is now Sam's re-pricing ladder (cut every 2h towards the sellers' price) instead of
  selling to buyers after 8h, in both the ranking and the backtest (evaluator v4). Golden: see commit.
- Dec 6, 2026: new-factors spec measures 1–5 and the market index, logged with weight 0 (no ranking change; golden
  output unchanged). The backtest Action now keeps 7 days of hourly blocks.
- Dec 6, 2026: records log the latest trades; the evaluator also scores the alternative bid lastLo + 1 (logged only, no
  ranking change; golden output unchanged). On the day's records it would have changed about 45% of bids, a median
  ~2% lower, with about 10% fewer buys filling and higher P/L in 3 of 4 mode × horizon tests.
- Dec 6, 2026: no pick takes more than cash ÷ slots (slot budget and top-up both capped). On Dec 6's backtest runs, 14
  of 48 Hardcore picks and 2 of 48 main-game picks had taken more (up to 50% and 81% of cash). Golden: same picks in
  both modes; Hardcore quantities 4167 → 4166 and 2371 → 2364, main 8 → 6 (Mystic smoke staff) and 7956 → 5383.
  Also logged: the 6-hour fall (`slope6`, `drift6`) and its tag, no weight.
- Dec 6, 2026: the per-pick cap raised to a third of cash (or one slot's share if bigger). On Dec 6's runs 8 of 48
  Hardcore picks and 2 of 48 main-game picks had taken more. Golden against the version before any cap: Hardcore
  unchanged; main Dragonfruit sapling 94 → 106 (buy 131,819 → 133,119), item 2507 7956 → 7177, picks unchanged.
- Dec 6, 2026: the backtest logs every ranked Hardcore item and the main game's top 150 (was the top 50), so the whole
  score range is tested. Records grow about 3×.
- Dec 6, 2026: one-off dumps discounted by age (step 1.0). On Dec 6's records, items whose 4h volume was mostly one
  dump over 2h old did worst (Hardcore 4h −1.8% vs 0.0% without a dump; main 8h −2.2% vs +0.4%, buys filling 30% vs
  79%); fresh dumps did no worse. Golden: Hardcore ranked 121 → 109, one pick replaced (25578 out, 11113 in) and
  others resized; main ranked 583 → 554, two picks replaced (Dragonfruit sapling and 2507 out; a Super attack
  decant and 20074 in).
- Dec 7, 2026, after the first overnight backtest (records from 17:35 Dec 6): (1) bid at the latest instant-sell + 1 when
  it's below mkt (better than the old bid on about 4 in 5 records; Hardcore 8h +0.0% → +0.9%, main 4h −1.5% → −0.7%);
  (2) profit and volume weights to 0 (rank correlation with realised ROI −0.04 to −0.44 and −0.22 to −0.41) and picks
  are the most profitable of the top 30 by score (replayed overnight: Hardcore 8h +88k a run vs +27k, 12h +44k vs −67k;
  main 8h +95k vs −3.4m, with much less cash in use); (3) the 6-hour fall counts in check 13. Golden: Hardcore ranked
  109 → 96 (check 13: 13 → 51), picks 2349 out, 12938 in, 890 2502 → 2971; main ranked 554 → 533 (check 13: 96 → 251),
  all four picks replaced by smaller items (10380, 10378, 2497, 19490). Page settings: saved profit and volume weights
  reset to 0, other custom weights kept.
- Dec 7, 2026 (afternoon): reweighted from the backtest (records 17:35 Dec 6 to 13:15 Dec 7; rank correlation of each
  factor with realised ROI per item at 8h, Hardcore / main): Limit ROI 20 (+0.34 / +0.52), Current ROI 15 (+0.37 /
  +0.46), Margin ÷ std dev 20 (+0.31 / +0.33), Crash risk 15 (+0.32 / +0.36; was logged at 0), Fill speed 5, Cheap vs
  history 5; 24h margin holds (−0.09 / −0.31), Now below buy price, Cheap vs main game, 24h trend and Near alch value
  to 0. On the same data (in-sample) the score's link to realised ROI rose from +0.24-0.49 to +0.27-0.57 and the top-30
  picker made slightly more (Hardcore 12h +90k a run vs +59k; main 8h +105k vs +100k). Golden: ranked unchanged
  (Hardcore 96, main 533); Hardcore picks 11113 out, 5371 in, 888 5555 -> 4537, 890 2971 -> 2364, 12938 6 -> 7; main
  10378 and 19490 out, 28878 and 4099 in. Page settings v6: saved weights reset to the defaults. The backtest now logs
  every ranked item in both modes (main game was the top 150), so what is logged doesn't depend on the weights.
- Dec 7, 2026: seven more factors logged at weight 0 for a fill × sell × margin model (what the eye reads off the
  charts): buyers active (5-minute blocks with buyers in 4h, and in the last hour), minutes since the last buyer,
  sellers' price spread over 4h ÷ their average, buyers' 3h price trend, margin in gp, and quantity ÷ buyers' units per
  hour. In `factors` and `nf` of every record. No ranking change; golden output unchanged.
- Dec 7, 2026: Edd's real trades. His Flipping Utilities file reaches Sam's Drive through tools/trades-receiver.gs (a
  cron job on his PC posts it every 10 minutes when it changes). With the TRADES_URL secret set, each backtest run reads
  it (tools/trades.js): offers at their latest state, sales matched to earlier buys, newest first since Dec 29, of the item, each
  buy matched to the screener's last record for the item. Only an aggregate summary is written to the data branch
  (trades/summary-hc.json: flips, units, cost, profit, ROI, share winning, share of buys on ranked items and picks, the
  screener's predicted margin vs the realised one, Edd's buy price vs the screener's). Shown in the Backtest panel.
- Dec 7, 2026: price break logged (proposal 4: stale listings such as Bucket of sand, listed at 275 from pre-dump prices
  when both sides had sat at 248–250 since a 16:15 dump). On the 17:45 Hardcore snapshot: 52 of 818 items have a
  break (27 down); Bucket of sand found (85 minutes, 248/250 since); in the top 40 only Crystal key (list 25,430 →
  21,751). Ranking unchanged; the backtest compares the anchored prices with the current ones.
- Dec 7, 2026 (evening): alternative listing scored in the backtest (logged only): latest instant-buy − 1 gp when it is
  above the past-hour buy VWAP (Cosmic rune: buyers paying 195 against a 177 VWAP, listed at 176). Results gain
  `altList`; no ranking or page change. Replayed on the cached 13h of blocks (records from 05:55 Dec 7): it applies to
  about half the ranked items; Hardcore 8h +6.5k → +8.3k a record (ROI 2.0% → 2.8%, better on 295, worse on 85), 4h
  +1.7k → +1.3k (less sells in time); main game mixed.
- Dec 8, 2026: volume steadiness weighted 5 (Sam approved). Overnight runs neither set had seen: main game better at
  every horizon (8h +80k vs +67k a run), Hardcore better at 8h and 12h (+106k vs +98k at 8h) and worse at 4h; it
  pushes down lumpy items such as Raw pyre fox. Golden output: Hardcore top 40 keeps 38 items, picks unchanged; main
  game top 40 keeps 38, picks 2497 and 4099 → 24613 and 10378. Page settings v7: saved weights get steadiness 5, other
  custom weights kept.
  Backtest: every excluded Hardcore item is logged (was 50 sampled; main game 200), so each check can be tested; every
  five-minute block is archived by day (`archive/`). Edd's trades summary: a buy counts only if a screener run was
  logged in the 30 minutes before it (`buysMatched`, `buysUnmatched`); shares are of matched buys, on ranked items
  (`buysOnRanked`) and in the picker's top 30 (`buysInPool`, replacing `buysOnPicks`, which compared with the
  backtest's own 10m-cash picks rather than what Edd's page showed).
- Dec 8, 2026 (later): what Edd's page showed. A browser with the read key and a "share as" name (Real trades tab)
  sends a view each time the Screener ranks (time, name, game mode, cash, slots, share, max fill, picks, top 30; a
  repeat of the same picks within 30 minutes is skipped) to the Apps Script, which appends it to
  `views-<day>.jsonl` in the Drive folder "GE screener views". The backtest reads the views shared as
  `tradesViewer` (config, "Edd") and matches each buy to the view in the 30 minutes before it: `buysWithView`,
  `buysOnShownPicks`, `buysInShownTop30` in the trades summary (shares only; views stay in Drive).
- Dec 8, 2026: "Edd's offers" panel on the Screener (Hardcore, needs the read key): Edd's open GE offers from the
  synced RuneLite file (`Trades.openOffersOf`: the file's current slots, unfilled offers included), each with advice
  from `Trades.adviseOffer` against the screener's current prices. Buys: cancel (and try a free pick) when the item no
  longer passes the checks or there's no margin at his price; raise to the screener's bid after 30 minutes without a
  fill; cancel and switch after 60 minutes at a fair bid when a free pick makes over 1.5× as much; else keep. Listings:
  from the first 2h check-in, lower along the ladder (buyers' price now, then 25/50/75% of the way to sellers' price,
  then sellers' price), never raised; else keep. Free picks are the page's own picks in items he has no offer in.
  The page now reads Edd's file every minute whenever a key is saved. `#offers-demo` shows made-up offers.
- Dec 8, 2026: real offer prices. Flipping Utilities saves only the average price filled so far, so an offer with no
  fills has no price. RuneLite's Grand Exchange plugin keeps each slot's offer (item, price, quantity, state) in its
  settings file, written at least every 5 minutes; `tools/ge-slots.sh` (cron on Edd's PC, every minute) sends just
  those `geoffer` lines and each profile's display name as `ge-slots.json` to the receiver, only when they change.
  The page matches each open offer to its slot (same item) and uses that price (`Trades.geSlotsOf`, `applySlots`);
  the account is picked by matching the display name to the Flipping Utilities file names.
- Dec 8, 2026: "Bought, not listed yet" under Edd's offers: completed buys of the last 48h less what has sold
  (first-in-first-out) and what is listed in open sell offers (`Trades.unlistedOf`), each with a listing price
  (`Trades.adviseListing`: the screener's list price, with the margin over his average cost or the loss if below).
  `ge-slots.sh` now reads the settings file that holds the slots (RuneLite keeps game-profile data in
  `$rsprofile--1.properties`, not the default profile); `tools/ge-slots.service` and `.timer` run it every minute
  under systemd.
- Dec 8, 2026: "Not for flipping" on Edd's offers: dismisses an open offer (by offer) or bought-not-listed stock (by
  item, up to its latest buy, so a later buy shows again), kept in the browser (`hcvalue.dismissed`); a footer counts
  them with Show/Hide, and each shown dismissed entry has Undo. The GE slot count still includes dismissed offers.
- Dec 8, 2026: the listing ladder in Edd's offers counts from when the stock was bought (`heldSince`: the latest
  completed buy of the item before the listing), not from the listing itself: lowering a price re-lists it, which
  restarted the ladder at its first step each time. A cut still waits for the listing to have had an hour.
- Dec 8, 2026: "Bought, not listed yet" is folded by default and leaves out items with an open buy offer (still
  buying) and positions under 50k gp at cost; its header no longer uses the `.meta` class, whose `grid-row: 2` put it
  under the first offer.
- Dec 8, 2026: "play like Edd" simulation (`tools/sim.js`, run in each backtest run → `sim/summary-hc.json`): a check
  every 30 minutes from 08:00 to 23:00 London time, none overnight; at each check the Edd's offers advice is
  followed (raise, switch, cancel, lower), held stock is listed at the screener's list price, and free GE slots (8)
  get the picks (top 30 by score, highest p4h first; at most a third of cash each). The screener's state at a check is
  that run's records; offers fill from the archived five-minute blocks at the backtest's share (30%). Variants:
  full advice, raises and cuts without switches, cuts only, no changes, checks every 60 minutes, round the clock.
  Reports realised profit on flips (Edd's measure: win rate of completed sales), and the end result with stock valued
  at sellers' (worst) and buyers' (best) prices.
- Dec 8, 2026: an early listing cut: a listing with nothing sold for 30 minutes and above the screener's list price
  (what buyers paid in the past hour) is advised down to that list price at once, rather than at the first 2h
  check-in; the ladder's step is used instead when it is lower. A listing that has sold some at its price is left to
  the ladder. In the simulation's first day this made a little less (cuts only: +205k vs +233k realised).
- Dec 8, 2026 (Sam): listing advice is live at every look instead of at 2h check-ins. A listing above the screener's
  list price is advised down to it at once; stock unsold 2h after buying goes 25/50/75% of the way to sellers' price
  for each further 2h, then to sellers' price (whichever is lower); never up. A listing that sold at its own price in
  the last hour is left alone. Replaces the 30-minute early cut. Simulation, first day, cuts only: +193k realised
  (2h check-ins: +233k; no changes: +253k).
- Dec 8, 2026 (Sam): listings track the screener's list price both ways at every look (relist when it has moved 1 gp
  under 100 gp, else 2 gp or 0.5%); the forced ladder towards sellers' prices is gone. Only a falling item (check 13)
  with nothing sold for an hour is sold to the bids (sellers' price) rather than followed down. A listing that sold
  at its own price in the last hour is left alone. The simulation relists up as well as down.
- Dec 8, 2026: page cleanup (Sam). Your offers (was Edd's offers) sits above Buy now as one table: item, side,
  filled / total, price, when bought, when listed, action, new price or the pick to switch to; rows green (keep),
  yellow (change the price, or list), red (cancel and replace, sell part, or sell now when falling); tap a row for
  the reason and Not for flipping. Buy now is a table: item, buy, list, qty, value, profit per 4h, ROI (profit ÷
  value); decants and set unpacks appear there when they make the picks. No copy-on-tap (the game client can't take
  a paste). Removed: Lock, Not filling (saved locks and bumps are ignored), My trades (screenshots), Decanting and
  Item sets sections, How the prices work, the Backtest panel (reported in chat instead). A More tab holds All ranked
  items and High alch. Slots moved to the top bar. Real trades: no open offers table or footnotes; the share box shows
  only until a name is set. The item pop-out keeps one line under the prices.
- Dec 8, 2026: To list counts every sale since an item's first buy started against its lots (oldest first), instead of
  matching in time order, which missed sales of stock collected while the buy was still filling. A "Clear all To list"
  button marks every shown row as handled (a later buy of the item shows again). The More tab's sections no longer
  show on the other tabs (missing `[hidden]` rule); the bonds note is gone from the header.
- Dec 8, 2026: flips match sales to buys by when each buy was placed (not its last fill), so a sale of stock
  collected while the buy was still filling counts. Sales with no stock wait in a running list and take a buy placed
  up to 10 minutes later (clock slop); what's left is stock from before tracking (`flips.unmatched`). Edd's profit and
  flip counts on the Real trades tab and in the backtest summary change accordingly.
- Dec 9, 2026 (spec v2, test 0): test harness (`tools/analysis/`) and the long-term backtest archive (the
  `backtest-archive` release). No change to the ranking, the page or the backtest's scoring.
- Dec 9, 2026 (spec v2, test 2): the fill check above. No change to the ranking, the page or the backtest's scoring.
- Dec 9, 2026 (spec v2, test 2): the trades receiver keeps a history of Edd's GE slots (`slots-<day>.jsonl`), and the
  fill check reads fill times from it instead of the Flipping Utilities file, which keeps one record per offer. The
  receiver must be redeployed for the history to start.
- Dec 9, 2026 (Sam): no pick costs more than 25% of cash, top-ups included (`MAX_PICK_SHARE` = 0.25; was a third
  of cash, or one slot's share if bigger). The simulation's default `maxShare` matches. Unsold stock of the same item
  doesn't count towards it yet.
- Dec 9, 2026: Edd's buys are matched to his page views more fairly. A buy counts as on a shown pick if the item was
  a pick in any view from the 2 hours before it (5 minutes after allowed for clock differences), not only the latest
  view: after one buy the page re-ranks for the slots left, so the next buy's item was often missing from the newest
  view. "Buy price vs screener's" on Real trades is now the median of his price against that shown pick's buy price
  (it compared with the backtest's own run, which can differ from his page). The summary also gives how long before
  each buy its item was last shown (`lastShown`) and the old latest-view share (`buysOnLatestViewPicks`).
- Dec 9, 2026 (spec v2, test 1): the simulation can check on a fixed timetable (`grid`, `checkMin`, `offsetMin`): every
  check interval from 08:00 London, each check seeing the latest run at most 45 minutes old.
  `tools/analysis/checks.js` plays every 15 and 30 minutes and every 1, 2, 4 and 8 hours from three start offsets,
  per mode, with profit from matched trades only. The trades summary also says why unmatched buys weren't on a shown
  pick (`notShownWhy`).
- Dec 9, 2026 (Edd): trades made on the mobile app never reach Flipping Utilities (it runs only in RuneLite on his PC),
  so offers collected or cancelled on mobile stayed in "Your offers". RuneLite's saved GE slots, rewritten when he next
  logs in on the PC, now win when they are newer than the trade file (`Trades.reconcileSlots`): an offer no longer in
  a slot is removed, and an open slot the file doesn't know (placed on mobile) is added. The note under "Your offers"
  says how old the slots are and what was removed or added. The fill check only counts a buy's start when it is first
  seen unfilled.
- Dec 9, 2026 (Sam): Edd's trades are also rebuilt from the history of RuneLite's GE slots (`Trades.tradesFromSlots`):
  each offer's real quantity and average price (gp spent ÷ quantity), when the history first saw it and its last fill.
  Offers Flipping Utilities missed (placed or collected on mobile, seen when RuneLite next logs in) are added to its
  offers on Real trades and in the backtest's trades summary (`Trades.mergeSlotTrades`; `tradesFromSlots` in the
  summary counts them). Trades placed and collected entirely on mobile never reach the slots, so they stay missing.
- Dec 10, 2026 (Sam): plan to Edd's next check. The top bar reads "Cash free", "Free slots" and a new "Next check in"
  (30 min, 1, 2, 4, 8 hours, overnight = 10 hours; default 2 hours, which gives exactly the old ranking). Offers may take
  up to max(4, next check) hours to fill: overnight allows bigger, slower offers, and ≈ profit counts what fills in that
  time. Listings are judged on selling before the next check (`checkH` in core.js, was the fixed 2-hour check-in;
  the backtest and tests keep 2). The Settings field "Max hours to fill" is replaced by it. "Free slots" shows how many
  offers Edd has open.
- Dec 10, 2026 (Sam): the 25% limit is of cash free plus what Edd's open GE offers hold (each open offer's size ×
  price, from "Your offers", `Trades.geValue`), passed to core.js as `capBase`; never below 25% of cash. The Buy now
  note shows the limit. The backtest and tests have no open offers, so theirs stays 25% of cash.
- Dec 10, 2026 (Sam): over a longer horizon an item may be sized past its buy limit, since an offer above the limit
  keeps filling each time the limit resets: the limit once per 4 hours started (8 hours: 2×, overnight 10 hours: 3×).
  Up to 4 hours (and in the backtest) nothing changes. Decants and sets keep one limit.
- Dec 10, 2026 (spec v2): `tools/analysis/replay.js` re-runs core.js at any past moment from the archived five-minute
  prices (hourly blocks, latest prices and main-game 24h prices rebuilt from them; `validate` compares a replay with
  the backtest's exact latest run: 25 of the top 30 shared in Hardcore, 24 in the main game). `plan-study.js` replays
  every check interval (15 min to 8 h) the old way and planned to the next check, and plays Edd's day on each.
- Dec 10, 2026 (Sam): `tools/analysis/horizon-study.js` replays each gap between checks (30 min, 1, 2, 4, 8 h) around
  the clock: Edd's play with checks every gap, and for every ranked item at every half-hour a buy over one gap then a
  sale over the next, with each factor's top fifth against its bottom fifth. `--share` sets our part of the trading
  at our price (1 = all of it, since Edd's bid is 1 gp above the best bid; 0.3 = the old assumption). The simulation
  takes `share` and day hours 0–24 for checks around the clock.
- Dec 10, 2026 (Edd): Buy now no longer suggests an item he already has an open offer in, buying or selling (the ids
  in "Your offers" go to core.js as `locks`, which the plan skips). The page re-ranks when those items change.
- Dec 10, 2026 (test only, nothing live changes): two optional limits on the "raise the bid" advice, after the 30-minute
  walkthrough raised Gold ore 223 → 235 at the top of a one-hour jump. `worth`: raise only if the item is still worth at
  least half the profit planned when the bid went in, else move to the free pick. `cap`: no higher than the past 4 hours'
  median sellers' price + 1%. tools/analysis/raise-study.js, 8 Dec 18:05 to 10 Dec 10:10, gaps 30m to 4h, share 1 and 0.3,
  summed incl. unsold: Hardcore now 14.1m, worth 15.5m (+10%), cap 14.6m (+3%), both 15.3m; main now 18.7m, worth 17.2m
  (−8%), cap 18.2m (−2%), both 17.0m. Sam to decide.
- Dec 10, 2026 (Sam): the `worth` raise limit is live in Hardcore's offers panel (the main game keeps today's rule). The
  page keeps each pick's expected profit when shown (`hcvalue.planned`, 6 hours, this device) and passes it as the
  offer's planned profit; a bid with no record keeps today's rule. Tracked as test 10 in spec v2, re-run with the others.
- Dec 10, 2026 (Sam): replaced by `rel` in Hardcore: a stalled bid is raised only if the item at the screener's new bid
  is still worth more per 4h than the best free pick; otherwise switch to that pick. Free picks are valued by the engine
  row's expected profit, the same measure as the item. Same test, incl. unsold, summed over gaps and shares: Hardcore
  now 14.1m, worth 15.5m, rel 16.4m (+16%, better at 7 of 8 settings); main now 18.7m, rel 17.3m (main stays on today's
  rule). The device-side `hcvalue.planned` store is removed. Tracked as test 10 in spec v2.
- Dec 10, 2026 (test only, nothing live changes): the picks' shortlist (PICK_POOL, top 30 by score) against the top 100
  and every usable item (Hardcore has about 97, the main game about 335). tools/analysis/pool-study.js, 8 Dec 18:05 to
  10 Dec 13:00, gaps 30m to 4h, share 1 and 0.3, summed incl. unsold: Hardcore top 30 17.5m, top 100 16.5m, all 16.1m
  (top 30 best at 5 of 8 settings); main top 30 19.5m, top 100 29.5m, all 245.1m, driven by a few very expensive items
  flipped once or twice each (Blade of Saeldor +4.4m, Rondache +3.1m, Eye of Ayak +3.0m), which the 5-minute fill model
  may flatter. Kept at 30 pending a check of those big-item fills.
- Dec 10, 2026 (test only, nothing live changes): Hardcore weight search for Edd's 30-minute checks,
  tools/analysis/weight-study.js. Every check replayed once with factor ranks; weight sets re-score them; Edd's play
  simulated with the live raise rule at 30m and 1h gaps, shares 0.3 and 1, incl. unsold. Searched on 8 Dec 18:05 to
  10 Dec 00:00, scored on 10 Dec 00:00–14:45 held back. Found: Profit per 4h cycle 0→30, 24h margin holds 0→20, Margin
  persistence 0→5, Crash risk 15→30. Training 6.66m → 8.44m (+27%); held-back day 4.37m → 4.84m (+11%, better at all 4
  settings). Profit and 24h margin holds were set to 0 on Dec 7 because the backtest's per-pick scoring found them
  backwards; the simulation of Edd's play disagrees. Sam to decide.
- Dec 10, 2026 (Sam): Hardcore's weights are live (core.js WORLD_W, Core.defaultWeights): Profit per 4h cycle 30, 24h
  margin holds 20, Margin persistence 5, Crash risk 30, the rest as the table. The main game keeps the table. The page
  saves weights per mode (settings v8: Hardcore's saved weights reset to the new defaults, the main game's kept), and the
  backtest scores Hardcore with them. Tracked as test 11 in spec v2: weight-study.js reports the table's weights against
  the live ones on each new day.
- Dec 10, 2026 (Sam: "weights related to the right time period"): Hardcore's weights now follow "Next check in"
  (core.js WORLD_W.hc by gap; Core.defaultWeights(world, checkH), nearest gap by ratio). Per gap, weight-study.js
  searched from both the first Hardcore set and the table on 8 Dec 18:05 to 10 Dec 00:00, each gap played from up to 4
  start times; candidates scored on 10 Dec 00:00–15:30 (held back), incl. unsold, 30% + all trading:
  30 min first set 3.02m (table 2.81m, search 3.03m: kept the simpler set) · 1 hour search set 4.64m (first 4.38m, table
  4.36m) · 2 hours search set 6.35m (table 6.25m, first 6.05m) · 4 hours first set 4.53m (search 4.34m, table 3.76m) ·
  8 hours and overnight the table 2.89m (search 2.40m, first 2.36m). Chosen on one held-back day, so tracked daily
  (test 11, weight-study.js --gaps <gap>). The page keeps hand-moved sliders per mode until Reset weights (settings v9:
  Hardcore's saved weights cleared). The backtest, which plans to 2 hours, scores Hardcore with the 2-hour set.
- Dec 10, 2026 (test only, nothing live changes): weight-candidates.js scored, per check gap, the live set, the table,
  a "smooth" set read off the factor-by-gap results, and the live set with its side-by-side clashes fixed. 8–9 Dec /
  10 Dec to 17:30, incl. unsold: 30m live 4.60/3.30, smooth 3.99/3.45, table 3.87/3.15 · 1h live 7.66/5.04, fixed
  6.75/5.28, smooth 6.46/4.83 · 2h live 10.21/6.98, fixed 9.54/6.76, smooth 9.57/6.40 · 4h live 6.39/5.33, smooth
  6.14/5.22, fixed 6.33/5.01 · 8h live (table) 3.54/3.35, smooth 3.94/2.82. No candidate beats the live sets on both
  periods; kept until more days are in.
- Dec 10, 2026 (Sam): nightly weight comparison. After each finished UTC day the backtest workflow runs
  tools/analysis/weight-nightly.js: Edd's game replayed for that day at every check gap with the live, table, smooth and
  fixed sets, totals added to results/weights-daily-hc.json on backtest-data. 10 Dec is marked chosen (used to pick the
  live sets); 11 Dec is the first fresh day. Rule: switch a gap's set once another leads on 3–4 fresh days running
  (Sam decides). Tracked as test 11.
- Dec 10, 2026 (fix): the simulation (tools/sim.js) now takes the GE tax off main-game sales, in profit, cash and the
  value of unsold stock (replay runs carry the core's tax rule as run.net; Hardcore has none). Every main-game
  simulation before this counted sales before tax, so its profits were too high: the check-interval, plan, raise,
  pool (top 30/100/all) and horizon studies' main-game numbers need re-running. Hardcore numbers are unchanged.
- Dec 11, 2026 (Sam: the three main-game points; tests only, nothing live changes). With the GE tax now taken off:
  1) Re-runs, 8 Dec 18:05 to 10 Dec 23:50, incl. unsold, summed over 30m–4h gaps and 30%/all trading: shortlist top 30
     17.5m, top 100 15.0m, every item −53m (the earlier +245m was the missing tax); raise rules: today's 17.5m, "beats the
     best free pick" 18.1m, the same with a 1.5× margin 18.6m, half-of-planned 17.3m, 4-hour cap 17.5m. Main play by
     gap (all trading): 30m 4.12m, 1h 3.83m, 2h 2.61m, 4h 1.69m, 8h 0.65m, with about 0–1% of the 900m in offers.
  2) Cash use (main-cash-study.js): picks are capped by the GE buy limit, so only dearer items use more cash. Weighting
     gp profit 10/20/40 (and a safer 20 with crash risk and margin ÷ std dev 30) put 1–4% of the cash in offers but
     made less on 10 Dec (held back) at 30m, 1h, 2h and 8h; only 4h gained (table 4.90m, safer20 5.39m, profit20 5.25m).
  3) Weights per gap (weight-study.js --mode main --start both): every gap's search beat the table on the searched days
     by 40–460% and lost on 10 Dec at 30m (2.20m vs 2.58m), 1h (−2.63m vs 4.28m), 2h (5.68m vs 6.65m) and 8h (−11.73m vs
     4.02m); 4h gained (5.29m vs 4.90m). The main game keeps the table. Its candidates (search per gap, profit 10, safer
     profit 20) join the nightly comparison (results/weights-daily-main.json; 10 Dec counts as chosen).
- Dec 11, 2026 (Sam): one stuck-bid rule for both modes, Trades.RAISE_RULE = { rel: true, relBy: 1.1 }: a bid stuck for
  30 minutes switches to the best free pick only if that pick is worth at least 10% more per 4h than this item at the
  screener's new bid; otherwise it is raised. raise-study.js, 8 Dec 18:05 to 11 Dec 07:25, incl. unsold, summed over
  30m–4h and 30%/all trading: main today's rule 19.4m, any gain 20.2m, 1.1x 21.1m, 1.25x 21.1m, 1.5x 21.3m; Hardcore
  any gain 27.3m, 1.1x 27.5m, 1.25x 27.4m, 1.5x 27.4m. The page's offers panel (Hardcore) and the simulations (weight,
  pool and nightly studies, both modes) use it.
- Dec 11, 2026 (test only, nothing live changes): listing rules after the walkthrough's Mithril bar (cut 1,161 → 1,099
  after one quiet half-hour, then sold there while buyers paid ~1,150). Options in adviseOffer's rule: sellPatience,
  sellFloor, sellUp. raise-study.js --sell, 8 Dec 18:05 to 11 Dec 09:55, incl. unsold, 30m–4h × 30%/all trading:
  Hardcore today 28.9m, wait 1h before cutting 28.0m, floor at cost +1% 27.3m, relist up when buyers pay 2%+ more 29.3m
  (+1%, better at 6 of 8 settings), all three 26.8m. Main today 22.2m, wait 1h 22.7m, floor 22.6m, up 2% 22.3m, all
  three 23.1m (+4%, better at 5 of 8). Sam's call (Dec 11): keep the listing rules as they are; the options stay off.
- Dec 11, 2026 (Sam): Hardcore assumes all of the trading at our price (share 100%, was 30%): Edd bids 1 gp above
  the rest, so he is first in line. Evidence: the fill check on 115 of his buy offers, about 41.8k units bought where
  the 30% rule expected about 10.4k, median fill 0.5h against 1.8h expected. The page hides the share box in Hardcore
  (`shareVal()`), the backtest's Hardcore setting is 100, and the simulation's default share is 1. The main game keeps
  30% and its box. The fill check now compares Edd's fills with the 100% rule.
- Dec 11, 2026 (Sam, later): the main game also assumes all of the trading at our price (share 100%, was 30%), for the
  same reason. The share box is hidden in both modes; core.js still takes `share` and defaults to 30 if none is given.
- Dec 11, 2026 (Edd, via Sam): a sale can go unrecorded. On 10 Dec his 1,000 Ruby bolts (e) at 554 and 14,000 Zulrah's
  scales at 49 sold and were collected between 21:04 and 03:24 UTC, when neither Flipping Utilities nor the GE slot
  history recorded anything, so "To list" kept telling him to list them and his profit missed about 174k.
  `Trades.vanishedListings` finds sell listings that left his slots while still SELLING with nothing recorded for them
  (no sale of the item ±10 minutes around the gap) and no relist within 30 minutes. `gapSales` counts each as sold at
  its own price when buyers paid at least that much for at least that many units meanwhile (page: the wiki's hourly
  timeseries for the item; backtest: the archived five-minute blocks); the rest are "ended": no profit, but off "To
  list" (`unlistedOf`'s new `ended` argument). On his 10–11 Dec data: those two counted as sold (+177k), three small
  ones ended.
- Dec 11, 2026 (Sam): trade history on the Real trades tab: every tracked buy and sale, newest first, like the GE's
  history (item, quantity × price each, total, time, where it came from), for Edd to check against the game. Anyone
  with the read key can add a missing trade, hide a wrong one, say a vanished listing sold ("It sold") or didn't
  ("Didn't sell"), and undo. Edits go through the receiver's page-view route as lines `{ at: 0, type: "manual", op, … }`,
  which land in their own file, `views-1970-01-01.jsonl` (`Trades.MANUAL_FILE`), so the receiver needs no redeploy and
  the backtest's view matching never reads them. `Trades.applyEdits` / `allTrades` apply them on the page and in the
  backtest's trades summary (new totals: salesAssumed, tradesAdded, tradesHidden, listingsEnded).
- Dec 11, 2026 (Sam): trade history shows completed trades only (as the GE's own history), with each sale's profit in
  green or red (matched to buys the same way as the profit figures; `flipsOf` records now carry `saleUuid`). Sales with
  no matching buy tracked are shaded, with a tag ("no buy") and a key. Listings that went unrecorded and aren't counted
  move to a "listings to check" box above it ("It sold" / "No, took it back"). New daily summary table above it: per
  day, completed trades, gp traded (buys + sales), profit and return on the buys behind it (by sale day), with a total.
- Dec 12, 2026 (Sam): new factor "Volume vs limit" (`volLim`): the quieter side's units over the last 4h ÷ the 4h buy
  limit. Weight 0 everywhere for now, so the ranking doesn't change; it is logged with every record and shown in the
  pop-out. Evidence (tools/analysis/sticky-study.js --key vl, Hardcore 8–11 Dec): on its own, the top fifth made 0.84%
  on gp placed at a 30-minute check against 0.23% for the bottom fifth, and within the top-30 shortlist the busier half
  made 0.89% vs 0.36% (2h: 2.81% vs 1.82%; 4h: 4.26% vs 3.37%). In the play-like-Edd simulation
  (tools/analysis/vollim-test.js), the live set plus volLim 20 beat live at 1h on all three stretches (8–9 Dec 4.36m vs
  3.69m, 10 Dec 3.88m vs 3.59m, 11 Dec to 22:00 3.08m vs 2.82m), lost at 30 min on all three and was mixed at 2h, 4h and
  8h. So it is tracked, not switched on: the nightly comparison scores a "vol" set (live + volLim 20) at every gap from
  12 Dec, and the morning alert reports it if it leads for 3 fresh days.
- Dec 11, 2026 (Sam): analysis only, no ranking change. Items whose 5-minute prices keep repeating ("sticky",
  tools/analysis/sticky-study.js) did worse at 30 minutes (top fifth 0.4% vs 0.7%) because they are mostly quiet,
  slow-filling items the screener already marks down; not added. Overnight test (tools/analysis/overnight.js: 10m at
  22:00, buys fill until 06:00, then sold), 8–11 Dec: no setting won every night; 8 hours was the only one positive every
  night both ways (sold at 6am +793k, listed at 6am +1.10m over 3 nights); 2 hours made most if listed (+1.32m).
- Dec 12, 2026 (Sam: solve the main game using little of its 900m; tests only, nothing live changes). Why
  (tools/analysis/main-capacity.js, 11 Dec): ~443 items pass every check and could take ~1.9b between them, ~20 of
  them 20m+ each (~1.1b), but those rank ~100–400 by score, so the top-30 shortlist fills the 8 slots with small trades
  (peak ~9m in offers on 11 Dec). Fix tested (tools/analysis/main-deploy.js, sim.js's new pickPool option; Edd's play,
  checks every 30 min 08:00–23:00, 900m, 8 slots, all trading, GE tax, 8 Dec 08:00 to 12 Dec 07:50 carried overnight,
  unsold at buyers' price): live 6.09m (0.7% of cash working); every passing big item (4 slots) −36m in per-day runs;
  top 100 shortlist −0.1m; up to 1 or 2 slots for big items from the top 150 by score 5.00m / 4.40m (two big losses,
  Inquisitor's great helm −2.1m after cuts, Arcane sigil −1.4m); with listings never cut below cost after tax
  (sellFloor): live 6.32m, 1 big slot 6.45m, 2 big slots 7.01m (+15% on live, ~5% of cash working). Few big trades
  (7–8), so not proven; the 2% tax (cap only from 250m) leaves big items little room.
- Dec 12, 2026 (Sam: factors that make big items work, main game; tests only). tools/analysis/main-big-factors.js:
  every 30 min from 8 Dec 18:00 to 12 Dec 07:50, each passing item whose planned buy is 20m+ (~40 a check, 303 items)
  played on its own: bid for one hold, list at the next check's price, sell for one more hold, unsold valued at the
  buyers' price after tax. On average they lose: −0.98% (1h), −0.79% (2h), −0.70% (4h) on gp spent, 49/43/38% of
  filled trades losing. Better half beat worse half on every day: cheap vs history, margin ÷ std dev; at 2h–4h also
  fill speed, small stack vs trading, stack vs buyer demand, buyers active, both sides trading, calm 24h price. Worse:
  rising 24h trend, a big current margin (stale spreads), margin persistence. tools/analysis/main-big-combo.js: a score
  averaging the factors that helped (or hurt) on both of 8–9 Dec, tested on 10–12 Dec: 4h hold, every big item −0.65%
  (37% lost), the score's top fifth −0.23% (28%), its top 2 a check −0.01% (24%). So the factors cut the losses to
  about break-even but find no clear profit on big items after the 2% tax.
- Dec 12, 2026 (Edd: "To list" showed 1 Mystic robe top after he sold all 5 he bought). Cause: `unlistedOf` matched
  sales to the oldest buys first, and an old robe bought on 9 Dec with no recorded sale took one of this morning's
  sales, so one of today's 5 looked unlisted. Now each sale (and each open listing's unsold part, and each listing that
  ended unrecorded) comes off the most recent buy that started before it ended. On his data the robe drops off the list;
  test added.
- Dec 12, 2026 (Sam: "there must be profitable ways to trade" big items, main game; tests only). From the raw
  five-minute prices (tools/analysis/explore-big.js, -styles.js, -factors.js): every 30 min, items with limit × price
  20m+ and both sides trading, played per unit with bids below the sellers' last-hour price and listings at the buyers'
  price or a fixed markup, 4h to fill and 8–20h to sell. Bidding at the market loses after tax (−0.2 to −0.3% a trade,
  56–70% losing); bidding 1–3% below and listing at the buyers' price wins (items 10m+, no bonds: −2% fills 10–13% of
  tries, +0.7 to +1.3% a trade; on the wider after-tax-spread half +1.0 to +1.3%, 8–17% losing; choosing days and test
  days alike). The after-tax spread is the strongest measure; busier price swings fill more often; nights (22:00–03:00)
  fill best. Old school bonds looked like +5% a trade and 150m in four days, but a GE-bought bond needs a 10% fee
  before resale (core.js already charges it), so they are excluded. With real limits (tools/analysis/dump-sim.js: 8
  slots, 900m, buy limits, Edd's check times, real fill volumes), dump-catching items 1m+/10m+ made about −2m to +9m
  over 8–12 Dec depending on settings, with losing days; it ties up most of the cash in bids that rarely fill. A real
  but small edge, not yet a reason to change the main game.
- Dec 12, 2026 (Sam, after the Hardcore coal dump at 09:00; analysis only). tools/analysis/dumps.js: a dump = a
  five-minute side ≥ 20% under the median of the past 2h, worth ≥ 100k. 7 Dec 18:00 to 12 Dec 13:00: 1,472 dumps
  (~310 a day) on 279 items; 92% worth under 1m, 90% one window long; most at night (20:00–03:00). After them the price
  is back to a median 94% of normal within 15 minutes, but a quarter stay under 76% (real falls, not just dumps). A bid
  sitting 20% under normal on every item at once would have caught ~7.5m a day (upper bound). With real slots
  (tools/analysis/dump-bids.js: one slot per item, bid moved at Edd's checks, buy limits, sold back at normal): the top
  4 items picked before 11 Dec made 0.3–0.6m a day on those days and −0.4 to +0.1m a day after. Coal on its own: 9
  dumps (15–32k units on 9, 10 and 12 Dec), a standing bid 20–50% under made 1.2–1.7m over 4.7 days with 2–3m tied up
  (3–5 trades; picked with hindsight).
- Dec 12, 2026 (Sam, after Edd lost on Hardcore iron ore and Infinity boots; tests only, nothing live changes). Iron
  ore was picked at 15:45 on 11 Dec while down 19% over the day (falling ~1%/h, which check 13 lets through over a 30
  minute hold); it fell from 77 to 47 by the morning. The boots (bought 750,001, sold 701,578) had no buyers in the past
  hour, so "the market" for buyers was the 4h VWAP (820–848k) while sellers dumped at 750–785k. Two test options in
  core.js, off by default: `fall24` (check 15: leave out items down more than that over 24h) and `thinHi` ("skip",
  check 16: leave out items whose buyers' side was thin in the past hour, as the core defines thin; "anchor": list no
  higher than the latest sellers' price plus the 24h average spread; "last": the latest buyers' price, not tested as it
  would have listed the boots higher). tools/analysis/fix-test.js, play-like-Edd, 8 Dec 18:00 – 12 Dec 13:00, 10m, live
  weights, incl. unsold, all trading / 30%: today 18.74m / 5.35m over the 4 check gaps; fall24 5–20% 17.70–18.48m (no
  help: the falling filter is not proposed); anchor 19.36m / 5.97m; skip 20.64m / 7.09m (more at every gap, 9 of 16
  day-and-gap cells); fall10 + skip 20.37m / 6.46m. Proposed to Sam: "skip".
- Dec 12, 2026 (Sam: catch dumps as they happen). tools/analysis/dump-react.js replays a phone alarm on the five-minute
  trades: alarm when sellers sell ≥ depth under the 2h median, worth ≥ size; Edd bids a few minutes later for 30 minutes
  (half of what trades at or under his bid, buy limit, 3m), sold at the median 30–120 minutes later. Bid at the dump
  price beat bidding higher. 30% / 250k+: 37 alarms a day, ~0.4m a day profit reacting 5 minutes later, ~1.5m a day if
  in the same five minutes (upper bounds); 30% / 500k+: 17 a day, 0.2m / 1.0m; about 1 in 6 caught dumps lost. New
  tools/dump-alarm.py (+ dump-alarm.service) for Edd's PC: polls the wiki's /latest every minute and /5m every five,
  alerts through ntfy when 2+ trades in 3 minutes go ≥ depth under the 2h median on an item big enough to matter
  (settings in ~/.dump-alarm.json; quiet hours; watch list). It only alerts; nothing touches the game.
- Dec 12, 2026 (Sam: "add it as a banner to the top of the screener page while the dump opp is live"). Hardcore only:
  the page reads the wiki's latest trades every minute and shows a red banner per item under the same rule as
  tools/dump-alarm.py (2+ trades in 3 minutes 30%+ under the middle of the past 2h's five-minute prices; buy limit and
  2h trading each worth 250k+). It shows the price, the normal price, a bid at the dump price for up to a buy limit (or
  the cash box), and goes when a trade is back above the line or no cheap trade has come for 10 minutes. Display only.
- Dec 12, 2026 (Sam approved): **Hardcore now leaves out items whose buyers' side was thin in the past hour** (check
  16, "Hardly anyone bought it in the last hour"; core.js THIN_HI, default "skip" for Hardcore, off for the main game;
  settings thinHi overrides). Evidence above (fix-test.js): 20.64m vs 18.74m all trading, 7.09m vs 5.35m at 30%, more
  at every check gap. Open buy offers on such items are now advised to cancel or switch, like any item that stops
  passing. Also: an offer with no fills whose price RuneLite hasn't saved yet shows "new" instead of "?" (the slots
  file is written every few minutes, so offers placed in the last few minutes have no price yet).
- Dec 12, 2026 (Sam, after an Avantoe seed alert that was a slide back to the morning's price, not a dump): the dump
  banner and tools/dump-alarm.py only fire on sudden drops: in the five-minute windows of the 20 minutes before the
  first cheap trade, the middle price must be no more than half the depth (15%) under normal. dump-react.js --sudden,
  30% / 250k+, 7-12 Dec: 28 alerts a day instead of 37; reacting 5 minutes later 348k a day instead of 397k, losers
  17% instead of 18%.
- Dec 12, 2026 (Sam: "coal is a great example of what we're looking for"). tools/analysis/dump-features.js describes
  every Hardcore dump (20%+ under the 2h median, 100k+; 1,095 over 7-12 Dec) by how unusual the selling was, how
  liquid the item is (share of the past 24 windows trading on both sides), its usual spread and wobble, the slide
  before, and where the price was 30 minutes later. Coal-like = liquid (both sides in 50%+ of windows), tight spread
  (≤ 10%) and steady (window-to-window moves ≤ 4%): 11 dumps in 4.8 days (coal 5, iron ore 2, limpwurt root 2, chaos
  rune 2), none lost money, median 93-98% back after 30 minutes. Most are over within 5-10 minutes (coal 12 Dec 09:00:
  one window of 32,368 at 47%, then almost no trades), so an alert is mostly too late: a standing low bid is the way.
  The replay's fill model flatters thin two-tier items (raw tuna, swordfish), which is why the all-dumps total looks big.
- Dec 12, 2026 (Sam: not finding the right metric). tools/analysis/dump-money.js ranks dumps by what one account could
  have made: units 15%+ under normal (either side), cheapest first, up to the buy limit and half of what traded at 90%+
  of normal in the 2 hours after, times how far the price came back. Over 7-12 Dec only 3 dumps were worth 1m+ and 9
  worth 500k+, and they are concentrated: of dumps worth 200k+, coal 5.8m (5 of the top 7) and iron ore 2.0m lead,
  then burnt page 1.9m and a long tail of ~0.2-1m items. Without the sell-back cap, thin items (ice sack, diamond
  bolts, divine ranging) looked big but could not have been sold back.
- Dec 12, 2026 (Sam: what bid level beats using the slot for active flipping?). tools/analysis/dump-standing.js: one
  spare slot with a standing bid reset hourly to X under the 2h normal (buy limit, 3m), half of what trades at or under
  it, listed back at normal, cut after an hour. 7-12 Dec (4.9 days), per day: coal 15% 230k, 20% 196k, 25% 178k, 30%
  246k (7 fills, none cut), 40% 292k, 50% 310k (4 fills); iron ore best 20-30% at 117-132k; burnt page 30% 154k (3
  fills). Edd's real flipping 9-11 Dec was 1.05-1.60m a day over 8 slots, ~160k a slot. Few fills and items chosen
  with hindsight: today's 09:00 coal dump is most of the deep-bid profit.
- Dec 12, 2026 (Sam): **the dump idea is parked** (alerts, banner, standing bids): real chances are rare and over
  within minutes. The banner is still on the page pending Sam's call; tools/dump-alarm.py is not installed. Handover
  for a fresh chat: "GE screener: current state and handover (12 Dec 2026)".
- Dec 12, 2026 (Sam): the dump banner is taken off the screener page. The dump work stays in tools/analysis and
  tools/dump-alarm.py (not installed) in case the idea is revived.
- Dec 12, 2026 (Edd: "rabbit snare keeps coming up", a listing he never made). Cause: RuneLite's settings file on his
  PC holds GE slots for two game profiles, Hal Raiser and another one with an old Rabbit snare listing (84 of 244 sold
  at 199) saved since before 12 Dec. Three times on 12 Dec (05:45, 13:05, 20:20, about 5 minutes each) RuneLite saved
  the file with none of Hal Raiser's slots in it, and `Trades.geSlotsOf` then fell back to "the only profile with
  slots": Your offers showed the rabbit snare and dropped his real offers ("9 closed outside RuneLite removed"), the
  slot history ended and restarted his offers (6 extra trades that day) and logged 3 rabbit snare "listings that went
  unrecorded". Now `geSlotsOf` never reads another profile when his is named: no slots saved for him returns {} marked
  `none`, which Your offers treats as unknown (`reconcileSlots` leaves his offers as they are), and the slot histories
  (`knownSlots`: `tradesFromSlots`, `vanishedListings`, fillcheck's `slotPaths`) skip such a snapshot when one within
  the next 15 minutes has his slots again (an empty GE that stays empty still counts, so overnight sales are still
  found). A profile that can't be told apart returns null (unknown). On his 12 Dec slot file: trades from slots 54 → 48,
  rabbit snare trades 3 → 0, vanished listings 19 → 16 (the 3 rabbit snare ones). Tests added.
- Dec 12, 2026 (Edd: "a pull button which instantly updates it?"): a "Refresh now" button on Your offers fetches his
  offers and the prices at once (they refresh by themselves every minute and every 5 minutes). Most of the wait is on
  his PC: RuneLite saves its GE slots about every 5 minutes (12 Dec: median 318 s between changes), so a brand-new
  offer's price can still show "new" for a few minutes whatever the page does.
- Dec 12, 2026 (Sam: "main worlds beyond small trades are not working well"; study, plus one rule). Every passing
  main-game item at every 30-minute check 08:00–23:00, 8 Dec to 12 Dec 20:00 (61,084 trades), played on its own
  (tools/analysis/main-slot-*.js: bid at the screener's price for 2h, list at the next check's price for 4h, unsold sold
  to sellers, GE tax). Return on gp spent, expected → made: under 300k 12.2% → 8.6%, 300k–1m 7.3% → 4.8%, 1–5m 3.8% →
  2.0%, 5–20m 1.9% → 0.1%, 20m+ 1.1% → −0.6% (35% of filled 20m+ trades lost). The screener is about 2 points too hopeful
  at every size, which small trades absorb and big ones can't. Profit per GE slot per hour: 2k, 5k, 8k, 1k, −46k. No
  split of the 5m+ trades by margin, spread, fill speed, wobble or volume found a reliable profit; bidding 1–3% under
  the market with up to 20h to sell made −0.1% to +0.5% (fills come when prices are falling). Items over 250m pay the
  capped tax (0.3–1.6%), but their median hourly spread after it is −0.45% to +0.06% (Twisted bow, Scythe, Shadow,
  Obligator): competed away. So the main game's limit is its 8 slots and the 2% tax, not its cash. Ranking by expected
  profit per slot-hour (main-slot-sim.js): +7–9% over the 5 days at 900m (8.78–8.92m vs 8.18m, with the floor below),
  but it won 11–12 Dec and lost 8–10 Dec whichever days it was tuned on, so not proposed. Sam's call: the main game's
  listing rule never cuts below cost after tax (`Trades.ruleFor("main")`, sellFloor; Hardcore unchanged): 8.03m →
  8.18m here, 6.09m → 6.32m in main-deploy.js. The Your offers panel shows in Hardcore only, so this sets the rule for
  main-game offers and the nightly main-game comparison (weight-study.js uses ruleFor(mode)); nothing on the page
  changes today.
- Dec 12, 2026 (Edd: after offers go through, "it takes a few minutes until it tells me the new price to list the
  items for and what prices to adjust"). Cause: Flipping Utilities' file (sent every minute) records a finished offer
  within a minute, but RuneLite saves its GE slots only about every 5 minutes, and `reconcileSlots` added any open
  RuneLite slot the file didn't list as open back as "placed on mobile". So a finished buy stayed "buying" (kept out of
  To list) and a finished sale stayed "selling" until RuneLite's next save. Now `Trades.slotOffersOf` gives each slot's
  latest offer in the file, finished ones included, and a RuneLite slot isn't added when the file saw that slot change
  after RuneLite's copy was taken (at ≥ slotsAt − 90 s). Offers really placed on mobile are still added. Test added.
  Dink (a Plugin Hub plugin with GE webhooks) was looked at and doesn't help: it sends nothing for an offer until its
  first fill, and Flipping Utilities already reports fills within a minute.
- Dec 12, 2026 (Sam/Edd: "can it be faster than one minute"; corrects the line above: Flipping Utilities does not
  report fills within a minute). Flipping Utilities rewrites its file only on its auto-save (off by default; 10 minutes
  by default when on; 1 minute at least; the PC uploads the file every minute whether or not it changed) and RuneLite
  saves its GE slots about every 5 minutes, so finished offers could take minutes to reach Your offers. New: Edd's
  RuneLite runs Dink (Plugin Hub), whose GE notifier posts each part-filled, finished and (if set) cancelled offer
  within seconds (nothing for an offer placed with nothing filled). The receiver keeps them (tools/trades-receiver.gs,
  kind=dink, its own DINK_KEY that can only add GE messages) as dink-<UTC day>.jsonl lines. The page reads the newest
  two days (`rtDinkLines`), checks every 15 seconds for a new message (`rtDinkCheck`, one small request) and reloads
  the offers when there is one. `Trades.dinkOffers` makes one offer per slot run; `Trades.applyDink` adds them to the
  trades (a matching file or slot offer only has its quantity topped up, so nothing is counted twice) and to the open
  offers: a slot whose Dink message is newer than the open offer and than RuneLite's copy is taken from Dink, so a
  finished buy leaves Your offers and shows in To list at once, and a part-filled offer shows its real offer price.
  Lines from other players are left out. The backtest's totals don't read Dink. Tests and a page test with fake
  receiver replies added.
- Dec 13, 2026 (Sam: "all should assume 100% rather than 30%"). Weight tests now play only 100% of the trading at our
  price (weight-study.js SHARES = [1]; Edd's fills confirmed 100% on 12 Dec). The nightly comparison scores the days it
  scored with 30% added again, one a run (store.days[d].share), and now plays 10h too (the screener's Overnight, which
  uses the 8h weights; smooth and fixed fall back to 8h's). At 30 minutes it also tracks "searched"
  (weight-candidates.js SEARCH30), a set searched in Edd's whole game at 100% (tools/analysis/search-game.js, trained
  on 9–11 Dec: 6.08m → 8.01m; 12 Dec and 13 Dec to 15:00: live 3.15m, old table 3.32m, searched 3.39m). New studies:
  tools/analysis/factor-game.js (each factor switched off, or on at 20, in Edd's whole game, per day and interval) and
  search-game.js. No weights in use changed.
- Dec 13, 2026 (Sam: "ok"). Hardcore weights changed at two "Next check in" settings, judged in Edd's whole game at 100%
  of the trading (8 slots, 10m, a check every interval, bids raised and listings cut as Your offers advises, unsold at
  the buyers' price), 9–13 Dec (13 Dec to 15:00):
  - 30 min: the table plus near alch value 20 (was the first Hardcore set: profit 30, 24h margin holds 20, persistence
    5, crash 30). 11.18m vs 9.22m, ahead on all 5 days. In the old set crash risk pulled against 24h margin holds and
    persistence (correlations −0.58 and −0.69, tools/analysis/factor-corr.js), and profit per 4h repeats the final
    pick, which already takes the shortlist's best profit per 4h. Near alch was added after seeing 9–12 Dec, so only 13
    Dec was unseen for it; the table alone made 10.53m.
  - 2 hours: the table (was the 2-hour search's set). 20.61m vs 19.47m, ahead on all 5 days, none used to choose it.
  - Unchanged: 1 hour (today's set led the table 14.84m to 13.43m; dropping profit and adding stack vs demand 20 made
    16.22m but led on 3 of 5 days), 4 hours (dropping profit +8% but 2 of 4 days), 8 hours and overnight (no candidate
    beat the table).
  Also tested and rejected: at 30 min, cutting unsold listings only after 2 hours (7.90m, worse on all days). Items
  passing the checks at a 30-minute check: 35–93 (median 67), so the score always decides the shortlist. The nightly
  comparison counts fresh days from 14 Dec and tracks the replaced sets ("prev", core.js HC_PREV) and the runners-up.
  Golden Hardcore output updated (the golden run uses a changed interval's weights).
- Dec 13, 2026 (Sam: "ok" to "GE screener testing plan"). The plan's five steps, run on 9–12 Dec at 100% of the trading
  (no 50% runs, Sam: "don't test the last 50% bit"), with nothing in use changed:
  - Tools: tools/analysis/view-log.js (step 1: the screener's view for one interval at every 30 or 5 minutes, factor
    ranks and how close each failed item came to each check), trade-test.js (step 2: every passing item from every
    start time played as one trade with the page's advice; "near" mode for step 3, items failing one check played as if
    it were looser), factor-fifths.js (top vs bottom fifth by factor in each 4-hour window), fit-weights.js (step 4: one
    per duplicate group, one model per interval, rounded weights), game-log.js (step 5: whole mixes in Edd's game from
    shifted start times, built from the view log). replay.js load(dir, mode, {hist7Back}) adds the hours before the
    archive from the backtest's 7-day hourly file (to 6 Dec 14:00); sim.js buyUntil stops buying and cancels bids from
    then while listings carry on (the end-of-day fix). core.js settings.logNear (off unless a test sets it) logs r.near,
    value ÷ line per check; it changes no pick.
  - Results (gp per day per run, midnight to midnight, listings carried up to 24h): 30 min: step 4 fit (crash 30,
    traded volume 40, cheap vs history 10) 2.46m vs live 2.37m, ahead in 14 of 24 runs, not enough. 1 hour: step 4 fit
    (crash 40, traded volume 40, cheap vs history 10) 1.97m vs live 1.71m and the table 1.84m, ahead of live in 42 of 48
    runs and the table in 32 of 48: passes the build-day rules, to be checked on 14 Dec onward. 2 hours, 4 hours, 8 hours
    and overnight: no mix ahead in 2 of 3 runs. 24h margin holds and margin persistence picked worse trades in almost
    every 4-hour window at every interval; the near-miss test kept every check (check 6's 1 gp margins look good only
    because the test fills every bid at the market price; just-failed check 9 items did about as well as passing ones,
    a candidate to soften later).
- Dec 14, 2026 (Sam: "Teak log profit doesn't make sense", +269k shown on a 1,034 × 606 → 626 flip). A filled buy left in
  its slot until it was cancelled 42 minutes later was counted twice: once from RuneLite's slots (last fill 14:54) and once
  from Flipping Utilities (recorded at the cancel, 15:36), outside mergeSlotTrades' 10-minute window, so today's sale was
  paired with Friday's already-sold buy. Now the same offer with the same size, amount filled and price is matched across
  up to 4 hours. On Edd's 11–14 Dec records this removes two duplicates (that Teak logs buy and a Swamp tar sale on 11
  Dec): today's profit 1.16m → 0.91m, 11 Dec 1.433m → 1.430m.
- Dec 14, 2026 (Sam: Edd's in-browser actions on every device). "Not for flipping" (and Clear all To list), Lock and
  Not filling now save to the receiver's edits file (views-1970-01-01.jsonl, the trade edits' file) for anyone with the
  trades key: each change posts the whole list as { type: "manual", op: "state", store: dismissed|locked|bumps, value,
  t }, and the newest copy wins, the file's or the browser's (Trades.applyEdits ignores these lines). The first time a
  browser shares, its own list is merged with the shared one so no device's list is wiped; a change sent offline is sent
  again on the next load. Dismissed offers no longer open and over 2 days old are dropped when saving. Without a key
  they stay in the browser as before. Settings (cash, slots, next check, weights) stay per browser.
- Dec 15, 2026 (Sam's reminder: time of day). /home/claude/scripts/tod.js on 7-15 Dec (8 days incl. a weekend):
  Hardcore trading by hour vs the day's average is lowest 07:00-10:00 (0.66-0.70) and highest 19:00-00:00 (1.21-1.28);
  the next 4h's units ÷ the last 4h's (what the screener assumes is 1) is 0.62-0.74 at 05:00-08:00 and 1.13-1.19 at
  12:00-17:00. No weekend effect (1.54-1.65bn gp an hour every day). Test option `tod` in core.js (off): scale the
  volume expected to fill by C.rhoL / C.rhoH (same hours yesterday ÷ last 4h). tools/analysis/fix-test.js, 8-15 Dec,
  10m, live weights, all trading / 30%: 30 min 13.06m vs 14.79m, 1h 10.14m vs 9.95m, 2h 6.81m vs 8.09m, 4h 4.59m vs
  4.98m; better on 1-4 of 8 days. Not proposed: the time-of-day pattern is real, but adjusting fill estimates for it
  made less.
- Dec 15, 2026 (Edd: "seem to be not buying items a lot of the time"). His GE slot history, raised offers chained,
  cross-checked with Flipping Utilities: buy offers that got nothing were 34-42% on 10-12 Dec and 53% / 31% / 48% on
  13-15 Dec; gp bought of gp asked 49/27/33% then 20/38/25%. Noisy, no clear break after the 12-13 Dec changes. Of
  bids that got nothing in their first 30 minutes, about half were on items where sellers never traded down to the
  bid and half on items where no seller traded at all; bids sat at the past hour's sellers' price (median 0 to −1.2%).
  Test option `thinLo: "skip"` (check 17, off): fix-test.js 8-15 Dec, all trading / 30%: 30 min 13.65m / 4.76m vs
  15.54m / 5.62m, 1h 9.68m / 2.77m vs 10.55m / 2.91m, 2h 8.31m / 3.55m vs 9.89m / 2.80m. Not proposed.
- Dec 16, 2026 (Sam: price off the flipper's level; test every factor every 5 minutes on what happened next). Forward
  outcomes from the data alone: a bid buys only from trades through its price (a trade at exactly its price went to the
  offer ahead of it, env FILL=strict) for 4 hours, listed at once, sells to trades through the listing until 8 hours,
  unsold valued at the sellers' price at 8 hours; Hardcore, page prices and quantity at 30-minute settings, 10m.
  - tools/analysis/price-test.js, every 5 minutes 8-16 Dec, items passing the checks: today's prices 2.01bn (65%
    bought) vs "floor" (never bid under the sellers' level + 1 or list over the buyers' level − 1; level = middle price
    of the last 6 windows with trades, within 2h) 1.71bn (70% bought), behind on all 9 days; "level" pricing alone
    behind on 9 of 9 days on the items it can price. Over all priced items the floor was ahead on 9 of 9 days. Not
    proposed.
  - tools/analysis/factor-table.js (every item, every 5 minutes, raw factor values + outcomes; ~88 MB gz, not kept in
    the repo) and factor-curves.js (each factor ranked within the moment, 10 bands, average profit per trade, days where
    the top 3 bands beat the bottom 3). Items passing the checks: higher is better on all 9 days for profit, current
    ROI, traded volume, now below buy price, fill speed, volume steadiness, crash risk (lower risk), margin in gp, volume
    vs limit; 8 of 9 for limit ROI (best in band 9), margin ÷ std dev, cheap vs history (weak). Lower is better: 24h
    margin holds (0 of 9), margin persistence (1 of 9), sellers' price steady (1 of 9); in use at 1h (cons 10, persist
    30, sellTight 30) and 4h (cons 20, persist 5). No clear effect: 24h trend, flow, buyers active, last buyer recent,
    buyers' prices rising, near alch value (7 of 9, uneven). Page: "Hardcore factors: what each one does to profit".
- Dec 16, 2026 (Sam: slimmer checks, items up to the 25% cap, checks he dropped become factors, then fit). Test options,
  all off: settings skipChecks [9, 10, 11, 12, 13, 14, 16] + minVol 3 + afford "cap" (rank items costing up to 25% of
  cash + GE value; one that costs more than the even share may take up to the cap); new factors at weight 0: jumpF
  (calm last hour), swingF (steady hourly prices), slideF (not sliding), evF (expected margin kept). Items passing at a
  30-minute check: median 66 now vs 244 with the slimmer checks (every 2h, 8-16 Dec).
  - Factor curves on the slimmer set (FILL=strict, every 5 min): sharp moves in the last hour did better (calm last
    hour 0 of 9), steady hourly prices no effect, expected margin kept 9 of 9, buyers active / last hour / last buyer
    recent now 9 of 9, not sliding unusable (nearly all ties).
  - tools/analysis/fit-table.js: weights fitted on 8-14 Dec (ridge, then a nudge search on the top 8 by score),
    checked on 15-16 Dec: top-8 average profit per trade 53.8k vs live 30-minute weights 23.2k (profit alone 43.7k).
    Weights in tools/analysis/fit-weights-2026-12-16.json ("searched").
  - fix-test.js (Edd's play, 10m, all trading / 30%), 8-16 Dec: 30 min today 16.2m / 5.9m, slimmer checks 18.3m / 5.2m
    (5 of 9 days), + fitted weights 19.0m / 5.4m (7 of 9); 1h 11.4m / 3.2m, 15.1m / 4.6m (8 of 9), 16.5m / 3.0m (7 of 9);
    2h 9.3m / 2.9m, 12.5m / 3.8m (5 of 9), 12.0m / 1.9m (6 of 9). Held-back days 15-16 Dec, all trading: 30 min 2.12m vs
    3.28m fitted, 1h 1.89m vs 3.33m, 2h 1.71m vs 2.86m. Proposed to Sam.
  - Cleaned fitted weights (the searched set without the six small weights on factors with no clear effect alone:
    liq 40, steady 35, nowroi 30, profit 25, crash 20, gpMargin 15, msig 10, entry 10, volLim 5, buyAct 5), slimmer
    checks, fix-test.js 8-16 Dec all trading / 30%: 30 min 17.4m / 4.5m (5 of 9 days ahead of today), 1h 15.8m / 2.8m
    (9 of 9), 2h 12.0m / 3.1m (7 of 9); held-back 15-16 Dec 2.56m / 2.83m / 2.40m vs the full fitted set's 3.28m /
    3.33m / 2.86m and today's 2.12m / 1.89m / 1.71m.
- Dec 16, 2026 (Sam: "Yes switch it on now"). **Hardcore now uses the slimmer checks and the fitted weights.** Checks 9
  (spike), 10 (sharp jump), 11 (crash), 12 (swings), 13 (sliding), 14 (expected loss) and 16 (thin buyers) are left out
  (settings skipChecks overrides; [] for all checks); items costing up to the 25% cap are ranked (afford "cap"; "slot"
  for the old cash-per-slot limit); 3 sold and 3 bought in 4h is enough (minVol capped at 3). The 30-minute, 1-hour and
  2-hour settings use HC_FIT_1216 (every factor set): liq 40, steady 35, nowroi 30, profit 25, crash 20, gpMargin 15,
  msig 10, cons 10, entry 10, flow 10, main 5, trend 5, buyAct 5, buyDir 5, volLim 5, swingF 5. 4 hours and 8 hours
  unchanged. The replaced sets are HC_PREV (30, 60, 120), tracked nightly as "prev". Tests for checks 9 and 13 now set
  skipChecks [] to test the checks themselves; golden Hardcore output updated. Main game unchanged.
- Dec 16, 2026 (Sam's comments on the 15 Dec walkthrough, and "decay" for low-volume items). Test options, off:
  sim o.hold (a stuck bid is raised or switched only if sellers traded within 3% above it since it went in), settings
  flipLevel (the last 3 windows on a side, all in the past 45 minutes and within 1 gp / 0.2%, set that side's market),
  latestCap (one cheap trade pulls the bid at most that far under the market), decay (a side that hasn't traded lately
  is pulled toward the middle of the two latest prices, fully after 4h). fix-test.js on today's live settings, 8-16
  Dec, all trading / 30%: 30 min live 19.7m / 5.5m, hold 9.7m / 2.1m (1 of 9 days), flipLevel 19.7m / 5.6m (5 of 9),
  latestCap 0.03 19.7m / 5.4m (5 of 9), decay 20.2m / 5.8m (4 of 9); 1h live 17.3m / 3.2m, hold 11.0m / 2.9m (1 of 9),
  flipLevel 16.0m / 3.8m (2 of 9), latestCap 14.2m / 2.2m (3 of 9), decay 16.6m / 3.4m (5 of 9). None proposed.
- Dec 16, 2026 (Sam): "Next check in" defaults to 30 min (saved settings v10 reset it once), so the page uses the
  fitted weights unless Edd picks another gap. Test option latestUp (off): bid 1 gp above the latest instant-sell when
  it is above the past hour's sellers' average and under 30 minutes old (Raw karambwan: bid 504 under sellers at 509).
  latestUp, fix-test.js 8-16 Dec on today's live settings, all trading / 30%: 30 min 21.2m / 4.8m vs 19.7m / 5.5m
  (ahead on 5 of 9 days), 1h 15.9m / 4.5m vs 17.3m / 3.2m (3 of 9). Mixed: not proposed.
  latestUp 0.01 (Sam: only when the latest trade is less than 1% above our bid): 30 min 19.8m / 5.7m vs 19.7m / 5.5m
  (ahead on 4 of 9 days), 1h 17.4m / 3.9m vs 17.3m / 3.2m (4 of 9). About neutral, a little better at 30% share.
- Dec 16, 2026 (Sam: "Yeh add it"): **Hardcore now has latestUp 0.01 on**: bid 1 gp above the latest instant-sell when
  it is above the past hour's sellers' average, under 30 minutes old and less than 1% above our bid (settings latestUp
  false to turn off). Main game unchanged. Golden Hardcore output updated.
- Dec 16, 2026 (Sam: compare with simply buying the highest-gp items on latest prices). tools/analysis/naive-test.js:
  no checks or factors, bid latest instant-sell + 1, list latest instant-buy − 1, quantity = min(limit, 25% of cash,
  quieter side's 4h units), ranked by margin × quantity; Edd's play, 8-16 Dec, all trading / 30%: 30 min 7.7m / 0.4m vs
  today's live 19.8m / 5.7m; 1h 6.0m / 0.3m vs 17.4m / 3.9m; live ahead on all 9 days at both.
- Dec 16, 2026 (Sam: does the new screener capture big tickets in the main game?). The 16 Dec setup is Hardcore only.
  tools/analysis/main-new.js, Edd's play on the main game (900m, 8 slots, every 30 min all day, tax, all trading),
  10-16 Dec (16th partial), each day fresh: live main 15.6m, no trade of 20m+ (biggest a few m); the Hardcore setup
  (slimmer checks, items up to the 25% cap, latest within 1%, HC_FIT_1216) −4.6m, 137 of 330 trades of 20m+ (up to
  223m) losing 4.7m between them; losing days 10, 13, 14 and 16 Dec. Not proposed for the main game.
- Dec 16, 2026 (Sam: yes, do the main game the same way). factor-table.js WORLD=main (900m, profit after GE tax, strict
  fills, slimmer checks), 1,807 moments 10-16 Dec; fit-table.js WORLD=main, train 10-14, test 15-16 Dec. Top bands of
  gp liquidity (−215k a trade), gp margin (−176k) and predicted profit (−25k) lose: the biggest-ticket items lose after
  tax. Top-8 per trade, test days: live main weights 10k, fitted 70k (tools/analysis/fit-weights-main-2026-12-16.json;
  profit 40, current ROI 40, trend 20, gp margin 15, volume vs limit 15, sliding 15, persistence 15, ...).
  Replay (main-new.js, 30-min checks all day): live 15.6m; liveFit (today's checks, fitted weights) 11.7m; leanFit
  (slimmer checks, 25% cap, latest within 1%, fitted weights) 19.6m, ahead on 5/7 days and both test days (4.4m v
  2.8m) but 8.1m of it on 12 Dec and two flat days (10 and 14 Dec); biggest trade 26m. Big tickets still avoided.
  Not switched: left for Sam.
- Dec 17, 2026 (Sam: how did Hardcore do today vs before?). fix-test.js base on data to 17 Dec 18:05, today's code vs
  the code before the 16 Dec switch (9edf998^). 30-min checks, all trading: 17 Dec (part day) 1.27m v 1.49m; 16 Dec
  2.48 v 1.20; 15 Dec 2.13 v 1.69; 8-17 Dec 21.3m v 18.5m (behind on 10, 11, 12 and 17 Dec). Hourly checks: 17 Dec
  1.46 v 1.10; 8-17 Dec 19.8m v 13.3m (ahead every day but 11 Dec, level). Factor table rebuilt to 17 Dec (LEAN,
  strict, 2,497 moments) and refitted on 8-15 Dec: on 16-17 Dec the live weights 62.7k a trade (top 8), refit 60.1k,
  profit alone 48.8k; the refit is close to the live set. No change.
- Dec 17, 2026 (Sam): estimated fills on Your offers. `Trades.estFill(offer, five, latest, since)`: since = the later
  of the offers' last sync (trade file or GE slots) and the offer's start. A trade past our price after that (a five-minute
  average under a bid or over a listing, or the latest trade there) means the offer was used up first: "est. all
  bought / sold", and the action becomes "Probably bought / sold: check" (the advice assumed it was still waiting).
  Trades at exactly our price: "est. up to N more" (ours or an offer ahead of us at the same price). Shown under the
  quantity, with the reason in the tap-open row. The demo (#offers-demo) is synced an hour ago so it shows them.
- Dec 17, 2026 (Sam): two accounts, Hal Raiser and Flipping Hal, both Hardcore. The trades load per account
  (`Trades.accountsOf`: Flipping Utilities files, then `TRACKED`), each from its own file, its own RuneLite slots (by
  display name; `geSlotsOf(file, [acct], fallback)` lets only the first account read an unnamed file) and its own Dink
  lines (by player; lines with no player go to the first account); every offer carries `acct`. Items in either account's
  offers are locked out of the picks, so the accounts never bid on the same item. Your offers is now a GE-style board:
  8 slots per account (by slot number), green bar = filled, blue = estimated since that account's sync, yellow border =
  change the price, red = switch/cancel/sell, faded = not for flipping; tap a slot for the reason, new price and Not for
  flipping. Empty slots show the next picks, each given to the account with a free slot and the most cash left, at the
  quantity it can afford, leaving out picks already offered as a switch (cash per account in the board; with all set, Cash free = their total; otherwise Cash free is
  split by free slots). Bought-not-listed stock stays as a table under the board, per account. Free slots go to 16.
  Edd's PC: tools/ge-slots.sh now sends every RuneLite profile file with slots (needed only if the accounts use
  different RuneLite profiles; today both are in one file), tools/trades-sync.sh posts every account's Flipping Utilities
  file. Dink already sends every account logged in.
- Dec 17, 2026 (Sam): only the tracked accounts show (`accountsOf` returns TRACKED, spelt as the files): W Oz and other
  accounts on Edd's PC are left out, so their offers neither show nor block picks. Each slot now says what to do with
  the price ("Raise bid to …", "Relist at …", "Sell now at …", "Cancel, list N, buy X", "Probably bought: check GE");
  empty slots say "Bid … × N". Cash per account is shared between browsers (SHARED.acctCash), so it can be set once.
  Bigger slot text on phones.
- Dec 17, 2026 (Sam): Buy now lists the top 25 items by ranking (score), with a rank column; the picks planned for the
  free slots (sized to the cash) are marked ★ and bold, and kept even when outside the 25. Decants and set unpacks in the
  plan stay at the top. The plan and the slot board are unchanged.
- Dec 17, 2026 (Sam: why not eight picks for Flipping Hal?): on Hardcore, Free slots now sets itself from the empty GE
  slots on the tracked accounts (8 each, less the open offers) whenever Edd's offers load, so every empty slot gets a pick.
  The hint says when an account's cash box is empty (Cash free is then split between the accounts by free slots).
- Dec 17, 2026 (Sam: still only 5 picks for Flipping Hal): `makePlan(ov)` plans for one account (ov: cash, slots,
  capBase, extra locks; no ov = unchanged). With Edd's accounts loaded on Hardcore, Buy now plans each account in turn
  with its own cash (its box, else Cash free split by empty slots) and its own empty slots, leaving out items in any
  offer or picked for an earlier account; those are the ★ rows and fill that account's empty slots (they were one plan
  on Cash free, cut down to each account's cash, so 2m on Flipping Hal ran out after 5 picks). Ranking unchanged.
- Dec 17, 2026 (Sam: Flipping Hal is played on mobile, screenshots of its GE): shared store `mobileSlots`
  ({ account: { at, slots: [{ slot, id, name, buy, qty, asked, price, approx }] } }), written by Claude after reading a
  screenshot (in Sam's browser, so it syncs). `Trades.applyMobileSlots`: when the screenshot is newer than the account's
  trade file and its known offers, its open slots replace that account's open offers (acct, slot, start = screenshot
  time); the board says "from screenshot … ago", estimated fills count from the screenshot time, and the tap-open text
  says the offer came from the screenshot (prices shown in the game as 464.3K are approximate).
- Dec 17, 2026: the page checks every 5 minutes, and when its tab comes back into view, whether a newer version has been
  published (the script versions in index.html differ) and shows "Page updated: tap to reload" (Sam's phone kept an
  hour-old page open, so the screenshot slots didn't show). Refresh now reloads the page first when a newer version is out.
- Dec 17, 2026 (Sam: reading screenshots should be a button on the page, free): ge-shot.js reads the GE offers screen
  from a phone screenshot in the browser. Slots are found by their progress bars (two dark lines 8–20% of their length
  apart, same width, not dark inside); text sits at fixed places relative to the bar (header, stack number on the icon,
  name, price under the bar); prices, quantities and the inventory's coin stack are read glyph by glyph against shapes
  from Sam's 17 Dec screenshot (tools/analysis/ge-shot-train.js; the screenshot stays out of the repo), dots and commas
  by height, a dropped decimal put back on K/M prices; the bar's coloured share gives the filled part (green = done).
  Item names go through Tesseract (the box whole, and line by line when it has two lines; the better match is kept) and are matched by whole name weighed by the offer's price. Each account on the board has "Add screenshot": the reading
  is shown for checking (yellow rows: unsure), Save writes it to mobileSlots (time = the screenshot file's time) and the
  coins to the account's cash. Scaled copies of the screenshot (0.8–1.3×) read most numbers, the review catches the rest.
  The last loaded offers are kept in this browser (hcvalue.offersCache) and shown at once when the page opens, with
  estimated fills worked out from the fresh prices, until the real load replaces them.
- Dec 17, 2026 (Sam: why Belle's folly on Hal Raiser, more than its cash?): Hal Raiser's cash box was empty, so it was
  planned on Cash free (10m), where 1.5m is under the 25% limit. With two accounts, an account now plans only on the cash
  in its own box; with none, its empty slots say "Enter …'s cash above for a pick" and the box is highlighted. One
  account: Cash free as before. The 25% limit is of the account's cash plus its own offers.
- Dec 17, 2026 (Sam: switching frees cash, use it): before planning each account, the page works out which of its bids
  the board will say to switch or cancel (Trades.adviseOffer against the overall plan) and adds their unfilled cash
  ((asked − filled) × price) to the account's cash, and a slot for each switch or each cancel with nothing bought. Each
  switch on the board then takes that account's next pick (shown with quantity and bid: "Cancel, buy 78 Summer pie at
  6,070"), a cancel with a pick left becomes a switch to it, and what's left fills the empty slots. The 25% limit stays
  on the account's own cash plus its offers.
- Dec 17, 2026 (Sam: tapping a proposed item should say how many and at what price): the item pop-out starts with the
  planned pick's instruction when the item is in the plan ("Buy 46 at 6,070 (279k) on Flipping Hal, then list at 9,994 ·
  ≈138k profit / 4h") and its Qty/Buy/List boxes show the planned quantity and prices, not the ranking's.
- Dec 17, 2026 (Sam: Save didn't work, coins misread on his second screenshot): the board skipped redrawing while
  anything in the review had focus, including the Save button just tapped; now only while typing in a box, and Save
  shows a "Saved N offers" message. Coins: each stack colour is read on its own (white from 100K reads greyish on a
  phone; the gold coin picture under a yellow number no longer joins it) and each line of it in turn; "290K" now reads.
  Glyphs: a run of several joined digits is split again (35509). Shapes now from both screenshots (real 6 and K);
  both read fully right (8 slots, a Sell slot 77% filled, coins 8,919 and 290K).
- Dec 17, 2026 (Sam: where do I upload GE history? and Buy now showed 435k of Soaked page he couldn't afford):
  `GEShot.readHistory`: the GE window from its top and bottom borders (long dark lines, same ends); each row from its
  side word's line on the left; Bought/Sold by the icon's arrow colour (green down / orange up); quantity, total and
  price each read with the price glyphs (the total and each win over a misread quantity when they divide exactly);
  names by Tesseract, matched with the price each. "Add screenshot" reads the slots if it finds bars, else the History
  tab: a check list, then the ticked rows are saved as the account's trades (manual trades with acct, timed at the
  screenshot, newest last); rows already recorded (same item, side, quantity and price within 3 days) start unticked.
  Both of Sam's History screenshots read right (9 rows). With two accounts, Cash free is now the total of the cash
  entered in the accounts' boxes, so the unstarred Buy now rows are sized to real cash.
- Dec 17, 2026: ge-shot glyph shapes now also from Chrome's decoding of the four screenshots (it blurs a little
  differently: 828,000 read 823,000 and 4,000 read 4,333 in the page before); history numbers trained too. A name line
  that runs into the "x N" line under it is cut to its top half. All four screenshots read fully right in Node.
- Dec 17, 2026 (Sam: a suspected completed order should say what to list at or buy next): a bid the market says has
  filled now reads "Bought? List N at P" (P: the screener's list price) and skips the raise/switch advice; a listing
  the market says has sold reads "Sold? Buy Q X at P" with the account's next pick (else "Sold? Collect"), and its
  unsold cash and slot are added to that account's plan, like a cancelled bid. The tap-open text says the same.
- Dec 18, 2026 (Sam: show which account each history trade and each bought item is from): with two accounts, a coloured
  badge with the account's initials (HR amber, FH blue; `acctBadge`) on each Trade history row (and the account in its
  tap-open text), in the Account column of "Bought, not listed" (incl. the not-for-flipping ones when shown), and next
  to each account's name on the board. Trades from Flipping Utilities, RuneLite slots, Dink or a screenshot carry their
  account; "Add a missing trade" now asks which account (a hand-added trade without one shows no badge).
- Dec 18, 2026 (Sam's 08:39 screenshot: coins read 5, should be 11,861): a coin stack's number touching the coins below
  it (same yellow) is cut to the band's top rows; a slot's quantity is read in yellow first, so a white or grey item
  picture (cake, steel nails) doesn't join it, white/green only when there's no yellow number. Shapes retrained through
  the reader itself on all seven screenshots (3 slots, 4 History) plus Chrome's price shapes; all seven read fully right.
- Dec 18, 2026: Flipping Hal now syncs from RuneLite too (its trades and slots arrive; newer RuneLite data wins over a
  screenshot). `Trades.dropShotDupes` (in rtCombine): a History-screenshot trade is dropped once a recorded trade has the
  same item, side and quantity, price within 1 gp, same account, within 6 hours, so it isn't counted twice.
- Dec 18, 2026 (ge-shot): a glyph that matches no shape well is tried as two glyphs run together (Runite bolts 1153 read
  as 53: the two 1s touch); the coins are the leftmost stack in the inventory across colours (80 coins read as 18K from
  the white cake picture beside them), and a mark after the coin number (a bit of the coin picture) is dropped.
- Dec 18, 2026: slots can be changed by hand. Each account's "Edit slots" (and Edit in a slot's panel) opens its 8 slots
  as the board shows them, to fix an item, side, fill, quantity or price, add an offer or clear a slot; Save stores them
  like a screenshot (mobileSlots, timed now), and newer RuneLite data still wins. A green Done button in a slot's panel
  carries out its advice: new price, switch, cancel, bid placed on an empty slot's pick, listed what was bought, or
  collected a sale (and bid the next pick). The slot changes, timed now, and the account's cash (when entered) moves by
  what the game takes or gives back: a bid's coins, the unfilled part of a cancelled or changed bid, a sale after tax.
- Dec 18, 2026: no 1 gp raise on a bid of 100 gp or more (`adviseOffer`). The screener bids 1 gp over the latest
  trades; when those were at our own price they were most likely our own fills, so the advice was to outbid ourselves
  (Rune pickaxe 23,139 → 23,140, Blighted ancient ice 901 → 902). The slot now says the bid is the top bid.
- Dec 18, 2026: Buy now is the best 25 items to buy right now by ranking, with buy and list prices, the margin after tax
  and a plain "why" (the two or three factors that lift its score most: weight × how far above the middle it ranks).
  No quantities or ★: the board's empty slots carry the picks sized to each account's cash.
- Dec 18, 2026 (`adviseOffer`): a listing at or under what buyers are bidding is kept, not relisted up, while the item is
  falling or within an hour of the cut (Oak plank cut to 675 on "sell now", then told to relist at 764).
- Dec 18, 2026: a screenshot or a hand edit no longer resets the timers of offers already there. `saveSlots` keeps, for a
  slot with the same item, side, price and quantity as before, when it was placed (since) and last filled (last), and
  when its fill was last known (seen: the screenshot's time, or unchanged for an untouched slot on Edit or Done); the
  estimated fill counts trades from seen. Before, Done on one slot restarted every slot and dropped the trades between.
- Dec 18, 2026 (ge-shot): a History row for a single item (only a total, no "x N" or "= each" line) reads as 1 at the
  total (Willow logs sold for 202).
- Dec 18, 2026 (`dropShotDupes`): a screenshot trade saved twice counts once (Dust rune sold 35,509 at 13, saved at 08:38
  and 08:45), a recorded offer still open counts as recorded (Yew seed bought 3 of 15), and a screenshot trade that
  finishes an offer RuneLite saw only part of counts just the rest (Cake sold 545 at 842 with 225 recorded: 320). The
  History review shows such a row as "(225 recorded)" and ticks it.
- Dec 18, 2026 (screenshot names): an item the account had an offer in over the last 3 days counts a third more when
  matching a read name, and a clear winner (1.6 × the next item, 0.4 or more) is sure ("Lake >" → Cake was unsure, so
  its History row was unticked and the sale wasn't saved).
- Dec 18, 2026 (screenshot names): an account's offer in the matched item at the row's price (within 1%) makes the name
  sure; a trade counted only in part (dropShotDupes) still shows as recorded in a later History review.
- Dec 18, 2026: Undo Done. For 30 minutes after a Done, that account's header has "Undo Done", which puts back the slots
  (with their times) and the cash from before it (localStorage hcvalue.undo).
- Dec 18, 2026 (`adviseOffer`, core `r.jumpDown`, `r.medHi4`): a listing at or under the 4h normal sell price is kept,
  not cut, while the past hour has dropped well away from the rest of the 4h window (Magic logs: ~26k dumped at 586 for
  15 minutes, normal ~805, back to 725 ten minutes later; the advice was to cut 810 to 585).
- Dec 18, 2026 (`saveSlots`): a screenshot no longer overwrites what is already known about an offer that is still there.
  A rounded price (1M, 118.7K) that fits the known price (typed in, Done or RuneLite: within the game's rounding, 100 gp
  in K and 100,000 in M) keeps the known one, and an amount filled read off the bar within 2% of the known amount keeps
  the known amount. A different item, side, quantity or price is still taken from the screenshot.
- Dec 18, 2026: on first load in Hardcore the page takes its 4h of 5-minute blocks and 24h of hourly blocks from the
  backtest Action's cache (backtest-data cache/blocks-hc.json.gz via raw.githubusercontent.com, one ~1.7 MB file,
  [avgLow, lowVol, avgHigh, highVol] per item; checked identical to the Wiki's blocks) and fetches only the blocks it
  lacks from the Wiki. On any failure it fetches them all from the Wiki as before. The main game still uses the Wiki.
- Dec 18, 2026: the receiver's files (Flipping Utilities files, RuneLite slot days, Dink days, the edits file) are kept
  on the device in IndexedDB with Drive's updated time (`rxList`, `rxText`). A load asks for each kind's list (one small
  request each) and downloads, in parallel, only files whose updated time changed. On opening, the page first builds
  the board and Real trades from the kept copies with no network (RT.offline), then checks the receiver for changes.
- Dec 18, 2026: Skill planner (skills.html, linked from the screener's header). For Herblore and Crafting it prices
  every training method from the Hardcore 24h prices (patient: bid to buy, ask to sell; or quick), each input the
  cheapest way (unfinished potion, clean or grimy herb with its cleaning XP; leather or hide plus tanning fee; molten
  glass bought or made; gems cut or uncut; a 3-dose sold as 3 or as 3/4 of a 4-dose), and plans level by level the
  cheapest method whose market (actions a day the busiest-limited input or output can take) is at least the chosen
  size, with a shopping and selling list per stage. Current XP comes from tools/hiscores.js, a new step in the backtest
  Action that saves the tracked accounts' Hardcore Worlds hiscores to backtest-data cache/hiscores.json (every 30 min).
- Dec 18, 2026 (Sam: "Yes switch 8 and 10 hour"). Hardcore 8-hour weights (also used at 10 hours) are now the testing
  plan's step 4 fit, crash risk 40, steadiness 20, cheap vs history 10 and every other factor 0 (core.js HC_FIT_1218_8H;
  the table they replace is kept in HC_PREV[480]). Edd's game from shifted start times on the untouched 14-17 Dec, with
  the slimmer checks: 8 hours 1.20m/day vs 0.99m, ahead in 44 of 64 runs; 10 hours 1.03m vs 0.80m, 52 of 80. On 9-12 Dec
  (old checks) 7-8% ahead in about 6 runs of 10. The same check found Wednesday's set ahead of the sets it replaced
  (30 min 2.75m vs 2.53m, 1 hour 2.43m vs 2.04m, 2 hours 1.85m vs 1.59m) and last week's 1-hour step 4 fit behind it
  (2.28m), so 30 minutes to 4 hours are unchanged.
- Dec 18, 2026 (Sam: "Add prayer and farming"). Skill planner tabs for Prayer and Farming (skills.html; XP from the same
  hiscores). Prayer: every tradeable bone (and ashes for scattering) at a choice of place, "Prayer at": a gilded altar
  with both burners lit (3.5× XP, about 1 marrentill a minute ≈ 1/24 per bone, ~2.5 s a bone), the Ectofuntus (4× XP,
  ~7 s a bone) or burying/scattering (1×); nothing is sold, so cost() now takes recipes with no outputs. Farming: patches,
  not the market, limit it, so it plans day by day (planRuns): one run of each kind of patch a day, every patch planted
  with the highest-level tree the level allows; trees 5 patches (6 from 65, Farming Guild), fruit trees 5 (6 from 85);
  each tree = sapling + the farmer's protection payment + 200 gp to clear it; XP = planting + checking health; fruit
  trees also sell their 6 fruit. Shows days of runs instead of using "Days to train over". Herblore and Crafting plans
  are unchanged (checked on the same prices).
- Dec 18, 2026 (Sam: "Have you factored in varlamore prayer training?"). Prayer now has the libation bowl at the Teomat
  (Varlamore): bless the bones at the exposed altar, chisel them into blessed bone shards (shards per bone from the OSRS
  Wiki, e.g. bones 4, big bones 12, dragon bones 58, superior dragon bones 121), sacrifice at the libation bowl for 5 XP
  a shard with blessed wine or 6 with blessed sunfire wine (jug of wine + 2 sunfire splinters); a jug does 400 shards;
  ~3.5 s a bone; from 30 Prayer (superior dragon bones 70), a gilded altar below 30. Sunfire is the default choice: on
  18 Dec prices 50 → 70 costs about 4.9m, against 5.9m (blessed wine), 6.0m (Ectofuntus), 7.3m (gilded altar).
- Dec 18, 2026 (Sam, playing Flipping Hal on mobile and saving History screenshots: Rune pickaxe 7 × 18,633 was still
  "to check" though his screenshot sale was in the log). Trades.settledByAdds: a vanished listing is settled by an added
  sale (screenshot or by hand) of the same item and account, stamped from 6 hours before the listing was last seen to a
  day after it went, for the whole rest at its price (±1) or exactly the rest within 3%. Settled listings are neither
  asked about nor assumed sold from market data (which could also have counted the sale twice). On 18 Dec's records:
  Flipping Hal's listings to check 9 → 2 (Atlatl dart and Rune arrowtips have no screenshot sale).
- Dec 18, 2026 (Sam: "Rune arrow tips are a live slot"; 869 at 299 left slot 1 at 17:49 and were listed again as 869 at
  181 at 19:35). vanishedListings counts a listing as relisted when the item is for sale again within 30 minutes (as
  before) or, within a day, for exactly the amount that was left. Trades.liveOnScreens (page, before the vanished list is
  used): a listing that the account's newest GE screenshot (shared mobileSlots), taken after it went, shows for sale for
  at least the amount left is still live and isn't asked about. On 18 Dec's records: Flipping Hal's arrowtips no longer
  asked; Hal Raiser's Magic seed of 12 Dec (relisted 3 hours later at a lower price) also no longer asked.
- Dec 18, 2026 (Sam: "Belles folly not picking up in upload", a buy of 1 at 1.5M). ge-shot.js: prices in millions get
  their dot back like thousands ("15M" → "1.5M", fixPrice; the 10× price made the name match fail, as matching weighs
  the read price against the market's), and a quantity that reads as starting with a comma or dot (",7", marks from the
  item's picture where the GE shows no number for one item) is one (cleanQty).
- Dec 18, 2026 (Sam: "Fix magic logs too", 56 read as 58; and Cosmic rune 1621 read as 1633 in the same screenshot).
  ge-shot.js glyphs(): the digits of a stack number share one bottom, so where the item's picture touches some of them
  from below (the cosmic rune under "21"), the line is cut at the highest bottom of the full-height glyphs and read
  again (which also splits the touching "16"); and the "6" of Sam's "56" is added to the stack shapes (4 sixes now).
  His 18 Dec 21:58 screenshot now reads every slot right (56, 869, 9284, 309, 1280, 1123, 1621, 1 × 1.5M; 274 coins).
- Dec 19, 2026 (Sam: "My offer is the 136, telling me to reprice"; Jug of wine listed at 136 on Flipping Hal, played on
  mobile, told to relist at 126 while buyers had paid 136 seven minutes before). The screener's rows carry lastHi and
  lastHiAt (the wiki's latest instant-buy price and time); adviseOffer keeps a listing instead of cutting it when a
  buyer paid its price or more within the hour (most likely the listing itself selling: an account played away from
  RuneLite shows no fills, so "sold in the past hour" alone can't see it).
- Dec 19, 2026 (Sam: "when I click done for changing an offer it should automatically change cash stack"). Done
  (setSlot) moved an account's cash only when that account's own cash box had a number; now, when no account has its
  own cash, it moves the main Cash box instead (and Undo puts it back); when another account has cash of its own, the
  toast says this one's cash wasn't changed. A listing's price change still moves no coins (they come when it sells).
- Dec 19, 2026 (Sam: "if you show expected fully bought then should show what to list at and give option to click that
  automatically. Similar for partial buys and request to change item"). The board's list price (listAt) falls back to
  what buyers last paid (latest high) when the screener has no list price for the item, so "Probably bought: list N at
  P" always has a price and a Done. A part-filled bid told to cancel or switch says the price to list what was bought
  ("Cancel rest, list 1,200 at 126"), and its Done turns the slot into that listing, puts the switch's new bid in the
  account's first free slot (setSlot's extra), and moves cash by the unfilled part back minus the new bid.
- Dec 19, 2026 (Sam: "assume that all confirmed partial sells have been collected and partial buys items too and are
  inventory. General rule"). A part-fill already shown in a slot is taken as collected: its coins are in the coin stack,
  its items in the inventory. Done "collected" on a sale now adds only what sold since it was last seen ((asked − sold)
  × price after tax), not the whole sale; a cancelled part-filled bid lists what was bought from the inventory (as
  before).
- Dec 19, 2026 (Sam: two History screenshots not recognised). findWindow needed the window's top and bottom borders to
  be dark lines of the same length; in Sam's screenshots the bottom one runs on into the inventory panel's dark edge
  (1,238 px against 1,021). Now the lines need the same start and the window takes the shorter one's end. Both of his
  10:28 screenshots read all 10 trades (sides, quantities, totals, prices each).
- Dec 19, 2026 (ge-shot History, Sam's six Flipping Hal shots): the window is the widest pair of borders where either
  end may run on into something dark (five of six weren't read: a plant beside the window, or a narrower pair matched
  first); a row cut by the list's top or bottom edge is skipped ("Sold:" shorter than the shortest whole one: Amulet of
  air read as 1 for 485,362); a price each the game rounds (588,010 for 56 "= 10,500 each") gives the nearest whole
  quantity, and total = quantity × each within that rounding no longer needs checking.
- Dec 19, 2026 (screenshots, Sam: "same size and exact same position each time ... a heading that should make it easy
  to tell history or live trades"): `GEShot.kindOf` tells the screens apart by the heading's width ("Grand Exchange
  Trade History" spans ~0.40 of the window, "Grand Exchange" ~0.21; split at 0.32), so a History shot goes straight to
  the History reader; the window found is kept (localStorage hcvalue.geWin, per screen size) and reused while its top
  and bottom borders are still there. A History row whose name didn't match (or only unsurely) takes the item of the
  account's recorded trade with the same side, quantity and price each ("Cosl L" → Coal).
- Dec 19, 2026 (`unlistedOf`, `flipsOf`): a screenshot trade happened at or before its screenshot, at an unknown time,
  so a screenshot buy counts as starting before any sale for "Bought, not listed", and in profit matching it takes any
  waiting sale of the item (others still only take a sale up to 10 minutes before them; older waiting sales are now
  kept for a later screenshot buy rather than dropped). Sam: 638 Magic logs showed unlisted though sold — the sale was
  recorded by RuneLite at 11:13 and the buy added from a screenshot at 14:52.
- Dec 19, 2026 (board): when the trades at exactly a bid's price since it was last seen cover all of it (the estimate
  "maybe", bar all blue), the slot says "Maybe bought? List N at X" (listing price as for a probable fill) and Done
  lists it; a listing likewise says "Maybe sold? Collect". Sam: Tome of Water (empty), a bid for 1 with 1 traded at
  its price, gave no listing suggestion.
- Dec 19, 2026 (board): the list price for an item the screener doesn't list now is the middle of the last 4 hours'
  5-minute buyer averages, then the latest trade (Tome of Water read "list at 999,999" from one stray trade).
- Dec 19, 2026 (ge-shot History): a one-item row (a total and no "= each") reads as 1 at the total even when the name
  splits into two ink lines ("Atlatl dart" sold for 184 read as nothing).
- Dec 19, 2026 (ge-shot History): the name is read from 0.20 to 0.53 of the window's width, short of the item picture's
  stack number (Atlatl dart sold 1 read its name as "1").

- Dec 19 (Sam's missing Atlatl dart sale): the trade page's first pass reads the trade files kept on this device. It no
  longer marks those copies as up to date, so the second pass downloads any file that changed since (the trade edits
  file had kept an older copy, so a saved screenshot trade stayed hidden on reload).

- Dec 19 (Sam's Hal Raiser History screenshot, "Not working"): a smaller phone screen (1600 × 746) with black sky above
  the game. The window is now the pair of dark lines that match at both ends (the window's own borders) before a pair
  matching at one end only (the sky's edge lined up with the window's left side). A small window (under 850 px wide) is
  read from the image made bigger to the usual size, with a paler "warm" ink test for its text (the image had been
  through a chat app), and its names are read the same way. The price each is the first number after "=" (not "each"
  misread as a number). Every earlier screenshot reads the same as before.

- Dec 19 (Sam: Flipping Hal's Burnt page flip, bought 2 at 2,756 and sold 2 at 2,755, showed a 1,568 loss): profit
  matching (flipsOf) now takes each sale off the same account's buys only. It had taken Hal Raiser's older Burnt pages
  bought at 3,539. The held-since date for a listing (withHeldSince) also only looks at the same account's buys.

- Dec 20 (Sam's 20 Flipping Hal screenshots: History all right, four stack numbers wrong): coins 1,664K read as 1,
  51,913 coins as 51,811, Gold ore 3418 as 3413 and Teak plank 463 as 483, all with the item's picture touching the
  number. A stack number is pure yellow (green at least 95% of red); the coin and gold ore pictures are gold (79–93%).
  `readQty` and `readCoins` (now their own functions, shared by `read` and the tests) read a yellow number again in that
  pure yellow (`INK.pure`) when its worst glyph matches the font badly (`worst` over 2.5), and keep the closer match. A
  white coin number that runs into the coin picture under it is read from its top rows, like a first line already was.
  All 20 screenshots now read fully right; tests/fixtures/ge-shot-dec20.json.gz keeps crops of the number areas only.
- Dec 20 (same screenshots, read in Chrome on the page): 706K coins read as 700K, Chrome decoding the white 6 closer to
  a 0. The white 6 as Chrome decodes it is now one of the glyph shapes; Node readings of all 20 are unchanged. In the
  page, all 16 History screenshots read right but for one name (Coal sold 4,000 at 207 matched as Steel cannonball,
  as Flipping Hal sold Steel cannonballs at 207 on 17 Dec; it was already recorded as Coal, so nothing was saved).
- Dec 20 (Sam, from a "15 quant models" chart: which are worth testing). Three new factors at weight 0 (no pick
  changes), all from the 7 days of two-sided hourly mids crash risk uses, lower is better for each:
  - snapF "Snaps back fast" (Ornstein-Uhlenbeck): hours for a move away from the week's average to halve
    (half-life = ln ½ ÷ ln phi, phi the hour-to-hour pull back; ½h if phi ≤ 0, 168h if phi ≥ 1), r.snapH.
  - ewmaF "Recent swings" (EWMA volatility, λ 0.94 an hour): recent-weighted hourly swing × √(hold) × buy ÷ margin,
    r.ewmaRisk.
  - impactF "Size cost" (square-root market impact): daily swing × √(quantity ÷ the quieter side's 24h units) × buy ÷
    margin, r.impact.
  Not taken up from the chart: microprice and Almgren-Chriss (need an order book or sliced orders; the GE has neither),
  Markowitz, Black-Litterman, DCC-GARCH (portfolio balancing; the 25% cap does that job), VECM and dynamic factors
  (few items move together), random forest, boosting, SVM (too little history, opaque); HMM and Kalman overlap the
  market index, dump detection and the median-of-five-minutes prices.
  Factor test (factor-table.js LEAN=1 FILL=strict, every 5 minutes 8–20 Dec, 3,387 moments; factor-curves.js, items
  passing the checks; the new factors need 48 hours of history, so 12 days): recent swings top 3 bands beat the bottom
  3 on 12/12 days (−4k a trade in the worst band, 26–28k in the best), size cost 12/12 (−5k to 24–28k), snaps back
  fast 1/12 (the slow end did better, 16k vs 12k). Overlap (tools/analysis/factor-overlap.py, rank correlations):
  recent swings and size cost 0.87 with each other and 0.86 / 0.85 with crash risk; snaps back fast at most 0.24 with
  anything (traded volume −0.24). Beyond the closest factor (tools/analysis/factor-within.py, better half vs worse half
  within fifths of the other): recent swings within crash 12/12 days (+8.9k a trade), size cost within crash 11/12
  (+7.1k), size cost within recent swings 10/12 (+4.1k); snaps back fast within traded volume 4/12 (−0.9k), within
  crash 0/12 (−3.9k): its effect is mostly lower traded volume. Next: fit weights with the two that hold (fit-table.js)
  and play them in Edd's game (fix-test.js) before any weight changes.
- Dec 20 (Sam: "this is how all factor analysis should work now ... looking at all results, not just top vs bottom
  bands"). **The standard factor test** is tools/analysis/factor-replay.js: Edd's whole game as the screener sets it
  out (sim.js: 8 slots, 10m, the page's advice at every check), checks at each "Next check in" interval, from every
  5-minute start time within the interval (6 runs a day at 30 min, 12 at 1h, 24 at 2h, 48 at 4h, 96 at 8h, 120 at
  10h), each factor in turn against today's weights (one with weight switched off, one at 0 switched on at 20), and the
  whole spread reported: per run (average, median, 10th to 90th percentile, worst, best, ahead / behind / level) and per
  day (each day's average change; days are the units for judging, as runs on one day share its prices). Inputs: a
  5-minute view log per setting (view-log.js ... 5): one at 30 minutes serves 30m, 1h, 2h and 4h (only 8h and 10h
  change quantities), one at 8h, one at 10h. The single-trade table (factor-table.js, factor-curves.js) stays as a quick
  first look, now with every band's shape per day (rank correlation of band 1–10 with its average profit) as well as
  top 3 vs bottom 3. view-log.js now writes each run as it goes (a gzip member per run): the old stream only wrote at
  the end, and a 12-day 5-minute log was killed for memory; run it with node --max-old-space-size=3000 (2.4 GB steady).
  First use, the three chart factors at 20, 9–19 Dec (11 days), change a day against today (t over the 11 days):
  - 30 min (today 2.64m/day): snaps back fast +147k (+5.6%, t 1.6, 7 of 11 days up), recent swings +168k (+6.4%, t 1.8,
    8 of 11), size cost +123k (+4.7%, t 1.8, 9 of 11); runs ahead 39, 43, 41 of 66.
  - 1h (2.47m): +1k, +16k, +38k (t 0.0, 0.3, 0.9). 2h (1.91m): −8k, −19k, +2k. 4h (1.16m): −14k, +8k, +3k.
  - 8h (0.98m): −14k, −18k, −34k (size cost t −1.9). 10h (0.84m): −29k, −13k, −21k (t −0.7, −0.6, −1.0).
  In the single-trade table recent swings and size cost looked strong (12 of 12 days, bands rising +0.94 / +0.91), but in
  Edd's game they add little: crash risk (already weighted) carries most of it, and the 30-minute gains are within the
  day-to-day noise. No weights changed.
- Dec 21: every factor through the standard test (factor-replay.js, one day per process then `merge`: a 32-mix
  11-day run in one process was killed for memory), 9–19 Dec, all six intervals, 186 results (each in Sam's sheet
  "Factor test 9–19 Dec, all results"). With 186 tests a few t ≈ 2 come by chance, so what repeats across neighbouring
  intervals counts. Note 9–19 Dec includes the days the 30m–2h weights (HC_FIT_1216) and the 8h/10h choice were made
  on. Change a day against today's weights (t over the 11 days):
  - Profit per 4h cycle switched off helps at 30m +8.8% (t 2.4), 1h +3.9% (t 2.6), 2h +3.3% (t 1.5): drop candidate.
  - Margin persistence added at 20 helps at 30m +9.9% (t 2.1), 1h +4.4% (t 3.1), 2h +4.5% (t 1.8): add candidate.
  - Kept as they are, earning their place: volume steadiness (off costs 1h −8.1% t −2.6, 2h −5.2%, 8h −9.5% t −3.6,
    10h −7.1% t −2.8), crash risk (off costs 8h −15.9% t −2.0, 10h −20.0% t −3.9), 24h margin holds (off at 2h −2.4%
    t −3.0), buyers' prices rising (off at 30m −2.9% t −2.3).
  - Long intervals: adding any other factor at 8h/10h mostly hurts (flow imbalance −10.1% t −5.0 at 8h; sellers'
    price steady −14.8% / −14.3%), so the cheap + steady + crash mix holds. At 4h sellers' price steady added −9.3%
    (t −5.3, 0 of 11 days).
  Next: the two candidates together (profit off, persistence at 20) at 30m–2h, judged on fresh days (20 Dec onward).
- Dec 21 (Sam, 08:47: "RuneLite or similar sync seems to have overridden the correct slot state and replaced actual
  prices with ?, and also undesignated not for flipping items"). Three causes, all from Flipping Hal logging into
  RuneLite on Edd's PC at 08:44:
  - Hal Raiser showed 24 offers on 8 slots, back to 8 Dec. RuneLite's saved slots for Hal Raiser went 8 → 1 as Edd
    collected, then none from 07:24 (4 saves over an hour). A save with the profile named and no slots is read as
    "unknown, RuneLite mid-save" (Dec 12), so nothing was dropped and every offer Flipping Utilities never closed came
    back. Now Trades.slotsBasis: empty across 2+ saves for 15 minutes or more = an empty GE from the first empty save; a
    shorter blank uses the last save with the account's slots.
  - Flipping Hal's slots showed "?" and old prices (Atlatl 150 not 145, Battlestaff 8,786). Flipping Utilities picked up
    the offers placed on mobile at the login with no price or an old one and synced at 08:45, a minute after Sam's
    screenshot (08:43:59), so its offers replaced the screenshot's; RuneLite's saved slots with the real prices came at
    08:48. Now, while the screenshot is newer than the saved-slots reading for the account (RT.slotsAtBy), an offer
    that was there before the screenshot, or has no price, takes the screenshot's price for the same slot, item and side.
  - "Not for flipping" on Flipping Hal's Battlestaff and Water orb (08:40) was kept by the screenshot offers' uuids, which
    RuneLite's copies don't share. Now a mark also matches Trades.offerKey (account, slot, item, side; a screenshot uuid
    gives it back), so those two marks hold again. The item list itself lost nothing (72 items, only ever added to).
- Dec 21 (Sam: "we can do recipe flips for the battlestaffs. Should align with the water battlestaffs"). At Hardcore
  prices the recipe loses: Battlestaff + Water orb ≈ 9,374–9,724 against Water battlestaff ≈ 8,979–9,014 (2h / 24h / 7
  days), −395 to −735 each (−4% to −8%); earth −12% to −17%, fire −7% to −12%, air −27% to −29%. Sam chose Crafting
  training (about 4–7 gp an XP), not flips. TRAINING (index.html): Battlestaff + water / earth / fire / air orb → the
  staff (Crafting 54 / 58 / 62 / 66, 100 / 112.5 / 125 / 137.5 XP). An account buying both parts (or holding one while
  buying the other) is making that staff: those offers show "Crafting" with the gp an XP costs at the offer prices and
  the staff's list price, the smaller part says how many more to buy to match, they're never advised to raise, cut,
  cancel or switch (and free no cash for picks), held parts aren't listed, and the parts and the staff are left out of
  every account's flip picks (no "buy Water battlestaff" while making them).
- Dec 21 (Edd: "can you make it clearer what is the offer amount and what is the quantity ... once or twice I've
  sleepily got it wrong and it can bite"). Every instruction now names its numbers the way the GE's boxes do: QTY →
  "qty 296" (Quantity), EACH → "4,139 gp each" (Price per item), QP → "qty 296 · 4,139 gp each"; the item name comes
  before them ("Cancel, buy Uncut diamond · qty 296 · 4,139 gp each", empty slot "qty 1,732 · 953 gp each"). On the
  slots actText draws the quantity as a dark box and the price bold and underlined; the offer's own numbers read
  "qty 0/1" and "1,000,001 ea". The old "Bid 953 × 1,732" (price first) is gone everywhere.

- Dec 21 (Sam: "fix archive limit"): the long-term archive moves to one GitHub release a month from January 2027
  (`backtest-archive-2027-01`, …). A release holds at most 1,000 files and each day adds 6, so the single
  `backtest-archive` release would have been full in late May 2027, and the archive step's failure never stops the chain,
  so days would have been lost unnoticed. Everything up to 31 Dec 2026 stays in `backtest-archive`.
- Dec 22 (Sam: "the listings to check section on real trades is wrong, showing items that are clearly in the log ... I'd
  like the log to just be a list of matched trades with pnl impact ... any unmatched items should be on the bit on the
  screener"). "Listings to check" is gone: it asked about listings that had been relisted, sold at another price or added
  from a screenshot since. The log (matchedSales) is one line per sale, for the part matched to a tracked buy: quantity,
  bought at, sold at, profit, return; tap for the buys behind it, Hide sale / Hide buy. Hidden trades sit behind one line
  under it. Unmatched trades of the last 48 hours are under the slots on the Screener, from 50k gp: "Bought, not listed"
  (stock whose listing went with no sale recorded now stays in it, "List, or sold?", with an It sold button; before, a
  vanished listing took it off the list) and "Sold, no buy tracked" (soldNoBuy, one line per account and item, with Add
  the buy and Not for flipping). Staffs made from bought parts (TRAINING) are left out of the second. A listing that
  went while buyers paid its price still counts as sold ("assumed" in the log). The daily summary counts every trade,
  as before.
- Dec 22: an assumed sale now keeps its account (it had none, so Flipping Hal's matched no buy, counted no profit and
  read as Hal Raiser's), and a listing whose sale was added in parts is settled (639 Mahogany planks = 462 + 177).
- Dec 22 (Sam: "no new recommendation on one cancel?"): freed bids get picks in the order they free a slot (freeOrder):
  nothing bought first, then under 50k gp bought (smallPart: the slot goes to the next pick, the few bought are kept to
  list later), then the rest. Both kinds count as a freed slot in the account's plan. A cancel with no pick left says so.
  On a phone each number in a slot's instruction has its own line, and the price reads "894 ea".
- Dec 22 (Sam: "missing recommendation": 2 empty slots + 2 cancels, 3 picks): the plan and the board judged a bid against
  different replacements, so a bid the board switched (Uncut ruby) wasn't freed in the plan. Each account's plan now runs
  the board's own steps with its picks, frees any bid they would cancel or switch, and plans again until they agree.
  Every freed bid counts as a slot. Account plans leave out decants and sets, which took a slot the board couldn't show.
  A slot with nothing to suggest says "no good pick for the cash now".
- Dec 23 (Sam: "should be able to turn off the crafting designation"): a part's slot has a "Not for crafting" button.
  It turns Crafting off for that account (dismissed().craftOff, shared with the other devices): the parts get ordinary
  flip advice and can be picks again, until "For crafting" on the same slot turns it back on. Also: held parts already
  made into staffs no longer count (3,693 old Water orbs asked for 3,423 more Battlestaffs): each staff sold with no buy
  in the last 48 hours, or listed now, has used one of each part.
- Dec 23 (Sam: "why not showing things to buy in sold slots and the button?"): a listing that has maybe all sold
  (traded at exactly its price) now gets a next pick and a Done button, like one that has almost certainly sold:
  "Maybe sold? Buy X · qty · price". It counts as a slot in the account's plan, but its coins aren't counted until Done.
- Dec 23 (Sam: "you know how much cash I'm working with ... does that change how we should think about factor
  weightings"). Standard factor test, 1h checks, 9–22 Dec (14 days, 4 start times), one account at 1m, 5m, 10m, 15m, 30m
  (CASH= on view-log.js and factor-replay.js; MIX= adds mixes). It does: one more pattern than single factors. Dropping
  "Profit per 4h cycle" and adding "Margin persistence" at 20 (the pair suggested Dec 21): −2.7%, −3.8%, +2.5% (t 0.9),
  +6.7% (t 2.2), +14.5% (t 2.7); on the unseen days (20–22 Dec) −3%, +4%, +15%, +20%, +38%. Nearby mixes (persistence
  10 or 30, ROI now 15, liquidity 20) agree in direction. Steadiness helps at every size (off: −5%, −7%, −9%, −6%, −3%).
  Profit a day with today's weights: 1.22m, 2.01m, 2.35m, 2.52m, 2.81m: 30 times the coins, 2.3 times the profit, as 8
  slots and thin markets become the limit. Not live yet: proposed, by each account's own size (switch over near 12m).
- Dec 23 (Sam: "We have about 40m now across the two accounts", then "Yes" to switching): live. An account with 12m or
  more (its cash box + open offers) ranks with bankWeights at checks of 2 hours or less: today's set without "Profit per
  4h cycle" and with "Margin persistence" 20. Two accounts, 9–22 Dec, never the same item, 20m each: hourly 4.18m → 4.87m
  a day (10 of 14 days), every 30 min 5.14m → 5.93m (12 of 14); 30m + 10m 4.09m → 4.61m; all 40m on one account 2.74m /
  2.54m. Smaller accounts, 4, 8 and 10 hours, hand-set weights and the main game are unchanged. Buy now follows when
  every account with a cash figure is big. The nightly tracking still plays one account at 10m with the usual set.
- Dec 24 (Sam: "on the real trades, show top 20 and include a ranking arrow for change over the last day"): Best performers
  is now Top 20 items, full width: place, arrow, the item with its wiki picture, profit, profit in the last 24 hours,
  return, flips, won. The arrow compares with the same board 24 hours ago (All: everything sold up to then; 7 and 30
  days: the window a day earlier; Today: yesterday up to this time); it used to compare with the period before, so All
  had none. "new" = not on the board then. Worst performers uses the same columns.
- Dec 24 (Sam: "include the item pictures on the screener too? ... neatly"): the wiki's item picture sits in the free top
  right corner of each board slot (fainter on empty slots' picks) and just before the name in Buy now and the lists under
  the slots. Slots don't grow for it.
- Dec 24 (Sam: "let's make sure we're testing the right thing ... test all sorts of factor combinations and weights each
  day to track"). **The weight lab** (tools/analysis/weight-lab.js, .github/workflows/weight-lab.yml, results on the
  weight-lab branch). The nightly comparison (weight-nightly.js) plays one 10m account, stops at midnight with unsold stock
  at the sellers' price, and tracks the usual weights, not bankWeights; at 8 hours that leaves about 3 checks a day. The lab
  plays two 20m accounts, never the same item (sim.js simulateAccounts), each with the live weights for its size, and
  listings carry on for the next day, so a day is scored once the next has finished. Intervals: 30m, 1h, 2h, 4h, 8h, and
  "daynight" (every 30 min 07:00-23:00, offers left in overnight, last check ranked for 8 hours). About 280 mixes each:
  every factor off / half / double or at 10 / 20, named sets, a candidate, and 200 fixed random combinations of 3-6
  changes; a least-squares fit over all of them gives each factor level's own effect. The panel stays the same until the
  live weights change. Runs once a day in its own workflow, started by the chain. No live weights changed.
  - First look, 10-22 Dec (13 days, starts every 10 minutes; most of these days also chose the live weights). Live a day:
    30m 6.53m, 1h 5.61m, 2h 4.44m, 4h 2.84m, 8h 2.13m, daynight 4.63m. Past the 95% luck bar (sign-flip over the
    whole panel, t about 4): Limit ROI 20 (30m), Stack vs buyer demand 20 (30m), Recent swings 20 (30m, 1h), Cheap vs
    main game 10 (1h, 2h), Volume vs limit 10 (8h): +1.4% to +3.1% each. No whole mix passed. The 10 best mixes of one
    half of the days mostly did not repeat in the other half, so fresh days (from 23 Dec) decide.
  - Traded volume and steadiness earn their place at 30m, 1h, 2h and daynight (off: -5% to -9%), as do steadiness and
    crash risk at 8h (-9%, -12%).
- Dec 24: sim.js made a new Intl.DateTimeFormat at every check, whose memory outside the heap wasn't given back (6 GB in
  a few minutes); one is kept per time zone now. Results identical, about 0.4 GB. This is what killed the long factor tests.
- Dec 24 (Sam: 40 Flipping Hal screenshots, "Diagnose", "Yes fix all"): the screenshot reader and its saves.
  - A slot with no number is one item: digits only count at the icon's top left corner in full height (a Berserker ring had
    read as 8,000, and Done on it paid 48bn into the cash box). Slots and coins are placed from the GE window's borders,
    not from the slots in use. Coins from 10m (green) read; a yellow number beats a white or green one only on a good match.
    History: "x N" touching the name is cut apart; a quantity only worked out from the total is flagged when several fit.
  - Trades.matchRow: one item's price must match to the gp; a row finishes the closest recorded offer (price, then asked).
  - Edits (added trades, cash, slots) go to the receiver one at a time from an outbox kept on the device (hcvalue.outbox),
    sent again until the shared file has them (Trades.outboxAfter). Sent all at once, some timed out and were lost.
- Dec 24 (Sam: "assume that items are bought or sold when blue and factor into advice"): what traded at an offer's own price
  since it was last seen counts as filled (Trades.estDone, asFilled): in the advice, the picks' cash (a listing's blue part
  is coins in hand) and slots, the tile (qty ~N/M) and Done. Replaces the "Maybe bought / sold" labels.
- Dec 24 (Sam, four more screenshots: "These all work?"): Dragon bones, 62 of 1,000 bought and cancelled, then 450 at the
  same price, counted 450 in all. A History row of exactly what an unfinished offer was last seen with now marks it as ended
  there (edit "ended", { uuid }), and later rows no longer finish it (Trades.matchRow, dropShotDupes).
- Dec 25 (Sam: a screenshot saved to the wrong account; "parse the character name to flag"): before a screenshot is read, the
  name in the chat's typing line (GEShot.nameInk, Trades.playerOf) is compared with the account it's being added to; if
  it's the other account's, the card asks where it goes and nothing is saved until then. No readable name: as before.
  Undo on the account's card (30 minutes) now also takes back a saved screenshot (its trades, or its slots and cash).
- Dec 25 (Sam: "a pokedex page with a big grid of all the items (just their pictures)"): the Itemdex tab (#dex). Every
  tradeable item's wiki picture, most gp traded in 24 hours first (Trades.tradedValue; re-ordered on opening or filtering) (loaded as they scroll into view): green when either account has bought or
  sold one (Trades.ownedOf), grey when not, a gold dot when first owned in the last 3 days. Filters All / Owned / Not owned /
  New (first owned in the last 14 days, by day) and a search. A tap shows the name, first date, account and amounts.
- Dec 25 (Sam, 20 more screenshots: "Check these have all worked correctly"): readHistory leaves out a bottom row whose
  "x N" line is hidden (it read as 1 item) and mends a one-digit misread that doesn't fit the total. "(10)" in a name is kept
  (Black mask (10)). Identical rows in one screenshot count separately. A row takes off what was added by hand before it,
  and no longer finishes an offer RuneLite saw cancelled (Trades.matchRow, dropShotDupes, partOf).
- Dec 25 (Sam: "Yes" to three reader improvements): Add screenshots takes many at once (shotBatch): each goes to the account
  named in it, oldest first, rows already saved or repeated between screenshots are left out, of the slots only each
  account's newest counts (and only if newer than the board's), one review, Save all, one Undo. Part-filled amounts come
  from the chat's "Sold N / M x Item" lines when they agree with the bar (GEShot.chatInk, Trades.chatFills, fillOf). The
  coins are found by their picture anywhere in the bag (GEShot.coinCell).
- Dec 26 (Sam: "New account added now called Hals Angel"): a third Hardcore account, Hals Angel (badge HA), in Trades.TRACKED,
  so it has its own 8 slots, cash box, picks (never an item another account has), screenshots, name check, hiscores and place
  on the Skills page. The replay behind adding it (10-22 Dec, bond 2.7m per 14 days): pays from about 50m in total.
- Dec 26 (Sam: today's profit was over 1m, then less): listings that vanished while nothing was recording were checked against
  the 30-day series, which comes in 6-hour lumps read as hours, so overnight sales (Amethyst dart 427k, whip) came and went.
  Now the finest series that covers the time (24h/7d/30d), lumps prorated, and answers kept per device (hcvalue.gapSeen).
  A part-filled offer that RuneLite records again after a login counts once (mergeRepeats). A sale typed in for the moment
  a listing went replaces the assumed one at any price (settledByAdds). Sam: buys and sells stay matched per account.
- Dec 26 (Sam: "If I click done on a bought item ... it should add that completed sale to the log. Same for buys"): Done on a
  slot with something filled adds that buy or sale to the shared log (doneLog; op add, done: true), whether the offer was
  finished, cancelled, switched or repriced (repriced: the slot then holds only the rest). Undo Done takes it out. It gives
  way to RuneLite's record, a History row or a hand-added trade of the same offer (Trades.settleDone).
- Dec 26 (Sam: part-filled amounts logged by Done may be slightly wrong): any part fill counts as rough, so a History row of the same offer replaces it, amount and price.
- Dec 26 (Sam: "Coal reading as casket. Check these", 19 screenshots): names are matched by Trades.itemMatch (letter triples or
  look-alike letters changed, times the price; a dose in brackets by its digit when clear, else by the price). Stack numbers
  and coins are read in several cuts of their colour, by vote (238 read as 236, 1488K as 1438K, 5628K as 5623K). A
  part-filled buy takes the exact amount from the bag's stack of about that size (GEShot.bagStacks); the bar's ends count.
- Dec 26: Done pressed twice on one offer (RuneLite put it back) counts once (settleDone).
- Dec 26 (Sam: "is there good money to be made in combining items ... which I have skills for" · "yeh" to adding them):
  the Combine tab (tools/combine.js, #combine): 11 things made from bought parts, priced on the last 24 hourly blocks (typical =
  middle prices both ways; patient = parts at the low side, sale at the high side; perDay = the scarcest item's trade), grouped
  by whether an account has the skill (cache/hiscores.json). dismissed().making { "account|key": when or 0 } marks an account as
  making one: its parts get no cancel/switch/list advice and stay out of flip picks. A made item sold or listed with no buy
  takes its parts' cost (Combine.withMade), so the log has the profit of the whole thing, within one account as always.
- Dec 26 (21:32 screenshots): a History row cut by the bottom edge is left out a little sooner (Coal read as 1 for 1,738,840); white coins on a light background (6286K read as 6206K).
- Dec 27 (Sam: "This list price looks clearly wrong", Prayer potion(4) list 13,021 under a 13,167 bid): core.js recentHi: when
  buyers have paid over 0.3% more in the last 30 minutes than the past hour's average, that middle price is the buyers' market.
  Hourly, 21-27 Dec, stock listed for 2h, all trades at the price: better in 3,241 of 3,577 raised cases, worse in 140, +4.7 to
  +6.2% a listing (75% sold in 2h, was 80%). Lowering the same way: -4%, not used. Whole game, 21 one-day starts, 2 accounts:
  10m each 3.75m -> 3.82m, 20m each 4.36m -> 4.48m a day (at half the trades 2.10 -> 2.13, 2.34 -> 2.34).
- Dec 27 (Sam: "Got caught out by a red chinchompa pump": 3,413 at 1,001 with the usual ~870, dumped to 859 at 10:30): core.js
  pumpHalf: a bid 8%+ above the item's usual price (middle of the hourly sellers' prices 24h to 4h ago) is sized at half, with a
  chip and "Pumped" on the board. 21-27 Dec, top-60 picks held up to 4h: lost over 5%: 4% of those under 8% up, 17-20% at 8-20%,
  ~30% past 20%; average return much the same. Whole game, 22 one-day starts, 2 accounts, none -> half: 10m 3.81 -> 4.00, at half
  the trades 2.13 -> 2.31; 20m 4.46 -> 4.49, 2.33 -> 2.41; worst day better in all four. Skipping them or a third size: mixed.
- Dec 27 (Sam: "a button also to say an item has been fully bought or sold rather than having to edit all slots"): fullOf in
  index.html. Tap a slot: "Fully sold" (slot empties, uncounted coins added to the account's cash), or "Fully bought, listed at P"
  (same slot, new listing) / "Fully bought, not listed yet" (slot free). The whole offer is logged at its price; Undo Done reverses it.
- Dec 27 (Sam: "Check all correct", 15 screenshots, all read right): settleDone also drops a Done trade when a History row has the same item,
  side, account and price (1 gp) from its time with another amount: Done logs an estimate (11,000 Rune arrows; the game says 2,003).
- Dec 27 (Sam: "Have a proper scan to make sure that the items unmatched are all correct"). Faults found and fixed: (1) unlistedOf counted
  what a screenshot listing had sold as still in stock (Ranarr seed 58); (2) flipsOf let a screenshot buy fill sales from days before
  (Oak plank 1,990, Prayer potion 75): a day at most now; (3) Black mask (10) and Black mask are one item (SAME_ITEM); (4) movedPairs:
  bought on one account, sold on another (Coconut 150): left out of both lists; (5) two devices saving at once put each other's accounts
  back: slots and cash now carry a time per account (_t, mixAccounts/stampAccounts); (6) the slot panel closes after Done / Fully bought.
- Dec 27 (Sam: "Didn't read sale progress right"): Obsidian platelegs and Belle's folly at 1 of 3 were read right but saved as 0: saveSlots kept
  the known fill when within 1. Now within 2% of the offer, and never 0 when the bar shows some (Trades.sameFill). Reader: 589 on the
  lime Papaya read as 588: a yellow cut without lime (nolime), used when it matches the font better.
- Dec 28 (Sam: "Check all working", 17 screenshots): Oak plank x 6,163 read as 7 (the name's p touching the line below): the number on the item's
  picture is used when the text doesn't fit total and price. The lower half of a cut row at the list's top was read as a row: skipped.
  New edit "history" (all rows of a save) and Trades.dropUnseen: a Done trade not in the History screenshots saved after it isn't counted.
- Dec 28 (Sam: "New unmatched trades"): dropUnseen reached back only to trades saved from screenshots or RuneLite, so a morning logged by Done alone
  wasn't covered; Done trades with an exact row count now too. And a Done trade gives way to unclaimed rows of its item and side within
  10% of its price (Soul rune 441 at 291 v 279; Grimy snapdragon 320 v 261 + 59).
- Dec 28 (Sam: "show a profit thing for what we will make at the sell price and also an estimate for items we see buying"): each slot shows a green or
  red number: a listing's profit for the whole offer at its price against what that stock cost (Trades.listingCost, per account), and for bids and
  next picks the same at the screener's list price now, marked "est". Blank without a known cost, for training or combination items.
- Dec 28 (Sam: "Can these screenshots work?": the game in one half of a split phone screen, window 583 px wide for the usual 1,020): they
  do now. findWindow keeps to the GE window's shape (0.626) in a tall picture; GEShot.enlarge cuts the game out and scales it; GEShot.SMALL holds the
  shapes of small text, learnt from 149 full-size screenshots shrunk to that size (two ways each). Taught on half and tested on the other
  half: History rows 593 of 604 right, prices 190 and quantities 190 of 200, side 200 of 200. Wrong and not marked "check": 0 rows, 0 prices, 4 quantities.
  Cash only when two cuts agree (22 of 28; else left). The bag's stacks and the chat's part-fills aren't read in small ones.
- Dec 28 (Sam: "tie up loose ends so I can start a fresh chat"): HANDOVER.md added (state, decisions, open points, how to work on it); the pump and
  small-text scripts kept in tools/analysis/pump and tools/analysis/small-text. No change to the page.
- Dec 28 (Sam: "Fix 30%"): the last leftovers of the old 30% share are gone. The Definitions line here and the README said "default 30%", and core.js
  (three places), the backtest panel and the hidden share box fell back to 30 when given no share. All are 100 now, with a test. The page and the
  background jobs already passed 100, so no picks or prices change.
- Dec 29 (Sam: "Why is it saying no buy tracked for hal's angel snapdragon seeds"): 105 bought at 70,601 had been saved from a 23:19 screenshot as
  sold at 70,601, which used up the buy. The game's window was 70 px further left than on the screenshot before; findWindow took the remembered
  place because the borders still covered over 70% of it, and the arrow was looked for in "Bought:". Now the heading must sit in the window's
  middle (centred) for the remembered place to be used, and a window too wide for its height (borders running on into black at a side) is cut
  at the end where the heading fits. Sam's 20 screenshots: 19 read right with no, the usual or the moved place remembered (the other was taken while
  the phone was turning). Also Trades.sideDoubt: a new History row that is exactly a trade known the other way round is yellow and unticked.
  Three false sales removed from the shared log (Snapdragon seed 105, Master wand 1, Amulet of water 2).
- Dec 29 (Sam: "Reader seems to be struggling"): 2 Dragon boots at 1,135,821 were saved as an Afro at 1,100,000. The g of "Dragon" touches the b of "boots"
  under it, so the two lines were read as one ("oats"). GEShot.nameLines cuts a slot's name into its lines at the usual spacing, also where they
  touch, and the best match of the three readings counts. Trades.slotKnown: a name still not read clearly is the offer the board has in that slot
  when side, size and shown price agree; one read clearly as something else is marked to check. The page's reader on seven of Sam's
  screenshots of today and yesterday: 45 of 45 items right.
- Dec 29 (checking Sam's 14 evening screenshots): Hals Angel stood by a black part of the map, and the GE window's lower border ran on into the black at
  both ends, so findWindow found nothing unless it remembered the place. It now also takes the shorter line as the window when the other is
  at the height a GE window has (0.6255 of the width) and the heading is in the middle. All 14 read right, remembered or not.
- Dec 29 (Sam: "Yes" to matching each sale to the most recent buy): Trades.flipsOf takes the newest earlier buy first (it was the oldest). Stock used up
  or sold untracked stayed as old lots and became the cost of new sales. On his log that evening: today 2.93m to 2.14m, all time 41.97m to
  40.56m, 235 sales changed; the units matched and the sales with no buy are the same. Only shown profit changes, no saved trade.
- Dec 30 (Sam: "replaying my interactions across the accounts and buying and selling the items that produced most profit"): the perfect-play base case,
  tools/analysis/perfect (README there). At the real check-ins and with the money the accounts had, 7-29 Dec: really made 41m, the screener to the letter
  46m, the best items on its own list at its own prices 300m (190m with half the trading), any item 334m. New ranking ideas are measured by how much of
  the gap from 46m to 300m they close. Sim.js gained two options used only there (mine, budAt). No change to the page, picks or weights.
- Dec 30 (Sam: "OK" to testing new signals): time of day, time until the next check and jumps in trading didn't clearly beat the live score at the real
  check-ins. Half the score, half what the same quote would have made per slot-hour over the last 24 hours, with slots filled in that order, made 12% more on 9-29 Dec
  (tools/analysis/perfect/mix.js, frozen). Best of nine tried, so not switched on: to be judged on days from 30 Dec. No change to the page.
- Dec 31 (Sam: "I'd prefer a single set of recommendations shaped to my usual check in times and game play"): **"Next check in" is gone and every account uses one set of
  weights, all day.** The page plans for a check in 30 minutes, with the set accounts of 12m or more had at checks of 2 hours or less (no Profit per 4h cycle,
  Margin persistence 20). Replayed at the real check-ins, three accounts, 7-29 Dec, average of eight replays: 46.5m, against 45.7m with the setting changed
  perfectly at every check. The same set at 1 hour made 45.4m, 2 hours 46.0m, 4 hours 46.1m, 8 hours 40.4m, so 30 minutes to 4 hours is close to a tie; 30 minutes
  is nearest the real gaps and held up best with half the trading. The smaller-account set for everyone (at 1 hour) made 14% less. Hand-moved Hardcore sliders reset once (saved
  settings v11). core.js is unchanged on purpose: the 9 Jan check of mix.js reads its weights by gap. So the nightly comparison and the weight lab still
  score the old per-gap sets as "live".

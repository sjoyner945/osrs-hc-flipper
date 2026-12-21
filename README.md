# OSRS GE Value Screener

A semi-AFK Grand Exchange flipping screener for Old School RuneScape, with a toggle between the Hardcore worlds and the main game (main-game margins are after the 2% GE tax). It runs entirely in the
browser on live OSRS Wiki real-time prices (`https://prices.runescape.wiki/api/v2/osrs-hc/`, with the main game's
`/api/v2/osrs/` for comparison) and is hosted with GitHub Pages. Settings and weights are kept in local storage.

**Live:** https://sjoyner945.github.io/osrs-hc-flipper/

- **Buy now:** one pick per buy slot with quantity, buy price and list price. Cash is split across slots, with
  anything an item can't use (buy limit, volume) rolled on to the others.
- **Prices:** set from the last 4 hours of 5-minute trades at the volume needed to fill your target (your share of
  volume, default 30%), anchored to the current market; buys meet a lower market halfway, listings move most of the
  way up to a higher one.
- **Scoring:** profit per 4h, limit and current ROI, margin ÷ hourly std dev, entry below the buy price, 24h margin
  consistency, cheapness vs 7-day history and vs the main game, fill speed and buy/sell volume balance, with
  adjustable weights. Thin and one-sided markets are filtered out. Tap any item for its factor breakdown.
- **Look up:** buy and list prices for any item, optionally for a quantity you want to sell.
- **Locked:** lock an item you've bought; it stays pinned with a live list price (and profit vs what you paid) until you tap Sold. Kept in your browser.
- **My trades:** upload Grand Exchange history screenshots; the page reads them in the browser (Tesseract.js), you check and fix each row, then it keeps a trade log with realised profit, what you still hold and a button to lock holdings at average cost. Kept in your browser, per game mode.
- **High alch:** items buyable below their high alch value after a nature rune.
- **Zero-time conversions:** decanting (Bob Barter) and item set pack/unpack at the GE clerk (set recipes read from
  the wiki's Item set page).

## Code layout

- `index.html`: the page (fetching, rendering, settings).
- `core.js`: the ranking logic as pure functions, shared by the page, the tests and the backtest Action. See `SPEC.md`.
- `tests/`: `node --test tests/*.test.js` (no dependencies).
- `tools/backtest.js` + `.github/workflows/backtest.yml`: the backtest log (runs every 15 minutes, logs every 30); data on the `backtest-data` branch,
  shown in the page's Backtest panel. Finished days are also kept in GitHub releases, `backtest-archive` for 2026 and one a month from January 2027 (`tools/archive-days.sh`).
- `tools/analysis/`: the offline test harness (`report.js` prints the waterfall, results by group and factor overlaps per mode).

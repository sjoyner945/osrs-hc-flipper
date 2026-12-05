# OSRS HC Flip Planner

A single-page GE flipping planner for the Old School RuneScape Hardcore worlds. It pulls live prices from the
OSRS Wiki real-time prices API (`https://prices.runescape.wiki/api/v2/osrs-hc/`) every minute and suggests what to buy
and sell to fill your GE slots for the most profit per hour from your cash stack (HC worlds have no GE tax).

Hosted with GitHub Pages; everything runs in the browser and settings are kept in local storage.

**Live site:** https://sjoyner945.github.io/osrs-hc-flipper/

## Semi-AFK value screener

`value.html` ranks items for slower flips. Buy and sell prices come from the last 4 hours of 5-minute trades at the
volume needed to fill your target (your share of volume, default 30%), anchored to the current market. Items are scored
on profit per 4h cycle, ROI, margin ÷ hourly std dev, entry below the buy price, 24h margin consistency, cheapness vs
7-day history, cheapness vs the main game and fill speed, with adjustable weights. It also lists decanting arbitrage.

**Live:** https://sjoyner945.github.io/osrs-hc-flipper/value.html

## Store flips

`shops.json` lists every NPC shop that sells items for coins (price, stock, members flag, location), built from the
OSRS Wiki's store data. Rebuild it with:

```
python3 tools/build_shops.py shops.json
```

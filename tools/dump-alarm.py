#!/usr/bin/env python3
"""GE Value Screener dump alarm (Hardcore). Sends a phone alert when an item suddenly sells far below its normal price,
so Edd can put a bid in while the dump is still going. It only alerts: it never touches the game or RuneLite.

How it works, every minute:
  * reads the wiki's latest trades (/latest) and, every five minutes, the latest five-minute averages (/5m);
  * "normal" for an item = the middle of its five-minute prices (both sides) over the last 2 hours (needs 8 of them);
  * alarm when, within the last 3 minutes, at least 2 separate trades went through `depth` or more below normal, the
    drop is sudden (in the 20 minutes before, prices were no more than half that far under normal), and the
    item is big enough to matter (a full buy limit is worth at least `min_value` at the normal price, and it usually
    trades at least that much every 2 hours). Then that item stays quiet for 30 minutes.
The alert says the price now, the normal price, and suggests bidding at the dump price for up to a buy limit (or what
`cash` buys). In replays of 7-12 Dec, bidding at the dump price beat bidding higher, and about 1 in 6 caught dumps
still lost money (the price kept falling), so treat it as a chance, not a sure thing. Speed matters: most dumps are over
within 5 minutes.

Setup on Edd's PC (Linux):
  1. Install the free ntfy app on the phone and subscribe to a topic with a long random name (anyone who knows the name
     can read the alerts, so keep it private).
  2. Put the settings in ~/.dump-alarm.json, for example:
       {"topic": "edd-ge-alarm-<random>", "depth": 0.3, "min_value": 250000, "cash": 3000000,
        "quiet": [1, 8], "watch": []}
     quiet = hours (London time on the PC's clock) with no alerts, e.g. [1, 8] for 01:00-08:00; [] for none.
     watch = item names to watch only these (empty = every item big enough).
  3. Copy this file to ~/dump-alarm.py and tools/dump-alarm.service to ~/.config/systemd/user/, then:
       systemctl --user daemon-reload && systemctl --user enable --now dump-alarm.service
     Check it with: journalctl --user -u dump-alarm -f
  Test the phone link once with: python3 ~/dump-alarm.py --test-alert
"""
import json, os, sys, time, statistics, urllib.request, urllib.parse

BASE = "https://prices.runescape.wiki/api/v2/osrs-hc/"
UA = "GE screener dump alarm (frawere)"
CONF = os.path.expanduser("~/.dump-alarm.json")
DEFAULTS = {"topic": "", "server": "https://ntfy.sh", "depth": 0.3, "min_value": 250000, "cash": 3000000,
            "quiet": [], "watch": [], "cooldown_min": 30}
WINDOWS = 24          # five-minute windows in the 2h reference
RECENT = 180          # seconds: trades this recent count as "now"


def get(path, tries=3):
    for i in range(tries):
        try:
            req = urllib.request.Request(BASE + path, headers={"User-Agent": UA})
            with urllib.request.urlopen(req, timeout=20) as r:
                return json.load(r)
        except Exception as e:  # network blip: try again
            last = e
            time.sleep(2 * (i + 1))
    raise RuntimeError("wiki fetch failed: %s (%s)" % (path.split("?")[0], last))


def notify(cfg, title, body, click=None):
    if not cfg["topic"]:
        print("no topic set, alert not sent:", title, "|", body, flush=True)
        return
    headers = {"Title": title.encode("utf-8"), "Priority": "high", "Tags": "chart_with_downwards_trend"}
    if click:
        headers["Click"] = click
    req = urllib.request.Request(cfg["server"].rstrip("/") + "/" + urllib.parse.quote(cfg["topic"]),
                                 data=body.encode("utf-8"), headers=headers, method="POST")
    try:
        urllib.request.urlopen(req, timeout=15).read()
    except Exception as e:
        print("alert failed to send:", e, flush=True)


def gp(n):
    return "{:,}".format(int(round(n)))


class Alarm:
    """The detection rule, kept apart from the network so it can be tested."""

    def __init__(self, cfg, items):
        self.cfg, self.items = cfg, items          # items: id -> {"n": name, "l": buy limit}
        self.blocks = []                           # [(timestamp, {id: [lo, lv, hi, hv]})], oldest first
        self.seen = {}                             # id -> set of (side, time) trades below the line
        self.quiet_until = {}
        watch = {w.lower() for w in cfg.get("watch") or []}
        self.watch = {i for i, x in items.items() if x["n"].lower() in watch} if watch else None

    def add_block(self, ts, data):
        if any(t == ts for t, _ in self.blocks):
            return
        packed = {}
        for i, x in data.items():
            packed[i] = [x.get("avgLowPrice"), x.get("lowPriceVolume") or 0, x.get("avgHighPrice"), x.get("highPriceVolume") or 0]
        self.blocks.append((ts, packed))
        self.blocks.sort(key=lambda b: b[0])
        self.blocks = self.blocks[-WINDOWS:]

    def normal(self, i):
        """The 2h reference price, and the value that traded in those 2 hours."""
        ps, value = [], 0
        for _, d in self.blocks:
            x = d.get(i)
            if not x:
                continue
            if x[0] and x[1]:
                ps.append(x[0]); value += x[0] * x[1]
            if x[2] and x[3]:
                ps.append(x[2]); value += x[2] * x[3]
        if len(ps) < 8:
            return None, 0
        return statistics.median(ps), value

    def sudden(self, i, ref, first):
        """Only sudden drops (12 Dec, Avantoe seed slid over an hour back to its morning price): in the five-minute
        windows of the 20 minutes before the first cheap trade, the middle price was at most half the depth under."""
        ps = []
        for t, d in self.blocks:
            x = d.get(i)
            if not x or t + 300 > first or t < first - 1500:
                continue
            if x[0] and x[1]:
                ps.append(x[0])
            if x[2] and x[3]:
                ps.append(x[2])
        return not ps or statistics.median(ps) >= ref * (1 - self.cfg["depth"] / 2)

    def check(self, latest, now):
        """latest: the wiki's /latest data. Returns the alerts to send: [(title, body, item id)]."""
        out = []
        h = time.localtime(now).tm_hour
        q = self.cfg.get("quiet") or []
        quiet = len(q) == 2 and ((q[0] <= h < q[1]) if q[0] <= q[1] else (h >= q[0] or h < q[1]))
        for i, x in latest.items():
            if self.watch is not None and i not in self.watch:
                continue
            it = self.items.get(i)
            if not it:
                continue
            ref, value = self.normal(i)
            if not ref:
                continue
            limit = it.get("l") or 0
            if limit * ref < self.cfg["min_value"] or value < self.cfg["min_value"]:
                continue
            line = ref * (1 - self.cfg["depth"])
            s = self.seen.setdefault(i, set())
            for side in ("low", "high"):
                p, t = x.get(side), x.get(side + "Time")
                if p and t and now - t <= RECENT and p <= line:
                    s.add((side, t, p))
            s -= {e for e in s if now - e[1] > RECENT}
            if len(s) < 2 or now < self.quiet_until.get(i, 0):
                continue
            if not self.sudden(i, ref, min(e[1] for e in s)):
                continue
            self.quiet_until[i] = now + 60 * self.cfg["cooldown_min"]
            if quiet:
                continue
            price = min(e[2] for e in s)
            qty = min(limit, int(self.cfg["cash"] // max(1, price)))
            title = "%s dumping: %s gp (normal %s, -%d%%)" % (it["n"], gp(price), gp(ref), round(100 * (1 - price / ref)))
            body = ("Bid %s for up to %s (%s gp). Sell back nearer %s once it recovers. Most dumps are over within "
                    "5 minutes, and about 1 in 6 keeps falling." % (gp(price), gp(qty), gp(qty * price), gp(ref)))
            out.append((title, body, i))
        return out


def selftest():
    cfg = dict(DEFAULTS, topic="")
    a = Alarm(cfg, {"453": {"n": "Coal", "l": 13000}})
    t0 = 1_765_000_000 - 1_765_000_000 % 300
    for k in range(WINDOWS):
        a.add_block(t0 + 300 * k, {"453": {"avgLowPrice": 210, "lowPriceVolume": 5000, "avgHighPrice": 216, "highPriceVolume": 5000}})
    now = t0 + 300 * WINDOWS + 60
    assert a.check({"453": {"low": 205, "lowTime": now - 30, "high": 214, "highTime": now - 20}}, now) == []   # normal
    assert a.check({"453": {"low": 107, "lowTime": now - 30, "high": 214, "highTime": now - 20}}, now) == []   # one trade
    al = a.check({"453": {"low": 104, "lowTime": now + 30, "high": 214, "highTime": now}}, now + 40)        # a second
    assert len(al) == 1 and "Coal dumping: 104" in al[0][0] and "13,000" in al[0][1], al
    assert a.check({"453": {"low": 100, "lowTime": now + 90, "high": 99, "highTime": now + 95}}, now + 100) == []  # quiet 30 min
    b = Alarm(dict(cfg, min_value=10_000_000), {"453": {"n": "Coal", "l": 13000}})                        # too small to matter
    b.blocks = a.blocks
    assert b.check({"453": {"low": 104, "lowTime": now - 30, "high": 99, "highTime": now - 20}}, now) == []
    c = Alarm(cfg, {"453": {"n": "Coal", "l": 13000}})                                                     # a slow slide
    for k in range(WINDOWS):
        p = 210 if k < WINDOWS - 4 else 150
        c.add_block(t0 + 300 * k, {"453": {"avgLowPrice": p, "lowPriceVolume": 5000, "avgHighPrice": p + 6, "highPriceVolume": 5000}})
    assert c.check({"453": {"low": 104, "lowTime": now - 30, "high": 99, "highTime": now - 20}}, now) == []
    print("self-test passed")


def main():
    if "--selftest" in sys.argv:
        return selftest()
    cfg = dict(DEFAULTS)
    if os.path.exists(CONF):
        with open(CONF) as f:
            cfg.update(json.load(f))
    if "--test-alert" in sys.argv:
        notify(cfg, "Dump alarm test", "If you can read this, alerts reach your phone.")
        return
    items = {str(x["id"]): {"n": x["name"], "l": x.get("limit")} for x in get("mapping")}
    a = Alarm(cfg, items)
    # the last 2 hours of five-minute windows, so it can start alerting straight away
    last = get("5m")
    for k in range(WINDOWS - 1, 0, -1):
        j = get("5m?timestamp=%d" % (last["timestamp"] - 300 * k))
        if j and j.get("data"):
            a.add_block(j["timestamp"], j["data"])
    a.add_block(last["timestamp"], last["data"])
    print("watching %s items, alert at %d%% under normal" % (len(a.watch) if a.watch is not None else "all", 100 * cfg["depth"]), flush=True)
    next5 = 0
    while True:
        start = time.time()
        try:
            if start >= next5:
                j = get("5m")
                a.add_block(j["timestamp"], j["data"])
                next5 = j["timestamp"] + 600 + 30     # the next window is published a little after it closes
            for title, body, i in a.check(get("latest")["data"], int(time.time())):
                print(time.strftime("%H:%M"), title, flush=True)
                notify(cfg, title, body, "https://prices.runescape.wiki/osrs-hc/item/" + i)
        except Exception as e:
            print("error:", e, flush=True)
        time.sleep(max(5, 60 - (time.time() - start)))


if __name__ == "__main__":
    main()

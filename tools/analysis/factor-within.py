# Dec 20 (Sam: the "quant models" factors). Reads factor-table.js output (items passing the checks).
# Within fifths of a control factor (ranked each moment), does the new factor's better half beat its worse half on
# profit per trade? Per day, averaged over the fifths. Usage: python3 tools/analysis/factor-within.py <table.jsonl.gz>
import gzip, json, sys
from collections import defaultdict
PAIRS = [("ewmaF", "crash"), ("impactF", "crash"), ("impactF", "ewmaF"), ("snapF", "liq"), ("snapF", "steady"), ("snapF", "crash"), ("snapF", "profit")]
def rk(v):
    idx = [i for i, x in enumerate(v) if x is not None]; idx.sort(key=lambda i: v[i]); out = [None]*len(v); n = len(idx)
    for p, i in enumerate(idx): out[i] = p / max(1, n - 1)
    return out
cell = defaultdict(lambda: [0, 0.0])   # (pair, day, fifth, half) -> n, profit
for line in gzip.open(sys.argv[1], "rt"):
    m = json.loads(line); K = m["keys"]; rows = [r for r in m["rows"] if r[1] == 1]
    if len(rows) < 20: continue
    day = __import__("datetime").datetime.utcfromtimestamp(m["t"]).strftime("%m-%d"); P = [r[7 + len(K)] for r in rows]
    R = {}
    for k in set(x for p in PAIRS for x in p): R[k] = rk([r[5 + K.index(k)] for r in rows])
    for f, c in PAIRS:
        for i in range(len(rows)):
            a, b = R[f][i], R[c][i]
            if a is None or b is None: continue
            k = (f, c, day, min(4, int(b * 5)), 1 if a >= 0.5 else 0); cell[k][0] += 1; cell[k][1] += P[i]
for f, c in PAIRS:
    days = sorted(set(k[2] for k in cell if k[0] == f and k[1] == c)); wins = 0; nd = 0; gaps = []
    for d in days:
        g = []
        for q in range(5):
            hi, lo = cell.get((f, c, d, q, 1)), cell.get((f, c, d, q, 0))
            if hi and lo and hi[0] and lo[0]: g.append(hi[1] / hi[0] - lo[1] / lo[0])
        if g: nd += 1; gap = sum(g) / len(g); gaps.append(gap); wins += gap > 0
    print("%-8s within %-7s fifths: better half ahead on %d/%d days, average gap %+.1fk a trade" % (f, c, wins, nd, sum(gaps) / len(gaps) / 1000))

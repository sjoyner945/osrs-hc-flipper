# Dec 20 (Sam: the "quant models" factors). Reads factor-table.js output (items passing the checks).
# Part 1: each new factor's rank correlation with every other factor, every 30 minutes, averaged (top 5 shown).
# Usage: python3 tools/analysis/factor-overlap.py <table.jsonl.gz>
import gzip, json, sys
from statistics import mean
NEW = ["snapF", "ewmaF", "impactF"]
acc = {}
def ranks(v):
    o = sorted(range(len(v)), key=lambda i: v[i]); r = [0.0]*len(v); i = 0
    while i < len(o):
        j = i
        while j + 1 < len(o) and v[o[j+1]] == v[o[i]]: j += 1
        for q in range(i, j+1): r[o[q]] = (i + j) / 2
        i = j + 1
    return r
def corr(a, b):
    ma, mb = mean(a), mean(b); sa = sum((x-ma)**2 for x in a) ** .5; sb = sum((x-mb)**2 for x in b) ** .5
    return None if not sa or not sb else sum((x-ma)*(y-mb) for x, y in zip(a, b)) / sa / sb
n = 0
for line in gzip.open(sys.argv[1], "rt"):
    m = json.loads(line); n += 1
    if n % 6: continue          # every 30 minutes is plenty
    K = m["keys"]; rows = [r for r in m["rows"] if r[1] == 1]
    for f in NEW:
        fi = K.index(f)
        for g in K:
            if g == f: continue
            gi = K.index(g); pr = [(r[5+fi], r[5+gi]) for r in rows if r[5+fi] is not None and r[5+gi] is not None]
            if len(pr) < 20: continue
            c = corr(ranks([p[0] for p in pr]), ranks([p[1] for p in pr]))
            if c is not None: acc.setdefault((f, g), []).append(c)
for f in NEW:
    top = sorted(((mean(v), g) for (ff, g), v in acc.items() if ff == f), key=lambda x: -abs(x[0]))[:5]
    print(f, " | ".join("%s %+.2f" % (g, c) for c, g in top))

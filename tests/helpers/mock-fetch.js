// Preload for an offline end-to-end run of tools/backtest.js: answers every API call with a small synthetic market.
// Usage: node -r ./tests/helpers/mock-fetch.js tools/backtest.js <dir>
const NOW = Math.floor(Date.now() / 1000), T5 = NOW - (NOW % 300) - 300, T1 = NOW - (NOW % 3600) - 3600;
const items = { 1: [1000, 1100], 2: [50, 60], 3: [20000, 21500], 561: [170, 175] };
const block = (ts) => { const d = {}; for (const id in items) { const [lo, hi] = items[id]; const w = 1 + 0.01 * Math.sin(ts / 3600 + +id);
  d[id] = { avgLowPrice: Math.round(lo * w), lowPriceVolume: 120, avgHighPrice: Math.round(hi * w), highPriceVolume: 110 }; } return d; };
const json = (o) => ({ ok: true, status: 200, json: async () => o });
global.fetch = async (url) => {
  url = String(url);
  if (url.includes("action=parse")) return json({ parse: { wikitext: "" } });
  if (url.includes("categorymembers")) return json({ query: { categorymembers: [] } });
  if (url.endsWith("mapping")) return json(Object.keys(items).map((id) => ({ id: +id, name: "Item " + id, limit: 10000, members: false, examine: "", highalch: 0 })));
  if (url.endsWith("latest")) { const d = {}; for (const id in items) d[id] = { high: items[id][1], highTime: NOW - 60, low: items[id][0], lowTime: NOW - 60 }; return json({ data: d }); }
  if (url.endsWith("24h")) return json({ data: block(T1), timestamp: T1 });
  const m = url.match(/(5m|1h)(\?timestamp=(\d+))?$/);
  if (m) { const ts = m[3] ? +m[3] : (m[1] === "5m" ? T5 : T1); return json({ data: block(ts), timestamp: ts }); }
  return { ok: false, status: 404, json: async () => null };
};

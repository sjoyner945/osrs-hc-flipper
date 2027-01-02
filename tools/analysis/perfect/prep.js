// Perfect play, step 2: the real check-ins, the money per account and day, the screener's quotes at every check-in, prices as flat files.
// Usage: node --max-old-space-size=5000 prep.js <data dir> <work dir>   (about 7 minutes)
// check-ins, money per account and day, the screener's quotes at every check-in, prices as flat files for the solver
// ONE=1: the page as it has been since 31 Dec 2026, one set of weights planned for a check in 30 minutes (index.html oneSet, NEXT_H); without it,
// the weights by time to the next check, as when mix.js was frozen. FROM=2026-12-30: only the check-ins from that day (UTC).
const ONE=process.env.ONE==="1";
const fs=require("fs"),zlib=require("zlib");const D=process.argv[2],W=process.argv[3];
const R=require("../replay.js"),Core=require("../../../core.js");
const A=["Hal Raiser","Flipping Hal","Hals Angel"],money=JSON.parse(fs.readFileSync(W+"/money.json")),offers=JSON.parse(fs.readFileSync(W+"/offers.json")),screens=JSON.parse(fs.readFileSync(W+"/screens.json"));
const ctx=R.load(D,"hc",{hist7Back:true});const last=ctx.own.ts[ctx.own.ts.length-1]+300;const T0=ctx.own.ts[0];
const chk={};for(const a of A){const t=[...new Set(offers.filter(x=>x.acct===a&&!x.assumed).map(x=>x.start).concat(screens[a]))].filter(x=>x>=T0+3600&&x<last-300).sort((p,q)=>p-q);const c=[];for(const x of t)if(!c.length||x-c[c.length-1]>300)c.push(x);chk[a]=c}
const D0=Date.parse(money.from+"T00:00:00Z")/1000,bud=money.m;
console.log("budget m");for(const a of A)console.log(a,bud[a].map(x=>x.toFixed(1)).join(" "),"checks",chk[a].length);
const budAt=(a,t)=>bud[a][Math.max(0,Math.min(bud[a].length-1,Math.floor((t-D0)/86400)))]*1e6;
const opt=[.5,1,2,4,8,10],KEYS=Core.FACTORS.map(([k])=>k);
const runs=[];let n=0;const all=[];for(const a of A)chk[a].forEach((t,i)=>all.push({a,i,t,next:(chk[a][i+1]||last)-t}));
all.sort((x,y)=>x.t-y.t);if(process.env.FROM){const f=Date.parse(process.env.FROM+"T00:00:00Z")/1000,k=all.filter(c=>c.t>=f);all.length=0;all.push(...k)}
const out=fs.openSync(W+"/quotes.jsonl","w");const t00=Date.now();
for(const c of all){const h=c.next/3600,g=ONE?.5:opt.reduce((b,x)=>Math.abs(x-h)<Math.abs(b-h)?x:b,.5),cash=Math.max(3e5,budAt(c.a,c.t));
 const bw=ONE?Core.bankWeights("hc",.5,Core.BIG_BANK)||Core.defaultWeights("hc",.5):Core.bankWeights("hc",g,cash)||undefined;const snapT=c.t;
 const r=R.runAt(ctx,snapT,Object.assign({cash,slots:8,checkH:g,maxFill:Math.max(4,g)},bw?{weights:bw}:{}),true);if(!r)continue;
 const items=[...r.recs.values()].map(x=>[x.ids[0],x.sample==="excluded"?0:1,x.buy,x.list,x.Q,x.score==null?null:+(+x.score).toFixed(3),x.failedChecks,Math.round(x.p4h||0),x.mkt,x.mktHi,r.byId.get(x.ids[0])?KEYS.map(k=>{const v=r.byId.get(x.ids[0]).f[k];return v==null?null:+v.toFixed(3)}):null]);
 fs.writeSync(out,JSON.stringify({a:c.a,i:c.i,t:c.t,g,cash,items})+"\n");if(++n%100===0)console.log(n,all.length,((Date.now()-t00)/1e3).toFixed(0)+"s",items.length,items.filter(x=>x[1]).length)}
fs.writeFileSync(W+"/setup.json",JSON.stringify({chk,bud,D0,last,T0,KEYS}));
// flat prices: item list, then t lo lv hi hv
const ids=Object.keys(ctx.meta.map);fs.writeFileSync(W+"/limits.txt",ids.map(id=>id+" "+(ctx.meta.map[id].l||0)).join("\n"));
const p=[];for(const t of ctx.own.ts){const b=ctx.own.five[t];for(const id in b){const x=b[id];if((x[0]!=null&&x[1])||(x[2]!=null&&x[3]))p.push(id+" "+t+" "+(x[1]?x[0]:0)+" "+(x[1]||0)+" "+(x[3]?x[2]:0)+" "+(x[3]||0))}}fs.writeFileSync(W+"/prices.txt",p.join("\n"));
fs.writeFileSync(W+"/names.json",JSON.stringify(Object.fromEntries(ids.map(id=>[id,ctx.meta.map[id].n]))));console.log("price rows",p.length,"blocks",ctx.own.ts.length);

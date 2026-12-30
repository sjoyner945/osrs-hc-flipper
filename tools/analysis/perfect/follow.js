// Perfect play: the screener's own rules played at the real check-ins, all three accounts, same money, never the same item
// Usage: node --max-old-space-size=5000 follow.js <data dir> <work dir>
const fs=require("fs"),zlib=require("zlib"),D=process.argv[2],W=process.argv[3],S=require("../../sim.js"),T=require("../../trades.js");
const su=JSON.parse(fs.readFileSync(W+"/setup.json"));const A=["Hal Raiser","Flipping Hal","Hals Angel"];
const runs=fs.readFileSync(W+"/quotes.jsonl","utf8").split("\n").filter(Boolean).map(JSON.parse).map(c=>{const recs=new Map();for(const x of c.items)recs.set(x[0],{ts:c.t,kind:"item",sample:x[1]?"top":"excluded",ids:[x[0]],Q:x[4],buy:x[2],list:x[3],mkt:x[8],mktHi:x[9],p4h:x[7],score:x[5],failedChecks:x[6]||[]});return{a:c.a,ts:c.t,recs}});
const five={};for(const f of fs.readdirSync(D+"/archive").filter(f=>f.startsWith("five-hc-")).sort())Object.assign(five,JSON.parse(zlib.gunzipSync(fs.readFileSync(D+"/archive/"+f))));
const bl=Object.keys(five).map(Number).sort((a,b)=>a-b).map(t=>({t,d:five[t]}));
const bud=a=>t=>su.bud[a][Math.max(0,Math.min(su.bud[a].length-1,Math.floor((t-su.D0)/86400)))]*1e6;
const res=S.simulateAccounts(runs,bl,A.map(a=>({cash:0,share:1,raiseRule:T.ruleFor("hc"),fillLog:[],budAt:bud(a),mine:r=>r.a===a})));
const by={};let tot=0;res.forEach((r,i)=>{const p=r.flipList.reduce((s,f)=>s+f.profit,0);tot+=p;console.log(A[i],"profit",(p/1e6).toFixed(2),"flips",r.flipList.length,JSON.stringify(r.counts));for(const f of r.flipList){const d=new Date(f.at*1000).toISOString().slice(0,10);by[d]=(by[d]||0)+f.profit}});
console.log("TOTAL",(tot/1e6).toFixed(2),JSON.stringify(Object.fromEntries(Object.entries(by).sort().map(([d,v])=>[d.slice(8),+(v/1e6).toFixed(2)]))));fs.writeFileSync(W+"/follow.json",JSON.stringify({by,tot,flips:res.flatMap((r,i)=>r.flipList.map(f=>({acct:A[i],...f})))}));

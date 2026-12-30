// Perfect play, step 1: the trade log put together as the page does it, and the times of the GE screenshots.
// Usage: node build.js <data dir> <work dir>   (see README.md; the work dir holds private data and stays out of the repo)
const fs=require("fs"),path=require("path"),zlib=require("zlib");const T=require("../../trades.js");
const D=process.argv[2],W=process.argv[3],raw=path.join(W,"raw");const L=f=>fs.readFileSync(f,"utf8").split("\n").filter(x=>x.trim()).map(x=>{try{return JSON.parse(x)}catch(e){return null}}).filter(Boolean);
const snaps=[];for(const f of fs.readdirSync(raw).filter(f=>f.startsWith("slots-")).sort())snaps.push(...L(path.join(raw,f)));
const edits=L(path.join(raw,"edits.jsonl"));
const five={};for(const f of fs.readdirSync(D+"/archive").filter(f=>f.startsWith("five-hc-")).sort())Object.assign(five,JSON.parse(zlib.gunzipSync(fs.readFileSync(D+"/archive/"+f))));
const blocks=Object.keys(five).map(Number).sort((a,b)=>a-b).map(t=>({t,d:five[t]}));
let offers=[],van=[];const accts=["Hal Raiser","Flipping Hal","Hals Angel"];
for(const a of accts){const body=JSON.parse(fs.readFileSync(path.join(raw,a+".json")));const gs=x=>T.geSlotsOf(x,[a],a===accts[0]);
 let ao=T.offersOf(body);ao=T.mergeSlotTrades(ao,T.tradesFromSlots(snaps,gs)).offers;van=van.concat(T.vanishedListings(snaps,gs,ao).map(v=>Object.assign(v,{acct:a})));for(const o of ao)o.acct=a;offers=offers.concat(T.mergeRepeats(ao));}
const a=T.allTrades(offers,van,T.buyersFromFive(blocks),edits),ed=T.applyEdits(edits);
const plain=T.dropUnseen(T.dropShotDupes(a.offers,ed.ended),ed.histories);
const fl=T.flipsOf(plain,p=>p);
const by={};for(const f of fl){const d=new Date(f.sold*1000).toISOString().slice(0,10);by[d]=(by[d]||0)+f.profit}
console.log("offers",plain.length,"flips",fl.length,"profit",Math.round(fl.reduce((s,f)=>s+f.profit,0)));
for(const d of Object.keys(by).sort())console.log(d,Math.round(by[d]));
const screens=Object.fromEntries(accts.map(a=>[a,new Set()]));
for(const e of edits)if(e.op==="state"&&e.store==="mobileSlots")for(const a of accts)if(e.value[a])screens[a].add(Math.round(e.value[a].at));
fs.writeFileSync(path.join(W,"offers.json"),JSON.stringify(plain));fs.writeFileSync(path.join(W,"screens.json"),JSON.stringify(Object.fromEntries(accts.map(a=>[a,[...screens[a]].sort((x,y)=>x-y)]))));

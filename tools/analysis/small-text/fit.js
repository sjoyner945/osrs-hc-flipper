const G=require('/home/claude/osrs-hc-flipper/ge-shot.js'),fs=require('fs');const D=JSON.parse(fs.readFileSync('/tmp/tr.json'));
const S={price:[],stack:[]},V={price:[],stack:[]};
for(const o of D)for(const [set,t,w] of o.w||[]){if(!t||!w||w.length!==t.length)continue;const tgt=(process.argv[2]!=='all'&&o.n%2?V:S)[set];
 [...t].forEach((c,i)=>{const f=w[i],hr=f[f.length-2]/2;if(hr<.5||!/[\dKM]/.test(c))return;tgt.push([c,f])})}
if(process.argv[2]==='all'){V.price=S.price;V.stack=S.stack}
const d=(a,b)=>{let s=0;for(let i=0;i<a.length;i++){const e=a[i]-b[i];s+=e*e}return s};
const near=(f,T)=>{let b=null;for(const [c,g] of T){const x=d(f,g);if(!b||x<b[1])b=[c,x]}return b};
const out={};
for(const set of ['price','stack']){const by={};for(const [c,f] of S[set])(by[c]=by[c]||[]).push(f);
 // k-means per char
 const T=[];for(const c in by){const l=by[c],K=Math.min(set==='price'?7:16,Math.max(1,Math.ceil(l.length/5)));let m=[l[0]];while(m.length<K){let bi=0,bd=-1;l.forEach((f,i)=>{const x=Math.min(...m.map(g=>d(f,g)));if(x>bd&&x<6){bd=x;bi=i}});m.push(l[bi])}
  for(let it=0;it<12;it++){const g=m.map(()=>[]);for(const f of l){let b=0,bd=1e9;m.forEach((q,i)=>{const x=d(f,q);if(x<bd){bd=x;b=i}});g[b].push(f)}m=m.map((q,i)=>g[i].length?q.map((_,j)=>g[i].reduce((a,f)=>a+f[j],0)/g[i].length):q);}
  for(const q of m)T.push([c,q.map(x=>+x.toFixed(3))])}
 let ok=0;const cf={};for(const [c,f] of V[set]){const n=near(f,T);if(n[0]===c)ok++;else cf[c+n[0]]=(cf[c+n[0]]||0)+1}
 let ok0=0;for(const [c,f] of V[set])if(near(f,G.TEMPLATES[set])[0]===c)ok0++;
 console.log(set,'train',S[set].length,'test',V[set].length,'old',(ok0/V[set].length).toFixed(4),'new',(ok/V[set].length).toFixed(4),JSON.stringify(cf),T.length);out[set]=T}
fs.writeFileSync('/tmp/small.json',JSON.stringify(out));

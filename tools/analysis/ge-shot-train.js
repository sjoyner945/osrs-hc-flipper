// Builds ge-shot.js glyph shapes from GE screenshots whose prices, quantities and coins are known (Dec 17: Sam's two
// Flipping Hal screenshots, kept out of the repo). Needs jpeg-js; then tools/analysis/ge-shot-synth.js adds shapes no
// screenshot had (M). Usage: node tools/analysis/ge-shot-train.js (run where the screenshots are)
const jpeg=require("jpeg-js"),fs=require("fs"),G=require(require("path").resolve(__dirname, "../../ge-shot.js"));
const shots=[
 {f:"ge1.jpg",P:["464.3K","17,001","159","81","1,063","8,914","3,348","112.2K"],Q:["","4","2195","3021","230","8","97","2"],coins:["yellow","8919"]},
 {f:"ge2.jpg",P:["5,236","12","191","8","1,077","8,914","204","113.3K"],Q:["59","23979","2195","35509","230","8","1246","2"],coins:["white","290K"]}];
const T={price:[],stack:[]};const r3=a=>a.map(v=>+v.toFixed(3));
for(const s of shots){const {data:px,width:w,height:h}=jpeg.decode(fs.readFileSync(s.f),{useTArray:true});const bars=G.findBars(px,w,h);
 bars.forEach((b,i)=>{const L=b.L;
  const pg=G.glyphs(G.inkBox(px,w,h,[b.s,b.y2+0.05*L,b.e,b.y2+0.25*L],"orange"));
  const pw=pg.words.length>1?pg.words.slice(0,-1).flat():pg.words[0]||[];
  const qg=G.glyphs(G.inkBox(px,w,h,[b.s,b.y-0.43*L,b.s+0.38*L,b.y-0.28*L],"stack"));const qw=qg.words[0]||[];
  if(pw.length===s.P[i].length) pw.forEach((g,k)=>{if(!/[.,]/.test(s.P[i][k]))T.price.push([s.P[i][k],r3(g.f)])}); else console.log(s.f,i,"price glyphs",pw.length,"vs",s.P[i]);
  if(qw.length===s.Q[i].length) qw.forEach((g,k)=>T.stack.push([s.Q[i][k],r3(g.f)])); else console.log(s.f,i,"qty glyphs",qw.length,"vs",s.Q[i]);});
 const L=bars[0].L,geRight=Math.max(...bars.map(b=>b.e)),geTop=Math.min(...bars.map(b=>b.y))-1.3*L;
 const box=G.inkBox(px,w,h,[geRight+0.2*L,geTop+0.5*L,Math.min(w-1,geRight+3*L),geTop+1.2*L],s.coins[0]);
 let done=false;for(let k=0;k<4&&!done;k++){const g=G.glyphs(box,0.11*L,k);if(!g.band)break;if(g.words[0]&&g.words[0].length===s.coins[1].length){g.words[0].forEach((x,j)=>T.stack.push([s.coins[1][j],r3(x.f)]));done=true}}
 if(!done)console.log(s.f,"coins not found");}
fs.writeFileSync("templates.json",JSON.stringify(T));
console.log("price",T.price.length,[...new Set(T.price.map(x=>x[0]))].sort().join(""),"stack",T.stack.length,[...new Set(T.stack.map(x=>x[0]))].sort().join(""));

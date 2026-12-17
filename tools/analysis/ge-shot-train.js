// Builds ge-shot.js glyph shapes from a GE screenshot whose prices and quantities are known (Dec 17: Sam's Flipping Hal
// screenshot, kept out of the repo). Needs jpeg-js. Usage: node tools/analysis/ge-shot-train.js <screenshot.jpg>
const jpeg=require("jpeg-js"),fs=require("fs"),G=require("../../ge-shot.js");
const img=jpeg.decode(fs.readFileSync(process.argv[2]||"ge1.jpg"),{useTArray:true});
const {data:px,width:w,height:h}=img;
const bars=G.findBars(px,w,h); console.log("bars",bars.length,bars.map(b=>[b.y,b.s,b.L]).join(" "));
const truthP=["464.3K","17,001","159","81","1,063","8,914","3,348","112.2K"], truthQ=["","4","2195","3021","230","8","97","2"];
const T={price:[],stack:[]};
bars.forEach((b,i)=>{const L=b.L;
  const pg=G.glyphs(G.inkBox(px,w,h,[b.s,b.y2+0.05*L,b.e,b.y2+0.25*L],"orange"));
  const qg=G.glyphs(G.inkBox(px,w,h,[b.s,b.y-0.43*L,b.s+0.38*L,b.y-0.28*L],"stack"));
  const pw=pg.words[0]||[], qw=qg.words[0]||[];
  console.log(i,"price glyphs",pw.length,"truth",truthP[i].length,"| qty glyphs",qw.length,"truth",truthQ[i].length, "| words",pg.words.map(x=>x.length).join(","));
  if(pw.length===truthP[i].length) pw.forEach((g,k)=>T.price.push([truthP[i][k],g.f.map(v=>+v.toFixed(3))]));
  if(qw.length===truthQ[i].length) qw.forEach((g,k)=>T.stack.push([truthQ[i][k],g.f.map(v=>+v.toFixed(3))]));
});
// coins
const geRight=Math.max(...bars.map(b=>b.e)),L=bars[0].L,geTop=Math.min(...bars.map(b=>b.y))-1.3*L;
const inv=G.glyphs(G.inkBox(px,w,h,[geRight+0.2*L,geTop+0.5*L,Math.min(w-1,geRight+3*L),geTop+1.2*L],"stack"),0.11*L);
console.log("inv words",inv.words.map(x=>x.length), inv.band);
if(inv.words[0]&&inv.words[0].length===4) inv.words[0].forEach((g,k)=>T.stack.push(["8919"[k],g.f.map(v=>+v.toFixed(3))]));
fs.writeFileSync("templates.json",JSON.stringify(T));
console.log("price chars",[...new Set(T.price.map(x=>x[0]))].sort().join(""),"stack chars",[...new Set(T.stack.map(x=>x[0]))].sort().join(""));

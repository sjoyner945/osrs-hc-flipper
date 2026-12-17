// add templates for glyphs missing from the screenshot, drawn from game-font bitmaps
const fs=require("fs"),T=JSON.parse(fs.readFileSync("templates.json","utf8"));
const GW=6,GH=9;
function featOf(rows,size){const h=rows.length,w=rows[0].length,out=[];
 for(let gy=0;gy<GH;gy++)for(let gx=0;gx<GW;gx++){let s=0,n=0;const xa=gx*w/GW,xb=(gx+1)*w/GW,ya=gy*h/GH,yb=(gy+1)*h/GH;
  for(let y=ya;y<yb;y+=0.25)for(let x=xa;x<xb;x+=0.25){s+=rows[Math.floor(y)][Math.floor(x)]==="#"?1:0;n++}out.push(+(s/n*0.85).toFixed(3))}
 return out.concat(size)};
const avgSize=(set,chs)=>{const xs=set.filter(t=>chs.includes(t[0])).map(t=>t[1].slice(-3));return [0,1,2].map(i=>+(xs.reduce((s,x)=>s+x[i],0)/xs.length).toFixed(3))};
const six=".##./#.../#.../###./#..#/#..#/#..#/.##.".split("/");
const K="#..#/#..#/#.#./##../#.#./#..#/#..#/#..#".split("/");
const M="#...#/##.##/#.#.#/#...#/#...#/#...#/#...#/#...#".split("/");
const sz=avgSize(T.stack,"0235789"), szW=[sz[0]*1.15,sz[1],sz[2]];
if(!T.stack.some(t=>t[0]==="6")) T.stack.push(["6",featOf(six,sz)]);
T.stack.push(["K",featOf(K,sz)]); T.stack.push(["M",featOf(M,szW)]);
const pz=avgSize(T.price,"0123456789"); T.price.push(["M",featOf(M,[pz[0]*1.15,pz[1],pz[2]])]);
fs.writeFileSync("templates.json",JSON.stringify(T));
console.log(T.price.length,T.stack.length);

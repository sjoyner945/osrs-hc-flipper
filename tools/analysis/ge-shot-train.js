// Dec 18: trains ge-shot.js glyph shapes on Sam's screenshots (kept out of the repo) through the reader itself; needs
// jpeg-js; run in the screenshots' folder, then ge-shot-synth.js; Chrome's price shapes were added by hand (see SPEC).
// glyph shapes taken through the reader itself (G.read raw glyphs), so training and reading see the same ink
const jpeg=require("jpeg-js"),fs=require("fs"),G=require(require("path").resolve(process.argv[2]||"/home/claude/repo/ge-shot.js"));
const shots=[
 {f:"ge1.jpg",P:["464.3K","17,001","159","81","1,063","8,914","3,348","112.2K"],Q:["","4","2195","3021","230","8","97","2"],C:"8919"},
 {f:"ge2.jpg",P:["5,236","12","191","8","1,077","8,914","204","113.3K"],Q:["59","23979","2195","35509","230","8","1246","2"],C:"290K"},
 {f:"ge3.jpg",P:["461","299","23","150.7K","33,002","6,002","572","118.7K"],Q:["835","869","20441","2","15","45","480","3"],C:"11861"}];
const T={price:[],stack:[]},r3=a=>a.map(v=>+v.toFixed(3)),miss=[];
const add=(set,word,str,tag)=>{if(!word||word.length!==str.length){miss.push(tag+" "+(word?word.length:0)+"/"+str);return}word.forEach((g,k)=>{if(!/[.,]/.test(str[k]))T[set].push([str[k],r3(g.f)])})};
for(const s of shots){const {data:px,width:w,height:h}=jpeg.decode(fs.readFileSync(s.f),{useTArray:true});const r=G.read(px,w,h);
 r.slots.forEach((x,i)=>{add("price",x.raw.price,s.P[i],s.f+" p"+i);if(s.Q[i])add("stack",x.raw.qty,s.Q[i],s.f+" q"+i)});
 if(r.coins&&r.coins.raw)add("stack",r.coins.raw,s.C,s.f+" coins");else miss.push(s.f+" coins none");}
for(const f of ["hist1.jpg","hist2.jpg","hist3.jpg","hist4.jpg"]){/* history numbers: price set */
 const H={"hist1.jpg":[["48","6","8"],["88","11","8"],["349,005","159","2,195"],["828,000","207","4,000"]],"hist2.jpg":[["247,710","1,077","230"],["419,245","191","2,195"],["48","6","8"],["88","11","8"],["349,005","159","2,195"]],
  "hist3.jpg":[["461,617","13","35,509"],["177,276","204","869"],["245,292","12","20,441"],["226,756","113,378","2"],["284,072","8","35,509"]],"hist4.jpg":[["286,120","1,244","230"],["247,710","1,077","230"],["419,245","191","2,195"],["48","6","8"],["88","11","8"]]}[f];
 const {data:px,width:w,height:h}=jpeg.decode(fs.readFileSync(f),{useTArray:true});const r=G.readHistory(px,w,h);
 r.rows.forEach((x,i)=>{const t=H[i];if(!t)return;add("price",x.raw.total[0],t[0],f+" tot"+i);const ew=x.raw.each.find(wd=>wd.length===t[1].length&&wd!==x.raw.each[0])||x.raw.each[1];add("price",ew,t[1],f+" each"+i);if(x.raw.qty.length)add("price",x.raw.qty[x.raw.qty.length-1],t[2],f+" qty"+i)});}
fs.writeFileSync("templates.json",JSON.stringify(T));
console.log("price",T.price.length,"stack",T.stack.length,[...new Set(T.stack.map(x=>x[0]))].sort().join(""),"miss",miss.join("; "));

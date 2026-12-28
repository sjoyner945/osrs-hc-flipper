import glob,os,io,random,zlib
from PIL import Image,ImageOps
random.seed(4); seen=set(); n=0
for f in sorted(glob.glob('/mnt/user-data/uploads/*')):
    im=ImageOps.exif_transpose(Image.open(f)).convert('RGB')
    if im.size!=(2340,1080): continue
    c=im.crop((440,330,2140,1080)); k=zlib.crc32(c.tobytes())
    if k in seen: continue
    seen.add(k); open(f'/tmp/tr/{n:03d}F_{c.width}x{c.height}','wb').write(c.convert('RGBA').tobytes())
    for v in range(2):
        fa=.5716*random.uniform(.985,1.015); dx,dy=random.random()*2,random.random()*2
        W,H=int(1690*fa),int(740*fa); s=c.transform((W,H),Image.AFFINE,(1/fa,0,dx,0,1/fa,dy),Image.BICUBIC) if v==0 else c.crop((1,1,1691,741)).resize((W,H),Image.BOX if random.random()<.4 else Image.BILINEAR)
        b=io.BytesIO(); s.save(b,'JPEG',quality=93); s=Image.open(b).convert('RGBA'); open(f'/tmp/tr/{n:03d}s{v}_{W}x{H}','wb').write(s.tobytes())
    n+=1
print(n)

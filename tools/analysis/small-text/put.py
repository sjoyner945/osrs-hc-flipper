import json,sys,re
T=json.load(open(sys.argv[1])); r=lambda x:round(x,2)
o={k:[[c,[r(v) for v in f]] for c,f in T[k]] for k in T}
s=open('/home/claude/osrs-hc-flipper/ge-shot.js').read()
i=s.index('/*SMALL*/')+9; j=s.index('/*END*/',i); s=s[:i]+json.dumps(o,separators=(',',':'))+s[j:]
open('/home/claude/osrs-hc-flipper/ge-shot.js','w').write(s)

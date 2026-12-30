# Perfect play, step 4: checks solve.py's flips against the rules (slots, money, 25%, limits, trading), written apart from the solver.
# Usage: verify.py <work dir> <tag> ...
import os,json,numpy as np,collections,sys,subprocess
os.chdir(sys.argv[1]);su=json.load(open('setup.json'));lim={int(l.split()[0]):int(l.split()[1]) for l in open('limits.txt')};D0=su['D0']
P=collections.defaultdict(list)
for l in open('prices.txt'):
    a=l.split();P[int(a[0])].append(tuple(map(float,a[1:])))
P={k:np.array(v) for k,v in P.items()};
day=lambda t:int((t-D0)//86400)
for tag in sys.argv[2:]:
    r=json.load(open(f'res_{tag}.json'));bad=collections.Counter()
    for a in su['chk']:
        R=[x for x in r if x['acct']==a]
        for t in su['chk'][a]:
            L=[x for x in R if x['t']<=t<x['tk']]
            if len(L)>8: bad['slots']+=1
            if sum(x['cash'] for x in L)>su['bud'][a][max(0,min(len(su['bud'][a])-1,day(t)))]*1e6*1.0001: bad['cash']+=1
            if len({x['id'] for x in L})<len(L): bad['item twice']+=1
    by=collections.defaultdict(list)
    for x in r: by[x['id']].append(x)
    for v in by.values():
        for i,x in enumerate(v):
            for z in v[i+1:]:
                if x['acct']!=z['acct'] and x['t']<z['tk'] and z['t']<x['tk']: bad['two accounts']+=1
    for x in r:
        p=P[x['id']];b=p[(p[:,0]>=x['t'])&(p[:,0]<x['tj'])];s=p[(p[:,0]>=x['tj'])&(p[:,0]<x['tk'])]
        if tag[0]=='D':
            if b[(b[:,2]>0)&(b[:,1]<=x['bp']+.01),2].sum()<x['q']-1 or s[(s[:,4]>0)&(s[:,3]>=x['sp']-.01),4].sum()<x['q']-1: bad['volume']+=1
        elif b[:,2].sum()<x['q']-1 or s[:,4].sum()<x['q']-1: bad['volume']+=1
        if x['cash']>.2501*su['bud'][x['acct']][max(0,min(len(su['bud'][x['acct']])-1,day(x['t'])))]*1e6: bad['25%']+=1
        w=1+(x['tj']-x['t'])//14400
        if lim.get(x['id']) and x['q']>lim[x['id']]*w: bad['limit']+=1
    d=collections.Counter()
    for x in r:d[day(x['tk'])]+=x['profit']/1e6
    ac=collections.Counter();
    for x in r:ac[x['acct']]+=x['profit']/1e6
    night=lambda t,n:(t%86400>=20*3600 or t%86400<4*3600) and n-t>=5*3600
    ov=sum(x['profit'] for x in r if x['tj']-x['t']>=5*3600)/sum(x['profit'] for x in r)
    print(tag,len(r),round(sum(d.values()),1),'broken rules',dict(bad),{k:round(v,1) for k,v in ac.items()},'from bids left 5h+ :',round(ov,2),{k:round(d[k],1) for k in sorted(d)})

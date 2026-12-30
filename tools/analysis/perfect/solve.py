# Perfect play, step 3: the best set of flips for each account, knowing the future (LP by column generation, then whole flips).
# Usage: solve.py <work dir> <C|D> <tag> [ok=1] [band=0.2] [share=0.5] [bm=1] [slots=8]   C: the screener's prices, D: the best prices; see README.md
import os,sys,json,subprocess,numpy as np,time
from scipy.sparse import csr_matrix,coo_matrix
from scipy.optimize import linprog,milp,LinearConstraint,Bounds
HERE=os.path.dirname(os.path.abspath(__file__));os.chdir(sys.argv[1]);CAND=os.path.abspath('cand');subprocess.run(['g++','-O3','-march=native','-o',CAND,os.path.join(HERE,'cand.cpp')],check=True)
mode,tag=sys.argv[2],sys.argv[3];opt=dict(x.split('=') for x in sys.argv[4:]);okonly=opt.get('ok')=='1';band=opt.get('band','0');share=opt.get('share','1');bm=float(opt.get('bm','1'));SL=int(opt.get('slots','8'))
setup=json.load(open('setup.json'));chk=setup['chk'];bud=setup['bud'];last=setup['last'];D0=setup['D0']
lims=dict(map(int,l.split()) for l in open('limits.txt'));lims={a:(b or 10**9) for a,b in lims.items()}
dt=np.dtype([('id','i4'),('i','i4'),('j','i4'),('k','i4'),('q','f4'),('bp','f4'),('sp','f4'),('profit','f4'),('cash','f4'),('ok','i4')])
Q=[json.loads(l) for l in open('quotes.jsonl')]
held=[];res=[]
for a in ["Flipping Hal","Hals Angel","Hal Raiser"]:
    T=np.array(chk[a]+[last-1]);n=len(T);B=np.array([bud[a][max(0,min(len(bud[a])-1,int((t-D0)//86400)))]*1e6*bm for t in T])
    with open(f'acct_{tag}.txt','w') as f:
        f.write(f"{n}\n"+"\n".join(f"{t} {b}" for t,b in zip(T,B))+"\n")
        for c in Q:
            if c['a']==a:
                for x in c['items']:
                    if x[2] and x[3]: f.write(f"{c['i']} {x[0]} {x[1]} {x[2]} {x[3]}\n")
    subprocess.run([CAND,mode,f'acct_{tag}.txt',f'cand_{tag}.bin',band,share],check=True)
    C=np.fromfile(f'cand_{tag}.bin',dtype=dt)
    if okonly: C=C[C['ok']==1]
    if held:   # never an item another account has at the time
        keep=np.ones(len(C),bool);by={}
        for (d,s,e) in held: by.setdefault(d,[]).append((s,e))
        order=np.argsort(C['id'],kind='stable');ids=C['id'][order];u,st=np.unique(ids,return_index=True);st=list(st)+[len(ids)]
        for x,(p,q) in zip(u,zip(st,st[1:])):
            for (s,e) in by.get(int(x),[]):
                ix=order[p:q];keep[ix[(T[C['i'][ix]]<e)&(T[C['k'][ix]]>s)]]=False
        C=C[keep]
    N=len(C);m=n-1;t0=time.time()
    uid,iid=np.unique(C['id'],return_inverse=True);U=len(uid);lim=np.array([lims.get(int(x),10**9) for x in uid],float)
    wnd=1+np.floor((T[C['j']]-T[C['i']])/14400.);lq=C['q']/wnd/lim[iid]
    # first check whose 4h window no longer holds check i
    wend=np.searchsorted(T,T+14400,side='left');wend=np.minimum(wend,m)
    I,J,K=C['i'],C['j'],C['k'];P=C['profit'].astype(float);cash=C['cash'].astype(float)
    # start: the best few flips per check
    act=np.zeros(N,bool)
    o=np.argsort(-P/(1+(K-I)));seen={}
    for x in o[:400000]:
        c=seen.get(int(I[x]),0)
        if c<60: act[x]=True;seen[int(I[x])]=c+1
    for it in range(60):
        ix=np.flatnonzero(act);nc=len(ix)
        ln=K[ix]-I[ix];col=np.repeat(np.arange(nc),ln);row=np.concatenate([np.arange(I[x],K[x]) for x in ix])
        ii=iid[ix];iu,il=np.unique(ii,return_inverse=True);nI=len(iu)
        wl=wend[I[ix]]-I[ix];wl=np.maximum(wl,1);wc=np.repeat(np.arange(nc),wl);wr=np.concatenate([np.arange(I[x],I[x]+w) for x,w in zip(ix,wl)])
        rows=np.concatenate([row,m+row,2*m+il[col]*m+row,(2+nI)*m+il[wc]*m+wr]);cols=np.concatenate([col,col,col,wc])
        vals=np.concatenate([np.ones(len(col)),cash[ix][col]/1e6,np.ones(len(col)),lq[ix][wc]])
        A=csr_matrix((vals,(rows,cols)),shape=((2+2*nI)*m,nc));b=np.concatenate([np.full(m,float(SL)),B[:m]/1e6,np.ones(2*nI*m)])
        nz=np.flatnonzero(np.diff(A.indptr)>0);A2=A[nz];b2=b[nz]
        r=linprog(-P[ix]/1e3,A_ub=A2,b_ub=b2,bounds=(0,1),method='highs')
        y=np.zeros((2+2*nI)*m);y[nz]=-r.ineqlin.marginals
        cs=np.concatenate([[0],np.cumsum(y[:m])]);cc=np.concatenate([[0],np.cumsum(y[m:2*m])])
        YI=np.zeros((U,m+1));YL=np.zeros((U,m+1));YI[iu,1:]=np.cumsum(y[2*m:(2+nI)*m].reshape(nI,m),1);YL[iu,1:]=np.cumsum(y[(2+nI)*m:].reshape(nI,m),1)
        we=np.maximum(wend[I],I+1)
        rc=P/1e3-(cs[K]-cs[I])-cash/1e6*(cc[K]-cc[I])-(YI[iid,K]-YI[iid,I])-lq*(YL[iid,we]-YL[iid,I])
        cand=np.flatnonzero((rc>0.5)&~act)
        if len(cand)==0: break
        cand=cand[np.argsort(-rc[cand])][:15000];act[cand]=True
        drop=act&(rc<-400)&(it<25);act[drop]=False
    lp=-r.fun*1e3
    near=np.flatnonzero(act&(rc>-60));
    pos=np.searchsorted(ix,near);near=near[(pos<len(ix))&(ix[np.minimum(pos,len(ix)-1)]==near)];pos=np.searchsorted(ix,near)
    A3=A2[:,pos];nz3=np.flatnonzero(np.diff(A3.indptr)>0)
    s=milp(-P[near]/1e3,constraints=LinearConstraint(A3[nz3],-np.inf,b2[nz3]),integrality=np.ones(len(near)),bounds=Bounds(0,1),options=dict(time_limit=150,mip_rel_gap=0.005))
    pick=near[s.x>0.5] if s.x is not None else []
    print(f"{tag} {a}: flips possible {N}, rounds {it+1}, LP ceiling {lp/1e6:.2f}m, whole flips {P[pick].sum()/1e6:.2f}m from {len(pick)}, {time.time()-t0:.0f}s",flush=True)
    for x in pick:
        held.append((int(C['id'][x]),int(T[I[x]]),int(T[K[x]])));res.append(dict(acct=a,id=int(C['id'][x]),ci=int(I[x]),t=int(T[I[x]]),tj=int(T[J[x]]),tk=int(T[K[x]]),q=float(C['q'][x]),bp=float(C['bp'][x]),sp=float(C['sp'][x]),profit=float(P[x]),cash=float(cash[x]),ok=int(C['ok'][x])))
print(tag,"TOTAL",round(sum(x['profit'] for x in res)/1e6,2));json.dump(res,open(f'res_{tag}.json','w'))

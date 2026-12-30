// every possible flip for one account: item, bid at check i, collected and listed at check j, gone by check k
// usage: cand <mode C|D> <acct file> <out.bin>   reads prices.txt limits.txt; acct file: n, then per check: t budget; then quotes: check id ok buy list
#include <bits/stdc++.h>
using namespace std;
struct R{int t;float lo,lv,hi,hv;};
struct Out{int id,i,j,k;float q,bp,sp,profit,cash;int ok;};
int main(int c,char**v){char mode=v[1][0];double band=c>4?atof(v[4]):0;double share=c>5?atof(v[5]):1;
 unordered_map<int,vector<R>> P;unordered_map<int,int> L;{ifstream f("limits.txt");int a,b;while(f>>a>>b)L[a]=b;}
 {FILE*f=fopen("prices.txt","r");int id,t;float a,b,d,e;while(fscanf(f,"%d %d %f %f %f %f",&id,&t,&a,&b,&d,&e)==6)P[id].push_back({t,a,b*(float)share,d,e*(float)share});}
 ifstream f(v[2]);int n;f>>n;vector<int>T(n);vector<double>B(n);for(int i=0;i<n;i++)f>>T[i]>>B[i];
 struct Q{int ok;double b,l;};unordered_map<int,vector<Q>> q;int ci,id,ok;double b,l;while(f>>ci>>id>>ok>>b>>l){auto&x=q[id];if(x.empty())x.assign(n,{-1,0,0});x[ci]={ok,b,l};}
 FILE*o=fopen(v[3],"wb");long cnt=0;const double CAP[3]={.25,.10,.04};
 for(auto&pr:P){int id=pr.first;auto&r=pr.second;int lim=L[id]>0?L[id]:1000000000;auto qi=q.find(id);if(mode=='C'&&qi==q.end())continue;
  vector<int> at(n);for(int i=0;i<n;i++)at[i]=lower_bound(r.begin(),r.end(),T[i],[](const R&a,int t){return a.t<t;})-r.begin();
  // usual price: median of all prints in the 24h before each check (for the sanity band)
  vector<double> med(n,0);if(band>0)for(int i=0;i<n;i++){vector<float>x;for(int z=at[i]-1;z>=0&&r[z].t>=T[i]-86400;z--){if(r[z].lv>0)x.push_back(r[z].lo);if(r[z].hv>0)x.push_back(r[z].hi);}if(x.size()>=6){nth_element(x.begin(),x.begin()+x.size()/2,x.end());med[i]=x[x.size()/2];}}
  for(int i=0;i<n-2;i++){ if(band>0&&med[i]<=0)continue;
   if(mode=='C'&&(*qi).second[i].ok<0)continue; int okv=qi!=q.end()?qi->second[i].ok:-1;
   int w0=at[i];map<int,array<Out,3>> best;
   for(int j=i+1;j<n-1&&(j==i+1||T[j]-T[i]<=12*3600);j++){
    // buys: list of (unit price, qty) in the order taken
    vector<pair<double,double>> bl;double maxb=0;
    if(mode=='D'){double lo=band>0?med[i]*(1-band):0;for(int z=at[i];z<at[j];z++)if(r[z].lv>0)bl.push_back({max((double)ceil(r[z].lo),ceil(lo)),r[z].lv});sort(bl.begin(),bl.end());}
    else{auto&Z=qi->second;double cur=Z[i].b;bool live=true;for(int m=i;m<j&&live;m++){if(Z[m].ok>=0)cur=Z[m].b; for(int z=at[m];z<at[m+1];z++)if(r[z].lv>0&&r[z].lo<=cur)bl.push_back({cur,r[z].lv});}}
    if(bl.empty())continue;
    double limq=(double)lim*(1+floor((T[j]-T[i])/14400.0));
    for(int k=j+1;k<n&&(k==j+1||T[k]-T[j]<=24*3600);k++){
     vector<pair<double,double>> sl;
     if(mode=='D'){double hi=band>0?med[i]*(1+band):1e18;for(int z=at[j];z<at[k];z++)if(r[z].hv>0)sl.push_back({min((double)floor(r[z].hi),floor(hi)),r[z].hv});sort(sl.begin(),sl.end(),greater<pair<double,double>>());}
     else{auto&Z=qi->second;double cur=0;for(int m=j;m<k;m++){if(Z[m].ok>=0)cur=Z[m].l; if(cur>0)for(int z=at[m];z<at[m+1];z++)if(r[z].hv>0&&r[z].hi>=cur)sl.push_back({cur,r[z].hv});}}
     if(sl.empty())continue;
     auto it=best.find(k);if(it==best.end()){array<Out,3>a;for(auto&x:a)x.profit=0;it=best.emplace(k,a).first;}
     for(int s=0;s<3;s++){double cashcap=CAP[s]*B[i];size_t x=0,y=0;double bu=0,su=0,qn=0,cost=0,rev=0;Out bo;bo.profit=0;double bx=0;
      double bq=bl[0].second,sq=sl[0].second;
      while(x<bl.size()&&y<sl.size()){double p=bl[x].first,sp=sl[y].first;double room=limq-qn;if(mode=='D')room=min(room,floor(cashcap/p)-qn);else room=min(room,floor((cashcap-cost)/p));
       if(mode=='D'&&sp<=p)break; double m=min(min(bq,sq),room);if(m<1&&room<1)break; if(m>0){qn+=m;cost+=m*p;rev+=m*sp;bq-=m;sq-=m;}
       double q2=floor(qn+1e-6);double pf,cs;if(mode=='D'){pf=q2*(sp-p);cs=q2*p;}else{pf=qn>=1?rev-cost:0;cs=cost;}
       if(q2>=1&&pf>bo.profit){bo={id,i,j,k,(float)q2,(float)(cs/q2),(float)(mode=='D'?sp:rev/qn),(float)pf,(float)cs,okv};}
       if(bq<1e-6){x++;if(x<bl.size())bq=bl[x].second;}if(sq<1e-6){y++;if(y<sl.size())sq=sl[y].second;}
       if(room-m<1)break;}
      if(bo.profit>it->second[s].profit)it->second[s]=bo;}
    }}
   for(auto&b:best){float pc=-1;for(int s=0;s<3;s++){auto&x=b.second[s];if(x.profit>2000&&x.cash!=pc){fwrite(&x,sizeof(Out),1,o);cnt++;pc=x.cash;}}}
  }}
 fclose(o);fprintf(stderr,"%c %ld\n",mode,cnt);}

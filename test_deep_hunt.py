"""Try to fool the year-long finder, and see which hidden planets it misses.

    .venv\\Scripts\\python test_deep_hunt.py . deep_trial.json     (about 10 minutes, carries on if stopped)
"""
import sys,time,json,os; root=sys.argv[1]; sys.path.insert(0,root)
for v in("OMP_NUM_THREADS","OPENBLAS_NUM_THREADS","MKL_NUM_THREADS"): os.environ[v]="1"
import numpy as np, deep_hunt as d
from concurrent.futures import ProcessPoolExecutor, as_completed
def run(job):
    kind,i,k=job; s=d.deep_stars()[i]; r=np.random.default_rng(1000*k+i+(500 if kind=="hide" else 0)); a=time.time(); true={}
    if kind=="flip": t,f=d.join(s,lambda t,l:2*np.median(l)-l)
    elif kind=="roll":   # slide each half-sector by a random amount: keeps the star's quirks, breaks any regular dips
        t,f=d.join(s); cut=np.flatnonzero(np.diff(t)>.5)+1
        f=np.concatenate([np.roll(x,r.integers(len(x))) for x in np.split(f,cut)])
    elif kind=="hide":
        P=float(np.exp(r.uniform(np.log(1),np.log(40)))); m=1325+r.uniform(0,P); h=d.crossing_hours(s,P)*r.uniform(.6,1); R=[1,1.5,2][k]
        dep=(R/(s["radius"]*d.EARTHS_PER_SUN))**2; true=dict(P=P,R=R,h=h)
        t,f=d.join(s,lambda t,l:l*(1-dep*(abs(d.hours_from_dip(t,P,m))<h/2)))
    else: t,f=d.join(s)
    x=d.search(s,t,f); o={q:float(x[q]) for q in("orbit","hours","middle","strength","depth","real","earths")}
    out=dict(kind=kind,tic=s["tic"],k=k,found=x["found"],why=x["why"],dips=len(x["dips"]),sec=time.time()-a,**o,**{"true_"+q:v for q,v in true.items()})
    if true: 
        q=x["orbit"]/true["P"]; out["right"]=bool(x["found"] and min(abs(q-z)/z for z in(1,2,.5))<.002)
    return out
if __name__=="__main__":
    need=[d.file_for(s,n) for s in d.deep_stars() for n in s["recordings"]]; T=time.time()
    while (miss:=[p.name for p in need if not p.exists()]) and time.time()-T<1500: time.sleep(5)
    if miss: sys.exit(f"missing {miss}")
    time.sleep(3)
    jobs=[("real",i,0) for i in range(8)]+[("flip",i,0) for i in range(8)]+[("hide",i,k) for k in(2,1,0) for i in range(8)]+[("roll",i,k) for k in range(2) for i in range(8)]
    out=json.load(open(sys.argv[2])) if os.path.exists(sys.argv[2]) else []   # carry on where we stopped
    done={(x['kind'],x['tic'],x['k']) for x in out}; stars=d.deep_stars()
    jobs=[j for j in jobs if (j[0],stars[j[1]]['tic'],j[2]) not in done]; print(len(done),'already done,',len(jobs),'to go',flush=True)
    with ProcessPoolExecutor(8) as p:
        for q in as_completed([p.submit(run,j) for j in jobs]):
            x=q.result(); out.append(x); json.dump(out,open(sys.argv[2],"w"),indent=1)
            print(x["kind"],x["tic"],"FOUND" if x["found"] else "-",x["why"],"P %.4f depth %.4f%% h %.1f dips %d E %.1f"%(x["orbit"],x["depth"]*100,x["hours"],x["dips"],x["earths"]),("true P %.4f R %.1f %s"%(x["true_P"],x["true_R"],"RIGHT" if x["right"] else "missed")) if "true_P" in x else "","%.0fs"%x["sec"],flush=True)
    print("ALL DONE %.0fs"%(time.time()-T))

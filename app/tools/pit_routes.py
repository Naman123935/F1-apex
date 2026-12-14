"""Fit historical OpenF1 pit runs to APEX's normalized track outlines."""
import csv, json, time, urllib.request
from pathlib import Path
from datetime import datetime, timedelta
import numpy as np

root = Path(__file__).resolve().parents[2]
out = root / 'app/src/drive/routes.json'
data = root / 'data'
maps = json.loads((data/'processed/circuit_layouts.json').read_text())
sessions = {}
for row in csv.DictReader((data/'processed/sector_profiles.csv').open()):
    if row['session_type']=='Race' and int(row['year'])<=2025:
        sessions.setdefault(row['circuit_short_name'],{})[row['session_key']]=int(row['year'])

def trace(key, layout):
    base = data / ('raw/openf1_cache/race_'+key)
    laps = list(csv.DictReader((base/'laps.csv').open()))
    candidates = [r for r in laps if r['is_pit_out_lap']=='True' and int(r['lap_number'])>5 and r['date_start']]
    lap = candidates[len(candidates)//3 if layout['circuitName'] in ('Montreal','Monte Carlo','Jeddah') else len(candidates)//2]
    car = lap['driver_number']
    before = next(r for r in laps if r['driver_number']==car and int(r['lap_number'])==int(lap['lap_number'])-2)
    start = datetime.fromisoformat(before['date_start'])
    stop = datetime.fromisoformat(lap['date_start'])
    iso = lambda d: d.strftime('%Y-%m-%dT%H:%M:%S')
    url = ('https://api.openf1.org/v1/location?session_key='+key+'&driver_number='+car+
           '&date%3E'+iso(start-timedelta(seconds=2))+'&date%3C'+iso(stop+timedelta(seconds=46)))
    with urllib.request.urlopen(url,timeout=18) as res:
        samples=json.load(res)
    z=np.array([complex(p['x'],-p['y']) for p in samples])
    t=np.array([(datetime.fromisoformat(p['date'])-start).total_seconds() for p in samples])
    valid=(abs(z)>0)
    t,z=t[valid],z[valid]
    ref=z[(t>=0)&(t<float(before['lap_duration']))]
    target=np.array([complex(*p) for p in layout['points']])
    # Match a flying lap by arc length, then refine with nearest road projections.
    dist=np.r_[0,np.cumsum(abs(np.diff(np.r_[ref,ref[0]])))]
    lapline=np.interp(np.arange(len(target))*dist[-1]/len(target),dist,np.r_[ref,ref[0]])
    def fit(a,b):
        A=a-a.mean()
        c=np.vdot(A,b-b.mean())/np.vdot(A,A)
        return c,b.mean()-c*a.mean()
    def error(k):
        a=np.roll(lapline,k)
        c,h=fit(a,target)
        return np.mean(abs(a*c+h-target))
    c,h=fit(np.roll(lapline,min(range(-10,11),key=error)),target)
    q=np.linspace(0,len(target),1440,endpoint=False)
    road=np.interp(q,np.arange(len(target)+1),np.r_[target,target[0]])
    for _ in range(12):
        nearest=np.argmin(abs((ref*c+h)[:,None]-road),axis=1)
        c,h=fit(ref,road[nearest])
    err=np.median(abs(ref*c+h-road[nearest]))/abs(c)/10
    if not err<7: raise ValueError('fit %.1fm'%err)
    rel=t-(stop-start).total_seconds()
    run=z[(rel>-45)&(rel<44)]*c+h
    roadidx=np.argmin(abs(run[:,None]-road),axis=1)
    gap=abs(run-road[roadidx])/abs(c)/10
    near=(roadidx+720)%1440-720
    away=(gap>(7 if layout["circuitName"] in ("Montreal","Monte Carlo","Jeddah") else 10))&(abs(near)<210)
    groups=np.split(np.where(away)[0],np.where(np.diff(np.where(away)[0])>12)[0]+1)
    group=max(groups,key=len)
    if len(group)<20: raise ValueError('short run')
    a,b=max(0,group[0]-3),min(len(run)-1,group[-1]+3)
    first,last=int(near[a]),int(near[b])
    if not -280<first<0<last<240: raise ValueError((first,last))
    if last-first<65: raise ValueError('short projection')
    raw=run[a:b+1]
    # Keep the lane shape, removing repeated stationary wheel-change samples.
    distance=np.r_[0,np.cumsum(abs(np.diff(raw)))]
    line=np.interp(np.linspace(0,distance[-1],80),distance,raw)
    if np.max(abs(np.diff(raw)))/abs(c)>490: raise ValueError('position gap')
    return dict(session=key,car=car,start=first,end=last,
                points=[[round(v.real,3),round(v.imag,3)] for v in line])

routes=json.loads(out.read_text()) if out.exists() else {}
for layout in sorted(maps.values(),key=lambda x:x['circuitName']!='Monza'):
    name=layout['circuitName']
    if name in routes and routes[name]["end"]-routes[name]["start"]>=65: continue
    for key in sorted(sessions.get(layout['circuitShortName'],{}),reverse=True):
        try:
            lane=trace(key,layout)
            routes[name]=lane
            print(name,key,lane['start'],lane['end'],flush=True)
            out.write_text(json.dumps(routes,indent=1))
            break
        except Exception as exc:
            print(name,key,str(exc)[:70],flush=True)
        finally:
            time.sleep(.65)

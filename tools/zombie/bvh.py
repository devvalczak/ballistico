import numpy as np
def load(p):
    names,par,off,ch=[],[],[],[];st=[];L=open(p).read().split('\n');i=0
    while True:
        t=L[i].split();i+=1
        if not t: continue
        if t[0] in('ROOT','JOINT'): names.append(t[1]);par.append(st[-1] if st else -1);st.append(len(names)-1)
        elif t[0]=='End': st.append(None);end=True
        elif t[0]=='OFFSET':
            if st[-1] is not None: off.append([float(x) for x in t[1:4]])
        elif t[0]=='CHANNELS': ch.append(t[2:])
        elif t[0]=='}': st.pop()
        elif t[0]=='MOTION': break
    n=int(L[i].split()[1]);dt=float(L[i+1].split()[-1])
    D=np.array([l.split() for l in L[i+2:i+2+n]],float)
    off=np.array(off);R=[];pos=None;c=0;T=np.zeros((n,len(names),3))
    G=np.zeros((n,len(names),3,3));P=np.zeros((n,len(names),3))
    for j,cs in enumerate(ch):
        l=np.tile(np.eye(3),(n,1,1));t=np.tile(off[j],(n,1))
        for k,q in enumerate(cs):
            x=D[:,c];c+=1
            if q.endswith('position'):
                t[:,'XYZ'.index(q[0])]=x
            else:
                a=np.radians(x);C,S=np.cos(a),np.sin(a);m=np.zeros((n,3,3));ax='XYZ'.index(q[0]);u,v=(ax+1)%3,(ax+2)%3
                m[:,ax,ax]=1;m[:,u,u]=C;m[:,v,v]=C;m[:,u,v]=-S;m[:,v,u]=S;l=l@m
        if par[j]<0: G[:,j]=l;P[:,j]=t
        else: G[:,j]=G[:,par[j]]@l;P[:,j]=P[:,par[j]]+(G[:,par[j]]@t[...,None])[...,0]
    return dict(names=names,par=par,off=off,G=G,P=P,dt=dt,n=n)

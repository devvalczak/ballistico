"""Odczyt siatki wysokości z usług WCS Geoportalu (GUGiK, dane bez opłat i ograniczeń): współrzędne EPSG:2180, dekoder GeoTIFF bez bibliotek."""
import math, struct, urllib.parse, urllib.request, zlib
def fwd(lat,lon):
    a=6378137.0;f=1/298.257222101;k0=.9993;lo=math.radians(19);p=math.radians(lat);l=math.radians(lon)
    n=f/(2-f);A=a/(1+n)*(1+n*n/4+n**4/64)
    al=[n/2-2*n*n/3+5*n**3/16,13*n*n/48-3*n**3/5,61*n**3/240]
    e=2*math.sqrt(n)/(1+n);t=math.sinh(math.atanh(math.sin(p))-e*math.atanh(e*math.sin(p)))
    xi=math.atan2(t,math.cos(l-lo));et=math.atanh(math.sin(l-lo)/math.sqrt(1+t*t))
    E=et+sum(al[j-1]*math.cos(2*j*xi)*math.sinh(2*j*et) for j in(1,2,3));N=xi+sum(al[j-1]*math.sin(2*j*xi)*math.cosh(2*j*et) for j in(1,2,3))
    return 500000+k0*A*E, -5300000+k0*A*N   # east,north
def coverage(kind,e0,n0,e1,n1,w,h):
    """Wycinek NMT (`dtm`, GeoTIFF) albo NMPT (`dsm`, siatka ASCII: TIFF tej usługi to obrazek RGB) w×h pikseli."""
    svc,cid={"dtm":("NMT/GRID1/WCS/DigitalTerrainModelFormatTIFF","DTM_PL-KRON86-NH_TIFF"),"dsm":("NMPT/GRID1/WCS/DigitalSurfaceModel","DSM_PL-KRON86-NH")}[kind]
    q=[("SERVICE","WCS"),("REQUEST","GetCoverage"),("VERSION","2.0.1"),("COVERAGEID",cid),("FORMAT","image/tiff" if kind=="dtm" else "image/x-aaigrid"),("SUBSET",f"x({e0},{e1})"),("SUBSET",f"y({n0},{n1})"),("SCALESIZE",f"x({w}),y({h})")]
    u=f"https://mapy.geoportal.gov.pl/wss/service/PZGIK/{svc}?"+urllib.parse.urlencode(q)
    b=urllib.request.urlopen(urllib.request.Request(u,headers={"User-Agent":"terrain-fetch/1.0"}),timeout=55).read()
    if kind=="dsm": b=b[b.index(b"ncols"):b.rindex(b"--wcs")]
    elif b[:2] not in (b"II",b"MM"): raise RuntimeError(b[:200])
    return b
def tiff(b):
    en='<' if b[:2]==b'II' else '>';o,=struct.unpack(en+'I',b[4:8]);n,=struct.unpack(en+'H',b[o:o+2]);T={}
    sz={1:1,2:1,3:2,4:4,5:8,11:4,12:8,16:8};fm={1:'B',3:'H',4:'I',11:'f',12:'d',16:'Q'}
    for i in range(n):
        t,ty,c,v=struct.unpack(en+'HHI4s',b[o+2+12*i:o+14+12*i]);L=sz.get(ty,1)*c
        r=v[:L] if L<=4 else b[struct.unpack(en+'I',v)[0]:][:L]
        T[t]=struct.unpack(en+str(c)+fm[ty],r) if ty in fm else r
    w,h=T[256][0],T[257][0];bits=T[258][0];sf=T.get(339,(1,))[0];cmp=T.get(259,(1,))[0];pr=T.get(317,(1,))[0]
    def dec(d):
        if cmp in(8,32946): return zlib.decompress(d)
        assert cmp==1,('kompresja',cmp); return d
    ch={(32,3):'f',(64,3):'d',(16,2):'h',(16,1):'H'}[(bits,sf)];by=bits//8;out=[[0]*w for _ in range(h)]
    if 322 in T:
        tw,th=T[322][0],T[323][0];off,cnt=T[324],T[325]
        for i,(p,c) in enumerate(zip(off,cnt)):
            if not c: continue
            d=struct.unpack(en+str(tw*th)+ch,dec(b[p:p+c]));tx=i%((w+tw-1)//tw)*tw;ty=i//((w+tw-1)//tw)*th
            for y in range(th):
                if ty+y<h:
                    for x in range(min(tw,w-tx)): out[ty+y][tx+x]=d[y*tw+x]
    else:
        rs=T.get(278,(h,))[0]
        for i,(p,c) in enumerate(zip(T[273],T[279])):
            d=dec(b[p:p+c]);r=len(d)//(w*by);v=struct.unpack(en+str(w*r)+ch,d[:w*r*by])
            for y in range(r):
                if i*rs+y<h: out[i*rs+y]=list(v[y*w:(y+1)*w])
    assert pr==1,('predyktor',pr)
    return out

def ascii_grid(b):
    """Siatka ASCII (nagłówek ncols, nrows, ...; wiersze od północy)."""
    t=b.split();w=h=0;i=0
    while t[i][:1].isalpha():
        if t[i].lower()==b"ncols": w=int(t[i+1])
        if t[i].lower()==b"nrows": h=int(t[i+1])
        i+=2
    v=[float(x) for x in t[i:i+w*h]]
    return [v[r*w:(r+1)*w] for r in range(h)]

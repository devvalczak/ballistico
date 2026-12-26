"""Buduje public/maps/valley/*.bin z kafli GeoTIFF Geoportalu (docs/SOURCES.md „Dolina”).

  python3 tools/valley/build_terrain.py <katalog-kafli>
Kafle: w1/tIJ.tif (NMT 1 m, 256×256 m), dsm/tIJ.asc (NMPT 2 m), far/dtmIJ.tif i far/dsmIJ.asc (10 m, 1280×1280 m); brakujące pobiera.
Wynik (little-endian, wiersze od północy: x = wschód, z = południe):
  ground.bin  u16 1024×768: wysokość dna w cm nad BASE (koryto pogłębione: laser widzi lustro wody)
  water.bin   u8  1024×768: głębokość wody w cm (0 = brak)
  canopy.bin  u8  512×384:  wysokość drzew w dm (co 2 m)
  far.bin     u16 512×512 wysokości w dm nad BASE, potem u8 512×512 drzewa w dm (co 10 m; środek = środek okna)
"""
import array, os, sys, time
from collections import deque
from concurrent.futures import ThreadPoolExecutor

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from geo import ascii_grid, coverage, tiff

E0, N0, W, H = 753450, 160700, 1024, 768
EXT = {"dtm": "tif", "dsm": "asc"}
SEED = (320, 150)  # punkt w korycie


def main(src):
    out = os.path.join(os.path.dirname(os.path.abspath(__file__)), "../../public/maps/valley")
    t0, jobs = time.time(), []
    for j in range(3):
        for i in range(4):
            b = (E0 + 256 * i, N0 + 256 * j, E0 + 256 * i + 256, N0 + 256 * j + 256)
            jobs += [("dtm", b, 256, f"w1/t{i}{j}.tif"), ("dsm", b, 128, f"dsm/t{i}{j}.asc")]
    for kind in ("dtm", "dsm"):
        for j in range(4):
            for i in range(4):
                x, y = E0 + W // 2 - 2560 + 1280 * i, N0 + H // 2 - 2560 + 1280 * j
                jobs.append((kind, (x, y, x + 1280, y + 1280), 128, f"far/{kind}{i}{j}.{EXT[kind]}"))
    todo = [a for a in jobs if not os.path.exists(os.path.join(src, a[3]))]
    for d in ("w1", "dsm", "far"):
        os.makedirs(os.path.join(src, d), exist_ok=True)

    def get(a):
        if time.time() - t0 > 50:  # reszta przy następnym uruchomieniu (usługa bywa wolna)
            return
        data = coverage(a[0], *a[1], a[2], a[2])
        with open(os.path.join(src, a[3]), "wb") as f:
            f.write(data)
    with ThreadPoolExecutor(3) as ex:
        for a in todo:
            ex.submit(get, a)
    left = [a[3] for a in jobs if not os.path.exists(os.path.join(src, a[3]))]
    if left:
        sys.exit(f"brakuje {len(left)} kafli, uruchom ponownie: {left[:4]}")

    def grid(paths, n, nx, ny):
        g = [[0.0] * (n * nx) for _ in range(n * ny)]
        for i, j, p in paths:
            raw = open(os.path.join(src, p), "rb").read()
            t = ascii_grid(raw) if p.endswith(".asc") else tiff(raw)
            for y in range(n):
                g[(ny - 1 - j) * n + y][i * n:i * n + n] = t[y]
        return g
    dtm = grid([(i, j, f"w1/t{i}{j}.tif") for j in range(3) for i in range(4)], 256, 4, 3)
    dsm = grid([(i, j, f"dsm/t{i}{j}.asc") for j in range(3) for i in range(4)], 128, 4, 3)
    base = int(min(map(min, dtm))) - 4

    # Koryto: płaskie lustro wody (rozrzut w 5×5 m poniżej 12 cm) spójne z punktem w rzece.
    def flat(x, y):
        v = [dtm[b][a] for b in range(max(0, y - 2), min(H, y + 3)) for a in range(max(0, x - 2), min(W, x + 3))]
        return max(v) - min(v) < 0.14
    river = [bytearray(W) for _ in range(H)]
    q = deque([SEED]); river[SEED[1]][SEED[0]] = 1
    while q:
        x, y = q.popleft()
        for a, b in ((x + 1, y), (x - 1, y), (x, y + 1), (x, y - 1)):
            if 0 <= a < W and 0 <= b < H and not river[b][a] and abs(dtm[b][a] - dtm[y][x]) < 0.06 and dtm[b][a] < base + 4 + 6 and flat(a, b):
                river[b][a] = 1; q.append((a, b))
    # Domknięcie o 2 m (brzegi lustra, na których okno 5×5 łapie skarpę) i odległość od brzegu.
    for _ in range(2):
        add = [(x, y) for y in range(1, H - 1) for x in range(1, W - 1) if not river[y][x] and (river[y][x - 1] or river[y][x + 1] or river[y - 1][x] or river[y + 1][x])
               and min(abs(dtm[y][x] - dtm[b][a]) for a, b in ((x - 1, y), (x + 1, y), (x, y - 1), (x, y + 1)) if river[b][a]) < 0.12]
        for x, y in add: river[y][x] = 1
    dist = [[0 if not river[y][x] else 99 for x in range(W)] for y in range(H)]
    for y in range(H):
        for x in range(W):
            if dist[y][x]:
                dist[y][x] = min(dist[y][x], (dist[y - 1][x] if y else 98) + 1, (dist[y][x - 1] if x else 98) + 1)
    for y in range(H - 1, -1, -1):
        for x in range(W - 1, -1, -1):
            if dist[y][x]:
                dist[y][x] = min(dist[y][x], (dist[y + 1][x] if y < H - 1 else 98) + 1, (dist[y][x + 1] if x < W - 1 else 98) + 1)
    ground, water = array.array("H"), bytearray()
    for y in range(H):
        for x in range(W):
            d = min(1.3, 0.11 * dist[y][x]) if river[y][x] else 0.0  # głębokość górnego Sanu przy niskim stanie: ok. 1 m [P]
            ground.append(max(0, round((dtm[y][x] - d - base) * 100))); water.append(round(d * 100))
    canopy = bytearray()
    for y in range(0, H, 2):
        for x in range(0, W, 2):
            c = dsm[y // 2][x // 2] - (dtm[y][x] + dtm[y + 1][x + 1]) / 2
            canopy.append(0 if c < 1.5 else min(255, round(c * 10)))
    far, fsm = (grid([(i, j, f"far/{k}{i}{j}.{EXT[k]}") for j in range(4) for i in range(4)], 128, 4, 4) for k in ("dtm", "dsm"))
    fh = array.array("H", [max(0, min(65535, round((v - base) * 10))) if v > 0 else 0 for r in far for v in r])
    fc = bytearray(min(255, max(0, round((s - g) * 10))) if g > 0 and s > 0 else 0 for a, b in zip(far, fsm) for g, s in zip(a, b))
    for name, data in (("ground", ground.tobytes()), ("water", bytes(water)), ("canopy", bytes(canopy)), ("far", fh.tobytes() + bytes(fc))):
        open(f"{out}/{name}.bin", "wb").write(data)
    print("podstawa", base, "m n.p.m.; koryto", sum(map(sum, river)), "m²; drzewa", sum(c > 0 for c in canopy) * 4, "m²; tło bez danych", sum(v <= 0 for r in far for v in r))


main(sys.argv[1])

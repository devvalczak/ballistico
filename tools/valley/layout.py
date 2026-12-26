"""Układ wsi w dolinie → data/valley.json. Droga idzie śladem widocznym w pomiarze terenu; domy to układ łańcuchowy typowy dla wsi karpackich
(zagrody wzdłuż drogi, dom przy drodze, stodoła w głębi działki). Miejsca zagród są wymyślone, nie odtwarzają prawdziwych gospodarstw."""
import json, math, os
MAIN = [[765, 767], [790, 728], [835, 665], [872, 618], [905, 582], [945, 540], [985, 490], [1023, 455]]
LANE = [[872, 618], [846, 578], [812, 545], [768, 516], [722, 497], [682, 488], [656, 470], [648, 440]]
def at(p, s):
    for (a, b), (c, d) in zip(p, p[1:]):
        L = math.hypot(c - a, d - b)
        if s <= L: return a + (c - a) * s / L, b + (d - b) * s / L, (c - a) / L, (d - b) / L
        s -= L
    raise ValueError(s)
houses, fences = [], []
def put(kind, x, z, nx, nz): houses.append(dict(kind=kind, x=round(x, 1), z=round(z, 1), deg=round(math.degrees(math.atan2(nx, nz)), 1)))
# (droga, stacja m, strona, dom, stodoła, szopa)
FARMS = [(LANE, 26, 1, "brick", "barn", None), (LANE, 52, -1, "cottage", "barn", "shed"), (LANE, 84, 1, "cube", None, "shed"), (LANE, 112, -1, "brick", "barn", None),
         (LANE, 146, 1, "cottage", "barn", "shed"), (LANE, 178, -1, "cube", None, "shed"), (LANE, 206, 1, "cottage", "barn", None), (MAIN, 118, -1, "brick", "barn", "shed")]
for road, s, side, house, barn, shed in FARMS:
    x, z, tx, tz = at(road, s)
    nx, nz = -tz * side, tx * side          # od drogi w głąb działki
    P = lambda along, deep: (x + tx * along + nx * deep, z + tz * along + nz * deep)
    put(house, *P(-3, 13), -nx, -nz)
    if barn: put(barn, *P(9, 33), -tx, -tz)
    if shed: put(shed, *P(-11, 29), -nx, -nz)
    a, b, c, d = P(-15, 5), P(15, 5), P(-15, 24), P(15, 24)
    r = lambda p: [round(p[0], 1), round(p[1], 1)]
    fences.append(dict(points=[r(c), r(a), r(b), r(d)], gap=[6]))   # brama w ogrodzeniu od drogi
guns = dict(howitzer=dict(x=283, z=447, deg=80), mortar=dict(x=262, z=462, deg=80))
cfg = dict(name="Zakole", start=dict(x=279, z=455, deg=-80, pitch=-0.09), roads=[dict(width=4, points=MAIN), dict(width=3, points=LANE)], houses=houses, fences=fences,
           clear=[dict(x=283, z=447, r=22), dict(x=262, z=462, r=16), dict(x=262, z=428, r=20), dict(x=240, z=440, r=18)] + [dict(x=300 + 13 * i, z=449 + 3 * i, r=17 + 2 * i) for i in range(8)], guns=guns)
json.dump(cfg, open(os.path.join(os.path.dirname(os.path.abspath(__file__)), "../../data/valley.json"), "w"), ensure_ascii=False, indent=1)
print(len(houses), "budynków")

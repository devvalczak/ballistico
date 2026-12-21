import { describe, expect, it } from "vitest";
import { materialMap } from "../src/core";
import { DensityField, GRAIN } from "../src/world/field";
import { CELL } from "../src/world/scene";
import { scanSections } from "../src/world/structure";

const mats = materialMap();
const n = (m: number) => Math.round(m / CELL / 2) * 2; // komórki, parzyste (siatka bloków 5 cm)

/**
 * Próba czteropunktowego zginania: belka `b × h` na dwóch podporach betonowych (oparcie 20 cm), dwa jednakowe klocki stalowe po P na 1/4 i 3/4 rozpiętości
 * (między nimi szczelina 5 cm w środku, żeby klocki nie pracowały jak część przekroju belki). Zwraca najgorszy przekrój.
 */
function fourPoint(mat: string, grain: number, b: number, h: number, span: number, loadKg: number) {
  const bearing = 0.2;
  const total = span + 2 * bearing;
  const f = new DensityField(n(total + 1.0), n(3.2), n(1.0), CELL);
  f.fillBox(1, 1, 1, f.nx - 1, 8, f.nz - 1, "soil");
  const x0 = n(0.4), z0 = n(0.4), y0 = 8;
  const supH = n(0.4);
  const s = (xm: number) => x0 + n(xm);
  f.fillBox(s(0), y0, z0 - n(0.1), s(bearing), y0 + supH, z0 + n(b) + n(0.1), "concrete");
  f.fillBox(s(bearing + span), y0, z0 - n(0.1), s(total), y0 + supH, z0 + n(b) + n(0.1), "concrete");
  const yb = y0 + supH;
  f.fillBox(s(0), yb, z0, s(total), yb + n(h), z0 + n(b), mat, grain as never);
  // klocki: 30 × 30 cm w rzucie, wysokość z masy, środek na 1/4 i 3/4 rozpiętości (liczonej między wewnętrznymi krawędziami podpór)
  const side = n(0.3);
  const hh = Math.max(2, Math.round(loadKg / 7850 / (0.3 * 0.3) / CELL / 2) * 2);
  for (const frac of [0.25, 0.75]) {
    const cx = s(bearing + span * frac) - side / 2;
    f.fillBox(cx, yb + n(h), z0 + n(b) / 2 - side / 2, cx + side, yb + n(h) + hh, z0 + n(b) / 2 + side / 2, "steel");
  }
  // Okno analizy: czubek lewego klocka (daleko od środka rozpiętości), więc przekrój w środku belki leży w nietkniętym materiale (pełna wytrzymałość).
  const topX = s(bearing + span * 0.25), topY = yb + n(h) + hh - 2;
  const box = { i0: topX - 1, j0: topY, k0: z0 + n(b) / 2 - 1, i1: topX + 1, j1: topY + 1, k1: z0 + n(b) / 2 + 1 };
  const secs = scanSections(f, box, mats, 1e-4, 1, 0);
  secs.sort((a, z) => z.neck.ratio - a.neck.ratio);
  return secs[0];
}

describe("belka na dwóch podporach: zginanie w środku rozpiętości (ta sama analiza przekroju)", () => {
  // Drewno ze słojami wzdłuż belki: rozciąganie 45 MPa, ściskanie wzdłuż włókien 35 MPa, więc o zginaniu decyduje włókno ściskane (35 MPa).
  // Belka 10 × 5 cm: Z = b·h²/6 = 4,17e-5 m³ → M_kr = 1,46 kNm. Rozpiętość 1,6 m, siły P na 0,4 m od podpór: M = P·0,4 → P_kr ≈ 3,6 kN (372 kg).
  const Pcap = (35e6 * 4.17e-5) / 0.4 / 9.81;
  it("przy połowie nośności belka się trzyma, przy 1,6× pęka w środku i to zginaniem", () => {
    const light = fourPoint("wood", GRAIN.x, 0.1, 0.05, 1.6, 0.5 * Pcap);
    const heavy = fourPoint("wood", GRAIN.x, 0.1, 0.05, 1.6, 1.6 * Pcap);
    expect(light?.neck.ratio ?? 0).toBeLessThan(1);
    // pełna wytrzymałość materiału w nietkniętej belce: iloraz ≈ P/P_kr (±25%)
    expect(heavy!.neck.ratio).toBeGreaterThan(1.6 * 0.75);
    expect(heavy!.neck.ratio).toBeLessThan(1.6 * 1.25);
    expect(heavy).toBeDefined();
    expect(heavy!.neck.ratio).toBeGreaterThan(1);
    expect(["crush", "tension"]).toContain(heavy!.neck.load?.mode); // włókno ściskane (35 MPa) lub rozciągane (45 MPa)
    expect(heavy!.neck.center.x).toBeGreaterThan(0.4 + 0.2 + 0.6); // przekrój w środkowej części rozpiętości, nie przy podporze
    expect(heavy!.neck.center.x).toBeLessThan(0.4 + 0.2 + 1.0);
  });
  it("iloraz rośnie liniowo z obciążeniem (σ = M/Z)", () => {
    const a = fourPoint("wood", GRAIN.x, 0.1, 0.05, 1.6, 1.2 * Pcap)!.neck.ratio;
    const b = fourPoint("wood", GRAIN.x, 0.1, 0.05, 1.6, 2.4 * Pcap)!.neck.ratio;
    expect(b / a).toBeGreaterThan(1.7);
    expect(b / a).toBeLessThan(2.3);
  });
  it("belka ustawiona na wysoką krawędź (h = 10, b = 5 cm) niesie dwa razy więcej niż płasko (Z ∝ h²)", () => {
    const P = 2.2 * Pcap; // płasko ≈ 2,2× nośności, na krawędzi ≈ 1,1×: obie złamane, więc obie widoczne
    const flat = fourPoint("wood", GRAIN.x, 0.1, 0.05, 1.6, P)!.neck.ratio, edge = fourPoint("wood", GRAIN.x, 0.05, 0.1, 1.6, P)!.neck.ratio;
    expect(flat / edge).toBeGreaterThan(1.6);
    expect(flat / edge).toBeLessThan(2.4);
  });
  it("te same siły na belce betonowej bez zbrojenia (3 MPa) kończą się złamaniem, a z samej stali (250 MPa) się trzymają", () => {
    expect(fourPoint("concrete", 0, 0.1, 0.1, 1.6, 0.9 * Pcap)!.neck.ratio).toBeGreaterThan(1); // M = 0,4·P = 1,7 kNm, Z = 1,67e-4: 10 MPa wobec 3 MPa
    expect(fourPoint("steel", 0, 0.1, 0.1, 1.6, 0.9 * Pcap)?.neck.ratio ?? 0).toBeLessThan(1);
  });
});

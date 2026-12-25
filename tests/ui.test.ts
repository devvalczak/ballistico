import { describe, expect, it } from "vitest";
import { AMMO, WEAPONS } from "../src/core/data";
import { buildSlots, FALLBACK_SLOT, Loadout } from "../src/ui/loadout";
import { FrameMeter, percentile, snapRefreshHz } from "../src/ui/perf";
import { DEFAULT_SETTINGS, loadSettings, sanitize, saveSettings, type KeyValueStore } from "../src/ui/settings";

const idx = (id: string) => AMMO.findIndex((a) => a.id === id);

describe("UI: grupy broni i amunicji", () => {
  it("każda amunicja z danych jest w dokładnie jednej grupie", () => {
    const slots = buildSlots(WEAPONS, AMMO);
    const all = slots.flatMap((s) => s.entries.map((e) => e.ammoIdx)).sort((a, b) => a - b);
    expect(all).toEqual(AMMO.map((_, i) => i));
  });
  it("grupy z weapons.json: 1 krótka, 2 długa, 3 strzelby, 4 wyrzutnie", () => {
    const slots = buildSlots(WEAPONS, AMMO);
    const of = (id: string) => slots.find((s) => s.entries.some((e) => e.ammo.id === id))!.key;
    expect(of("9x19_fmj")).toBe(1);
    expect(of("556_ap")).toBe(2);
    expect(of("762_fmj")).toBe(2);
    expect(of("12ga_00buck")).toBe(3);
    expect(of("rpg_tb")).toBe(4);
  });
  it("broń bez slotu trafia do grupy „inne”", () => {
    const slots = buildSlots([{ ...WEAPONS[0]!, slot: undefined }], AMMO);
    expect(slots[0]!.key).toBe(FALLBACK_SLOT);
  });
  it("klawisz grupy: wejście na pierwszą, ponownie: następna w kółko, powrót do ostatniej", () => {
    const l = new Loadout(WEAPONS, AMMO);
    let cur = idx("556_fmj");
    cur = l.press(1, cur)!;
    expect(AMMO[cur]!.id).toBe("9x19_fmj");
    cur = l.press(1, cur)!;
    expect(AMMO[cur]!.id).toBe("9x19_hp");
    cur = l.press(1, cur)!;
    expect(AMMO[cur]!.id).toBe("9x19_fmj");
    cur = l.press(1, cur)!; // HP
    cur = l.press(4, cur)!;
    expect(AMMO[cur]!.warhead).toBeTruthy();
    cur = l.press(1, cur)!;
    expect(AMMO[cur]!.id).toBe("9x19_hp"); // ostatnio używana w grupie 1
    expect(l.press(7, cur)).toBeNull();
  });
  it("grupa 2 przechodzi przez obie bronie długie", () => {
    const l = new Loadout(WEAPONS, AMMO);
    let cur = idx("9x19_fmj");
    const seen: string[] = [];
    for (let i = 0; i < 5; i++) { cur = l.press(2, cur)!; seen.push(AMMO[cur]!.id); }
    expect(seen).toEqual(["556_fmj", "556_ap", "762_fmj", "762_ap", "556_fmj"]);
  });
  it("w trybie gry wybiera się tylko posiadaną broń", () => {
    const l = new Loadout(WEAPONS, AMMO), have = new Set(["pistol", "dmr"]);
    l.press(2, idx("9x19_fmj")); // ostatnia w grupie 2: 5.56, której zaraz nie będzie
    l.usable = (id) => have.has(id);
    expect(AMMO[l.press(2, idx("9x19_fmj"))!]!.id).toBe("762_fmj");
    expect(l.press(3, idx("9x19_fmj"))).toBeNull();
    let cur = idx("9x19_fmj");
    const seen = new Set<string>();
    for (let i = 0; i < 12; i++) { cur = l.step(1, cur); seen.add(AMMO[cur]!.caliber); }
    expect([...seen].sort()).toEqual(["7.62x51", "9x19"]);
  });
  it("kółko myszy obiega wszystkie amunicje w kolejności grup", () => {
    const l = new Loadout(WEAPONS, AMMO);
    let cur = idx("9x19_fmj");
    const seen = new Set<number>();
    for (let i = 0; i < AMMO.length; i++) { seen.add(cur); cur = l.step(1, cur); }
    expect(seen.size).toBe(AMMO.length);
    expect(cur).toBe(idx("9x19_fmj"));
    expect(l.step(-1, cur)).toBe(idx("rpg_tb"));
  });
});

describe("UI: licznik wydajności", () => {
  it("zaokrągla okres do typowej częstotliwości", () => {
    expect(snapRefreshHz(1000 / 59.94)).toBe(60);
    expect(snapRefreshHz(8.33)).toBe(120);
    expect(snapRefreshHz(6.9)).toBe(144);
  });
  it("percentyl", () => {
    expect(percentile([5, 1, 3, 2, 4], 0)).toBe(1);
    expect(percentile([5, 1, 3, 2, 4], 1)).toBe(5);
    expect(percentile([], 0.5)).toBe(0);
  });
  it("120 Hz, praca 5 ms: zapas 3,3 ms; jedna klatka 12 ms pracy: opóźnienie", () => {
    const m = new FrameMeter(1000);
    let fresh = false;
    for (let i = 0; i < 120 && !fresh; i++) fresh = m.push(1000 / 120, 5, 1);
    expect(fresh).toBe(true);
    expect(m.reading.refreshHz).toBe(120);
    expect(m.reading.fps).toBeCloseTo(120, 0);
    expect(m.reading.headroomMs).toBeCloseTo(1000 / 120 - 5, 5);
    expect(m.reading.missed).toBe(0);
    fresh = false;
    for (let i = 0; i < 200 && !fresh; i++) fresh = i === 10 ? m.push(2 * 1000 / 120, 12, 1) : m.push(1000 / 120, 5, 1);
    expect(m.reading.headroomMs).toBeCloseTo(1000 / 120 - 12, 5);
    expect(m.reading.missed).toBe(1);
  });
  it("odświeżanie zostaje oszacowane z najkrótszych klatek mimo zacięć", () => {
    const m = new FrameMeter(1000);
    for (let i = 0; i < 70; i++) m.push(i % 3 === 0 ? 33 : 1000 / 60, 4, 1);
    expect(m.reading.refreshHz).toBe(60);
  });
  it("pomija błędne odstępy", () => {
    const m = new FrameMeter(1000);
    expect(m.push(NaN, 1, 1)).toBe(false);
    expect(m.push(0, 1, 1)).toBe(false);
  });
});

describe("UI: ustawienia", () => {
  const mem = (): KeyValueStore & { data: Map<string, string> } => {
    const data = new Map<string, string>();
    return { data, getItem: (k) => data.get(k) ?? null, setItem: (k, v) => void data.set(k, v) };
  };
  it("brak zapisu = domyślne", () => {
    expect(loadSettings(mem())).toEqual(DEFAULT_SETTINGS);
    expect(loadSettings(null)).toEqual(DEFAULT_SETTINGS);
  });
  it("zapis i odczyt", () => {
    const st = mem();
    saveSettings(st, { ...DEFAULT_SETTINGS, fov: 90, invertY: true });
    expect(loadSettings(st)).toMatchObject({ fov: 90, invertY: true });
  });
  it("przycina wartości i ignoruje śmieci", () => {
    expect(sanitize({ fov: 500, sensitivity: -1, resolutionScale: "x", showPerf: 1 })).toEqual({ ...DEFAULT_SETTINGS, fov: 110, sensitivity: 0.1 });
    expect(sanitize({ antialias: "msaa" }).antialias).toBe("msaa");
    expect(sanitize({ antialias: "taa" }).antialias).toBe(DEFAULT_SETTINGS.antialias);
    const st = mem();
    st.setItem("ballistic-fps.settings.v1", "{nie json");
    expect(loadSettings(st)).toEqual(DEFAULT_SETTINGS);
  });
});

describe("UI: ustawienia HUD", () => {
  it("minimapa i widoczność: braki uzupełnione, wartości przycięte do zakresów", () => {
    const s = sanitize({ minimapSize: 9999, minimapOpacity: -1, minimapRotate: false, showCross: "tak", zombies: false });
    expect([s.minimapSize, s.minimapOpacity, s.minimapRotate, s.showCross, s.zombies, s.minimap]).toEqual([400, 0.2, false, true, false, true]);
  });
});

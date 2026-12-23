import { describe, expect, it } from "vitest";
import { FieldEditLog } from "../src/world/editlog";

const box = (i0: number, i1: number) => ({ i0, j0: 0, k0: 0, i1, j1: 4, k1: 4 });

describe("dziennik zmian pola (LOG-T2: czy pole zmieniło się w trakcie analizy rozłożonej na klatki)", () => {
  it("zlicza tylko zmiany od zapamiętanego numeru, przecinające obszar; wygląd (low) osobno; obwiednia zmian materiału", () => {
    const log = new FieldEditLog();
    log.record(box(0, 4), 1); // przed startem analizy
    const seq0 = log.seq;
    log.record(box(10, 12), 2); // w obszarze
    log.record(box(50, 60), 3); // poza obszarem
    log.record(box(14, 16), 4, true); // w obszarze, tylko wygląd
    log.record(box(18, 20), 5); // w obszarze
    const e = log.since(seq0, box(8, 30));
    expect(e.count).toBe(2);
    expect(e.lowCount).toBe(1);
    expect(e.union).toEqual({ i0: 10, j0: 0, k0: 0, i1: 20, j1: 4, k1: 4 });
    expect(e.first.map((x) => x.t)).toEqual([2, 4, 5]);
    expect(e.truncated).toBe(false);
    expect(log.since(log.seq, box(0, 100)).count).toBe(0); // nic nowego
  });

  it("pierścień o stałej pojemności: po przepełnieniu najstarsze znikają, a wynik od starszego numeru jest oznaczony jako niepełny", () => {
    const log = new FieldEditLog(8);
    for (let n = 0; n < 20; n++) log.record(box(n, n), n);
    const all = log.since(0, box(0, 100));
    expect(all.truncated).toBe(true);
    expect(all.count).toBe(8); // numery 12–19
    expect(all.first[0]!.seq).toBe(12);
    const recent = log.since(15, box(0, 100));
    expect(recent.truncated).toBe(false);
    expect(recent.count).toBe(5);
  });
});

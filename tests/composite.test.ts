import { describe, expect, it } from "vitest";
import { CompositeWorld, type BodyPose } from "../src/world/composite";
import { DensityField } from "../src/world/field";
import { FieldWorld } from "../src/world/raycast";

// Promień testowany wobec każdego ciała (osłanianie fali przez ciała: 5 promieni na ciało przy wybuchu, przy 90 ciałach ok. 40 tys. marszów w polach
// ciał). Kula otaczająca odrzuca ciała, których promień nie mija; wynik musi być identyczny jak bez niej.
describe("świat złożony: odrzucanie ciał kulą otaczającą", () => {
  const f = new DensityField(12, 12, 12, 0.05);
  f.fillBox(2, 2, 2, 10, 10, 10, "concrete"); // kostka 40 cm, środek w (0,3; 0,3; 0,3) pola
  const pose = (radius?: number): BodyPose => ({ id: 7, world: new FieldWorld(f), com: { x: 5, y: 1, z: 0 }, e: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1], comLocal: { x: 0.3, y: 0.3, z: 0.3 }, radius });
  const empty = { raycast: () => null };
  it("promień przez ciało trafia je z kulą i bez niej, w tej samej odległości", () => {
    for (const r of [undefined, 0.45]) {
      const w = new CompositeWorld(empty, () => [pose(r)]);
      const h = w.raycast({ x: 0, y: 1, z: 0 }, { x: 1, y: 0, z: 0 }, 20);
      expect(h?.body).toBe(7);
      expect(h!.distance).toBeCloseTo(4.8, 1);
    }
  });
  it("promień obok ciała (poza kulą) i krótszy niż odległość do ciała nie trafia", () => {
    const w = new CompositeWorld(empty, () => [pose(0.45)]);
    expect(w.raycast({ x: 0, y: 2, z: 0 }, { x: 1, y: 0, z: 0 }, 20)).toBeNull();
    expect(w.raycast({ x: 0, y: 1, z: 0 }, { x: 1, y: 0, z: 0 }, 3)).toBeNull();
  });
});

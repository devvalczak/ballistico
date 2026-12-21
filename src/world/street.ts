import { DensityField } from "./field";
import {
  CATALOG, buildBrickFence, buildHouse, buildMailbox, buildMetalFence, buildTree, buildTrashBin, buildWoodFence, fillCyl,
} from "./catalog";
import { CELL } from "./scene";
import { placePreset } from "./presetprefab";

/** Ulica: dom przy domu, płoty, skrzynki, kosze, drzewo i latarnia. Pole 24 × 5,2 × 11 m (pamięć: ~ 88 mln komórek, jak poligon). */
export const STREET_SIZE = { x: 24, y: 5.2, z: 11 };
const GROUND = 0.4;
const n = (m: number) => Math.round(m / CELL);

export function buildStreet(): DensityField {
  const f = new DensityField(n(STREET_SIZE.x), n(STREET_SIZE.y), n(STREET_SIZE.z), CELL);
  const g = n(GROUND);
  f.fillBox(1, 1, 1, f.nx - 1, g, f.nz - 1, "soil");
  // Jezdnia (asfalt 10 cm), chodnik z betonu 15 cm podniesiony o 12,5 cm (krawężnik).
  const zWalk = n(6.2), zRoad = n(7.4);
  f.fillBox(1, g - 4, zRoad, f.nx - 1, g, f.nz - 1, "asphalt");
  f.fillBox(1, g - 6, zWalk, f.nx - 1, g + 5, zRoad, "concrete");

  const house = (kind: "brick" | "log", ix: number) => buildHouse(kind)(f, ix, g, 10);
  house("brick", 16);
  house("log", 292);
  house("brick", 568);

  // Płoty od ulicy (z = 5,8 m) przed każdym domem, każdy innego rodzaju.
  const zFence = n(5.8);
  buildWoodFence(f, 16, g, zFence, 216);
  buildMetalFence(f, 292, g, zFence, 216);
  buildBrickFence(f, 568, g, zFence, 216);
  // Płoty boczne między posesjami (wzdłuż z): drewniany i metalowy.
  const wood = CATALOG.find((p) => p.id === "fence_wood")!;
  const metal = CATALOG.find((p) => p.id === "fence_metal")!;
  placePreset(f, wood, 255, g, 10, zFence - 10, true);
  placePreset(f, metal, 531, g, 10, zFence - 10, true);

  // Chodnik: skrzynki na listy przy furtkach, kosze, latarnia.
  const top = g + 5;
  buildMailbox(f, 120, top, zWalk + 6);
  buildMailbox(f, 396, top, zWalk + 6);
  buildMailbox(f, 672, top, zWalk + 6);
  buildTrashBin(f, 250, top, zWalk + 14);
  buildTrashBin(f, 540, top, zWalk + 14);
  // Latarnia: słup ze stali (średnica 5 cm) 4 m z ramieniem.
  fillCyl(f, 470, top, zWalk + 22, 1, 1, 2, 0, 150, "steel");
  f.fillBox(470 - 24, top + 148, zWalk + 22, 470 + 4, top + 151, zWalk + 22 + 3, "steel");
  f.fillBox(470 - 30, top + 143, zWalk + 22 - 2, 470 - 20, top + 148, zWalk + 22 + 5, "sheet_steel");
  // Drzewo na prawym skraju, w ogrodzie za trzecim domem.
  buildTree(f, 830, g, 70);
  return f;
}

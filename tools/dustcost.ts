// Koszt aktualizacji pyłu i dymu (kolizje z polem) przy pełnym buforze kłębów, ms na klatkę.
import * as THREE from "three";
import { DustSystem } from "../src/render/dust";
import { DensityField, ISO } from "../src/world/field";
const f = new DensityField(400, 200, 400, 0.025);
f.fillBox(0, 0, 0, 400, 20, 400, "concrete");
const d = new DustSystem(new THREE.Scene(), (p) => f.sample(p.x, p.y, p.z) >= ISO);
for (let i = 0; i < 12; i++) { d.smoke(new THREE.Vector3(2 + i * 0.1, 1.0, 2), new THREE.Vector3(0, 0, 1), 120, 1.0); d.dust(new THREE.Vector3(3, 0.6, 2), new THREE.Vector3(0, 1, 0), 96, 0.9, [0.6, 0.6, 0.6]); }
const ms: number[] = [];
for (let k = 0; k < 120; k++) { const t = performance.now(); d.update(1 / 60); ms.push(performance.now() - t); }
ms.sort((a, b) => a - b);
console.log(`kłębów ${d.count}: mediana ${ms[60]!.toFixed(2)} ms, max ${ms[119]!.toFixed(2)} ms`);

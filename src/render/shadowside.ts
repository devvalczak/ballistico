import * as THREE from "three";

/** Do mapy cieni idzie tył powierzchni: przód dwustronnych materiałów (GLB broni) zacieniał sam siebie w ciemne linie i kratkę. */
export function backShadow(m: THREE.Mesh): void {
  for (const x of Array.isArray(m.material) ? m.material : [m.material]) x.shadowSide = THREE.BackSide;
}

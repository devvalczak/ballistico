import * as THREE from "three";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import posesJson from "../../data/handposes.json";
import { grenadeMesh } from "./grenademesh";
import { backShadow } from "./shadowside";
import type { ThrowFrame } from "./throwanim";
import type { HandMix, HandPoseName } from "./viewanim";

/** Poza dłoni w układzie broni: punkt środka dłoni, kwaternion i palce [zgięcie 1, 2, 3, odchylenie] od kciuka do małego (rad). */
export interface HandPose { at: [number, number, number]; q: [number, number, number, number]; fingers: number[][] }
export const HAND_POSES = posesJson as unknown as Record<string, Partial<Record<"right" | HandPoseName, HandPose>>>;

const FILE = "models/hands/hand.glb";
/** Największe zgięcie nadgarstka względem przedramienia (rad) [P]. */
const WRIST_MAX = 1.35;
const V1 = new THREE.Vector3(), V2 = new THREE.Vector3(), V3 = new THREE.Vector3(), Q1 = new THREE.Quaternion(), M1 = new THREE.Matrix4();
const X = new THREE.Vector3(1, 0, 0), Z = new THREE.Vector3(0, 0, 1);

/** Dłoń z palcami i przedramieniem w rękawie (`tools/hands/build_hands.py`): poza dłoni z danych, przedramię celuje w łokieć. */
class Arm {
  readonly hand: THREE.Object3D;
  private forearm: THREE.Object3D;
  private rest: { bone: THREE.Object3D; q: THREE.Quaternion }[] = [];
  private restDir: THREE.Vector3;
  constructor(readonly scene: THREE.Object3D) {
    this.hand = scene.getObjectByName("hand")!;
    this.forearm = scene.getObjectByName("forearm")!;
    for (let i = 1; i <= 5; i++) for (let k = 1; k <= 3; k++) { const bone = scene.getObjectByName(`f${i}-${k}`)!; this.rest.push({ bone, q: bone.quaternion.clone() }); }
    this.restDir = new THREE.Vector3(0, -1, 0).applyQuaternion(this.forearm.quaternion);
    scene.traverse((o) => { const m = o as THREE.Mesh; if (m.isMesh) { m.castShadow = true; m.receiveShadow = true; m.frustumCulled = false; backShadow(m); } });
  }
  fingers(f: readonly (readonly number[])[], trigger = 0): void {
    this.rest.forEach(({ bone, q }, j) => {
      const i = Math.floor(j / 3), k = j % 3, c = f[i]!;
      bone.quaternion.copy(q);
      if (k === 0) bone.quaternion.multiply(Q1.setFromAxisAngle(Z, c[3]!));
      bone.quaternion.multiply(Q1.setFromAxisAngle(X, c[k]! + (i === 1 && k > 0 ? trigger * 0.16 : 0)));
    });
  }
  /** Kierunek przedramienia: do łokcia `elbow` (układ rodzica ręki), z ograniczeniem zgięcia nadgarstka. */
  aim(elbow: THREE.Vector3): void {
    const h = this.hand, d = V1.copy(elbow).sub(V2.copy(this.forearm.position).applyQuaternion(h.quaternion).add(h.position)).applyQuaternion(Q1.copy(h.quaternion).invert()).normalize();
    const a = d.angleTo(this.restDir);
    if (a > WRIST_MAX) { V3.crossVectors(this.restDir, d).normalize(); d.copy(this.restDir).applyAxisAngle(V3, WRIST_MAX); }
    const y = d.negate(), x = V2.set(1, 0, 0).addScaledVector(y, -y.x).normalize();
    this.forearm.quaternion.setFromRotationMatrix(M1.makeBasis(x, y, V3.crossVectors(x, y)));
  }
}

const tmpA = new THREE.Vector3(), tmpB = new THREE.Vector3(), qa = new THREE.Quaternion(), qb = new THREE.Quaternion();

/** Ręce gracza trzymające broń: prawa na chwycie, lewa według `ViewAnim.leftHand`. Lewa to ta sama siatka w odbiciu. */
export class Hands {
  readonly group = new THREE.Group();
  private right: Arm | null = null;
  private left: Arm | null = null;
  private mirror = new THREE.Group();
  /** Granat w lewej dłoni. */
  private grenade = grenadeMesh();
  /** Nabój strzelby niesiony w palcach. */
  private shell: THREE.Group;
  /** Przekształcenie przedmiotu trzymanego w lewej ręce względem jego położenia w pozie docelowej (układ broni). */
  readonly carry = new THREE.Matrix4();

  constructor(onNote?: (m: string) => void) {
    this.mirror.scale.x = -1;
    this.group.add(this.mirror);
    this.shell = shotShell();
    this.shell.visible = false;
    this.group.add(this.shell);
    this.grenade.group.visible = false;
    this.grenade.group.matrixAutoUpdate = false;
    this.group.add(this.grenade.group);
    const load = (then: (o: THREE.Object3D) => void) => new GLTFLoader().load(FILE, (g) => then(g.scene), undefined, () => onNote?.(`ręce: brak ${FILE}`));
    load((o) => { this.right = new Arm(o); this.group.add(o); });
    load((o) => { this.left = new Arm(o); this.mirror.add(o); onNote?.("ręce: wczytano"); });
  }

  /**
   * `toView`: układ broni → kamera (łokcie są w układzie kamery). `mix`: poza lewej ręki z przesunięciami (m, układ broni) od części, które trzyma. `ads` 0–1: przy celowaniu łokcie są niżej (rękawy nie zasłaniają widoku).
   */
  update(weapon: string, toView: THREE.Matrix4, mix: HandMix, offA: readonly number[], offB: readonly number[], trigger: number, shell: boolean, ads: number, thrown: ThrowFrame | null = null): void {
    const p = HAND_POSES[weapon];
    this.group.visible = !!p?.right && !!p.hold;
    this.grenade.group.visible = false;
    if (!p?.right || !p.hold) return;
    const inv = M2.copy(toView).invert();
    if (this.right) {
      const a = this.right;
      a.hand.position.fromArray(p.right.at);
      a.hand.quaternion.fromArray(p.right.q);
      a.fingers(p.right.fingers, trigger);
      a.aim(tmpA.set(0.2 + 0.02 * ads, -0.33 - 0.19 * ads, -0.12 * ads).applyMatrix4(inv));
    }
    const A = p[mix.a] ?? p.shell ?? p.mag ?? p.hold, B = p[mix.b] ?? p.shell ?? p.mag ?? p.hold, k = mix.k; // „pouch” to poza niesionego przedmiotu niżej
    // Lewa ręka w odbiciu: przesunięcia w x zmieniają znak, bo grupa ma skalę −1.
    tmpA.set(A.at[0] - offA[0]!, A.at[1] + offA[1]!, A.at[2] + offA[2]!);
    tmpB.set(B.at[0] - offB[0]!, B.at[1] + offB[1]!, B.at[2] + offB[2]!);
    // Łuk odsuwający dłoń od broni w połowie drogi.
    const arc = Math.sin(Math.PI * k) * Math.min(0.05, tmpA.distanceTo(tmpB) * 0.25);
    const at = tmpA.lerp(tmpB, k);
    at.x += arc; at.y -= arc * 0.6;
    qa.fromArray(A.q).slerp(qb.fromArray(B.q), k);
    // Rzut granatem: dłoń przechodzi z broni na granat, którego położenie jest dane w układzie kamery.
    const G = thrown ? HAND_POSES.grenade?.hold : undefined;
    if (thrown && G) {
      const q = thrown.pose;
      M4.compose(tmpB.set(q.x, q.y, q.z), qb.setFromEuler(E1.set(q.pitch, q.yaw, q.roll, "YXZ")), ONE).premultiply(inv);
      const g = this.grenade;
      g.group.visible = thrown.held;
      g.group.matrix.copy(M4);
      g.ring.visible = thrown.pinned;
      M1.copy(M_FLIP).multiply(M4).multiply(M_FLIP).multiply(M3.compose(tmpB.fromArray(G.at), qb.fromArray(G.q), ONE)).decompose(tmpB, qb, V4);
      at.lerp(tmpB, thrown.mix);
      qa.slerp(qb, thrown.mix);
    }
    if (this.left) {
      const a = this.left;
      a.hand.position.copy(at);
      a.hand.quaternion.copy(qa);
      const open = Math.sin(Math.PI * k) * 0.45;
      if (thrown && G) {
        const m = thrown.mix, o = 1 - 0.75 * thrown.open;
        a.fingers(A.fingers.map((c, i) => c.map((v, j) => v + (G.fingers[i]![j]! * (j < 3 ? o : 1) - v) * m)));
      } else a.fingers(A.fingers.map((c, i) => c.map((v, j) => (v + (B.fingers[i]![j]! - v) * k) * (j < 3 ? 1 - open : 1))));
      a.aim(tmpB.set(-0.16 - 0.06 * ads, -0.46 - 0.06 * ads, -0.22 + 0.04 * ads).applyMatrix4(inv).multiply(FLIP));
    }
    // Przedmiot w ręce: ruch dłoni względem pozy, w której przedmiot leży na swoim miejscu.
    const g = p[mix.hold ?? "hold"] ?? p.hold;
    M1.compose(at, qa, ONE).multiply(M3.compose(tmpB.fromArray(g.at), qb.fromArray(g.q), ONE).invert());
    this.carry.copy(M_FLIP).multiply(M1).multiply(M_FLIP);
    this.shell.visible = shell;
    if (shell) { this.shell.matrixAutoUpdate = false; this.shell.matrix.copy(this.carry).multiply(SHELL_AT); }
  }
}
const E1 = new THREE.Euler(), V4 = new THREE.Vector3(), M4 = new THREE.Matrix4();
const FLIP = new THREE.Vector3(-1, 1, 1), ONE = new THREE.Vector3(1, 1, 1), M2 = new THREE.Matrix4(), M3 = new THREE.Matrix4(), M_FLIP = new THREE.Matrix4().makeScale(-1, 1, 1);
/** Nabój przy oknie ładowania strzelby (pod komorą), dnem do tyłu, lekko uniesiony przodem. */
const SHELL_AT = new THREE.Matrix4().makeTranslation(0, 0.018, 0.2).multiply(new THREE.Matrix4().makeRotationX(0.18));

/** Nabój 12/70: łuska z tworzywa Ø 20,5 mm, mosiężne okucie. */
function shotShell(): THREE.Group {
  const g = new THREE.Group();
  const add = (r: number, len: number, z: number, color: number, metal: number, rough: number) => {
    const m = new THREE.Mesh(new THREE.CylinderGeometry(r, r, len, 20), new THREE.MeshStandardMaterial({ color, metalness: metal, roughness: rough }));
    m.rotation.x = Math.PI / 2; m.position.z = z; m.castShadow = true; m.receiveShadow = true;
    g.add(m);
  };
  add(0.0101, 0.054, -0.008, 0x9c1712, 0, 0.45);
  add(0.0104, 0.016, 0.027, 0xb08d3c, 1, 0.35);
  add(0.0112, 0.0018, 0.0355, 0xb08d3c, 1, 0.35);
  return g;
}

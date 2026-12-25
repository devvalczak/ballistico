/**
 * Gospodarz fizyki brył w workerze (docs/PHYSICS-WORKER.md, F1): `FragmentSystem` bez siatek na lustrze pola świata. Przyjmuje polecenia
 * (`PhysCmd`) w kolejności nadejścia, a po poleceniu `step` zwraca zdarzenia i pozy (`PhysStepResult`). Bez DOM: działa w workerze
 * (`physworker.ts`) i w testach w tym samym wątku (`tests/physworker.test.ts`).
 */
import * as THREE from "three";
import type { Material } from "../core";
import { FragmentSystem } from "./fragments";
import { fieldFromSnapshot } from "../world/scanjob";
import type { DensityField } from "../world/field";
import { applyRegion, fragFromMsg, fragToMsg, fragTransfer, regionOf, type PhysCmd, type PhysEvt, type PhysStepResult } from "./physproto";

export class PhysicsHost {
  sys: FragmentSystem | null = null;
  field: DensityField | null = null;
  private events: PhysEvt[] = [];
  /** Ciała dodane poleceniem z wątku głównego: on je już ma, więc zdarzenie „dodane” nie wraca. */
  private quiet = false;
  private viewer = new THREE.Vector3();

  constructor(private materials: Map<string, Material>) {}

  /** Wykonuje polecenie; dla `step` zwraca wynik kroku, dla reszty null. `transfer` zbiera bufory do przeniesienia z wynikiem. */
  handle(cmd: PhysCmd, transfer?: ArrayBuffer[]): PhysStepResult | null {
    switch (cmd.t) {
      case "init": {
        this.field = fieldFromSnapshot(cmd.field);
        const sys = new FragmentSystem(new THREE.Scene(), new THREE.MeshBasicMaterial(), () => this.field!, (b) => {
          // Udar wyciął teren: wycinek do wątku głównego (jego pole i siatki chunków).
          this.events.push({ t: "field", region: regionOf(this.field!, b) });
        });
        sys.headless = true;
        sys.materials = this.materials;
        sys.stepHz = cmd.stepHz;
        sys.substeps = cmd.substeps;
        sys.stepBudgetMs = cmd.stepBudgetMs;
        sys.setNextId(FragmentSystem.WORKER_ID_BASE);
        sys.hostHooks = {
          added: (b) => { if (!this.quiet) this.events.push({ t: "added", id: b.id, frag: fragToMsg(b.frag), persistent: b.persistent }); },
          removed: (id) => this.events.push({ t: "removed", id }),
          reshaped: (b) => this.events.push({ t: "reshaped", id: b.id, frag: fragToMsg(b.frag) }),
        };
        this.sys = sys;
        this.events = [];
        return null;
      }
      case "set": {
        const sys = this.sys!;
        if (cmd.stepHz !== undefined) sys.stepHz = cmd.stepHz;
        if (cmd.substeps !== undefined) sys.substeps = cmd.substeps;
        if (cmd.stepBudgetMs !== undefined) sys.stepBudgetMs = cmd.stepBudgetMs;
        return null;
      }
      case "add": {
        this.quiet = true;
        try {
          for (const p of cmd.parts) this.sys!.addWithId(p.id, fragFromMsg(p.frag), new THREE.Vector3(p.v[0], p.v[1], p.v[2]), p.persistent ?? false);
        } finally { this.quiet = false; }
        return null;
      }
      case "kick":
        this.sys!.kick(cmd.id, new THREE.Vector3(...cmd.at), new THREE.Vector3(...cmd.dir), cmd.j);
        return null;
      case "hit": {
        const sys = this.sys!;
        if (!sys.replaceField(cmd.id, fieldFromSnapshot(cmd.field))) return null;
        if (!sys.split(cmd.id, this.materials)) sys.remesh(cmd.id);
        return null;
      }
      case "mass":
        this.sys!.addMass(cmd.id, cmd.dm);
        return null;
      case "remove": {
        // Usunięte w wątku głównym: zdarzenie nie wraca.
        const ev = this.events.length;
        this.sys!.removeBody(cmd.id);
        this.events.length = ev;
        return null;
      }
      case "clear": {
        const ev = this.events.length;
        this.sys!.clear();
        this.events.length = ev;
        return null;
      }
      case "field":
        applyRegion(this.field!, cmd.region);
        return null;
      case "step": {
        const sys = this.sys!;
        if (cmd.viewer) { this.viewer.set(...cmd.viewer); sys.viewer = this.viewer; } else sys.viewer = null;
        const t0 = performance.now();
        sys.update(cmd.dt);
        const stepMs = performance.now() - t0;
        const events = this.events;
        this.events = [];
        const poses = sys.posesPacked();
        if (transfer) {
          transfer.push(poses.buffer as ArrayBuffer);
          for (const e of events) {
            if (e.t === "added" || e.t === "reshaped") fragTransfer(e.frag, transfer);
          }
        }
        return { events, poses, stepMs, stats: null };
      }
    }
  }
}

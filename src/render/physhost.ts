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
import { applyRegion, blastDoneToMsg, fragFromMsg, fragToMsg, fragTransfer, regionOf, type PanelMsg, type PhysCmd, type PhysEvt, type PhysStepResult } from "./physproto";
import { airRoute, blastTransmission, bodiesTransmission } from "../world/blast";
import { AirPanelJob } from "../world/airload";
import { airOverpressurePa } from "../core";
import { CompositeWorld } from "../world/composite";
import { setExtremeSink } from "../core/extremes";

/** Budżet czasu (ms) na krok workera na zadania wybuchu w ciałach (jak `BLAST_STEP_MS` dla pętli `bodyBlasts` w `main.ts`). */
const BLAST_STEP_MS = 3;

export class PhysicsHost {
  sys: FragmentSystem | null = null;
  field: DensityField | null = null;
  private events: PhysEvt[] = [];
  /** Ciała dodane poleceniem z wątku głównego: on je już ma, więc zdarzenie „dodane” nie wraca. */
  private quiet = false;
  private viewer = new THREE.Vector3();
  /** Zadania wybuchu w ciałach (`FragmentSystem.blast` z `defer`), w plastrach przed każdym krokiem. */
  private blastJobs: Array<() => void | false> = [];
  private bodiesOnly: CompositeWorld | null = null;
  /** Analizy paneli pod falą, po plastrze na zmianę: bliskie panele każdego wybuchu są gotowe, zanim skończy się dalekie przeglądanie poprzednich. */
  private panelJobs: Array<{ bid: number; job: AirPanelJob; hits: number; bends: number; ms: number }> = [];
  private wantStats = false;
  /** Raporty udaru już wysłane (dziennik `impactLog` w workerze trzyma ostatnie 20). */
  private sentImpacts = new WeakSet<object>();
  /** Obszary belek i sumy impulsów styków w nich od ostatniego kroku (`sink`). */
  private sinkBoxes: number[] = [];
  private sinkAcc: number[] = [];
  /** Rozsypanie w pył (`onDissolve`) tuż przed usunięciem: dołączane do zdarzenia `removed`. */
  private dissolving: { at: [number, number, number]; mass: number; materialIdx: number } | null = null;

  /** Przepuszczalność dla fali: teren lustra i ciała (ta sama funkcja co `blastShield` w `main.ts`). */
  private shield(energyJ: number): (a: THREE.Vector3, b: THREE.Vector3, self?: number) => number {
    return (a, b, self) => {
      const t = blastTransmission(this.field!, this.materials, a, b, energyJ);
      return this.sys!.count === 0 ? t : bodiesTransmission(this.bodiesOnly!, this.materials, a, b, energyJ, t, self);
    };
  }

  /** `captureExtremes`: ekstrema z tego wątku idą zdarzeniami do wątku głównego (tylko w workerze; w testach ujście zostaje bez zmian). */
  constructor(private materials: Map<string, Material>, private captureExtremes = false) {}

  /** Wykonuje polecenie; dla `step` zwraca wynik kroku, dla reszty null. `transfer` zbiera bufory do przeniesienia z wynikiem. */
  handle(cmd: PhysCmd, transfer?: ArrayBuffer[]): PhysStepResult | null {
    return this.run(cmd, transfer) ?? null;
  }

  /** Jest analiza paneli do policzenia (nie czeka na otwory). */
  get panelsPending(): boolean { return this.panelJobs.some((j) => !j.job.blocked); }
  /** Plaster analizy paneli: następny wybuch w kolejce przez `budgetMs`; zwraca nowe wyniki albo null, gdy ich jeszcze nie ma. */
  panelSlice(budgetMs: number, transfer?: ArrayBuffer[]): PanelMsg | null {
    const i = this.panelJobs.findIndex((j) => !j.job.blocked);
    if (i < 0) return null;
    const run = this.panelJobs.splice(i, 1)[0]!, job = run.job, t0 = performance.now();
    const out = (hits: PanelMsg["hits"], done: boolean, error?: string): PanelMsg => ({ bid: run.bid, hits, bends: job.bends.slice(run.bends), done, panels: job.panels, rooms: done ? job.rooms : [], ms: run.ms, evalMs: job.evalMs, error });
    try {
      job.step(budgetMs);
      const hits = job.hits.slice(run.hits).map((h) => { const nodes = h.nodes(); if (nodes) transfer?.push(nodes.buffer as ArrayBuffer); return { ...h, nodes }; });
      run.ms += performance.now() - t0;
      if (hits.length === 0 && job.bends.length === run.bends && !job.done) { this.panelJobs.push(run); return null; }
      const msg = out(hits, job.done);
      run.hits = job.hits.length; run.bends = job.bends.length;
      if (!job.done) this.panelJobs.push(run);
      return msg;
    } catch (e) {
      return out([], true, String((e as Error)?.stack ?? e)); // analizę z błędem porzucamy
    }
  }

  private run(cmd: PhysCmd, transfer?: ArrayBuffer[]): PhysStepResult | null | undefined {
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
          removed: (id) => {
            const d = this.dissolving;
            this.dissolving = null;
            this.events.push(d ? { t: "removed", id, dissolved: d } : { t: "removed", id });
          },
          reshaped: (b) => this.events.push({ t: "reshaped", id: b.id, frag: fragToMsg(b.frag) }),
        };
        sys.onDissolve = (at, mass, materialIdx) => { this.dissolving = { at: [at.x, at.y, at.z], mass, materialIdx }; };
        sys.onJointBreak = (at, materialIdx) => this.events.push({ t: "jointBreak", at: [at.x, at.y, at.z], materialIdx });
        // Zrzut do odtworzenia z workera: gotowy obiekt wraca zdarzeniem (crashlog zapisuje go w wątku głównym).
        sys.onReplay = (dump) => { void dump.then((d) => this.events.push({ t: "replay", dump: d })); };
        if (this.captureExtremes) setExtremeSink((e) => this.events.push({ t: "extreme", ...e }));
        this.sinkBoxes = []; this.sinkAcc = [];
        this.sys = sys;
        this.bodiesOnly = new CompositeWorld({ raycast: () => null }, () => sys.bodyPoses());
        this.events = [];
        this.blastJobs = [];
        this.panelJobs = [];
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
        if (cmd.blast) {
          const c = new THREE.Vector3(...cmd.blast.c), sh = this.shield(cmd.blast.energyJ);
          for (const p of cmd.parts) this.sys!.blastPush(p.id, c, cmd.blast.energyJ, sh);
        }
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
        this.blastJobs = [];
        const ev = this.events.length;
        this.sys!.clear();
        this.events.length = ev;
        return null;
      }
      case "field":
        applyRegion(this.field!, cmd.region);
        return null;
      case "tether":
        this.sys!.addTetheredWithId(cmd.id, cmd.chainId, fragFromMsg(cmd.frag), {
          anchor: { x: cmd.anchor[0], y: cmd.anchor[1], z: cmd.anchor[2] }, length: cmd.length, attach: { x: cmd.attach[0], y: cmd.attach[1], z: cmd.attach[2] }, probe: cmd.probe,
        });
        return null;
      case "hinge":
        this.sys!.addHingedWithId(cmd.id, fragFromMsg(cmd.frag), cmd.spec);
        return null;
      case "chainHit":
        this.sys!.applyChainHit(cmd.chainId, cmd.seg, cmd.broke, cmd.kick, cmd.imp);
        return null;
      case "sink": {
        const boxes = cmd.boxes;
        this.sinkBoxes = boxes;
        this.sinkAcc = new Array(boxes.length / 6).fill(0);
        this.sys!.contactSink = boxes.length === 0 ? null : (x, y, z, imp) => {
          for (let i = 0; i < this.sinkAcc.length; i++) {
            const o = i * 6;
            if (x >= boxes[o]! && x <= boxes[o + 1]! && y >= boxes[o + 2]! && y <= boxes[o + 3]! && z >= boxes[o + 4]! && z <= boxes[o + 5]!) this.sinkAcc[i]! += imp;
          }
        };
        return null;
      }
      case "panels": {
        const c = { x: cmd.c[0], y: cmd.c[1], z: cmd.c[2] }, E = cmd.energyJ, sh = this.shield(E) as (a: typeof c, b: typeof c) => number;
        const job = new AirPanelJob(this.field!, this.materials, c, E, (to) => airRoute(sh, c, to, (len) => airOverpressurePa(E, len))).awaitOpenings();
        this.panelJobs.push({ bid: cmd.bid, job, hits: 0, bends: 0, ms: 0 });
        return null;
      }
      case "panelOpenings":
        this.panelJobs.find((j) => j.bid === cmd.bid)?.job.setOpenings(cmd.list);
        return null;
      case "stats":
        this.wantStats = true;
        return null;
      case "blast": {
        // Bez budżetu kroków (testy) całość od razu, jak `blast` bez `defer`: wynik nie zależy od szybkości maszyny.
        const sys = this.sys!, defer = sys.stepBudgetMs < Infinity, bid = cmd.bid;
        const jobs = sys.blast(new THREE.Vector3(...cmd.c), cmd.energyJ, this.materials, this.shield(cmd.energyJ), defer, {
          sourceRadiusM: cmd.sourceRadiusM,
          onDone: (d) => this.events.push({ t: "blastDone", bid, d: blastDoneToMsg(d) }),
        });
        this.blastJobs.push(...jobs);
        return null;
      }
      case "step": {
        const sys = this.sys!;
        if (cmd.viewer) { this.viewer.set(...cmd.viewer); sys.viewer = this.viewer; } else sys.viewer = null;
        const t0 = performance.now();
        while (this.blastJobs.length > 0 && performance.now() - t0 < BLAST_STEP_MS) {
          if (this.blastJobs[0]!() !== false) this.blastJobs.shift();
        }
        sys.update(cmd.dt);
        const stepMs = performance.now() - t0;
        for (const rep of sys.impactLog) if (!this.sentImpacts.has(rep)) { this.sentImpacts.add(rep); this.events.push({ t: "impact", report: rep }); }
        const events = this.events;
        this.events = [];
        const poses = sys.posesPacked();
        if (transfer) {
          transfer.push(poses.buffer as ArrayBuffer);
          for (const e of events) {
            if (e.t === "added" || e.t === "reshaped") fragTransfer(e.frag, transfer);
          }
        }
        const stats = this.wantStats ? sys.takePhysStats() : null;
        this.wantStats = false;
        const sink = this.sinkAcc.length > 0 ? this.sinkAcc : undefined;
        if (sink) this.sinkAcc = new Array(sink.length).fill(0);
        const chains = sys.chainStates();
        if (transfer) for (const c of chains) transfer.push(c.pos.buffer as ArrayBuffer, c.broken.buffer as ArrayBuffer);
        return { events, poses, stepMs, stats, clock: sys.clock, slowdown: sys.slowdown, chains, sink };
      }
    }
  }
}

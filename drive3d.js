// Drive a unit around and shoot targets
import * as THREE from "three";
import { Unit, pick } from "./unit3d.js";
import { fireAt, weaponIn } from "./weapons3d.js";
import { DUST } from "./stage3d.js";

const TARGETS = { USA: ["Humvee", "CrusaderTank", "Ambulance", "AmericaPatriotBattery"], China: ["BattleMasterTank", "SupplyTruck", "DragonTank", "ChinaBunker"], GLA: ["Technical", "ScorpionTank", "RadarVan", "QuadCannon"] };
const HIT = { bullet: 9, shell: 36, missile: 45, laser: 50, stream: 14, bomb: 100, throw: 40, melee: 50 };
const KEYS = { KeyW: [0, -1], ArrowUp: [0, -1], KeyS: [0, 1], ArrowDown: [0, 1], KeyA: [-1, 0], ArrowLeft: [-1, 0], KeyD: [1, 0], ArrowRight: [1, 0] };
const angle = a => Math.atan2(Math.sin(a), Math.cos(a));

export class Drive {
  constructor({ stage, effects, unit, faction, play, hud, stick, rulesOf, onEnd, place, night, teams }) {
    Object.assign(this, { stage, effects, unit, play, hud, stick, onEnd, keys: new Set(), push: new THREE.Vector2(), aim: new THREE.Vector3(60, 0, 0), targets: [], time: 0, speed: 0, zoom: 1, alive: true });
    this.how = unit.rules.go.how;
    this.flies = ["jet", "heli"].includes(this.how);
    this.height = this.flies ? 34 : 0;
    this.weapon = weaponIn(unit);
    if (this.weapon?.k === "boom") this.weapon = null;
    this.listen();
    this.ready = this.place(faction, rulesOf, place, night, teams);
  }
  async place(faction, rulesOf, place, night, teams) {
    if (!this.weapon) { this.hud.textContent = ""; return; }
    const other = Object.keys(TARGETS).filter(f => f !== faction), list = Array.from({ length: 8 }, (_, i) => other[i % 2]).map((f, i) => [f, TARGETS[f][(i >> 1) % 4]]);
    await Promise.all(list.map(async ([f, code], i) => {
      const rules = (await rulesOf(code))[0];
      if (!this.alive) return;
      const t = new Unit(rules, { team: teams[f], place }), a = i / list.length * 6.28 + Math.random() * .5, far = 110 + Math.random() * 150;
      t.night = night;
      t.group.position.set(Math.cos(a) * far, 0, Math.sin(a) * far);
      t.group.rotation.y = Math.random() * 6.28;
      await t.setUpgrades([]);
      if (!this.alive) return t.dispose();
      this.stage.scene.add(t.group);
      t.frame(0);
      t.size = t.measure().getSize(new THREE.Vector3());
      Object.assign(t, { health: 100, radius: Math.max(t.size.x, t.size.z) * .45, name: code });
      t.preload();
      this.targets.push(t);
    }));
    this.total = this.targets.length;
    this.count();
  }
  count() {
    const left = this.targets.filter(t => t.health > 0).length;
    this.hud.textContent = `${left} of ${this.total} targets left`;
    if (!left && this.total && !this.won) {
      this.won = true;
      const s = Math.round(this.time);
      this.hud.textContent = `All targets destroyed in ${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
    }
  }

  listen() {
    const on = (target, type, f, o) => { target.addEventListener(type, f, o); return () => target.removeEventListener(type, f, o); };
    const canvas = this.stage.renderer.domElement, ray = new THREE.Raycaster(), floor = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
    this.look = e => {
      const r = canvas.getBoundingClientRect();
      this.pointer = [(e.clientX - r.left) / r.width * 2 - 1, 1 - (e.clientY - r.top) / r.height * 2];
    };
    this.trace = () => {
      if (!this.pointer) return;
      ray.setFromCamera(new THREE.Vector2(...this.pointer), this.stage.camera);
      const at = ray.ray.intersectPlane(floor, new THREE.Vector3());
      if (at) this.aim.copy(at);
    };
    const knob = this.stick.firstElementChild, steer = e => {
      const r = this.stick.getBoundingClientRect(), x = (e.clientX - r.left) / r.width * 2 - 1, y = (e.clientY - r.top) / r.height * 2 - 1, n = Math.max(1, Math.hypot(x, y));
      this.push.set(x / n, y / n);
      knob.style.translate = `${x / n * 34}px ${y / n * 34}px`;
    };
    const release = () => { this.push.set(0, 0); knob.style.translate = ""; };
    this.off = [
      on(window, "keydown", e => {
        if (e.target.closest?.("input, select") || e.metaKey || e.ctrlKey) return;
        if (e.code === "Space") { e.preventDefault(); this.firing = true; }
        if (e.code === "Escape") this.onEnd();
        if (KEYS[e.code]) { e.preventDefault(); this.keys.add(e.code); }
      }),
      on(window, "keyup", e => { this.keys.delete(e.code); if (e.code === "Space") this.firing = false; }),
      on(window, "blur", () => { this.keys.clear(); this.firing = false; }),
      on(canvas, "pointermove", this.look),
      on(canvas, "pointerdown", e => { this.look(e); this.firing = true; }),
      on(window, "pointerup", () => this.firing = false),
      on(window, "pointercancel", () => this.firing = false),
      on(canvas, "wheel", e => { e.preventDefault(); this.zoom = THREE.MathUtils.clamp(this.zoom * Math.exp(e.deltaY * .001), .55, 1.8); }, { passive: false }),
      on(this.stick, "pointerdown", e => { e.stopPropagation(); this.stick.setPointerCapture(e.pointerId); steer(e); }),
      on(this.stick, "pointermove", e => this.stick.hasPointerCapture(e.pointerId) && steer(e)),
      on(this.stick, "pointerup", release), on(this.stick, "pointercancel", release)
    ];
  }

  step(dt) {
    const { unit } = this, { group } = unit, go = unit.rules.go;
    if (!this.won && this.total) this.time += dt;
    const want = this.push.clone();
    for (const k of this.keys) want.add(new THREE.Vector2(...KEYS[k]));
    // Faster than in the game, so it's fun to drive
    const top = Math.max(26, Math.min(95, go.speed * 1.3)), moving = want.length() > .15, size = Math.max(unit.size.x, unit.size.z);
    let turn = 0;
    if (moving) {
      const off = angle(Math.atan2(-want.y, want.x) - group.rotation.y), rate = THREE.MathUtils.degToRad(Math.max(110, go.turn)) * dt;
      turn = THREE.MathUtils.clamp(off, -rate, rate);
      group.rotation.y += turn;
      // Slow down for sharp turns, as the game's tanks do
      const goal = top * Math.min(1, want.length()) * Math.max(this.how === "jet" ? .6 : 0, Math.cos(off));
      this.speed += (goal - this.speed) * Math.min(1, dt * 3.5);
    } else this.speed *= Math.exp(-(this.how === "jet" ? .8 : 4) * dt);
    if (Math.abs(this.speed) < .3) this.speed = 0;
    unit.speed = this.speed;
    unit.steer += (THREE.MathUtils.clamp(turn / (dt || 1) * .5, -1, 1) - unit.steer) * Math.min(1, dt * 8);
    group.position.x += Math.cos(group.rotation.y) * this.speed * dt;
    group.position.z -= Math.sin(group.rotation.y) * this.speed * dt;
    for (const t of this.targets) {
      // You can't drive through things, apart from over them
      const x = group.position.x - t.group.position.x, z = group.position.z - t.group.position.z, d = Math.hypot(x, z), gap = t.radius + size * .4;
      if (!this.flies && t.health > 0 && d < gap && d > .01) { group.position.x += x / d * (gap - d); group.position.z += z / d * (gap - d); }
    }
    group.position.y += (this.height - group.position.y) * Math.min(1, dt * 1.5);
    group.rotation.x = 0;
    if (this.flies) unit.body.rotation.x = -Math.PI / 2 - unit.steer * .35;

    const action = this.busy ? "attack" : this.speed > 2 ? "move" : "idle";
    if (unit.action !== action && (!this.busy || this.speed < 2 || this.how !== "walk")) { unit.action = action; unit.update(); }
    if (moving && !this.going) this.play(unit.rules.snd?.go && pick(unit.rules.snd.go), .5);
    this.going = moving;

    this.trace();
    const to = this.aim, bearing = Math.atan2(-(to.z - group.position.z), to.x - group.position.x);
    if (unit.hasTurret()) {
      const off = angle(bearing - group.rotation.y - unit.turret), rate = dt * 3.2;
      unit.turret = angle(unit.turret + THREE.MathUtils.clamp(off, -rate, rate));
      this.lined = Math.abs(off) < .25;
    } else {
      this.lined = true;
      // Soldiers and fixed guns turn to face the target when standing still
      if (this.firing && !moving) group.rotation.y += THREE.MathUtils.clamp(angle(bearing - group.rotation.y), -dt * 5, dt * 5);
    }
    if (this.firing && this.weapon && !this.busy && this.lined) this.shoot();

    if (this.speed > 8 && !this.flies && this.how !== "walk" && Math.random() < dt * 22) {
      const back = new THREE.Vector3(-size * .45, 1, (Math.random() - .5) * size * .5);
      this.effects.dust(group.localToWorld(back), size * .22, DUST[this.stage.place]);
    }
    for (const t of this.targets) {
      t.frame(dt);
      if (t.health <= 50 && Math.random() < dt * (t.health <= 0 ? 7 : 4)) this.effects.leak(t.group.position.clone().setY(t.size.y * .7), t.health <= 0 && Math.random() < .5 ? "fire" : "smoke", t.radius * .5);
    }
    this.stage.follow(group.position, 150);
    const far = (this.flies ? 250 : this.how === "walk" ? 120 : 190) * this.zoom * Math.max(1, 1.15 / this.stage.camera.aspect);
    this.stage.camera.position.lerp(new THREE.Vector3(group.position.x, far * .78, group.position.z + far * .72), this.settled ? Math.min(1, dt * 5) : 1);
    this.settled = true;
    this.gaze ??= group.position.clone();
    this.gaze.lerp(group.position.clone().setY(this.height * .5), Math.min(1, dt * 6));
    this.stage.camera.lookAt(this.gaze);
  }

  // Lock on to a target under the pointer, otherwise shoot at the ground there
  point() {
    const from = this.unit.group.position, near = this.targets.filter(t => t.health > 0 && t.group.position.distanceTo(this.aim) < t.radius + 9)[0];
    const at = near ? near.group.position.clone().setY(near.size.y * .45) : this.aim.clone().setY(.5), reach = Math.max(90, Math.min(220, this.weapon.range * 1.2));
    const flat = at.clone().sub(from).setY(0);
    return flat.length() > reach ? from.clone().add(flat.setLength(reach)).setY(at.y) : at;
  }
  async shoot() {
    this.busy = true;
    const w = this.weapon;
    await fireAt({ unit: this.unit, weapon: w, aim: () => this.point(), effects: this.effects, play: this.play, alive: () => this.alive, hit: (at, _, r) => this.hit(at, r, HIT[w.k] || 30) });
    setTimeout(() => this.busy = false, Math.min(1100, Math.max(160, w.reload || w.gap || 300)));
  }
  hit(at, radius, amount) {
    if (!this.alive) return;
    for (const t of this.targets) {
      if (t.health <= 0 || Math.hypot(at.x - t.group.position.x, at.z - t.group.position.z) > t.radius + radius) continue;
      const before = t.health;
      t.health -= amount;
      if (t.health <= 0) {
        this.effects.explosion(t.group.position.clone(), Math.max(9, t.radius * 1.3));
        this.play(t.rules.snd?.die && pick(t.rules.snd.die), .8, "tank");
        t.damage = 2;
        t.burn(1);
        t.update();
        this.count();
      } else if (before > 50 && t.health <= 50) { t.damage = 1; t.update(); }
    }
  }
  stop() {
    this.alive = false;
    this.off.forEach(f => f());
    this.targets.forEach(t => t.dispose());
    this.stick.firstElementChild.style.translate = "";
    const { unit } = this;
    unit.body.rotation.x = -Math.PI / 2;
    unit.group.position.set(0, 0, 0);
    unit.group.rotation.set(0, 0, 0);
    Object.assign(unit, { speed: 0, steer: 0, turret: 0, action: "idle" });
    unit.update();
  }
}

// Drive a unit around and shoot targets
import * as THREE from "three";
import { Unit, pick } from "./unit3d.js";
import { fireAt, modesOf, upgradesFor, weaponOf } from "./weapons3d.js";
import { DUST } from "./stage3d.js";

const TARGETS = { USA: ["Humvee", "CrusaderTank", "Ambulance", "AmericaPatriotBattery"], China: ["BattleMasterTank", "SupplyTruck", "DragonTank", "ChinaBunker"], GLA: ["Technical", "ScorpionTank", "RadarVan", "QuadCannon"] };
const SOLDIERS = { USA: ["Ranger", "Ranger", "MissileDefender"], China: ["RedGuard", "RedGuard", "TankHunter"], GLA: ["Rebel", "Rebel", "RPGTrooper"] };
const HIT = { bullet: 9, shell: 36, missile: 45, laser: 50, stream: 14, bomb: 100, throw: 40, melee: 50 };
// Against soldiers
const HIT_SOLDIER = { bullet: 34, shell: 100, missile: 100, laser: 100, stream: 50, bomb: 100, throw: 100, melee: 100 };
const RADAR = 280;
// Forwards or back, then left or right, as the unit sees it
const KEYS = { KeyW: [0, 1], ArrowUp: [0, 1], KeyS: [0, -1], ArrowDown: [0, -1], KeyA: [1, 0], ArrowLeft: [1, 0], KeyD: [-1, 0], ArrowRight: [-1, 0] };
const angle = a => Math.atan2(Math.sin(a), Math.cos(a));

export class Drive {
  constructor({ stage, effects, unit, code, faction, play, hud, stick, radar, rulesOf, onEnd, onMode, place, night, teams }) {
    Object.assign(this, { stage, effects, unit, play, hud, stick, radar, onEnd, onMode, yaw: 0, keys: new Set(), push: new THREE.Vector2(), aim: new THREE.Vector3(60, 0, 0), targets: [], time: 0, speed: 0, zoom: 1, alive: true });
    this.how = unit.rules.go.how;
    this.flies = ["jet", "heli"].includes(this.how);
    this.height = this.flies ? 34 : 0;
    this.modes = modesOf(code, unit).filter(m => m.weapon.k !== "boom");
    this.mode = this.modes[0];
    this.weapon = this.mode && weaponOf(unit, this.mode);
    this.listen();
    this.ready = this.place(faction, rulesOf, place, night, teams);
  }
  async place(faction, rulesOf, place, night, teams) {
    if (!this.weapon) { this.hud.textContent = ""; return; }
    const other = Object.keys(TARGETS).filter(f => f !== faction), list = Array.from({ length: 8 }, (_, i) => other[i % 2]).map((f, i) => [f, TARGETS[f][(i >> 1) % 4]]);
    const spots = list.map(([f, code], i) => {
      const a = i / list.length * 6.28 + Math.random() * .5, far = 110 + Math.random() * 150;
      return [f, code, Math.cos(a) * far, Math.sin(a) * far];
    });
    // Four squads of three soldiers, in the gaps between the vehicles
    for (let i = 0; i < 4; i++) {
      const a = (i * 2 + .75) / 8 * 6.28 + Math.random() * .3, far = 75 + Math.random() * 110, f = other[i % 2];
      SOLDIERS[f].forEach((code, n) => spots.push([f, code, Math.cos(a) * far + Math.cos(n * 2.1) * 8, Math.sin(a) * far + Math.sin(n * 2.1) * 8]));
    }
    await Promise.all(spots.map(async ([f, code, x, z]) => {
      const rules = (await rulesOf(code))[0];
      if (!this.alive) return;
      const t = new Unit(rules, { team: teams[f], place });
      t.night = night;
      t.group.position.set(x, 0, z);
      t.group.rotation.y = Math.random() * 6.28;
      await t.setUpgrades([]);
      if (!this.alive) return t.dispose();
      this.stage.scene.add(t.group);
      t.frame(0);
      t.size = t.measure().getSize(new THREE.Vector3());
      Object.assign(t, { health: 100, radius: Math.max(t.size.x, t.size.z) * .45, name: code, soldier: rules.go?.how === "walk", home: t.group.position.clone(), rest: Math.random() * 5 });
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
      this.moved = true;
    };
    this.trace = () => {
      if (!this.pointer) return;
      ray.setFromCamera(new THREE.Vector2(...this.pointer), this.stage.camera);
      const at = ray.ray.intersectPlane(floor, new THREE.Vector3());
      if (at) this.aim.copy(at);
      this.moved = false;
    };
    const knob = this.stick.firstElementChild, steer = e => {
      const r = this.stick.getBoundingClientRect(), x = (e.clientX - r.left) / r.width * 2 - 1, y = (e.clientY - r.top) / r.height * 2 - 1, n = Math.max(1, Math.hypot(x, y));
      this.push.set(-x / n, -y / n);
      knob.style.translate = `${x / n * 34}px ${y / n * 34}px`;
    };
    const release = () => { this.push.set(0, 0); knob.style.translate = ""; };
    this.off = [
      on(window, "keydown", e => {
        if (e.target.closest?.("input, select") || e.metaKey || e.ctrlKey) return;
        if (e.code === "Space") { e.preventDefault(); this.firing = true; }
        if (e.code === "Escape") this.onEnd();
        if (/^Digit[1-9]$/.test(e.code)) this.setMode(+e.code[5] - 1);
        if (e.code === "KeyQ" && !e.repeat) this.setMode((this.modes.indexOf(this.mode) + 1) % this.modes.length);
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

  // Switches weapon, adding the upgrade it needs
  async setMode(i) {
    const mode = this.modes[i];
    if (!mode || mode === this.mode) return;
    this.mode = mode;
    this.onMode();
    await this.unit.setUpgrades(upgradesFor(this.unit, mode));
    if (this.mode === mode) this.weapon = weaponOf(this.unit, mode);
  }

  step(dt) {
    const { unit } = this, { group } = unit, go = unit.rules.go;
    if (!this.won && this.total) this.time += dt;
    const want = this.push.clone();
    for (const k of this.keys) want.add(new THREE.Vector2(...KEYS[k]));
    want.clampScalar(-1, 1);
    // Faster than in the game, so it's fun to drive
    const top = Math.max(26, Math.min(95, go.speed * 1.3)), moving = Math.abs(want.y) > .15 || Math.abs(want.x) > .15, size = Math.max(unit.size.x, unit.size.z);
    const reverse = { jet: 0, walk: .6 }[this.how] ?? .5, gas = Math.abs(want.y) > .15 ? want.y : 0;
    let turn = 0;
    if (Math.abs(want.x) > .15) {
      // Wheels steer the other way in reverse, like a car
      const back = this.how === "wheels" && this.speed < -3 ? -1 : 1;
      turn = want.x * back * THREE.MathUtils.degToRad(THREE.MathUtils.clamp(go.turn, 75, 130)) * dt;
      group.rotation.y += turn;
    }
    const goal = top * (gas < 0 ? gas * reverse : gas) * (1 - Math.abs(want.x) * .25);
    this.speed += (goal - this.speed) * (1 - Math.exp(-(gas ? 3.5 : this.how === "jet" ? .8 : 4) * dt));
    if (Math.abs(this.speed) < .3) this.speed = 0;
    unit.speed = this.speed;
    unit.steer += (THREE.MathUtils.clamp(turn / (dt || 1) * .5, -1, 1) - unit.steer) * Math.min(1, dt * 8);
    group.position.x += Math.cos(group.rotation.y) * this.speed * dt;
    group.position.z -= Math.sin(group.rotation.y) * this.speed * dt;
    for (const t of this.targets) {
      // You can't drive through things, apart from over them
      const x = group.position.x - t.group.position.x, z = group.position.z - t.group.position.z, d = Math.hypot(x, z), gap = t.radius + size * .4;
      if (t.soldier) {
        // Vehicles run soldiers over, as in the game
        if (!this.flies && this.how !== "walk" && Math.abs(this.speed) > 8 && t.health > 0 && d < size * .4) this.kill(t);
        continue;
      }
      if (!this.flies && t.health > 0 && d < gap && d > .01) { group.position.x += x / d * (gap - d); group.position.z += z / d * (gap - d); }
    }
    group.position.y += (this.height - group.position.y) * Math.min(1, dt * 1.5);
    group.rotation.x = 0;
    if (this.flies) unit.body.rotation.x = -Math.PI / 2 - unit.steer * .35;

    const fast = Math.abs(this.speed) > 2, action = this.busy ? this.mode.act || "attack" : fast ? "move" : "idle";
    if (unit.action !== action && (!this.busy || !fast || this.how !== "walk")) { unit.action = action; unit.update(); }
    if (moving && !this.going) this.play(unit.rules.snd?.go && pick(unit.rules.snd.go), .5);
    this.going = moving;

    // Units without a turret turn to face what they shoot at, and the view turns with them, so the spot stays put until the pointer moves
    if (unit.hasTurret() || !this.firing || moving || this.moved) this.trace();
    const bearing = Math.atan2(-(this.aim.z - group.position.z), this.aim.x - group.position.x);
    if (unit.hasTurret()) {
      const off = angle(bearing - group.rotation.y - unit.turret), rate = dt * 3.2;
      unit.turret = angle(unit.turret + THREE.MathUtils.clamp(off, -rate, rate));
      this.lined = Math.abs(off) < .25;
    } else {
      const off = angle(bearing - group.rotation.y);
      if (this.firing && !moving) group.rotation.y += THREE.MathUtils.clamp(off, -dt * 4, dt * 4);
      this.lined = moving || Math.abs(off) < .3;
      this.ahead = Math.abs(off) > .6;
    }
    if (this.firing && this.weapon && !this.busy && this.lined) this.shoot();

    if (Math.abs(this.speed) > 8 && !this.flies && this.how !== "walk" && Math.random() < dt * 22) {
      const back = new THREE.Vector3(-size * .45, 1, (Math.random() - .5) * size * .5);
      this.effects.dust(group.localToWorld(back), size * .22, DUST[this.stage.place]);
    }
    for (const t of this.targets) {
      if (t.soldier) this.patrol(t, dt);
      t.frame(dt);
      if (!t.soldier && !t.empty && t.health <= 50 && Math.random() < dt * (t.health <= 0 ? 7 : 4)) this.effects.leak(t.group.position.clone().setY(t.size.y * .7), t.health <= 0 && Math.random() < .5 ? "fire" : "smoke", t.radius * .5);
    }
    this.stage.follow(group.position, 150);
    // The camera follows behind, so left is always the unit's left
    this.yaw += angle(group.rotation.y - this.yaw) * (1 - Math.exp(-3.2 * dt));
    const far = (this.flies ? 230 : this.how === "walk" ? 105 : 175) * this.zoom * Math.max(1, 1.15 / this.stage.camera.aspect), ahead = new THREE.Vector3(Math.cos(this.yaw), 0, -Math.sin(this.yaw));
    this.stage.camera.position.copy(group.position).addScaledVector(ahead, -far * .85).y = far * .62 + this.height * .5;
    this.stage.camera.lookAt(group.position.clone().addScaledVector(ahead, far * .16).setY(this.height * .5));
    this.scan();
  }
  // Soldiers wander around, and run when a vehicle comes close
  patrol(t, dt) {
    const at = t.group.position;
    if (t.health <= 0) return;
    const from = this.unit.group.position, near = !this.flies && at.distanceTo(from) < 38;
    if (near) t.goal = at.clone().add(at.clone().sub(from).setY(0).setLength(20));
    else if (!t.goal && (t.rest -= dt) < 0) t.goal = t.home.clone().add(new THREE.Vector3(Math.random() - .5, 0, Math.random() - .5).multiplyScalar(40));
    const way = t.goal?.clone().sub(at);
    if (way && way.length() < 2) { t.goal = null; t.rest = 2 + Math.random() * 5; }
    const action = t.goal ? "move" : "idle";
    if (t.goal) {
      t.group.rotation.y += THREE.MathUtils.clamp(angle(Math.atan2(-way.z, way.x) - t.group.rotation.y), -dt * 7, dt * 7);
      at.addScaledVector(way.setLength(1), dt * (near ? 17 : 11));
    }
    if (t.action !== action) { t.action = action; t.update(); }
  }
  // The radar, with the unit in the middle facing up
  scan() {
    const c = this.radar, g = c.getContext("2d"), r = c.width / 2, { position, rotation } = this.unit.group, css = getComputedStyle(c);
    g.clearRect(0, 0, c.width, c.width);
    g.fillStyle = css.color;
    g.beginPath(); g.moveTo(r, r - 9); g.lineTo(r + 6, r + 7); g.lineTo(r - 6, r + 7); g.fill();
    for (const t of this.targets) {
      if (t.health <= 0) continue;
      const x = t.group.position.x - position.x, z = t.group.position.z - position.z, a = rotation.y, up = x * Math.cos(a) - z * Math.sin(a), right = x * Math.sin(a) + z * Math.cos(a);
      const k = Math.min(1, RADAR / Math.hypot(up, right)) / RADAR * (r - 7), s = t.soldier ? 5 : 9;
      g.fillStyle = "#ff5a48";
      g.fillRect(r + right * k - s / 2, r - up * k - s / 2, s, s);
    }
  }

  // Lock on to a target under the pointer, otherwise shoot at the ground there
  point() {
    const { unit, weapon: w } = this, from = unit.group.position, gap = t => Math.hypot(t.group.position.x - this.aim.x, t.group.position.z - this.aim.z) - t.radius;
    const near = this.targets.filter(t => t.health > 0 && gap(t) < 9).sort((a, b) => gap(a) - gap(b))[0];
    // Keep aiming at a target that walks off
    if (near && !unit.hasTurret()) this.aim.copy(near.group.position);
    let at = near ? near.group.position.clone().setY(near.size.y * .45) : this.aim.clone().setY(.5);
    const flat = at.clone().sub(from).setY(0);
    // A fixed gun can only shoot ahead while driving
    if (!unit.hasTurret() && this.ahead) at = from.clone().add(flat.set(Math.cos(unit.group.rotation.y), 0, -Math.sin(unit.group.rotation.y)).multiplyScalar(90)).setY(1);
    const reach = w.k === "melee" ? 14 : w.range < 30 ? 40 : Math.max(90, Math.min(220, w.range * 1.2));
    return flat.length() > reach ? from.clone().add(flat.setLength(reach)).setY(at.y) : at;
  }
  async shoot() {
    this.busy = true;
    const { weapon: w, mode } = this;
    await fireAt({ unit: this.unit, weapon: w, aim: () => this.point(), effects: this.effects, play: this.play, alive: () => this.alive, hit: (at, _, r) => this.hit(at, r, w, mode.crew) });
    setTimeout(() => this.busy = false, Math.min(1100, Math.max(160, w.reload || w.gap || 300)));
  }
  hit(at, radius, w, crew) {
    if (!this.alive) return;
    for (const t of this.targets) {
      if (t.health <= 0 || Math.hypot(at.x - t.group.position.x, at.z - t.group.position.z) > t.radius + radius) continue;
      const before = t.health;
      // Snipers and neutron shells kill the crew and leave the vehicle. Buildings don't have one.
      if (crew && !t.soldier) { if (t.rules.go) this.kill(t, w, true); continue; }
      t.health -= (t.soldier ? HIT_SOLDIER : HIT)[w.k] || 30;
      if (t.health <= 0) this.kill(t, w);
      else if (!t.soldier && before > 50 && t.health <= 50) { t.damage = 1; t.update(); }
    }
  }
  kill(t, w, empty) {
    t.health = 0;
    if (!empty) this.play(t.rules.snd?.die && pick(t.rules.snd.die), .8, !t.soldier && "tank");
    if (t.soldier) {
      const { pick: states } = t.draws[0].rules, thrown = ["shell", "missile", "bomb"].includes(w?.k);
      t.action = thrown && states["blown//0/"] !== undefined ? "blown" : "die";
    } else if (empty) {
      t.empty = true;
      t.setTeam("#8a8a8a");
    } else {
      this.effects.explosion(t.group.position.clone(), Math.max(9, t.radius * 1.3));
      t.damage = 2;
      t.burn(1);
    }
    t.update();
    this.count();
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

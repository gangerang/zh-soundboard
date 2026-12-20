// Drive a unit around: shoot targets, earn ranks, pick up salvage and capture buildings
import * as THREE from "three";
import { loadW3D, Model } from "./w3d.js";
import { Unit, pick, texture, topSpeed } from "./unit3d.js";
import { fireAt, modesOf, upgradesFor, weaponOf, weaponsOf } from "./weapons3d.js";
import { DUST } from "./stage3d.js";

const TARGETS = { USA: ["Humvee", "CrusaderTank", "Ambulance", "AmericaPatriotBattery"], China: ["BattleMasterTank", "SupplyTruck", "DragonTank", "ChinaBunker"], GLA: ["Technical", "ScorpionTank", "RadarVan", "QuadCannon"] };
const SOLDIERS = { USA: ["Ranger", "Ranger", "MissileDefender"], China: ["RedGuard", "RedGuard", "TankHunter"], GLA: ["Rebel", "Rebel", "RPGTrooper"] };
// The GLA has no aircraft
const AIRCRAFT = { USA: ["Raptor", "Comanche", "Chinook", "StealthFighter"], China: ["Mig", "Helix"] };
const BUILDINGS = { USA: ["AmericaBarracks", "AmericaPowerPlant"], China: ["ChinaPowerPlant", "ChinaBarracks"], GLA: ["GLABarracks", "GLABlackMarket"] };
const HIT = { bullet: 9, shell: 36, missile: 45, laser: 50, stream: 14, bomb: 100, throw: 40, melee: 50 };
// Against soldiers
const HIT_SOLDIER = { bullet: 34, shell: 100, missile: 100, laser: 100, stream: 50, bomb: 100, throw: 100, melee: 100 };
const RADAR = 280;
// What each rank adds in the game
const RANKS = [["", 1, 1], ["Veteran", 1.1, 1.2], ["Elite", 1.2, 1.4], ["Heroic", 1.3, 1.6]];
const JOBS = { capture: ["Pick a building to capture.", "Capturing", "Building captured"], disable: ["Pick a vehicle to disable.", "Hacking", "Vehicle disabled"] };
const CRATE_LIFE = 30;
// Forwards or back, then left or right, as the unit sees it
const KEYS = { KeyW: [0, 1], ArrowUp: [0, 1], KeyS: [0, -1], ArrowDown: [0, -1], KeyA: [1, 0], ArrowLeft: [1, 0], KeyD: [-1, 0], ArrowRight: [-1, 0] };
const live = t => t.health > 0 && !t.done;
const angle = a => Math.atan2(Math.sin(a), Math.cos(a));

export class Drive {
  constructor({ stage, effects, unit, code, faction, play, hud, stick, radar, rulesOf, onEnd, onMode, onNote, onRank, voice, place, night, teams }) {
    Object.assign(this, { stage, effects, unit, play, hud, stick, radar, onEnd, onMode, note: onNote, onRank, voice, code, crates: [], xp: 0, rank: 0, spoke: -9, shouted: -9, clock: 0, yaw: 0, keys: new Set(), push: new THREE.Vector2(), aim: new THREE.Vector3(60, 0, 0), targets: [], time: 0, speed: 0, zoom: 1, alive: true });
    this.how = unit.rules.go.how;
    this.flies = ["jet", "heli"].includes(this.how);
    this.height = this.flies ? 34 : 0;
    // Salvaged guns have to be earned here
    this.modes = modesOf(code, unit).filter(m => m.weapon.k !== "boom" && !/^crate/.test(m.up || "")).map(m => ({ ...m, up: m.up || null }));
    const { capture, seqs = [] } = unit.rules, steps = seqs.find(s => ["Capture", "Hack"].includes(s.label))?.steps.map(s => s[0]);
    if (capture && steps) {
      const lotus = code === "BlackLotus", times = lotus ? capture.times : [3, 10, 2];
      this.modes.push({ label: "Capture building", job: "capture", steps, reach: capture.reach, xp: capture.xp, times, say: lotus ? ["ModeBuilding", "HackBuilding", "CaptureComplete"] : [null, "Capture", "CaptureComplete"] });
      if (lotus) this.modes.push({ label: "Disable vehicle", job: "disable", steps, reach: 150, xp: 0, times: [2, 2, 1], say: ["ModeVehicle", "HackVehicle", "DisableComplete"] });
    }
    this.mode = this.modes[0];
    this.weapon = this.mode && !this.mode.job ? weaponOf(unit, this.mode) : null;
    this.onRank(0, 0);
    this.say("Select");
    this.listen();
    this.ready = this.place(faction, rulesOf, place, night, teams);
  }
  async place(faction, rulesOf, place, night, teams) {
    if (!this.modes.length) { this.hud.textContent = ""; return; }
    const { unit } = this, other = Object.keys(TARGETS).filter(f => f !== faction), spots = [], taken = [];
    const guns = [...Object.values(unit.rules.weapons || {}).flat(), ...this.modes.map(m => m.weapon).filter(Boolean)];
    const air = guns.some(w => w.air), ground = this.modes.some(m => m.weapon && !m.weapon.sky), jobs = this.modes.some(m => m.job);
    this.air = air;
    // Slow units get a smaller battlefield
    const field = THREE.MathUtils.clamp(topSpeed(unit) / 50, .7, 1);
    // Somewhere free, at least this far from everything else
    const free = (near, far, room) => {
      let at;
      [near, far] = [near * field, far * field];
      for (let i = 0; i < 60; i++) {
        const a = Math.random() * 6.28, d = near + Math.random() * (far - near);
        at = [Math.cos(a) * d, Math.sin(a) * d];
        if (taken.every(([x, z, r]) => Math.hypot(x - at[0], z - at[1]) > r + room)) break;
      }
      taken.push([...at, room]);
      return at;
    };
    if (jobs) for (let i = 0; i < 4; i++) spots.push([other[i % 2], BUILDINGS[other[i % 2]][i >> 1], ...free(130, 250, 55), "building"]);
    for (let i = 0; i < (ground ? 8 : jobs ? 4 : 0); i++) spots.push([other[i % 2], TARGETS[other[i % 2]][(i >> 1) % 4], ...free(100, 260, 24)]);
    if (guns.length) for (let i = 0; i < 4; i++) {
      const f = other[i % 2], [x, z] = free(75, 185, 14);
      SOLDIERS[f].forEach((code, n) => spots.push([f, code, x + Math.cos(n * 2.1) * 8, z + Math.sin(n * 2.1) * 8]));
    }
    // Aircraft only turn up if this unit can shoot them down
    const wings = other.filter(f => AIRCRAFT[f]);
    if (air) for (let i = 0; i < (ground ? 4 : 8); i++) {
      const f = wings[i % wings.length], list = AIRCRAFT[f], a = Math.random() * 6.28;
      spots.push([f, list[Math.floor(i / wings.length) % list.length], Math.cos(a) * 190, Math.sin(a) * 190, "air"]);
    }
    await Promise.all(spots.map(async ([f, code, x, z, kind]) => {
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
      Object.assign(t, { health: 100, radius: Math.max(t.size.x, t.size.z) * .45, name: code, soldier: rules.go?.how === "walk", home: t.group.position.clone(), rest: Math.random() * 5, air: kind === "air", building: kind === "building", side: teams[f] });
      t.centre = () => t.group.position.clone().setY(t.group.position.y + t.size.y * .45);
      if (t.air) {
        Object.assign(t, { jet: t.rules.go.how === "jet", action: "move", goal: new THREE.Vector3(), bank: 0, wait: 0 });
        t.group.position.y = t.high = t.jet ? 36 : 28;
        t.update();
      }
      t.preload();
      this.targets.push(t);
    }));
    this.total = this.targets.length;
    this.count();
  }
  count() {
    const left = this.targets.filter(live).length;
    this.hud.textContent = `${left} of ${this.total} targets left`;
    if (!left && this.total && !this.won) {
      this.won = true;
      const s = Math.round(this.time);
      this.hud.textContent = `Battlefield cleared in ${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
    }
  }
  // The unit's own lines, with a pause between them so it doesn't chatter
  say(action, pause = 5) {
    if (!action || this.clock - this.spoke < pause || !this.voice(action)) return false;
    this.spoke = this.clock;
    return true;
  }
  shout(t, action) {
    if (this.clock - this.shouted < 4 || !this.voice(action, t.name)) return;
    this.shouted = this.clock;
  }

  // --- Ranks and salvage ---

  earn(xp) {
    const { ranks } = this.unit.rules;
    if (!ranks || !xp) return;
    this.xp += xp;
    let rank = this.rank;
    while (rank < 3 && this.xp >= ranks[rank]) rank++;
    if (rank > this.rank) this.promote(rank);
    else this.showRank();
  }
  promote(rank) {
    this.rank = rank;
    this.play(null, .8, "promote");
    this.note(`Promoted to ${RANKS[rank][0]}`);
    this.badge?.material.map.dispose();
    if (!this.badge) {
      this.badge = new THREE.Sprite(new THREE.SpriteMaterial({ depthTest: false, transparent: true }));
      this.badge.renderOrder = 5;
      this.stage.scene.add(this.badge);
    }
    const c = Object.assign(document.createElement("canvas"), { width: 64, height: 64 }), g = c.getContext("2d");
    for (const [style, width] of [["#2b2108", 13], ["#ffd24a", 7]]) {
      g.strokeStyle = style;
      g.lineWidth = width;
      for (let i = 0; i < rank; i++) { const y = 32 + (rank - 1) * 8 - i * 16; g.beginPath(); g.moveTo(14, y + 8); g.lineTo(32, y - 6); g.lineTo(50, y + 8); g.stroke(); }
    }
    this.badge.material.map = new THREE.CanvasTexture(c);
    this.badge.material.map.colorSpace = THREE.SRGBColorSpace;
    this.badge.material.needsUpdate = true;
    this.showRank();
  }
  showRank() {
    const { ranks } = this.unit.rules, from = ranks[this.rank - 1] || 0, to = ranks[this.rank];
    this.onRank(this.rank, to ? (this.xp - from) / (to - from) : 1, RANKS[this.rank][0]);
  }
  async drop(t) {
    const file = await loadW3D("pmjnkcrate");
    if (!this.alive) return;
    const model = new Model(file, null, x => x.texture ? new THREE.MeshStandardMaterial({ map: texture(x.texture), alphaTest: x.shader.alphaTest ? .5 : 0 }) : null), group = new THREE.Group();
    model.root.rotation.x = -Math.PI / 2;
    group.add(model.root);
    const away = this.unit.group.position.clone().sub(t.group.position).setY(0).setLength(t.radius + 7);
    group.position.copy(t.group.position).add(away).setY(0);
    this.stage.scene.add(group);
    this.crates.push({ group, model, age: 0 });
  }
  collect(dt, size) {
    this.crates = this.crates.filter(c => {
      const far = c.group.position.distanceTo(this.unit.group.position), got = far < size * .5 + 6;
      c.age += dt;
      c.group.visible = c.age < CRATE_LIFE - 5 || c.age * 4 % 1 < .6;
      if (!c.seen && far < 45) c.seen = this.say("Salvage", 2);
      if (got) this.salvage();
      if (got || c.age > CRATE_LIFE) { c.group.removeFromParent(); c.model.dispose(); return false; }
      return true;
    });
  }
  // As in the game: a better gun if there is one, otherwise a rank one time in four, or cash
  salvage() {
    const { unit } = this, guns = (unit.rules.up?.options || []).filter(o => o.group === "salvage").map(o => o.id), next = guns[guns.findLastIndex(g => unit.active.has(g)) + 1], { ranks } = unit.rules;
    if (next) {
      this.play(null, .8, "salvage");
      this.note("Better weapon salvaged");
      unit.setUpgrades([...[...unit.active].filter(u => !guns.includes(u)), next]).then(() => { if (this.weapon) this.weapon = weaponOf(unit, this.mode); });
    } else if (ranks && this.rank < 3 && Math.random() < .25) {
      this.xp = Math.max(this.xp, ranks[this.rank]);
      this.promote(this.rank + 1);
    } else {
      this.play(null, .8, "cash");
      this.note(`Salvaged $${25 + Math.floor(Math.random() * 51)}`);
    }
  }

  // --- Capturing buildings and hacking vehicles ---

  begin() {
    const { mode } = this, { position } = this.unit.group, good = t => live(t) && (mode.job === "capture" ? t.building : !t.building && !t.soldier && !t.air);
    const gap = (t, p) => Math.hypot(t.group.position.x - p.x, t.group.position.z - p.z) - t.radius, close = p => this.targets.filter(good).sort((a, b) => gap(a, p) - gap(b, p))[0];
    let t = close(this.aim);
    if (!t || gap(t, this.aim) > 14) t = close(position);
    if (!t || gap(t, this.aim) > 14 && gap(t, position) > mode.reach + 25) return this.note(JOBS[mode.job][0]);
    this.job = { t, mode, stage: -1, time: 0, tick: 0 };
    this.say(mode.say[1], 0);
  }
  cancel(why) {
    const { job } = this;
    if (!job) return;
    this.job = null;
    this.unit.hurry = 0;
    if (!job.finished) job.t.setTeam(job.t.side);
    if (why) this.note(why);
  }
  // Walks over first if it's too far away
  approach(want) {
    const { job, unit: { group } } = this, to = job.t.group.position.clone().sub(group.position).setY(0);
    if (!live(job.t) && !job.finished) return this.cancel();
    const off = angle(Math.atan2(-to.z, to.x) - group.rotation.y);
    if (job.stage < 0 && to.length() - job.t.radius > job.mode.reach + 4) want.set(THREE.MathUtils.clamp(off * 2, -1, 1), Math.abs(off) < .7 ? 1 : 0);
    else if (Math.abs(off) > .15 && job.stage < 1) want.set(THREE.MathUtils.clamp(off * 2, -1, 1), 0);
    else if (job.stage < 0) this.stageOf(0);
  }
  stageOf(n) {
    const { job, unit } = this;
    Object.assign(job, { stage: n, time: 0 });
    unit.hurry = n === 1 ? 0 : job.mode.times[n];
    unit.action = job.mode.steps[n];
    unit.restart = true;
    unit.update();
    if (this.code === "BlackLotus") this.play(null, .7, ["unpack", "hack", "pack"][n]);
  }
  work(dt) {
    const { job, unit } = this, { t, mode } = job, [, doing, done] = JOBS[mode.job], length = mode.times[job.stage], lotus = this.code === "BlackLotus";
    if (job.stage < 0) return;
    job.time += dt;
    if (job.stage === 1) {
      this.note(`${doing} ${Math.min(100, Math.floor(job.time / length * 100))}%`);
      if ((job.tick += dt) > (lotus ? 1.6 : 1)) { job.tick = 0; this.play(null, .6, lotus ? "hack" : "tick"); }
      // The building flashes between the two sides' colours
      const mine = mode.job === "capture" && job.time * 2 % 1 > .5;
      if (mine !== job.mine) { job.mine = mine; t.setTeam(mine ? unit.team : t.side); }
      if (lotus && Math.random() < dt * 12) this.effects.beam(unit.group.position.clone().setY(7), t.centre().add(new THREE.Vector3(Math.random() - .5, Math.random() - .5, Math.random() - .5).multiplyScalar(t.radius)), "#58ff7a", .5, .25);
    }
    if (job.time < length) return;
    if (job.stage === 1) {
      job.finished = t.done = true;
      t.setTeam(mode.job === "capture" ? unit.team : "#8a8a8a");
      this.note(done);
      this.say(mode.say[2], 0);
      this.earn(mode.xp);
      this.count();
    }
    if (job.stage < 2) this.stageOf(job.stage + 1);
    else this.cancel();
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
      if (!this.pointer) { this.aim.copy(this.forward(60)); return; }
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
    const lift = e => { if (e.pointerId === this.finger) this.firing = this.held = false; };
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
      // One finger steers while another shoots, so each is followed on its own
      on(canvas, "pointermove", e => { if (e.pointerType === "mouse" || e.pointerId === this.finger) this.look(e); }),
      on(canvas, "pointerdown", e => { this.finger = e.pointerId; this.look(e); if (this.flies) this.clicked = this.held = true; else this.firing = true; }),
      on(window, "pointerup", lift), on(window, "pointercancel", lift),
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
    this.cancel();
    this.mode = mode;
    this.onMode();
    if (!this.say(mode.say?.[0], 0) && mode.job) this.note(JOBS[mode.job][0]);
    if (mode.job) { this.weapon = null; return; }
    await this.unit.setUpgrades(upgradesFor(this.unit, mode));
    if (this.mode === mode) this.weapon = weaponOf(this.unit, mode);
  }

  step(dt) {
    const { unit } = this, { group } = unit, go = unit.rules.go;
    this.clock += dt;
    if (!this.won && this.total) this.time += dt;
    const want = this.push.clone();
    for (const k of this.keys) want.add(new THREE.Vector2(...KEYS[k]));
    want.clampScalar(-1, 1);
    if (want.length() > .2) this.parked = false;
    if (this.job) {
      if (want.length() > .2) this.cancel(this.job.stage >= 0 && !this.job.finished ? "Stopped" : "");
      else this.approach(want);
    }
    if (this.order) {
      if (want.length() > .2) this.order = null;
      else this.follow(want);
    }
    // Some guns unpack before firing and pack up before moving
    if (go && unit.rules.deploy) this.deploy(want, dt);
    const top = topSpeed(unit), moving = Math.abs(want.y) > .15 || Math.abs(want.x) > .15, size = Math.max(unit.size.x, unit.size.z);
    const reverse = { jet: 0, walk: .6 }[this.how] ?? .5, gas = Math.abs(want.y) > .15 ? want.y : 0;
    let turn = 0;
    if (Math.abs(want.x) > .15) {
      // Wheels steer the other way in reverse, like a car
      const back = this.how === "wheels" && this.speed < -3 ? -1 : 1;
      turn = want.x * back * THREE.MathUtils.degToRad(Math.min(go.turn, this.order ? 360 : 200)) * dt;
      group.rotation.y += turn;
    }
    const goal = top * (gas < 0 ? gas * reverse : gas);
    // The game's own acceleration and braking. Jets never stop in the game, so theirs is as strong as their engines.
    const gain = Math.min(250, top === go.speed ? go.accel : go.fast.accel), brake = this.how === "jet" ? gain : Math.min(250, go.brake);
    this.speed += THREE.MathUtils.clamp(goal - this.speed, -dt * (goal < this.speed && this.speed > 0 ? brake : gain), dt * (goal > this.speed && this.speed < 0 ? brake : gain));
    unit.speed = this.speed;
    unit.steer += (THREE.MathUtils.clamp(turn / (dt || 1) * .5, -1, 1) - unit.steer) * Math.min(1, dt * 8);
    group.position.x += Math.cos(group.rotation.y) * this.speed * dt;
    group.position.z -= Math.sin(group.rotation.y) * this.speed * dt;
    let over = 0;
    for (const t of this.targets) {
      // You can't drive through things, apart from over them
      const x = group.position.x - t.group.position.x, z = group.position.z - t.group.position.z, d = Math.hypot(x, z), gap = t.radius + size * .4;
      // As in the game, vehicles crush soldiers and only the Overlord crushes other vehicles
      const crushes = !this.flies && !t.air && !t.building && (unit.rules.crusher || 0) > (t.rules.crushable ?? 9);
      if (crushes && Math.abs(this.speed) > 5 && t.health > 0 && d < size * (t.soldier ? .4 : .3) + (t.soldier ? 0 : t.radius * .4)) {
        this.kill(t);
        this.say("Crush", 3);
        if (!t.soldier) t.group.scale.y = .4;
      }
      if (t.group.scale.y < 1 && d < gap * .75) over = 2.5;
      if (t.soldier || crushes) continue;
      if (!this.flies && !t.air && t.health > 0 && d < gap && d > .01) { group.position.x += x / d * (gap - d); group.position.z += z / d * (gap - d); }
    }
    group.position.y += (this.height + over - group.position.y) * Math.min(1, dt * (this.flies ? 1.5 : 6));
    group.rotation.x = 0;
    if (this.flies) unit.body.rotation.x = -Math.PI / 2 - unit.steer * .35;

    const fast = Math.abs(this.speed) > 2, action = this.job?.stage >= 0 ? this.job.mode.steps[this.job.stage] : this.packed ? this.packed : this.busy ? this.mode.act || "attack" : fast ? "move" : "idle";
    if (this.job?.stage >= 0) this.work(dt);
    else if (unit.action !== action && (!this.busy || !fast || this.how !== "walk")) { unit.action = action; unit.update(); }
    if (moving && !this.going) this.play(unit.rules.snd?.go && pick(unit.rules.snd.go), .5);
    if (moving && !this.going && !this.job) this.say("Move", 7);
    this.going = moving;

    // Units without a turret turn to face what they shoot at, and the view turns with them, so the spot stays put until the pointer moves
    if (this.flies) this.sights();
    else {
      if (unit.hasTurret() || !this.firing || moving || this.moved) this.trace();
      this.lock();
    }
    const bearing = Math.atan2(-(this.aim.z - group.position.z), this.aim.x - group.position.x);
    const high = this.over ? Math.atan2(this.over.centre().y - group.position.y - unit.size.y * .7, Math.hypot(this.aim.x - group.position.x, this.aim.z - group.position.z)) : 0;
    unit.high = high;
    if (this.firing && this.weapon || this.order?.t || this.busy) unit.engaged = 2;
    if (this.flies) {
      this.lined = true;
      this.ahead = false;
    } else if (unit.hasTurret()) {
      const off = unit.rules.deploy && this.packed !== "attack" ? angle(-unit.turret) : angle(bearing - group.rotation.y - unit.turret), rate = dt * THREE.MathUtils.degToRad(unit.rules.aim?.turn || 180);
      unit.turret = angle(unit.turret + THREE.MathUtils.clamp(off, -rate, rate));
      this.lined = Math.abs(off) < .25;
    } else {
      const off = angle(bearing - group.rotation.y);
      if (this.firing && !moving) group.rotation.y += THREE.MathUtils.clamp(off, -dt * 4, dt * 4);
      this.lined = moving || Math.abs(off) < .3;
      this.ahead = Math.abs(off) > .6;
    }
    if (this.firing && this.mode?.job) { this.firing = false; if (!this.job) this.begin(); }
    if ((this.firing || this.order?.ready) && this.weapon && !this.busy && this.lined && unit.raised() && (!unit.rules.deploy || this.packed === "attack")) this.shoot();

    if (Math.abs(this.speed) > 8 && !this.flies && this.how !== "walk" && Math.random() < dt * 22) {
      const back = new THREE.Vector3(-size * .45, 1, (Math.random() - .5) * size * .5);
      this.effects.dust(group.localToWorld(back), size * .22, DUST[this.stage.place]);
    }
    for (const t of this.targets) {
      if (t.soldier) this.patrol(t, dt);
      if (t.thrown) this.tumble(t, dt);
      if (t.air) this.fly(t, dt);
      t.frame(dt);
      if (!t.soldier && !t.empty && !t.gone && t.health <= 50 && Math.random() < dt * (t.health <= 0 ? 7 : 4)) this.effects.leak(t.group.position.clone().setY(t.group.position.y + t.size.y * .7), t.health <= 0 && Math.random() < .5 ? "fire" : "smoke", t.radius * .5);
    }
    this.collect(dt, size);
    if (this.badge) { this.badge.position.copy(group.position).y += unit.size.y + 7; this.badge.scale.setScalar(9); }
    this.stage.follow(group.position, 150);
    // The camera follows behind, so left is always the unit's left
    this.yaw += angle(group.rotation.y - this.yaw) * (1 - Math.exp(-3.2 * dt));
    const up = this.air && !this.flies, far = (this.flies ? 230 : this.how === "walk" ? 105 : 175) * this.zoom * Math.max(1, 1.15 / this.stage.camera.aspect), ahead = new THREE.Vector3(Math.cos(this.yaw), 0, -Math.sin(this.yaw));
    this.stage.camera.position.copy(group.position).addScaledVector(ahead, -far * .85).y = far * (up ? .5 : .62) + this.height * .5;
    this.stage.camera.lookAt(group.position.clone().addScaledVector(ahead, far * (up ? .38 : .16)).setY(this.height * .5 + (up ? 8 : 0)));
    this.scan();
  }
  // Blown-up soldiers fly through the air, land and stay down
  tumble(t, dt) {
    const at = t.group.position, v = t.thrown;
    v.y -= 60 * dt;
    at.addScaledVector(v, dt);
    if (at.y > 0 || v.y > 0) return;
    at.y = 0;
    t.thrown = null;
    t.action = t.draws[0].rules.pick["land//0/"] !== undefined ? "land" : "die";
    t.update();
  }
  deploy(want, dt) {
    const { unit } = this, times = unit.rules.deploy, go = want.length() > .15, begin = action => { this.packed = action; this.packing = times[action]; this.play(unit.rules.snd?.[action] && pick(unit.rules.snd[action]), .8); };
    this.packing = Math.max(0, (this.packing || 0) - dt);
    if (!this.packed && this.firing && !go && this.weapon) begin("un");
    else if (this.packed === "un" && !this.packing) this.packed = "attack";
    else if (this.packed === "attack" && go && !this.busy) begin("pack");
    else if (this.packed === "pack" && !this.packing) this.packed = null;
    if (this.packed) want.set(0, 0);
  }
  // Soldiers wander around, and run when a vehicle comes close
  patrol(t, dt) {
    const at = t.group.position;
    if (t.health <= 0) return;
    const from = this.unit.group.position, near = !this.flies && at.distanceTo(from) < 38;
    if (near && !t.scared) { t.scared = true; this.shout(t, "Fear"); }
    // They run a short way, then have to catch their breath
    t.tired = Math.max(0, (t.tired || 0) - dt);
    if (near && !t.tired && !t.fleeing) { t.fleeing = true; t.goal = at.clone().add(at.clone().sub(from).setY(0).setLength(20)); }
    else if (!t.goal && !t.tired && (t.rest -= dt) < 0) t.goal = t.home.clone().add(new THREE.Vector3(Math.random() - .5, 0, Math.random() - .5).multiplyScalar(40));
    const way = t.goal?.clone().sub(at);
    if (way && way.length() < 2) { t.goal = null; t.rest = 2 + Math.random() * 5; if (t.fleeing) t.tired = 2; t.fleeing = false; }
    const action = t.goal ? "move" : "idle";
    if (t.goal) {
      t.group.rotation.y += THREE.MathUtils.clamp(angle(Math.atan2(-way.z, way.x) - t.group.rotation.y), -dt * 7, dt * 7);
      at.addScaledVector(way.setLength(1), dt * t.rules.go.speed);
    }
    if (t.action !== action) { t.action = action; t.update(); }
  }
  // Jets sweep past and helicopters wander, until they're shot down
  fly(t, dt) {
    const { group } = t, at = group.position;
    if (t.gone) return;
    if (t.health <= 0) {
      t.drop = (t.drop || 0) + 38 * dt;
      at.y -= t.drop * dt;
      group.rotation.y += dt * (t.jet ? 1.5 : 5);
      t.body.rotation.x += dt * (t.jet ? 1.8 : .3);
      at.x += Math.cos(group.rotation.y) * t.speed * .6 * dt;
      at.z -= Math.sin(group.rotation.y) * t.speed * .6 * dt;
      if (Math.random() < dt * 25) this.effects.leak(at.clone(), Math.random() < .5 ? "fire" : "smoke", t.radius * .5);
      if (at.y > 1) return;
      this.effects.explosion(at.clone().setY(0), Math.max(12, t.radius * 1.2));
      this.play(null, .7, "tank");
      t.gone = true;
      group.visible = false;
      return;
    }
    const way = t.goal.clone().sub(at).setY(0), top = t.wait > 0 ? 0 : t.rules.go.speed;
    if (way.length() < 30 || (t.rest -= dt) < 0) {
      const a = Math.random() * 6.28, far = 30 + Math.random() * 110;
      t.goal.copy(this.unit.group.position).add(new THREE.Vector3(Math.cos(a) * far, 0, Math.sin(a) * far));
      t.rest = 9;
      if (!t.jet) t.wait = 1.5 + Math.random() * 3;
    }
    const off = angle(Math.atan2(-way.z, way.x) - group.rotation.y), rate = dt * THREE.MathUtils.degToRad(t.rules.go.turn) * (t.jet ? .8 : .5), turn = THREE.MathUtils.clamp(off, -rate, rate);
    group.rotation.y += turn;
    t.bank += ((dt ? turn / dt : 0) * .5 - t.bank) * Math.min(1, dt * 3);
    t.body.rotation.x = -Math.PI / 2 - t.bank;
    t.wait -= dt;
    t.speed += THREE.MathUtils.clamp(top - t.speed, -dt * 120, dt * t.rules.go.accel);
    at.x += Math.cos(group.rotation.y) * t.speed * dt;
    at.z -= Math.sin(group.rotation.y) * t.speed * dt;
  }
  // The radar, with the unit in the middle facing up
  scan() {
    const c = this.radar, g = c.getContext("2d"), r = c.width / 2, { position, rotation } = this.unit.group, css = getComputedStyle(c);
    g.clearRect(0, 0, c.width, c.width);
    g.fillStyle = css.color;
    g.beginPath(); g.moveTo(r, r - 9); g.lineTo(r + 6, r + 7); g.lineTo(r - 6, r + 7); g.fill();
    for (const t of this.targets) {
      if (t.health <= 0 || t.done && !t.building) continue;
      const x = t.group.position.x - position.x, z = t.group.position.z - position.z, a = rotation.y, up = x * Math.cos(a) - z * Math.sin(a), right = x * Math.sin(a) + z * Math.cos(a);
      const k = Math.min(1, RADAR / Math.hypot(up, right)) / RADAR * (r - 7), s = t.soldier ? 5 : t.building ? 15 : 9, px = r + right * k, py = r - up * k;
      g.fillStyle = t.done ? "#5fe070" : t.air ? "#ffc94d" : "#ff5a48";
      if (t.air) { g.beginPath(); g.arc(px, py, 5, 0, 6.29); g.fill(); }
      else g.fillRect(px - s / 2, py - s / 2, s, s);
    }
    g.fillStyle = "#fff";
    for (const c of this.crates) {
      const x = c.group.position.x - position.x, z = c.group.position.z - position.z, a = rotation.y, k = (r - 7) / RADAR;
      g.fillRect(r + (x * Math.sin(a) + z * Math.cos(a)) * k - 3, r - (x * Math.cos(a) - z * Math.sin(a)) * k - 3, 6, 6);
    }
  }

  // The gun for aircraft, which the unit switches to by itself
  skyGun() {
    return this.weapon?.air ? this.weapon : weaponsOf(this.unit).find(w => w.air) || this.modes.find(m => m.weapon?.air && m.up && this.unit.active.has(m.up))?.weapon;
  }
  // Finds the aircraft under the pointer, and stays on it while firing
  lock() {
    if (!this.weapon || !this.firing || !this.over || !live(this.over)) {
      this.over = null;
      const { camera } = this.stage;
      let best = .13;
      if (this.weapon && this.pointer) for (const t of this.targets) if (t.air && live(t)) {
        const p = t.centre().project(camera), d = Math.hypot((p.x - this.pointer[0]) * camera.aspect, p.y - this.pointer[1]);
        if (p.z < 1 && d < best) { best = d; this.over = t; }
      }
      if (this.over && !this.skyGun()) {
        if (this.firing || this.clicked) this.note("This weapon can't hit aircraft");
        this.over = null;
      }
    }
    if (this.over) this.aim.copy(this.over.group.position).setY(0);
  }

  reach(w) { return w.k === "melee" ? 14 : w.range < 30 ? 40 : Math.max(90, Math.min(220, w.range * 1.2)); }
  forward(far) {
    const { position, rotation } = this.unit.group;
    return new THREE.Vector3(position.x + Math.cos(rotation.y) * far, 0, position.z - Math.sin(rotation.y) * far);
  }

  // --- Flying: click the ground to go there or a target to attack it, and Space shoots ahead ---

  sights() {
    const { unit } = this, from = unit.group.position, gap = t => Math.hypot(t.group.position.x - this.aim.x, t.group.position.z - this.aim.z) - t.radius;
    if (this.clicked || this.held && this.moved && !this.order?.t) {
      this.trace();
      this.over = null;
      if (this.clicked) this.lock();
      const t = this.clicked && this.weapon && (this.over || !this.weapon.sky && this.targets.filter(t => live(t) && !t.air && gap(t) < 9).sort((a, b) => gap(a) - gap(b))[0]);
      if (this.clicked && !t) this.effects.clouds.ring.add({ at: this.aim.clone().setY(1), life: .45, from: 22, to: 4, colour: [.4, 1, .4] });
      this.order = t ? { t } : { at: this.aim.clone() };
      this.clicked = this.moved = false;
    }
    let t = this.order?.t;
    if (!t && this.weapon) {
      // Whatever is nearest and straight ahead
      const gun = this.skyGun(), far = x => Math.hypot(x.group.position.x - from.x, x.group.position.z - from.z);
      const inFront = x => far(x) < this.reach(x.air ? gun : this.weapon) && Math.abs(angle(Math.atan2(from.z - x.group.position.z, x.group.position.x - from.x) - unit.group.rotation.y)) < Math.max(.12, Math.atan2(x.radius, far(x)));
      t = this.targets.filter(x => live(x) && (x.air ? gun : !this.weapon.sky) && inFront(x)).sort((a, b) => far(a) - far(b))[0];
    }
    this.over = t?.air ? t : null;
    this.aim.copy(t ? t.group.position : this.forward(80)).setY(0);
  }
  follow(want) {
    const { order, unit: { group, rules: { go } } } = this, { t } = order;
    this.parked = true;
    order.ready = false;
    if (t && (!live(t) || !this.weapon)) { this.order = null; return; }
    const to = (t ? t.group.position : order.at).clone().sub(group.position).setY(0), far = to.length(), off = angle(Math.atan2(-to.z, to.x) - group.rotation.y);
    const stop = t ? this.reach(t.air ? this.skyGun() || this.weapon : this.weapon) * .7 : 0;
    if (!t && far < 14) { this.order = null; return; }
    want.x = Math.abs(off) > .04 ? THREE.MathUtils.clamp(off * 2.5, -1, 1) : 0;
    want.y = Math.min(1, Math.sqrt(Math.max(0, far - stop) * 1.4 * (this.how === "jet" ? go.accel : go.brake)) / go.speed) * (Math.abs(off) < .9 ? 1 : .2);
    // Too little to count as steering, so finish the turn here
    if (Math.abs(want.x) <= .15) { group.rotation.y += off * .2; want.x = 0; }
    if (!t && want.y < .16 && Math.abs(off) < .9) want.y = .16;
    order.ready = !!t && far < stop / .7 && Math.abs(off) < .25;
  }

  // Lock on to a target under the pointer, otherwise shoot at the ground there
  point() {
    const { unit, weapon: w } = this, from = unit.group.position, gap = t => Math.hypot(t.group.position.x - this.aim.x, t.group.position.z - this.aim.z) - t.radius;
    const gun = this.over ? this.skyGun() || w : w;
    const near = this.over || this.targets.filter(t => live(t) && !t.air && gap(t) < 9).sort((a, b) => gap(a) - gap(b))[0];
    // Keep aiming at a target that walks off
    if (near && !unit.hasTurret()) this.aim.copy(near.group.position).setY(0);
    let at = near ? near.centre() : this.aim.clone().setY(.5);
    const flat = at.clone().sub(from).setY(0);
    // A fixed gun can only shoot ahead while driving
    if (!unit.hasTurret() && this.ahead) at = from.clone().add(flat.set(Math.cos(unit.group.rotation.y), 0, -Math.sin(unit.group.rotation.y)).multiplyScalar(90)).setY(1);
    else at.target = near;
    const reach = this.reach(gun);
    if (flat.length() <= reach) return at;
    return from.clone().add(flat.setLength(reach)).setY(at.y);
  }
  async shoot() {
    const { mode } = this, w = this.over ? this.skyGun() : this.weapon, rate = () => RANKS[this.rank][2];
    if (w.sky && !this.over) return this.note("This weapon only hits aircraft");
    this.busy = true;
    const aim = () => {
      const at = this.point(), { target } = at;
      if (target && target !== this.last) {
        this.last = target;
        (target.air && this.say("AttackAir", 4)) || this.say(mode.say?.[1], 4) || this.say("Attack", 4);
      }
      return at;
    };
    const more = () => (this.firing || this.order?.ready) && this.lined && w === (this.over ? this.skyGun() : this.weapon);
    const next = await fireAt({ unit: this.unit, weapon: w, aim, more, effects: this.effects, play: this.play, alive: () => this.alive, hit: (at, _, r, t) => this.hit(at, r, w, mode.crew, t), rate, streak: this.rank > 2 ? "#ff4a30" : undefined });
    setTimeout(() => this.busy = false, next ?? Math.min(1100, Math.max(160, w.reload || w.gap || 300)) / rate());
  }
  hit(at, radius, w, crew, target) {
    if (!this.alive) return;
    for (const t of this.targets) {
      if (!live(t)) continue;
      if (t !== target && (t.air ? at.distanceTo(t.centre()) > t.radius + radius : at.y > 25 || Math.hypot(at.x - t.group.position.x, at.z - t.group.position.z) > t.radius + radius)) continue;
      const before = t.health;
      // Snipers and neutron shells kill the crew and leave the vehicle. Buildings don't have one.
      if (crew && !t.soldier) { if (t.rules.go) this.kill(t, w, true); continue; }
      t.health -= ((t.soldier ? HIT_SOLDIER : HIT)[w.k] || 30) * RANKS[this.rank][1] * (t.building ? .25 : 1);
      if (t.health <= 0) this.kill(t, w, false, at);
      else if (!t.soldier && before > 50 && t.health <= 50) { t.damage = 1; t.update(); }
    }
  }
  kill(t, w, empty, at) {
    t.health = 0;
    if (!empty) this.play(t.rules.snd?.die && pick(t.rules.snd.die), .8, !t.soldier && "tank");
    this.earn(t.rules.xp);
    if (t.air) {
      this.shout(t, "Falling");
      this.effects.explosion(t.centre(), Math.max(7, t.radius * .6));
      t.damage = 2;
      t.burn(1);
      t.update();
      return this.count();
    }
    if (t.rules.crate && !empty && this.unit.rules.salvager) this.drop(t).catch(() => {});
    if (t.soldier) {
      const { pick: states } = t.draws[0].rules, thrown = ["shell", "missile", "bomb"].includes(w?.k);
      t.action = thrown && states["blown//0/"] !== undefined ? "blown" : "die";
      if (t.action === "blown") {
        const away = t.group.position.clone().sub(at || this.unit.group.position).setY(0);
        if (away.length() < .5) away.set(Math.random() - .5, 0, Math.random() - .5);
        t.thrown = away.setLength(10 + Math.random() * 8).setY(26 + Math.random() * 10);
      }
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
    this.cancel();
    this.targets.forEach(t => t.dispose());
    this.crates.forEach(c => { c.group.removeFromParent(); c.model.dispose(); });
    this.badge?.removeFromParent();
    this.stick.firstElementChild.style.translate = "";
    const { unit } = this;
    unit.body.rotation.x = -Math.PI / 2;
    unit.group.position.set(0, 0, 0);
    unit.group.rotation.set(0, 0, 0);
    Object.assign(unit, { speed: 0, steer: 0, turret: 0, pitch: 0, engaged: 0, high: 0, hurry: 0, action: "idle" });
    unit.pitch = unit.gunAngle();
    unit.update();
  }
}

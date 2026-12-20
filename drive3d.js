// Drive a unit around: shoot targets, earn ranks, pick up salvage and capture buildings
import * as THREE from "three";
import { loadW3D, Model } from "./w3d.js";
import { Unit, pick, texture, topSpeed } from "./unit3d.js";
import { DATA } from "./effects.js";
import { fireAt, modesOf, upgradesFor, weaponOf, weaponsOf } from "./weapons3d.js";
import { DUST, shore } from "./stage3d.js";
import { DEFEND, launch } from "./defend3d.js";
import { NAVAL, hull, moor, onWater } from "./naval3d.js";
import { SPECIAL, blast, broadside, callIn, comeBack, unmask } from "./jobs3d.js";

export const TARGETS = { USA: ["Humvee", "CrusaderTank", "Ambulance"], China: ["BattleMasterTank", "SupplyTruck", "DragonTank"], GLA: ["Technical", "ScorpionTank", "QuadCannon", "RadarVan"] };
export const DEFENCES = { USA: ["AmericaPatriotBattery", "AmericaFireBase"], China: ["ChinaBunker", "ChinaGattlingCannon"], GLA: ["GLATunnelNetwork"] };
// Soldiers inside, who shoot out
const GARRISON = { ChinaBunker: ["RedGuard", "TankHunter"], AmericaFireBase: ["Ranger"] };
// What waits at each stop, from easy to hard
const ROUTE = [["soldiers"], ["vehicle"], ["soldiers", "vehicle"], ["defence", "vehicle"], ["defence", "soldiers"], ["soldiers", "vehicle"], ["vehicle", "vehicle", "defence"]];
export const SOLDIERS = { USA: ["Ranger", "Ranger", "MissileDefender"], China: ["RedGuard", "RedGuard", "TankHunter"], GLA: ["Rebel", "Rebel", "RPGTrooper"] };
// The GLA has no aircraft
export const AIRCRAFT = { USA: ["Raptor", "Comanche", "Chinook", "StealthFighter"], China: ["Mig", "Helix"] };
export const BUILDINGS = { USA: ["AmericaBarracks", "AmericaPowerPlant"], China: ["ChinaPowerPlant", "ChinaBarracks"], GLA: ["GLABarracks", "GLABlackMarket"] };
const HIT = { bullet: 9, shell: 36, missile: 45, laser: 50, stream: 14, bomb: 100, throw: 40, melee: 50 };
// Against soldiers
const HIT_SOLDIER = { bullet: 34, shell: 100, missile: 100, laser: 100, stream: 50, bomb: 100, throw: 100, melee: 100 };
// The game has these do nothing to anything here, so they keep the quick damage
const HARMLESS = ["HAZARD_CLEANUP", "SUBDUAL_BUILDING"];
// Enemies do this much of their damage in the game, at every difficulty, as you face them alone
const BITE = .3;
// and only this many attack at once
const ATTACKERS = 2;
// Buildings can take more
const BESIEGERS = 5, SHORE = 6;
// They don't go anywhere
const ROOTED = { speed: 0, accel: 0, brake: 0, turn: 0 };
// What each rank adds in the game: damage, rate of fire and health
const RANKS = [["", 1, 1, 1], ["Veteran", 1.1, 1.2, 1.2], ["Elite", 1.2, 1.4, 1.3], ["Heroic", 1.3, 1.6, 1.5]];
const JOBS = { capture: ["Pick a building to capture.", "Capturing", "Building captured"], shutdown: ["Pick a building to disable.", "Hacking", "Building disabled"], disable: ["Pick a vehicle to disable.", "Hacking", "Vehicle disabled"] };
const CRATE_LIFE = 30;
const ARC = .3;
// Forwards or back, then left or right, as the unit sees it
const KEYS = { KeyW: [0, 1], ArrowUp: [0, 1], KeyS: [0, -1], ArrowDown: [0, -1], KeyA: [1, 0], ArrowLeft: [1, 0], KeyD: [-1, 0], ArrowRight: [-1, 0] };
const live = t => t.health > 0 && !t.done && !t.friend && !t.hidden;
const angle = a => Math.atan2(Math.sin(a), Math.cos(a));

export class Drive {
  constructor({ stage, effects, unit, code, faction, play, hud, stick, radar, rulesOf, onEnd, onMode, onNote, onRank, voice, place, night, teams, armour, level, fierce, onHealth, onReload }) {
    Object.assign(this, { armour, level, fierce, onHealth, onReload, health: 100, hurtAt: -99, loaded: new Map(), stage, effects, unit, play, hud, stick, radar, onEnd, onMode, note: onNote, onRank, voice, code, crates: [], xp: 0, rank: 0, spoke: -9, shouted: -9, clock: 0, yaw: 0, rulesOf, teams, night, where: place, live, sea: NAVAL[code], special: SPECIAL[code] || DEFEND[code] || NAVAL[code], lives: (SPECIAL[code] || DEFEND[code])?.lives, still: !unit.rules.go && !NAVAL[code], girth: unit.rules.go || NAVAL[code] ? 0 : Math.max(unit.size.x, unit.size.z) * .45, squads: SOLDIERS, guards: DEFENCES, vehicles: TARGETS, keys: new Set(), push: new THREE.Vector2(), aim: new THREE.Vector3(60, 0, 0), targets: [], time: 0, speed: 0, zoom: 1, alive: true });
    this.how = unit.rules.go?.how || (this.sea ? "ship" : "building");
    // Big screens have room to show more of the battlefield. Ships are already seen from far away.
    if (!this.sea && matchMedia("(min-width: 901px) and (pointer: fine)").matches) this.zoom = this.how === "walk" ? 1.5 : code === "OverlordTank" ? 1.1 : 1.3;
    // The ground goes on past anything in view, even zoomed right out
    if (!this.sea) stage.flood(0, 6);
    this.flies = ["jet", "heli"].includes(this.how);
    this.height = this.flies ? SPECIAL[code]?.height || 34 : 0;
    // Salvaged guns have to be earned here
    this.modes = modesOf(code, unit).filter(m => m.weapon.k !== "boom" && !/^crate/.test(m.up || "")).map(m => ({ ...m, up: m.up || null }));
    const { capture, seqs = [] } = unit.rules, steps = seqs.find(s => ["Capture", "Hack"].includes(s.label))?.steps.map(s => s[0]);
    if (capture && steps) {
      const lotus = code === "BlackLotus", times = lotus ? capture.times : [3, 10, 2];
      this.modes.push({ label: "Capture building", job: "capture", steps, reach: capture.reach, xp: capture.xp, times, say: lotus ? ["ModeBuilding", "HackBuilding", "CaptureComplete"] : [null, "Capture", "CaptureComplete"] });
      if (lotus) this.modes.push({ label: "Disable vehicle", job: "disable", steps, reach: 150, xp: 0, times: [2, 2, 1], say: ["ModeVehicle", "HackVehicle", "DisableComplete"] });
    }
    this.modes.push(...this.special?.modes(this) || []);
    this.mode = this.modes.find(m => !m.tap);
    if (this.mode?.up) unit.setUpgrades(upgradesFor(unit, this.mode));
    this.weapon = this.mode?.weapon ? weaponOf(unit, this.mode) : null;
    this.onRank(0, 0);
    this.onHealth(100);
    this.say("Select");
    this.listen();
    if (this.sea) this.launchShip();
    this.ready = this.place(faction);
  }
  get go() { return this.unit.rules.go || this.sea?.go || ROOTED; }
  // Ships start beside the beach
  launchShip() {
    this.unit.group.position.z = this.sea.start;
    if (this.sea.backwards) this.unit.body.rotation.z = Math.PI;
    this.stage.flood(1, 3);
    this.effects.wet = onWater;
  }
  async place(faction) {
    if (!this.modes.length) { this.hud.textContent = ""; return; }
    const { unit, special } = this;
    this.others = Object.keys(TARGETS).filter(f => f !== faction);
    const guns = [...Object.values(unit.rules.weapons || {}).flat(), ...this.modes.map(m => m.weapon).filter(Boolean)];
    this.air = guns.some(w => w.air) || !!special?.air;
    this.gap = 150 + 45 * THREE.MathUtils.clamp(topSpeed(unit) / 50, .3, 1);
    const spots = special?.spots ? special.spots(this, this.gap, faction) : this.route({ armed: guns.length > 0, air: this.air, ground: this.modes.some(m => m.weapon && !m.weapon.sky), jobs: this.modes.some(m => m.job) });
    await Promise.all([special?.setup?.(this), ...spots.map(s => this.add(s).catch(e => console.warn(e)))]);
    if (!this.alive) return;
    this.total = this.targets.filter(t => !t.friend).length || 1;
    this.count();
  }
  route({ ground, armed, jobs, air, posts = ROUTE }) {
    // Enemies wait in groups along a route ahead, closer together for slow units
    const { others: other, gap } = this, turns = {}, spots = [];
    const next = (kind, f, list) => list[(turns[kind + f] = (turns[kind + f] ?? -1) + 1) % list.length];
    posts.forEach((post, i) => {
      const f = other[i % 2], x = gap * (i + .85), z = Math.sin(i * 1.4) * 50, taken = [];
      // Somewhere free near the middle of the group
      const free = (far, room) => {
        let at;
        for (let n = 0; n < 60; n++) {
          const a = Math.random() * 6.28, d = Math.random() * far;
          at = [x + Math.cos(a) * d, z + Math.sin(a) * d];
          if (taken.every(([tx, tz, r]) => Math.hypot(tx - at[0], tz - at[1]) > r + room)) break;
        }
        taken.push([...at, room]);
        return at;
      };
      if (jobs && i % 2) {
        const side = z > 0 ? 1 : -1;
        taken.push([x + 25, z + side * 60, 40]);
        spots.push({ f, code: next("building", f, BUILDINGS[f]), x: x + 25, z: z + side * 60, building: true });
      }
      for (const kind of post) {
        if (kind === "defence" && ground && armed) {
          taken.push([x + 25, z, 24]);
          spots.push({ f, code: next(kind, f, DEFENCES[f]), x: x + 25, z, fixed: true });
        } else if (kind === "vehicle" && (ground || jobs)) {
          const [vx, vz] = free(45, 16);
          spots.push({ f, code: next(kind, f, TARGETS[f]), x: vx, z: vz });
        }
        else if (kind === "soldiers" && armed) {
          const [sx, sz] = free(40, 14);
          SOLDIERS[f].forEach((code, n) => spots.push({ f, code, x: sx + Math.cos(n * 2.1) * 8, z: sz + Math.sin(n * 2.1) * 8 }));
        }
      }
      // Aircraft only turn up if this unit can shoot them down
      if (air) for (let n = ground ? +(i % 2 === 0 && i > 0) : 1; n > 0; n--) {
        const w = AIRCRAFT[f] ? f : other.find(o => AIRCRAFT[o]);
        spots.push({ f: w, code: next("air", w, AIRCRAFT[w]), x, z, air: true });
      }
    });
    return spots;
  }
  // Puts a unit or building on the battlefield. "friend" keeps it from being shot at or counted as a target.
  async add({ f, code, x, z, grey, scale = 1, ...more }) {
    const [rules] = await this.rulesOf(code);
    if (!this.alive) return;
    const side = grey ? "#8a8a8a" : f ? this.teams[f] : "#" + this.unit.team.getHexString(), t = new Unit(rules, { team: side, place: this.where });
    t.night = this.night;
    t.group.position.set(x, 0, z);
    t.group.scale.setScalar(scale);
    // Facing back along the route
    t.group.rotation.y = Math.PI + (more.fixed || more.friend ? 0 : Math.random() - .5);
    await t.setUpgrades([]);
    const inside = await Promise.all((GARRISON[code] || []).map(this.rulesOf));
    t.crew = inside.map(([r], i) => this.gunner(t, r, i));
    if (!this.alive) return t.dispose();
    this.stage.scene.add(t.group);
    t.frame(0);
    t.size = t.measure().getSize(new THREE.Vector3());
    Object.assign(t, { health: 100, radius: Math.max(t.size.x, t.size.z) * .45, name: code, soldier: rules.go?.how === "walk", home: t.group.position.clone(), rest: Math.random() * 5, side }, more);
    t.centre = () => t.group.position.clone().setY(t.group.position.y + t.size.y * .45);
    t.group.visible = !t.hidden && !t.aboard;
    if (t.air) {
      Object.assign(t, { jet: t.rules.go.how === "jet", action: "move", goal: new THREE.Vector3(), bank: 0, wait: 0 });
      t.group.position.y = t.high = t.jet ? 36 : 28;
    }
    if (t.air || more.action || more.damage) t.update();
    t.preload();
    this.targets.push(t);
    return t;
  }
  count() {
    if (this.dead) return;
    const left = this.targets.filter(live).length, goal = this.special?.goal?.(this) || { left, text: `${left} of ${this.total} targets left`, won: "Battlefield cleared" };
    if (!this.won) this.hud.textContent = goal.text;
    if (!goal.left && this.total && !this.won) {
      this.won = true;
      const s = Math.round(this.time);
      this.hud.textContent = `${goal.won} in ${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
    }
  }
  // The unit's own lines, with a pause between them so it doesn't chatter
  say(action, pause = 5) {
    if (!action || this.clock - this.spoke < pause || !this.voice(action, this.me && this.code)) return false;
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

  // --- Health ---

  // Hard has the game's own damage, armour and reload times
  get real() { return this.level === 2; }
  // How much of something's health a weapon takes, in percent, from the game's damage, blast sizes and armour
  harm(w, { hp, armor }, far, weight = 1) {
    const table = this.armour[armor] || {}, dmg = far <= (w.r1 || 0) ? w.dmg : far <= (w.r2 || 0) ? w.d2 : 0;
    return (dmg || 0) * (table[w.t] ?? table.DEFAULT ?? 1) * weight / hp * 100;
  }
  // A bar over anything that has just been hit
  showHealth(t) {
    if (!t.bar) {
      const part = (colour, order) => {
        const s = new THREE.Sprite(new THREE.SpriteMaterial({ color: colour, depthTest: false, transparent: true }));
        s.renderOrder = order;
        this.stage.scene.add(s);
        return s;
      };
      t.bar = [part("#101010", 8), part("#5fe070", 9)];
    }
    t.barUntil = this.clock + 4;
  }
  drawBar(t) {
    if (!t.bar) return;
    const on = this.clock < t.barUntil && live(t), wide = t.soldier ? 9 : THREE.MathUtils.clamp(t.radius * 1.5, 14, 34), part = Math.max(.02, t.health / 100);
    t.bar.forEach((s, i) => {
      s.visible = on;
      s.position.copy(t.group.position).y += t.size.y + 5;
      s.scale.set(i ? wide * part : wide + 1, i ? 1.4 : 2.4, 1);
      // Keeps the left ends together
      s.center.x = i ? .5 / part : .5;
    });
    t.bar[1].material.color.set(t.health > 60 ? "#5fe070" : t.health > 30 ? "#ffc94d" : "#ff5a48");
  }
  hurt(at, w, direct, weight) {
    if (!this.alive || this.dead || this.spent || !this.fierce) return;
    const { unit } = this, p = unit.group.position, size = Math.max(unit.size.x, unit.size.z) * .45;
    const far = direct ? 0 : this.sea ? at.y > 60 ? Infinity : Math.max(0, hull(this, at).setY(0).distanceTo(at.clone().setY(0)) - 4) : Math.max(0, (this.flies ? at.distanceTo(p) : at.y > 25 ? Infinity : Math.hypot(at.x - p.x, at.z - p.z)) - size);
    const lost = this.harm(w, this.sea?.hull || unit.rules, far, weight) / RANKS[this.rank][3] * BITE * (this.flies ? .6 : 1);
    if (!lost) return;
    this.hurtAt = this.clock;
    this.setHealth(this.health - lost);
    if (this.health <= 0) this.die();
  }
  setHealth(health) {
    const { unit } = this, damage = health <= 50 ? 1 : 0;
    this.health = THREE.MathUtils.clamp(health, 0, 100);
    this.onHealth(this.health);
    if (!this.dead && this.health && unit.damage !== damage) { unit.damage = damage; unit.update(); }
  }
  // Repairs itself after a while without being hit
  mend(dt) {
    if (!this.dead && this.fierce && this.health < 100 && this.clock - this.hurtAt > 4) this.setHealth(this.health + dt * 8);
  }
  die() {
    // Whoever was driving gets out in time, and bombs go off when they're shot
    if (this.me && !this.mode?.boom) return this.leave(true);
    if (this.mode?.boom) return blast(this, this.mode.boom);
    const { unit } = this, walks = this.how === "walk";
    unmask(this);
    this.cancel();
    Object.assign(this, { dead: true, order: null, firing: false, held: false, packed: null });
    this.keys.clear();
    this.say("Die", 0);
    this.play(unit.rules.snd?.die && pick(unit.rules.snd.die), .9, !walks && (this.still ? "building" : "tank"));
    if (!walks) {
      this.effects.explosion(unit.group.position.clone(), THREE.MathUtils.clamp(unit.size.x * .5, 12, 34));
      if (!this.still) unit.burn(1);
      // A ship blows up along its length and goes down
      if (this.sea) for (let i = 0; i < 7; i++) setTimeout(() => this.alive && this.effects.explosion(unit.group.localToWorld(new THREE.Vector3((Math.random() - .5) * this.sea.length * .8, 22, 0)), 22), i * 330);
    }
    unit.damage = walks ? 1 : 2;
    unit.action = walks ? "die" : "idle";
    unit.update();
    const s = Math.round(this.time);
    this.hud.textContent = `${walks ? "Killed" : "Destroyed"} after ${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
    this.onHealth(0, true);
  }
  // Switching these mid-battle keeps everything's share of its health
  setRules(level, fierce) {
    if (this.dead) return;
    if (fierce !== this.fierce) this.setHealth(100);
    Object.assign(this, { level, fierce });
    this.loaded.clear();
    this.onHealth(this.health);
  }

  // --- Enemies shooting back ---

  // The nearest few that can reach you attack, so a whole army doesn't fire at once
  // A soldier inside a building, shooting from whichever wall faces you
  gunner(t, rules, i) {
    return {
      rules, weapon: rules.weapons[""][0], barrel: 0, next: i,
      muzzle: () => {
        const at = t.group.position.clone(), to = this.unit.group.position.clone().sub(at).setY(0).normalize();
        return at.addScaledVector(to, t.radius * .8).addScaledVector(new THREE.Vector3(-to.z, 0, to.x), (i - .5) * t.radius * .6).setY(t.size.y * .45);
      }
    };
  }
  rally(dt) {
    if ((this.rallied = (this.rallied || 0) - dt) > 0) return;
    this.rallied = .5;
    const me = this.unit.group.position, far = t => { const p = this.sea ? hull(this, t.group.position) : me; return Math.hypot(t.group.position.x - p.x, t.group.position.z - p.z) - this.girth; }, ready = this.fierce && !this.dead && !this.spent && !this.mask && !this.special?.unseen && this.unit.group.visible && this.clock > 4;
    const fits = w => w.k !== "boom" && w.c !== "water" && (this.flies ? w.air : !w.sky);
    for (const t of this.targets) {
      const able = ready && live(t) && !t.empty;
      t.gun = able ? weaponsOf(t).find(fits) : null;
      t.shooters = able ? t.crew.filter(c => fits(c.weapon)) : [];
      const guns = [t.gun, ...t.shooters.map(c => c.weapon)].filter(Boolean);
      t.reach = Math.max(0, ...guns.map(w => w.k === "stream" ? 45 : (this.sea ? Math.min(310, w.range * 1.4) : Math.min(150, w.range)) * .85));
      t.foe = null;
      if (!t.reach) t.angry = false;
      else if (t.health < 100 || far(t) < t.reach * 1.3) t.angry = true;
    }
    const near = this.targets.filter(t => t.reach && far(t) < t.reach).sort((a, b) => far(a) - far(b));
    for (const t of near.slice(0, this.still ? BESIEGERS : this.sea ? SHORE : ATTACKERS)) t.foe = t.gun || t.shooters[0].weapon;
  }
  fight(t, dt) {
    const { unit } = this, at = t.group.position, to = unit.group.position.clone().sub(at), off = angle(Math.atan2(-to.z, to.x) - t.group.rotation.y), { go } = t.rules;
    const drives = go && !t.air && !t.soldier && !t.march;
    if (drives) {
      const chase = t.angry && !t.foe && live(t), far = Math.hypot(to.x, to.z), turn = dt * THREE.MathUtils.degToRad(Math.min(go.turn, 120));
      if (chase) t.group.rotation.y += THREE.MathUtils.clamp(off, -turn, turn);
      const ahead = at.clone().add(new THREE.Vector3(Math.cos(t.group.rotation.y), 0, -Math.sin(t.group.rotation.y)).multiplyScalar(t.radius));
      const clear = !this.targets.some(o => o !== t && !o.air && !o.soldier && !o.gone && Math.hypot(o.group.position.x - ahead.x, o.group.position.z - ahead.z) < o.radius + t.radius * .7);
      const top = chase && clear && Math.abs(off) < .5 && far > t.reach * .8 ? go.speed * .8 : 0;
      t.speed += THREE.MathUtils.clamp(top - t.speed, -dt * 60, dt * go.accel);
      at.x += Math.cos(t.group.rotation.y) * t.speed * dt;
      at.z -= Math.sin(t.group.rotation.y) * t.speed * dt;
      const action = live(t) && t.speed > 2 ? "move" : t.foe ? "attack" : "idle";
      if (live(t) && t.action !== action) { t.action = action; t.update(); }
    }
    if (!t.foe || !live(t)) return;
    for (const c of t.shooters) this.volley(t, c, c.weapon);
    if (!t.gun) return;
    let lined;
    t.engaged = 1;
    t.high = this.flies ? Math.atan2(this.height - 4, Math.hypot(to.x, to.z)) : 0;
    if (!t.air && t.hasTurret()) {
      const left = angle(off - t.turret), rate = dt * THREE.MathUtils.degToRad(t.rules.aim?.turn || 120);
      t.turret = angle(t.turret + THREE.MathUtils.clamp(left, -rate, rate));
      lined = Math.abs(left) < .15;
    } else {
      const rate = dt * (t.soldier ? 6 : THREE.MathUtils.degToRad(go?.turn || 0));
      if (!t.jet) t.group.rotation.y += THREE.MathUtils.clamp(off, -rate, rate);
      lined = !go || Math.abs(off) < (t.air ? .5 : .25);
    }
    if (t.soldier && t.action !== "attack") { t.action = "attack"; t.goal = null; t.fleeing = false; t.update(); }
    if (lined && t.raised()) this.volley(t, t, t.gun);
  }
  // One burst from an enemy, or from a soldier inside it
  volley(t, who, gun) {
    if (who.shooting || this.clock < (who.next || 0)) return;
    const { unit } = this, alive = () => this.alive && !this.dead && live(t) && this.fierce;
    // Shots at a building hit the side facing them
    const centre = () => {
      if (this.sea) return hull(this, t.group.position);
      const at = unit.group.position.clone().setY(unit.group.position.y + unit.size.y * (this.still ? .35 : .45));
      return this.still ? at.add(t.group.position.clone().sub(unit.group.position).setY(0).setLength(this.girth * .7)) : at;
    };
    who.shooting = true;
    fireAt({
      unit: who, weapon: gun, real: true, effects: this.effects, alive, more: () => !!t.foe,
      aim: () => Object.assign(centre(), { target: { centre, air: this.flies } }),
      play: (file, volume, kind) => this.play(file, volume * .45, kind),
      hit: (at, w, _, target, weight) => this.hurt(at, w, !!target && !w.r1 && !w.r2, weight)
    }).then(next => { who.shooting = false; who.next = this.clock + (next || 500) / 1000 * (.9 + Math.random() * .3); });
  }

  // --- Capturing buildings and hacking vehicles ---

  begin() {
    const { mode } = this, { position } = this.unit.group, good = t => mode.good ? mode.good(t, this) : live(t) && (mode.job === "capture" ? t.building : !t.building && !t.soldier && !t.air);
    const gap = (t, p) => Math.hypot(t.group.position.x - p.x, t.group.position.z - p.z) - t.radius, close = p => this.targets.filter(good).sort((a, b) => gap(a, p) - gap(b, p))[0];
    let t = close(this.aim);
    if (!t || gap(t, this.aim) > 14) t = close(position);
    if (!t || gap(t, this.aim) > 14 && gap(t, position) > mode.reach + 25) return this.note(mode.ask || JOBS[mode.job][0]);
    this.job = { t, mode, stage: -1, time: 0, tick: 0 };
    this.say(typeof mode.say === "function" ? mode.say(this) : (mode.line || mode.say)?.[1], 0);
  }
  cancel(why) {
    const { job } = this;
    if (!job) return;
    const { mode } = job;
    this.job = null;
    this.unit.hurry = 0;
    if (mode.work) { mode.stop?.(this, job); this.unit.action = null; }
    else if (!job.finished) job.t.setTeam(job.t.side);
    if (why) this.note(why);
  }
  // Walks over first if it's too far away
  approach(want) {
    const { job, unit: { group } } = this, to = job.t.group.position.clone().sub(group.position).setY(0);
    if (job.mode.still || job.mode.work && job.stage >= 0) return;
    if (job.mode.good ? job.stage < 0 && !job.mode.good(job.t, this) : !live(job.t) && !job.finished) return this.cancel();
    const off = angle(Math.atan2(-to.z, to.x) - group.rotation.y);
    if (job.stage < 0 && to.length() - job.t.radius > job.mode.reach + 4 + (job.mode.work ? Math.max(this.unit.size.x, this.unit.size.z) * .4 : 0)) want.set(THREE.MathUtils.clamp(off * 2, -1, 1), Math.abs(off) < .7 ? 1 : 0);
    else if (Math.abs(off) > .15 && job.stage < 1) want.set(THREE.MathUtils.clamp(off * 2, -1, 1), 0);
    else if (job.stage < 0) this.stageOf(0);
  }
  stageOf(n) {
    const { job, unit } = this;
    Object.assign(job, { stage: n, time: 0 });
    if (job.mode.work) {
      const act = job.mode.act;
      unit.action = act && unit.draws[0].rules.pick[`${act}//0/`] !== undefined ? act : "idle";
      unit.update();
      return;
    }
    unit.hurry = n === 1 ? 0 : job.mode.times[n];
    unit.action = job.mode.steps[n];
    unit.restart = true;
    unit.update();
    if (["BlackLotus", "Hacker"].includes(this.code)) this.play(null, .7, ["unpack", "hack", "pack"][n]);
  }
  work(dt) {
    if (this.job.mode.work) {
      const { job } = this;
      job.time += dt;
      if (job.mode.work(this, job, dt) && this.job === job) this.cancel();
      return;
    }
    const { job, unit } = this, { t, mode } = job, [, doing, done] = JOBS[mode.job], length = mode.times[job.stage], lotus = ["BlackLotus", "Hacker"].includes(this.code);
    if (job.stage < 0) return;
    job.time += dt;
    if (job.stage === 1) {
      this.note(`${doing} ${Math.min(100, Math.floor(job.time / length * 100))}%`);
      if ((job.tick += dt) > (lotus ? 1.6 : 1)) { job.tick = 0; this.play(null, .6, lotus ? "hack" : "tick"); }
      // The building flashes between the two sides' colours
      const mine = mode.job === "capture" && job.time * 2 % 1 > .5;
      if (mine !== job.mine) { job.mine = mine; t.setTeam(mine ? unit.team : t.side); }
      // A stream of data, as in the game
      if (lotus) job.stream ||= this.effects.laser(unit.group.position.clone().setY(9), t.centre(), DATA, 60, () => this.job === job && job.stage === 1);
    }
    if (job.time < length) return;
    if (job.stage === 1) {
      job.finished = t.done = true;
      t.setTeam(mode.job === "capture" ? unit.team : "#8a8a8a");
      this.note(done);
      this.say((mode.line || mode.say)[2], 0);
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
    // A quick tap still gets its shot, once the gun has turned
    const lift = e => {
      if (e.pointerId !== this.finger) return;
      this.held = false;
      if (this.firing && !this.shot && !this.flies) this.letGo = this.clock + 2;
      else this.firing = false;
    };
    const release = () => { this.push.set(0, 0); knob.style.translate = ""; };
    this.off = [
      on(window, "keydown", e => {
        if (e.target.closest?.("input, select") || e.metaKey || e.ctrlKey) return;
        if (e.code === "Space") { e.preventDefault(); this.firing = true; }
        if (e.code === "Escape") this.onEnd();
        if (/^Digit[1-9]$/.test(e.code)) this.setMode(+e.code[5] - 1);
        if (e.code === "KeyQ" && !e.repeat) { const all = this.modes.filter(m => !m.tap); this.setMode(this.modes.indexOf(all[(all.indexOf(this.mode) + 1) % all.length])); }
        if (KEYS[e.code]) { e.preventDefault(); this.keys.add(e.code); }
      }),
      on(window, "keyup", e => { this.keys.delete(e.code); if (e.code === "Space") this.firing = false; }),
      on(window, "blur", () => { this.keys.clear(); this.firing = false; }),
      // One finger steers while another shoots, so each is followed on its own
      on(canvas, "pointermove", e => { if (e.pointerType === "mouse" || e.pointerId === this.finger) this.look(e); }),
      on(canvas, "pointerdown", e => { this.finger = e.pointerId; this.look(e); if (this.flies) this.clicked = this.held = true; else { this.firing = true; this.letGo = 0; this.shot = false; } }),
      on(window, "pointerup", lift), on(window, "pointercancel", lift),
      on(canvas, "wheel", e => { e.preventDefault(); this.zoom = THREE.MathUtils.clamp(this.zoom * Math.exp(e.deltaY * .001), .55, 2.3); }, { passive: false }),
      on(this.stick, "pointerdown", e => { e.stopPropagation(); this.stick.setPointerCapture(e.pointerId); steer(e); }),
      on(this.stick, "pointermove", e => this.stick.hasPointerCapture(e.pointerId) && steer(e)),
      on(this.stick, "pointerup", release), on(this.stick, "pointercancel", release)
    ];
  }

  // Switches weapon, adding the upgrade it needs
  async setMode(i) {
    const mode = this.modes[i];
    if (!mode || mode === this.mode || this.dead || this.spent) return;
    // Some buttons do something at once
    if (mode.tap) return mode.tap(this);
    this.cancel();
    this.mode = mode;
    this.onMode();
    if (!this.say((mode.line || mode.say)?.[0], 0) && mode.job) this.note(mode.ask || JOBS[mode.job][0]);
    if (!mode.weapon) this.weapon = null;
    if (!mode.weapon && !mode.up) return;
    await this.unit.setUpgrades(upgradesFor(this.unit, mode));
    if (this.mode === mode && mode.weapon) this.weapon = weaponOf(this.unit, mode);
  }

  step(dt) {
    const { unit, go } = this, { group } = unit;
    this.clock += dt;
    if (this.letGo && (this.shot || this.clock > this.letGo)) { this.letGo = 0; this.firing = false; }
    if (!this.won && this.total) this.time += dt;
    const want = this.push.clone();
    for (const k of this.keys) want.add(new THREE.Vector2(...KEYS[k]));
    want.clampScalar(-1, 1);
    comeBack(this, dt);
    if (this.dead || this.spent) { want.set(0, 0); this.firing = this.clicked = this.held = false; }
    this.rally(dt);
    this.mend(dt);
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
    if (unit.rules.deploy) this.deploy(want, dt);
    const top = this.sea ? go.speed : topSpeed(unit), moving = Math.abs(want.y) > .15 || Math.abs(want.x) > .15, size = Math.max(unit.size.x, unit.size.z);
    const reverse = { jet: 0, walk: .6 }[this.how] ?? .5, gas = Math.abs(want.y) > .15 ? want.y : 0;
    let turn = 0;
    // Buildings stay put, so you look around instead
    if (this.still) this.yaw += want.x * 1.6 * dt;
    else if (Math.abs(want.x) > .15) {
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
    if (this.dead) this.speed *= Math.exp(-3 * dt);
    if (this.sea) moor(this, dt);
    let over = 0;
    for (const t of this.targets) {
      // You can't drive through things, apart from over them
      const x = group.position.x - t.group.position.x, z = group.position.z - t.group.position.z, d = Math.hypot(x, z), gap = t.radius + size * .4;
      // As in the game, vehicles crush soldiers and only the Overlord crushes other vehicles
      if (this.still || this.sea || t.friend && (t.soldier || t.flat || t.aboard)) continue;
      const crushes = !t.friend && !this.flies && !t.air && !t.building && (unit.rules.crusher || 0) > (t.rules.crushable ?? 9);
      if (crushes && Math.abs(this.speed) > 5 && t.health > 0 && d < size * (t.soldier ? .4 : .3) + (t.soldier ? 0 : t.radius * .4)) {
        this.kill(t);
        this.say("Crush", 3);
        if (!t.soldier) t.group.scale.y = .4;
      }
      if (t.group.scale.y < 1 && d < gap * .75) over = 2.5;
      if (t.soldier || crushes) continue;
      if (!this.flies && !t.air && t.health > 0 && d < gap && d > .01) { group.position.x += x / d * (gap - d); group.position.z += z / d * (gap - d); }
    }
    if (!this.sea) group.position.y += ((this.dead ? 0 : this.height) + over - group.position.y) * Math.min(1, dt * (this.flies ? 1.5 : 6));
    group.rotation.x = 0;
    if (this.flies) unit.body.rotation.x = -Math.PI / 2 - unit.steer * .35;

    const fast = Math.abs(this.speed) > 2, action = this.job?.stage >= 0 ? this.job.mode.steps?.[this.job.stage] : this.packed ? this.packed : this.busy ? this.mode.act || "attack" : this.cargo ? this.cargo : fast ? this.gait || "move" : "idle";
    if (this.job?.stage >= 0) this.work(dt);
    else if (!this.dead && unit.action !== action && (!this.busy || !fast || this.how !== "walk")) { unit.action = action; unit.update(); }
    if (moving && !this.going) this.play(unit.rules.snd?.go && pick(unit.rules.snd.go), .5);
    if (moving && !this.going && !this.job) this.say("Move", 7);
    this.going = moving;

    // Units without a turret turn to face what they shoot at. The view stays still meanwhile, or the pointer would end up over somewhere new and they'd never stop turning.
    if (moving || this.job) this.steady = false;
    else if (this.firing && !unit.hasTurret() && !this.flies && !this.sea) this.steady = true;
    if (this.flies) this.sights();
    else {
      this.trace();
      this.lock();
      // Clicking the sea sails there
      if (this.sea && this.firing && !this.shot && !this.over && this.pointer && onWater(this.aim)) {
        Object.assign(this, { firing: false, letGo: 0, order: { at: this.aim.clone() } });
        this.effects.clouds.ring.add({ at: this.aim.clone().setY(1), life: .6, from: 50, to: 8, colour: [.4, 1, .4] });
        this.say("Move", 5);
      }
    }
    const bearing = Math.atan2(-(this.aim.z - group.position.z), this.aim.x - group.position.x);
    const high = this.over ? Math.atan2(this.over.centre().y - group.position.y - unit.size.y * .7, Math.hypot(this.aim.x - group.position.x, this.aim.z - group.position.z)) : 0;
    unit.high = high;
    if (this.firing && this.weapon || this.order?.t || this.busy) unit.engaged = 2;
    if (this.flies) {
      this.lined = true;
      this.ahead = false;
    } else if ((this.still || this.sea) && !unit.hasTurret()) {
      unit.turret = angle(bearing - group.rotation.y);
      this.lined = true;
      this.ahead = false;
    } else if (unit.hasTurret()) {
      const off = unit.rules.deploy && this.packed !== "attack" ? angle(-unit.turret) : angle(bearing - group.rotation.y - unit.turret), rate = dt * THREE.MathUtils.degToRad(unit.rules.aim?.turn || 180);
      unit.turret = angle(unit.turret + THREE.MathUtils.clamp(off, -rate, rate));
      this.lined = Math.abs(off) < .25;
    } else {
      const off = angle(bearing - group.rotation.y);
      // They can shoot a little to either side, so they only turn as far as they need to
      if (this.firing && !moving && Math.abs(off) > ARC) group.rotation.y += THREE.MathUtils.clamp(off - Math.sign(off) * ARC * .95, -dt * 4, dt * 4);
      this.lined = moving || Math.abs(off) <= ARC;
      this.ahead = Math.abs(off) > .6;
    }
    if (this.firing && this.mode?.job) { this.firing = false; if (!this.job) this.begin(); }
    if (this.firing && this.mode?.boom) blast(this, this.mode.boom);
    if (this.firing && this.mode?.strike) { this.firing = false; callIn(this, this.mode); }
    if (this.firing && this.mode?.launch) launch(this);
    if (this.firing && this.mode?.riders) broadside(this);
    if (this.firing) this.mode?.fire?.(this);
    this.special?.step?.(this, dt);
    if (this.mask) {
      this.mask.group.position.copy(this.unit.group.position);
      this.mask.group.rotation.y = this.unit.group.rotation.y;
      this.mask.speed = this.speed;
      this.mask.frame(dt);
    }
    // The viewer only animates the unit you started with
    if (this.me) this.unit.frame(dt);
    if ((this.firing || this.order?.ready) && this.weapon && !this.mode.fire && !this.busy && this.lined && unit.raised() && (!unit.rules.deploy || this.packed === "attack")) this.shoot();
    this.reloading();

    if (Math.abs(this.speed) > 8 && !this.sea && !this.flies && this.how !== "walk" && Math.random() < dt * 22) {
      const back = new THREE.Vector3(-size * .45, 1, (Math.random() - .5) * size * .5);
      this.effects.dust(group.localToWorld(back), size * .22, DUST[this.stage.place]);
    }
    this.targets = this.targets.filter(t => !this.sunk(t, dt));
    for (const t of this.targets) {
      if (t.sinking) continue;
      this.fight(t, dt);
      this.drawBar(t);
      if (t.soldier && !t.foe && !t.friend && !t.march) this.patrol(t, dt);
      if (t.thrown) this.tumble(t, dt);
      if (t.air) this.fly(t, dt);
      t.frame(dt);
      if (!t.soldier && !t.empty && !t.gone && t.group.visible && t.health <= 50 && Math.random() < dt * (t.health <= 0 ? 7 : 4)) this.effects.leak(t.group.position.clone().setY(t.group.position.y + t.size.y * .7), t.health <= 0 && Math.random() < .5 ? "fire" : "smoke", t.radius * .5);
    }
    this.collect(dt, size);
    if (this.badge) { this.badge.position.copy(group.position).y += unit.size.y + 7; this.badge.scale.setScalar(9); }
    if (this.sea) return this.offshore();
    this.stage.follow(group.position, this.how === "walk" ? 200 : 300);
    // The camera follows behind, so left is always the unit's left
    if (!this.steady && !this.still) this.yaw += angle(group.rotation.y - this.yaw) * (1 - Math.exp(-3.2 * dt));
    if (this.still) return this.overlook();
    const up = this.air && !this.flies, far = (this.flies ? 230 : this.how === "walk" ? 105 : 175) * this.zoom * Math.max(1, 1.15 / this.stage.camera.aspect), ahead = new THREE.Vector3(Math.cos(this.yaw), 0, -Math.sin(this.yaw));
    this.stage.camera.position.copy(group.position).addScaledVector(ahead, -far * .85).y = far * (up ? .5 : .62) + this.height * .5;
    this.stage.camera.lookAt(group.position.clone().addScaledVector(ahead, far * (up ? .38 : .16)).setY(this.height * .5 + (up ? 8 : 0)));
    this.scan();
  }
  // Looks at the coast from the sea, whichever way the ship is heading
  offshore() {
    const { camera } = this.stage, { x, z } = this.unit.group.position, far = this.sea.far * this.zoom * Math.max(1, 1.2 / camera.aspect), look = new THREE.Vector3(x + 40, 0, z * .4 - 32);
    camera.position.set(look.x, far * .68, look.z + far * .73);
    camera.lookAt(look);
    this.stage.follow(look, 420);
    this.scan();
  }
  // Behind and above a building, with room to see what's coming
  overlook() {
    const { camera } = this.stage, at = this.unit.group.position, ahead = new THREE.Vector3(Math.cos(this.yaw), 0, -Math.sin(this.yaw)), far = (190 + this.girth * 2.2) * this.zoom * Math.max(1, 1.15 / camera.aspect);
    camera.position.copy(at).addScaledVector(ahead, -far * .7).y = far * .68;
    camera.lookAt(at.clone().addScaledVector(ahead, far * .42).setY(0));
    this.scan();
  }
  // Whatever is destroyed lies there for a bit, then sinks into the ground. Sniped vehicles stay, as you can get in them.
  sunk(t, dt) {
    if (t.health > 0 || t.empty || t.friend) return false;
    const rest = t.soldier ? 5 : 10, sink = t.building ? 4 : 2;
    t.lain = (t.lain || 0) + dt;
    if (t.lain < rest) return false;
    t.sinking = true;
    t.group.position.y -= dt * (t.size.y + 2) / sink;
    if (t.lain < rest + sink) { this.drawBar(t); return false; }
    this.scrap(t);
    return true;
  }
  scrap(t) {
    t.bar?.forEach(s => { s.removeFromParent(); s.material.dispose(); });
    t.dispose();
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
    // Armed helicopters hold still and turn to shoot
    if (t.foe && !t.jet) t.wait = Math.max(t.wait, .6);
    const way = t.goal.clone().sub(at).setY(0), top = t.wait > 0 ? 0 : t.rules.go.speed;
    if (way.length() < 30 || (t.rest -= dt) < 0) {
      const a = Math.random() * 6.28, far = 30 + Math.random() * 110;
      // They circle their own group until you come near
      const me = this.unit.group.position;
      t.goal.copy(me.distanceTo(t.home) < (this.sea ? 480 : 200) ? me : t.home).add(new THREE.Vector3(Math.cos(a) * far, 0, Math.sin(a) * far));
      t.rest = 9;
      if (!t.jet) t.wait = 1.5 + Math.random() * 3;
    }
    const off = angle(Math.atan2(-way.z, way.x) - group.rotation.y), rate = dt * THREE.MathUtils.degToRad(t.rules.go.turn) * (t.jet ? .8 : .5), turn = t.foe && !t.jet ? 0 : THREE.MathUtils.clamp(off, -rate, rate);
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
    const c = this.radar, g = c.getContext("2d"), r = c.width / 2, { position } = this.unit.group, rotation = this.sea ? { y: Math.PI / 2 } : this.still ? { y: this.yaw } : this.unit.group.rotation, RADAR = this.sea ? 620 : 280, css = getComputedStyle(c);
    g.clearRect(0, 0, c.width, c.width);
    g.fillStyle = css.color;
    if (this.sea) {
      const edge = Math.max(0, r + (shore(position.x) - position.z) / RADAR * (r - 7));
      g.fillStyle = "rgb(70 140 200 / .45)";
      g.fillRect(0, edge, r * 2, r * 2 - edge);
      g.fillStyle = css.color;
    }
    g.save(); g.translate(r, r); if (this.sea) g.rotate(Math.PI / 2 - this.unit.group.rotation.y);
    g.beginPath(); g.moveTo(0, -9); g.lineTo(6, 7); g.lineTo(-6, 7); g.fill();
    g.restore();
    for (const t of this.targets) {
      if (t.health <= 0 || !t.group.visible || t.done && !t.building) continue;
      const x = t.group.position.x - position.x, z = t.group.position.z - position.z, a = rotation.y, up = x * Math.cos(a) - z * Math.sin(a), right = x * Math.sin(a) + z * Math.cos(a);
      const k = Math.min(1, RADAR / Math.hypot(up, right)) / RADAR * (r - 7), s = t.soldier ? 5 : t.building ? 15 : 9, px = r + right * k, py = r - up * k;
      g.fillStyle = t.friend ? t.finished || t.pile && !t.boxes ? "#7c8894" : "#6db8ff" : t.done ? "#5fe070" : t.air ? "#ffc94d" : "#ff5a48";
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

  reach(w) { return this.sea ? 620 : this.still ? Math.max(90, Math.min(340, w.range * 1.1)) + this.girth : w.k === "melee" ? 14 : w.range < 30 ? 40 : Math.max(90, Math.min(220, w.range * 1.2)); }
  forward(far) {
    const { position } = this.unit.group, rotation = this.sea ? { y: Math.PI / 2 } : this.still ? { y: this.yaw } : this.unit.group.rotation;
    if (this.sea) far = Math.max(far, position.z + 50);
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
    const { order, go, unit: { group } } = this, { t } = order;
    this.parked = true;
    order.ready = false;
    if (t && (!live(t) || !this.weapon)) { this.order = null; return; }
    const to = (t ? t.group.position : order.at).clone().sub(group.position).setY(0), far = to.length(), off = angle(Math.atan2(-to.z, to.x) - group.rotation.y);
    const stop = t ? this.reach(t.air ? this.skyGun() || this.weapon : this.weapon) * .7 : 0;
    if (!t && far < (this.sea ? 40 : 14)) { this.order = null; return; }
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
    const key = w.slot + w.k, real = this.real;
    if (this.clock < (this.loaded.get(key)?.at || 0)) return;
    this.busy = this.shot = true;
    const aim = () => {
      const at = this.point(), { target } = at;
      if (target && target !== this.last) {
        this.last = target;
        (target.air && this.say("AttackAir", 4)) || this.say(mode.say?.[1], 4) || this.say("Attack", 4);
      }
      return at;
    };
    const more = () => (this.firing || this.order?.ready) && this.lined && w === (this.over ? this.skyGun() : this.weapon);
    const next = await fireAt({ unit: this.unit, weapon: w, aim, more, effects: this.effects, play: this.play, alive: () => this.alive, hit: (at, _, r, t, weight) => this.hit(at, r, w, mode.crew, t, weight), real, rate, streak: this.rank > 2 ? "#ff4a30" : undefined });
    // Long reloads leave the unit free to do something else meanwhile
    if (real && this.real && next) this.loaded.set(key, { at: this.clock + next / 1000, time: next / 1000 });
    setTimeout(() => this.busy = false, (real ? Math.min(next, 600) : next) ?? Math.min(1100, Math.max(160, w.reload || w.gap || 300)) / rate());
  }
  // How far through a long reload the weapon is, or nothing if it's ready
  reloading() {
    if (this.real && this.charge > 0) return this.onReload(1 - this.charge / this.charging);
    const w = this.over ? this.skyGun() : this.weapon, load = this.real && w && this.loaded.get(w.slot + w.k), left = load ? load.at - this.clock : 0;
    this.onReload(left > 0 && load.time > 1.4 ? 1 - left / load.time : null);
  }
  hit(at, radius, w, crew, target, weight) {
    if (!this.alive) return;
    if (this.real && !crew && w.t && !HARMLESS.includes(w.t)) return this.realHit(at, radius, w, target, weight);
    for (const t of this.targets) {
      if (!live(t)) continue;
      if (t !== target && (t.air ? at.distanceTo(t.centre()) > t.radius + radius : at.y > 25 || Math.hypot(at.x - t.group.position.x, at.z - t.group.position.z) > t.radius + radius)) continue;
      const before = t.health;
      // Snipers and neutron shells kill the crew and leave the vehicle. Buildings don't have one.
      if (crew && !t.soldier) { if (t.rules.go) this.kill(t, w, true); continue; }
      const easy = ((t.soldier ? HIT_SOLDIER : HIT)[w.k] || 30) * (t.building ? .25 : 1);
      // Medium is halfway between easy and the game's own damage, however far apart those are
      t.health -= (this.level && w.t && !HARMLESS.includes(w.t) ? Math.sqrt(easy * Math.max(.1, this.harm(w, t.rules, 0, weight))) : easy) * RANKS[this.rank][1];
      this.struck(t, before, w, at);
    }
  }
  struck(t, before, w, at) {
    this.showHealth(t);
    if (t.health <= 0) this.kill(t, w, false, at);
    else if (!t.soldier && before > 50 && t.health <= 50) { t.damage = 1; t.update(); }
  }
  realHit(at, radius, w, target, weight) {
    const gap = t => t === target ? 0 : Math.max(0, (t.air ? at.distanceTo(t.centre()) : at.y > 25 ? Infinity : Math.hypot(at.x - t.group.position.x, at.z - t.group.position.z)) - t.radius);
    let found = this.targets.filter(live);
    // Bullets and beams only hurt whatever they hit
    if (!w.r1 && !w.r2) found = target ? [target].filter(live) : found.filter(t => gap(t) < radius).sort((a, b) => gap(a) - gap(b)).slice(0, 1);
    for (const t of found) {
      const far = gap(t), lost = this.harm(w, t.rules, !w.r1 && !w.r2 ? 0 : far, weight) * RANKS[this.rank][1], before = t.health;
      if (!lost) { if (t === target) this.note("This weapon can't hurt that"); continue; }
      // The ECM Tank shuts vehicles down instead of destroying them
      if (/^SUBDUAL/.test(w.t)) {
        this.showHealth(t);
        if ((t.health = Math.max(1, t.health - lost)) > 1) continue;
        t.done = true;
        t.setTeam("#8a8a8a");
        this.note("Vehicle disabled");
        this.earn(t.rules.xp);
        this.count();
        continue;
      }
      t.health -= lost;
      this.struck(t, before, w, at);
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
  // Gets into a vehicle, which you then drive
  ride(t, { rank, boom } = {}) {
    const { unit } = this;
    this.me = { unit, code: this.code, modes: this.modes, how: this.how, rank: this.rank, xp: this.xp };
    unit.group.visible = false;
    this.targets = this.targets.filter(o => o !== t);
    t.bar?.forEach(s => s.visible = false);
    Object.assign(t, { friend: true, ride: true, foe: null, gun: null, speed: 0 });
    t.setTeam(unit.team);
    Object.assign(this, { unit: t, code: t.name, how: t.rules.go.how, speed: 0, firing: false, job: null, steady: false, rank: 0, xp: 0 });
    this.modes = boom ? [{ label: "Blow up", boom }] : modesOf(t.name, t).filter(m => m.weapon.k !== "boom" && !/^crate/.test(m.up || "")).map(m => ({ ...m, up: m.up || null }));
    this.modes.push({ label: "Get out", tap: d => d.leave() });
    this.mode = this.modes.find(m => !m.tap);
    this.weapon = this.mode?.weapon ? weaponOf(t, this.mode) : null;
    this.loaded.clear();
    this.setHealth(Math.max(60, t.health));
    this.onMode();
    if (rank && t.rules.ranks) { this.xp = t.rules.ranks[rank - 1]; this.promote(rank); }
    else { this.onRank(0, 0); this.note(boom ? "Get close and blow it up" : "It's yours now"); }
    this.count();
  }
  leave(destroyed) {
    const { unit: t, me } = this, at = t.group.position;
    this.cancel();
    Object.assign(this, { unit: me.unit, code: me.code, modes: me.modes, how: me.how, rank: me.rank, xp: me.xp, me: null, speed: 0, firing: false, weapon: null, yaw: t.group.rotation.y });
    this.mode = this.modes.find(m => !m.tap);
    const side = new THREE.Vector3(Math.sin(t.group.rotation.y), 0, Math.cos(t.group.rotation.y)).multiplyScalar(t.radius + 12);
    this.unit.group.position.copy(at).add(side).setY(0);
    this.unit.group.rotation.y = t.group.rotation.y;
    this.unit.group.visible = true;
    t.health = destroyed ? 0 : Math.max(1, this.health);
    t.speed = 0;
    if (destroyed) {
      this.effects.explosion(at.clone(), Math.max(12, t.size.x * .5));
      this.play(t.rules.snd?.die && pick(t.rules.snd.die), .9, "tank");
      t.damage = 2;
      t.burn(1);
      this.say("Eject", 0);
    }
    t.action = "idle";
    t.update();
    this.targets.push(t);
    this.badge?.removeFromParent();
    this.badge = null;
    this.setHealth(100);
    this.onMode();
    this.onRank(this.rank, 0, RANKS[this.rank][0]);
    this.count();
  }
  // Out of bombs
  finale() {
    Object.assign(this, { dead: true, won: true });
    this.hud.textContent = `${(this.score || 0).toLocaleString("en")} damage in total`;
    this.onHealth(0, true);
  }
  stop() {
    this.alive = false;
    this.off.forEach(f => f());
    this.cancel();
    unmask(this);
    delete this.unit.muzzle;
    if (this.sea) { this.special.stop?.(this); this.stage.flood(2); this.effects.wet = null; }
    else this.stage.flood(0);
    if (this.me) { this.targets.push(this.unit); this.unit = this.me.unit; this.me = null; }
    this.unit.group.visible = true;
    this.targets.forEach(t => this.scrap(t));
    this.crates.forEach(c => { c.group.removeFromParent(); c.model.dispose(); });
    this.badge?.removeFromParent();
    this.stick.firstElementChild.style.translate = "";
    const { unit } = this;
    unit.body.rotation.x = -Math.PI / 2;
    unit.body.rotation.z = 0;
    unit.group.position.set(0, 0, 0);
    unit.group.rotation.set(0, 0, 0);
    unit.burn(0);
    Object.assign(unit, { damage: 0, speed: 0, steer: 0, turret: 0, pitch: 0, engaged: 0, high: 0, hurry: 0, action: "idle" });
    unit.pitch = unit.gunAngle();
    unit.update();
  }
}

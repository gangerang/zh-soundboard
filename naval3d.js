// The battleship and the aircraft carrier. They sail along a coast and attack the base on shore.
import * as THREE from "three";
import { Unit, pick, texture } from "./unit3d.js";
import { fireAt, weaponsOf } from "./weapons3d.js";
import { shore } from "./stage3d.js";
import { AIRCRAFT, BUILDINGS, DEFENCES, SOLDIERS, TARGETS } from "./drive3d.js";

const POSTS = 5, GAP = 310;
const angle = a => Math.atan2(Math.sin(a), Math.cos(a));
const here = d => d.unit.group.position;

// --- The base on shore ---

function base({ others, air, special }) {
  const spots = [], turns = {}, next = (kind, f, list) => list[(turns[kind + f] = (turns[kind + f] ?? -1) + 1) % list.length];
  for (let i = 0; i < POSTS; i++) {
    const f = others[i % 2], x = 120 + i * GAP, put = (code, dx, back, more) => spots.push({ f, code, x: x + dx, z: shore(x + dx) - back, ...more });
    put(next("defence", f, DEFENCES[f]), 10, 48, { fixed: true });
    if (i > 2) put(next("defence", f, DEFENCES[f]), 130, 55, { fixed: true });
    put(next("building", f, BUILDINGS[f]), -60, 170, { fixed: true, building: true });
    put(next("building", f, BUILDINGS[f]), 75, 180, { fixed: true, building: true });
    put(next("vehicle", f, TARGETS[f]), -75, 75);
    if (i) put(next("vehicle", f, TARGETS[f]), 80, 95);
    if (i % 2 === 0) SOLDIERS[f].forEach((code, n) => put(code, -25 + n * 9, 38 + n % 2 * 8));
    const w = AIRCRAFT[f] ? f : others.find(o => AIRCRAFT[o]);
    if (air && i) put(next("air", w, special.fliers[w]), 0, 60, { f: w, air: true });
  }
  return spots;
}

// --- Sailing ---

// The nearest part of the hull, so a shot at either end counts as a hit
export function hull(d, to) {
  const { length, beam } = d.sea, { position, rotation: { y } } = d.unit.group, x = to.x - position.x, z = to.z - position.z;
  const along = THREE.MathUtils.clamp(x * Math.cos(y) - z * Math.sin(y), -length / 2, length / 2), across = THREE.MathUtils.clamp(x * Math.sin(y) + z * Math.cos(y), -beam / 2, beam / 2);
  return new THREE.Vector3(position.x + along * Math.cos(y) + across * Math.sin(y), 14, position.z - along * Math.sin(y) + across * Math.cos(y));
}
export const onWater = at => at.z > shore(at.x);
// Keeps the ship in deep enough water, and near the coast
export function moor(d, dt) {
  const { group } = d.unit, { position, rotation } = group, { length, beam } = d.sea;
  const room = 24 + Math.abs(Math.sin(rotation.y)) * length / 2 + Math.abs(Math.cos(rotation.y)) * beam / 2, near = Math.max(...[-1, 0, 1].map(n => shore(position.x + n * length / 2 * Math.cos(rotation.y)))) + room;
  if (position.z < near) {
    position.z += Math.min(near - position.z, dt * 60);
    d.speed *= Math.exp(-dt);
    // Close enough, if the beach is in the way
    if (d.order?.at.distanceTo(position) < length * .7) d.order = null;
  }
  position.z = Math.min(position.z, 420);
  position.x = THREE.MathUtils.clamp(position.x, -160, 120 + (POSTS - 1) * GAP + 220);
  if (d.dead) {
    d.under = (d.under || 0) + dt;
    position.y = -Math.min(70, d.under * d.under * 1.6);
    rotation.z = -Math.min(.16, d.under * .03);
  } else rotation.z = Math.sin(d.clock * .7) * .004;
  // Nobody on shore drives into the sea
  for (const t of d.targets) if (!t.air) t.group.position.z = Math.min(t.group.position.z, shore(t.group.position.x) - 12);
  wake(d, dt);
}
const quad = new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2);
function foam(d, at, size, heading, life) {
  const mesh = new THREE.Mesh(quad, new THREE.MeshBasicMaterial({ map: texture("foam"), transparent: true, depthWrite: false, opacity: 0, polygonOffset: true, polygonOffsetFactor: -2 }));
  mesh.position.copy(at).y = .3 + Math.random() * .2;
  mesh.rotation.y = Math.random() * 6.28;
  d.stage.scene.add(mesh);
  let t = 0;
  d.effects.run(dt => {
    t += dt / life;
    mesh.scale.setScalar(size * (.6 + t * 1.5));
    mesh.position.addScaledVector(heading, dt);
    mesh.material.opacity = .95 * Math.min(1, t * 6) * (1 - t);
    return t < 1;
  }, () => { mesh.removeFromParent(); mesh.material.dispose(); });
}
function wake(d, dt) {
  const { length, beam } = d.sea, speed = Math.abs(d.speed), { group } = d.unit;
  if (d.dead || speed < 4 || (d.foamed = (d.foamed || 0) - dt * speed) > 0) return;
  d.foamed = 5;
  const side = new THREE.Vector3(Math.sin(group.rotation.y), 0, Math.cos(group.rotation.y)), spot = (x, z) => group.localToWorld(new THREE.Vector3(x, 0, z)).setY(0), end = d.speed > 0 ? 1 : -1;
  foam(d, spot(-end * length * .49, (Math.random() - .5) * beam * .4), beam * .8, new THREE.Vector3(), 5);
  for (const s of [-1, 1]) {
    foam(d, spot(end * length * .46, s * beam * .14), beam * .28, side.clone().multiplyScalar(s * speed * .3), 2.6);
    foam(d, spot(-end * length * .3, s * beam * .5), beam * .3, side.clone().multiplyScalar(s * speed * .12), 2.6);
  }
}

// --- Raptors ---

const FULL = 210, HIGH = 95;
async function deck(d) {
  const [rules] = await d.rulesOf("CarrierRaptor"), { unit } = d;
  if (!d.alive) return;
  unit.group.updateMatrixWorld(true);
  // The game's points are a little below the deck, which rises towards the bow
  const spot = (n, up = 4.2) => { const at = unit.group.worldToLocal(unit.bone(n).getWorldPosition(new THREE.Vector3())); at.y += up; return at; };
  d.lanes = [1, 2].map(n => ({ start: spot("RUNWAYSTART" + n), end: spot("RUNWAYEND" + n, 7), touch: spot("RUNWAYLDSTART" + n), halt: spot("RUNWAYLDEND" + n) }));
  d.jets = [];
  await Promise.all([1, 4, 7].flatMap(p => [0, 1].map(async lane => {
    const jet = new Unit(rules, { team: "#" + unit.team.getHexString(), place: d.where });
    await jet.setUpgrades([]);
    if (!d.alive) return jet.dispose();
    Object.assign(jet, { night: d.night, spot: spot(`RUNWAY${lane + 1}PREP${p}`), lane: d.lanes[lane], state: "parked", wait: 0, bank: 0 });
    unit.group.add(jet.group);
    jet.group.position.copy(jet.spot);
    d.jets.push(jet);
  })));
  // The ones nearest the bow go first
  d.jets.sort((a, b) => b.spot.x - a.spot.x);
}
// Sends the next Raptor at whatever you're pointing at
function scramble(d) {
  if (d.clock < (d.sent || 0)) return;
  const jet = d.jets?.find(j => j.state === "parked" && j.wait <= 0), gap = t => Math.hypot(t.group.position.x - d.aim.x, t.group.position.z - d.aim.z) - t.radius;
  d.shot = true;
  if (!jet) { if (d.clock > (d.told || 0)) { d.told = d.clock + 4; d.note("All Raptors are out"); } return; }
  d.sent = d.clock + .5;
  const t = d.over || d.targets.filter(o => d.live(o) && !o.air && gap(o) < 14).sort((a, b) => gap(a) - gap(b))[0];
  Object.assign(jet, { state: "taxi", t: 0, from: jet.group.position.clone(), prey: t || null, goal: d.aim.clone(), fired: false });
  d.say(t?.air ? "AttackAir" : "Attack", 4) || d.say("Attack", 4);
  d.effects.clouds.ring.add({ at: d.aim.clone().setY(2), life: .6, from: 34, to: 6, colour: [1, .4, .2] });
  d.ramps = d.clock + 2.2;
}
const ease = x => x * x * (3 - 2 * x);
function pilot(d, j, dt) {
  const { group } = j, at = group.position, ship = d.unit.group;
  j.t += dt;
  j.wait -= dt;
  if (j.state === "parked") return;
  if (j.state === "taxi") {
    at.lerpVectors(j.from, j.lane.start, ease(Math.min(1, j.t / .6)));
    if (j.t < .6) return;
    Object.assign(j, { state: "launch", t: 0 });
    d.play(pick(j.rules.snd.loop), .5);
    d.effects.puff(j.group.getWorldPosition(new THREE.Vector3()), new THREE.Vector3(0, .4, 0), 8);
  }
  if (j.state === "launch") {
    // The catapult throws it off the bow
    const k = Math.min(1, j.t / 1);
    at.lerpVectors(j.lane.start, j.lane.end, k * k);
    j.speed = 60 + k * 120;
    if (k < 1) return;
    d.stage.scene.attach(group);
    group.rotation.set(0, ship.rotation.y, 0);
    Object.assign(j, { state: "out", t: 0 });
  }
  if (j.state === "land") {
    const k = Math.min(1, j.t / 1.9);
    if (k < .6) at.lerpVectors(j.from, j.lane.halt, 1 - (1 - k / .6) ** 2);
    else at.lerpVectors(j.lane.halt, j.spot, ease((k - .6) / .4));
    group.rotation.y = angle(group.rotation.y) * Math.exp(-dt * 6);
    j.body.rotation.x = -Math.PI / 2;
    j.speed = k < .3 ? 60 : 0;
    // Only Hard makes them rearm first
    if (k === 1) Object.assign(j, { state: "parked", wait: d.real ? 5 : 0 });
    return;
  }
  let to, height = HIGH;
  const back = j.state === "back", w = weaponsOf(j)[0];
  if (back) {
    // Lines up behind the ship, then comes in over the stern
    const { touch } = j.lane, behind = ship.localToWorld(new THREE.Vector3(touch.x - 330, 0, touch.z)), over = ship.localToWorld(touch.clone());
    if (!j.final) { to = behind; if (Math.hypot(behind.x - at.x, behind.z - at.z) < 60) j.final = true; }
    else {
      to = over;
      const far = Math.hypot(over.x - at.x, over.z - at.z);
      height = over.y + 3 + Math.min(HIGH, far * .18);
      if (far < 22) {
        ship.attach(group);
        group.rotation.set(0, group.rotation.y, 0);
        return Object.assign(j, { state: "land", t: 0, final: false, from: group.position.clone() });
      }
    }
  } else {
    // Picks something else nearby if another Raptor got there first
    if (j.prey && !d.live(j.prey) && !j.fired) {
      const far = t => Math.hypot(t.group.position.x - j.goal.x, t.group.position.z - j.goal.z);
      j.prey = d.targets.filter(t => d.live(t) && far(t) < 190).sort((a, b) => far(a) - far(b))[0] || null;
    }
    to = j.prey ? j.prey.group.position : j.goal;
    if (j.prey) j.goal.copy(to);
    if (j.prey?.air) height = Math.max(30, to.y + 8);
  }
  const way = to.clone().sub(at).setY(0), off = angle(Math.atan2(-way.z, way.x) - group.rotation.y), rate = dt * 1.9, turn = THREE.MathUtils.clamp(off, -rate, rate);
  group.rotation.y += turn;
  j.bank += ((dt ? turn / dt : 0) * .5 - j.bank) * Math.min(1, dt * 4);
  j.body.rotation.x = -Math.PI / 2 - j.bank;
  j.speed += THREE.MathUtils.clamp((j.final ? 160 : FULL) * (Math.abs(off) > 1.2 ? .65 : 1) - j.speed, -dt * 140, dt * 140);
  at.x += Math.cos(group.rotation.y) * j.speed * dt;
  at.z -= Math.sin(group.rotation.y) * j.speed * dt;
  at.y += (height - at.y) * Math.min(1, dt * (j.final ? 2.6 : 1.4));
  if (back) return;
  if (!j.fired && way.length() < 230 && Math.abs(off) < .3) {
    const { prey } = j, aim = () => {
      const p = prey && d.live(prey) ? prey.centre() : j.goal.clone().setY(prey?.air ? 30 : 1);
      return Object.assign(p, { target: prey && d.live(prey) ? prey : null });
    };
    j.fired = true;
    fireAt({ unit: j, weapon: w, real: true, effects: d.effects, play: d.play, alive: () => d.alive, aim, hit: (p, _, r, t, weight) => d.hit(p, r, w, false, t, weight) });
    j.t = 0;
  }
  if (j.fired ? j.t > .75 : j.t > 14) Object.assign(j, { state: "back", final: false });
}

// --- Who does what ---

const sail = { spots: base, help: tap => `${tap} the sea to sail there, or the shore to attack.` };
const SHIP = { hp: 1500, armor: "StructureArmor" };
export const NAVAL = {
  Battleship: {
    ...sail, hull: SHIP, length: 330, beam: 44, far: 560, go: { speed: 48, turn: 16, accel: 14, brake: 18 }, start: 170,
    modes(d) {
      // Both turrets fire, each from its three barrels
      const { unit } = d, [w] = unit.rules.weapons[""];
      unit.muzzle = () => {
        const n = unit.barrel;
        unit.barrel = n >> 1;
        const at = Unit.prototype.muzzle.call(unit, n % 2 ? "S" : "P");
        unit.barrel = n;
        return at;
      };
      d.modes.length = 0;
      return [{ label: "Guns", slot: "A", weapon: { ...w, slot: "A", gap: 190, clip: 6, reload: 2600 } }];
    }
  },
  AircraftCarrier: {
    ...sail, hull: { ...SHIP, hp: 2200 }, length: 540, beam: 110, far: 800, go: { speed: 40, turn: 11, accel: 10, brake: 14 }, start: 235, backwards: true, air: true,
    fliers: { USA: ["Comanche", "Raptor"], China: ["Helix", "Mig"] },
    modes: () => [{ label: "Raptors", slot: "A", weapon: { slot: "A", k: "missile", air: 1, range: 400 }, fire: scramble }],
    setup: deck,
    step(d, dt) {
      const action = d.clock < (d.ramps || 0) ? "launch" : null;
      if (d.cargo !== action) d.cargo = action;
      for (const j of d.jets || []) { pilot(d, j, dt); j.frame(dt); }
    },
    stop(d) { for (const j of d.jets || []) j.dispose(); }
  }
};

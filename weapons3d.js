// Firing: turns a weapon from the game's data into shots, sounds and hits
import * as THREE from "three";
import { pick } from "./unit3d.js";

const wait = ms => new Promise(r => setTimeout(r, ms));
export const weaponsOf = unit => {
  const all = unit.rules.weapons || {};
  return all[unit.gear()] || all[""] || Object.values(all)[0] || [];
};
export const weaponIn = (unit, slot = "P") => weaponsOf(unit).find(w => w.slot === slot);

// Units with more than one way to shoot: [label, weapon slot, upgrade it needs, extras].
// Guns that only hit aircraft are left out.
const GATTLING = { slot: "A", k: "bullet", clip: 6, gap: 90, range: 150, snd: ["bgatweaa", "bgatweab", "bgatweac", "bgatwead"] };
const NAPALM = { slot: "B", k: "bomb", c: "fire", m: "excarptbmb", range: 60, reload: 1000 };
const MODES = {
  Ranger: [["Rifle", "P"], ["Flashbang", "S", "Upgrade_AmericaRangerFlashBangGrenade", { act: "b" }]],
  ColonelBurton: [["Rifle", "P"], ["Knife", "S", null, { act: "b" }]],
  MissileDefender: [["Missile", "P"], ["Laser-guided missile", "S"]],
  Humvee: [["Machine gun", "P"], ["TOW missile", "S", "Upgrade_AmericaTOWMissile"]],
  Comanche: [["Gatling gun", "P"], ["Anti-tank missiles", "S"], ["Rocket pods", "T", "Upgrade_ComancheRocketPods"]],
  DragonTank: [["Flamethrower", "P"], ["Fire wall", "S"]],
  NukeCannon: [["Nuclear shell", "P"], ["Neutron shell", "S", null, { crew: true }]],
  OverlordTank: [["Cannons", "P"], ["Gattling cannon", "A", "Upgrade_ChinaOverlordGattlingCannon", { weapon: GATTLING }]],
  Helix: [["Minigun", "P"], ["Gattling cannon", "A", "Upgrade_ChinaHelixGattlingCannon", { weapon: GATTLING }], ["Napalm bomb", "B", "Upgrade_HelixNapalmBomb", { weapon: NAPALM }]],
  JarmenKell: [["Rifle", "P"], ["Snipe driver", "S", null, { crew: true }]],
  ScudLauncher: [["Explosive warhead", "P"], ["Toxin warhead", "S"]],
  ToxinTractor: [["Toxin spray", "P"], ["Contaminate", "S"]],
  ScorpionTank: [["Cannon", "P"], ["Rocket", "S", "Upgrade_GLAScorpionRocket"]],
  Technical: [["Machine gun", "P", ""], ["Cannon", "P", "crate1"], ["Rockets", "P", "crate2"]]
};
const NAMES = { bullet: "Guns", shell: "Cannon", missile: "Missile", laser: "Laser", bomb: "Bomb", boom: "Blow up", throw: "Throw", melee: "Knife" };
export function modesOf(code, unit) {
  const all = unit.rules.weapons || {}, has = id => unit.rules.up?.options.some(o => o.id === id);
  const modes = (MODES[code] || []).filter(([, , up]) => !up || has(up)).map(([label, slot, up, more]) => ({ label, slot, up, ...more, weapon: more?.weapon || (all[up] || all[""])?.find(w => w.slot === slot) })).filter(m => m.weapon);
  const first = weaponIn(unit);
  return modes.length ? modes : first ? [{ label: first.k === "stream" ? { fire: "Flame", water: "Spray" }[first.c] || "Spray toxin" : NAMES[first.k], slot: "P", weapon: first }] : [];
}
// The upgrades a mode needs, on top of what the unit has
export function upgradesFor(unit, mode) {
  const active = new Set(unit.active), options = unit.rules.up?.options || [];
  if (mode.up === "") for (const o of options) if (o.group === "salvage") active.delete(o.id);
  if (mode.up && !active.has(mode.up)) {
    const group = options.find(o => o.id === mode.up).group;
    for (const o of options) if (o.group === group) active.delete(o.id);
    active.add(mode.up);
  }
  return active;
}
// Salvage can improve a weapon, so look again once the upgrades are on
export const weaponOf = (unit, mode) => ["A", "B"].includes(mode.slot) ? mode.weapon : weaponIn(unit, mode.slot) || mode.weapon;

const blastSize = w => w.c === "nuke" ? 18 : w.k === "bomb" ? 24 : Math.max(w.k === "missile" ? 6 : 4.5, Math.min(16, (w.r || 0) * .55));

// Fires one burst at a point. hit(at, weapon, radius) is called wherever something lands.
export async function fireAt({ unit, weapon: w, aim, effects, play, hit = () => {}, alive = () => true, explode }) {
  if (w.k === "boom") return explode?.(w);
  const many = { bullet: Math.min(6, Math.max(3, w.clip || 4)), stream: 26, missile: Math.min(8, w.clip || 1), shell: Math.min(4, w.clip || 1) }[w.k] || 1;
  const gap = w.k === "stream" ? 40 : Math.min(450, Math.max(60, w.gap || 100));
  for (let i = 0; i < many && alive(); i++) {
    const launch = ["missile", "bomb", "throw"].includes(w.k), from = unit.muzzle(w.slot, launch), to = aim(), direction = to.clone().sub(from).normalize();
    const land = at => { effects.explosion(at, blastSize(w), w.c); play(w.hit ? pick(w.hit) : null, .5, "boom"); hit(at, w, blastSize(w) * 1.3); };
    if (w.k !== "stream" || i === 0) play(w.snd && pick(w.snd), .7);
    if (w.k === "bullet") {
      if (w.slot !== "A") unit.flash = .05;
      const end = to.clone().add(new THREE.Vector3(Math.random() - .5, Math.random() * .6, Math.random() - .5).multiplyScalar(4));
      effects.muzzle(from, direction, unit.rules.go?.how === "walk" ? 1.6 : 2.8);
      effects.tracer(from, end);
      setTimeout(() => { if (alive()) { effects.spark(end); hit(end, w, 4); } }, from.distanceTo(end) / .42);
    } else if (w.k === "laser") {
      effects.beam(from, to, w.c, 1.6, .55);
      effects.glow(from, 900, w.c);
      effects.clouds.flare.add({ at: to.clone(), life: .4, from: 9, to: 3, colour: new THREE.Color(w.c).toArray() });
      hit(to, w, 6);
    } else if (w.k === "stream") {
      effects.stream(from, direction, Math.min(45, from.distanceTo(to)), w.c);
      if (i % 5 === 4) hit(from.clone().addScaledVector(direction, Math.min(45, from.distanceTo(to))), w, 10);
    } else if (w.k === "melee") hit(to, w, 6);
    else if (w.k === "shell") {
      unit.flash = .08;
      unit.recoil = 1;
      effects.muzzle(from, direction, 5);
      effects.puff(from, direction, 4);
      effects.projectile({ from, to, speed: 260, model: w.m, arc: from.distanceTo(to) * (w.range > 200 ? .28 : .03), done: land });
    } else {
      if (w.k === "missile") effects.puff(from, direction.clone().negate(), 3);
      effects.projectile({ from, to, speed: w.k === "missile" ? 130 : 60, model: w.m, trail: w.k === "missile", size: 1.4, arc: from.distanceTo(to) * (w.k === "missile" ? w.range > 250 ? .35 : .05 : w.k === "throw" ? .3 : 0), done: land });
    }
    unit.barrel++;
    if (i < many - 1) await wait(gap);
  }
}

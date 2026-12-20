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
// "say" is the lines for switching to it and for attacking with it.
// Guns that only hit aircraft are left out.
const GATTLING = { slot: "A", air: 1, t: "GATTLING", dmg: 10, fly: { v: 1200 }, k: "bullet", gap: 250, spin: [1, 5, 2000], range: 150, snd: ["bgatweaa", "bgatweab", "bgatweac", "bgatwead"] };
const NAPALM = { slot: "B", k: "bomb", t: "EXPLOSION", dmg: 75, r1: 5, d2: 40, r2: 30, c: "fire", fly: { v: 300, u: 1, a: 64 }, m: "excarptbmb", range: 60, reload: 1000 };
const MODES = {
  Ranger: [["Rifle", "P", null, { say: ["ModeGun"] }], ["Flashbang", "S", "Upgrade_AmericaRangerFlashBangGrenade", { act: "b", say: ["ModeFlashBang"] }]],
  ColonelBurton: [["Rifle", "P"], ["Knife", "S", null, { act: "b", say: ["ModeKnife", "AttackKnife"] }]],
  MissileDefender: [["Missile", "P"], ["Laser-guided missile", "S", null, { say: ["ModeLaser", "AttackLaser"] }]],
  Humvee: [["Machine gun", "P"], ["TOW missile", "S", "Upgrade_AmericaTOWMissile", { say: [null, "AttackTOW"] }]],
  Comanche: [["Gatling gun", "P"], ["Anti-tank missiles", "S"], ["Rocket pods", "T", "Upgrade_ComancheRocketPods", { say: ["ModeRocketPods", "AttackRocket"] }]],
  DragonTank: [["Flamethrower", "P"], ["Fire wall", "S", null, { say: ["ModeFireStorm", "FireStorm"] }]],
  NukeCannon: [["Nuclear shell", "P"], ["Neutron shell", "S", null, { crew: true }]],
  OverlordTank: [["Cannons", "P"], ["Gattling cannon", "A", "Upgrade_ChinaOverlordGattlingCannon", { weapon: GATTLING }]],
  Helix: [["Minigun", "P"], ["Gattling cannon", "A", "Upgrade_ChinaHelixGattlingCannon", { weapon: GATTLING }], ["Napalm bomb", "B", "Upgrade_HelixNapalmBomb", { weapon: NAPALM, say: ["ModeNapalmBomb"] }]],
  JarmenKell: [["Rifle", "P"], ["Snipe driver", "S", null, { crew: true, say: ["ModeSnipe", "Snipe"] }]],
  ScudLauncher: [["Explosive warhead", "P", null, { say: ["ModeHiEx"] }], ["Toxin warhead", "S", null, { say: ["ModeAnthrax"] }]],
  ToxinTractor: [["Toxin spray", "P"], ["Contaminate", "S", null, { say: ["ModeContam", "AttackContam"] }]],
  ScorpionTank: [["Cannon", "P"], ["Rocket", "S", "Upgrade_GLAScorpionRocket", { say: ["ModeRocket", "AttackRocket"] }]],
  CombatCycle: [["Rebel", "P", "rider2"], ["RPG Trooper", "P", "rider3"], ["Jarmen Kell", "P", "rider4"], ["Snipe driver", "S", "rider4", { crew: true }]],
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

// Fires one burst. aim() gives a point, with a target if it is locked on to one.
// hit(at, weapon, radius, target) is called wherever something lands.
// Guns that never reload keep going for as long as more() says.
// With real, it fires and reloads exactly as often as in the game, and returns how long until the next burst.
export async function fireAt({ unit, weapon: w, aim, effects, play, hit = () => {}, alive = () => true, explode, rate = () => 1, streak, more, real }) {
  if (w.k === "boom") return explode?.(w);
  const rapid = w.k === "bullet" && !w.clip && (w.gap || 500) <= 500, many = rapid ? more ? Infinity : w.spin ? 18 : 8 : real && w.k !== "stream" ? w.clip || 1 : { bullet: Math.min(6, Math.max(3, w.clip || 4)), stream: 26, laser: w.b?.life >= w.gap ? Math.round(1800 / w.gap) : 1, missile: Math.min(8, w.clip || 1), shell: Math.min(4, w.clip || 1) }[w.k] || 1;
  const gap = w.k === "stream" ? 40 : Math.min(real ? Infinity : 450, Math.max(60, w.gap || 100));
  // Beams and sprays land fewer, heavier hits than in the game, adding up to the same
  const beam = Math.max(300, w.gap || 0);
  // Some lasers stay on for as long as they're firing
  const steady = w.k === "laser" && w.b.life >= w.gap;
  let pause, heard = 0;
  for (let i = 0; i < many && alive() && (!i || !rapid || !more || more()); i++) {
    const now = performance.now();
    const launch = ["missile", "bomb", "throw"].includes(w.k), from = unit.muzzle(w.slot, launch), to = aim(), { target } = to, direction = to.clone().sub(from).normalize();
    const land = at => { effects.explosion(at, blastSize(w), w.c); play(w.hit ? pick(w.hit) : null, .5, "boom"); hit(at, w, blastSize(w) * 1.3, target); };
    if (w.k === "stream" ? i === 0 : now - heard > 140) { heard = now; play(w.snd && pick(w.snd), .7); }
    if (w.k === "bullet") {
      if (w.slot !== "A") unit.flash = .05;
      const end = to.clone().add(new THREE.Vector3(Math.random() - .5, Math.random() * .6, Math.random() - .5).multiplyScalar(4));
      effects.muzzle(from, direction, unit.rules.go?.how === "walk" ? 1.6 : 2.8);
      effects.tracer(from, end, streak, w.fly?.v);
      setTimeout(() => { if (alive()) { if (target) end.copy(target.centre()); effects.spark(end); hit(end, w, 4, target); } }, w.fly?.lag ? from.distanceTo(end) / w.fly.lag * 1000 : 0);
    } else if (w.k === "laser") {
      const life = w.b.life / 1000, bones = w.b.at.map(n => unit.bone(n)).filter(Boolean), bone = bones[unit.barrel % bones.length];
      bone?.getWorldPosition(from);
      effects.laser(from, to.clone(), w.b, steady && real ? Math.max(life, beam / 1000 + .05) : life);
      effects.glow(from, 120, w.c);
      hit(to, w, 6, target, beam / (w.gap || 300));
    } else if (w.k === "stream") {
      effects.stream(from, direction, Math.min(45, from.distanceTo(to)), w.c);
      if (i % 5 === 4) hit(from.clone().addScaledVector(direction, Math.min(45, from.distanceTo(to))), w, 10, null, 200 / (w.gap || 200));
    } else if (w.k === "melee") hit(to, w, 6, target);
    else if (w.k === "shell") {
      unit.flash = .08;
      unit.recoil = 1;
      effects.muzzle(from, direction, 5);
      effects.puff(from, direction, 4);
      effects.projectile({ from, to, fly: w.fly, range: w.range, model: w.m, done: land });
    } else {
      if (w.k === "missile") effects.puff(from, direction.clone().negate(), 3);
      effects.projectile({ from, to, fly: w.fly, range: w.range, model: w.m, trail: w.k === "missile", size: 1.4, track: w.k === "missile" && target ? () => target.centre() : null, flat: target?.air, done: land });
    }
    unit.barrel++;
    // Gattling guns speed up while they keep firing
    let speed = 1;
    if (w.spin) {
      const [double, triple, coast] = w.spin;
      unit.shots = now - (unit.lastShot || 0) > coast + gap ? 1 : unit.shots + 1;
      unit.lastShot = now;
      speed = unit.shots > triple ? 3 : unit.shots > double ? 2 : 1;
      unit.whirl = { speed, until: now + coast };
    }
    pause = gap / speed / rate();
    if (i < many - 1) await wait(pause);
  }
  return rapid ? pause : real ? Math.max(160, w.k === "laser" ? beam : w.clip && w.reload || w.gap || w.reload || 500) / rate() : undefined;
}

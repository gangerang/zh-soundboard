// Structures that can shoot, blow up or launch something. They stay put, so the enemy comes to them in waves.
import * as THREE from "three";
import { pick } from "./unit3d.js";
import { blastText, bomb, explode, squad, windows, wound } from "./jobs3d.js";

const WAVES = 6;
const TROOPS = { USA: ["Ranger", "Ranger", "MissileDefender"], China: ["RedGuard", "RedGuard", "TankHunter"], GLA: ["Rebel", "Rebel", "RPGTrooper"] };
const ARMOUR = { USA: ["Humvee", "CrusaderTank", "PaladinTank"], China: ["BattleMasterTank", "GattlingTank", "DragonTank"], GLA: ["Technical", "ScorpionTank", "MarauderTank"] };
const AIRCRAFT = { USA: ["Comanche", "Raptor"], China: ["Helix", "Mig"] };
const here = d => d.unit.group.position;
const angle = a => Math.atan2(Math.sin(a), Math.cos(a));
const nearby = r => new THREE.Vector3((Math.random() - .5) * r * 2, 0, (Math.random() - .5) * r * 2);

// --- Waves ---

async function send(d) {
  const n = d.wave = (d.wave || 0) + 1, f = d.others[n % 2], { crowd = 1 } = d.special, jobs = [];
  d.sending = true;
  // Clears the wrecks from two waves ago
  for (const t of d.targets) if (t.wave < n - 1) { t.bar?.forEach(s => { s.removeFromParent(); s.material.dispose(); }); t.dispose(); }
  d.targets = d.targets.filter(t => !(t.wave < n - 1));
  // Two groups, both in view wherever you're looking
  const groups = n > 1 ? 2 : 1, come = (code, g, i, more) => {
    const a = d.yaw + (groups > 1 ? (g ? -.5 : .5) : 0) + (Math.random() - .5) * .25, far = d.girth + 235 + Math.random() * 25 + i * 9;
    jobs.push(d.add({ f, code, x: here(d).x + Math.cos(a) * far + (i % 3 - 1) * 5, z: here(d).z - Math.sin(a) * far + (i % 3 - 1) * 11, march: true, wave: n, keep: d.special.keep ?? 35 + Math.random() * 40, ...more }).catch(e => console.warn(e)));
  };
  const soldiers = Math.round((2 + n) * crowd), tanks = Math.round((n + 1) / 2 * crowd);
  for (let i = 0; i < soldiers; i++) come(TROOPS[f][i % 3], i % groups, i >> 1);
  for (let i = 0; i < tanks; i++) come(ARMOUR[f][(i + (n >> 1)) % 3], (i + 1) % groups, i + 3);
  if (d.air && n % 2 === 0) {
    const w = AIRCRAFT[f] ? f : d.others.find(o => AIRCRAFT[o]);
    for (let i = 0; i < n / 2; i++) come(AIRCRAFT[w][i % 2], i % 2, i * 3, { f: w, air: true });
  }
  await Promise.all(jobs);
  if (!d.alive) return;
  for (const t of d.targets) if (t.wave === n) t.group.rotation.y = Math.atan2(t.group.position.z - here(d).z, here(d).x - t.group.position.x);
  d.sending = false;
  if (n > 1) d.note(n === WAVES ? "Last wave" : `Wave ${n}`);
  d.count();
}
function march(d, t, dt) {
  const at = t.group.position;
  if (!t.march || t.aboard) return;
  if (!d.live(t)) { if (!t.air) t.speed = 0; return; }
  if (t.air) return t.home.copy(here(d));
  const to = here(d).clone().sub(at).setY(0), far = to.length() - d.girth, keep = t.reach ? Math.min(t.keep + 30, t.reach * .8) : t.keep, go = !t.foe && !d.dead && far > keep + (t.speed ? 0 : 8);
  if (go) {
    const way = to.normalize();
    // Keeps clear of the others
    for (const o of d.targets) if (o !== t && o.march && !o.air && d.live(o)) {
      const x = at.x - o.group.position.x, z = at.z - o.group.position.z, gap = Math.hypot(x, z), room = t.radius + o.radius + 2;
      if (gap < room && gap > .01) way.add(new THREE.Vector3(x / gap, 0, z / gap).multiplyScalar(1.2 * (1 - gap / room)));
    }
    t.group.rotation.y += THREE.MathUtils.clamp(angle(Math.atan2(-way.z, way.x) - t.group.rotation.y), -dt * 3, dt * 3);
    t.speed = THREE.MathUtils.clamp(t.rules.go.speed, 24, 45);
    at.addScaledVector(way.setLength(1), t.speed * dt);
  } else t.speed = 0;
  const action = go ? "move" : t.foe ? "attack" : "idle";
  if (t.action !== action) { t.action = action; t.update(); }
}
const foes = d => d.targets.filter(d.live).length;
function step(d, dt) {
  for (const t of d.targets) march(d, t, dt);
  run(d, dt);
  if (d.dead || d.sending || foes(d)) { d.lull = 2; return; }
  if ((d.lull = (d.lull ?? 1) - dt) < 0 && (d.wave || 0) < WAVES) send(d);
}
const goal = d => {
  const left = foes(d), n = d.wave || 0;
  return { left: left + (WAVES - n) + (d.sending ? 1 : 0), text: !n || !left ? "Enemies on their way" : `Wave ${n} of ${WAVES}, ${left} left`, won: "Base defended" };
};
const base = { spots: () => [], step, goal };

// --- Superweapons ---

export function launch(d) {
  const { steps, fire, label } = d.mode.launch;
  if (d.charge > 0) { if (!d.routine && d.charge > .5) d.note(`Ready in ${Math.ceil(d.charge)}s`); d.firing = d.routine && d.mode.launch.steer; return; }
  const spot = d.aim.clone().setY(0), lasts = steps.reduce((n, s) => n + s[1], 0), way = spot.clone().sub(here(d)).setY(0);
  if (way.length() > 420) spot.copy(here(d)).add(way.setLength(420)).setY(0);
  // Only Hard makes you wait for it to charge
  d.charge = d.charging = lasts + (d.real ? 10 : .3);
  d.routine = { steps, n: -1, left: 0 };
  d.effects.clouds.ring.add({ at: spot.clone().setY(2), life: 1.2, from: 70, to: 12, colour: [1, .4, .2] });
  d.note(label);
  fire(d, spot);
}
// Plays the building's own opening, launching and closing animations
function run(d, dt) {
  d.charge = Math.max(0, (d.charge || 0) - dt);
  const r = d.routine;
  if (!r || (r.left -= dt) > 0) return;
  const next = r.steps[++r.n];
  if (!next) { d.routine = null; d.cargo = null; d.unit.hurry = 0; return; }
  r.left = next[1];
  d.unit.hurry = next[1];
  d.unit.restart = true;
  d.cargo = next[0];
}
const later = (d, s, f) => setTimeout(() => d.alive && !d.dead && f(), s * 1000);
// The game's nuke does 3,500 damage within 60 and tails off to 300 at 210
const NUKE = [bomb(3200, 60, 1200, 110), bomb(300, 210, 0, 0)], SCUD = bomb(500, 50, 150, 90), BEAM = { ...bomb(80, 22, 0, 0), t: "PARTICLE_BEAM" };
const nuke = {
  label: "Nuclear missile", launch: {
    label: "Nuclear launch detected", steps: [["o1", 1], ["w1", 1.8], ["c1", 1]], fire(d, spot) {
      later(d, 1.1, () => {
        const from = d.unit.muzzle("P", true), high = 300;
        d.play(null, .8, "scud");
        d.effects.puff(from, new THREE.Vector3(0, -1, 0), 12);
        d.effects.projectile({ from, to: spot, speed: 330, model: "nbnrocket", trail: true, size: 5, via: [from.clone().setY(high), spot.clone().setY(high)], done: at => {
          d.effects.mushroom(at, 36);
          d.play(null, 1, "nuke");
          if (!d.alive) return;
          const damage = NUKE.reduce((n, w) => n + wound(d, at, w, true), 0);
          d.note(damage ? `${damage.toLocaleString("en")} damage` : "Nothing was close enough");
          d.count();
        } });
      });
    }
  }
};
const storm = {
  label: "Scud Storm", launch: {
    label: "Scud Storm launched", steps: [["att", 5]], fire(d, spot) {
      const [w] = Object.values(d.unit.rules.weapons).flat();
      for (let i = 0; i < 9; i++) later(d, 1.1 + i * .38, () => {
        d.unit.barrel = i;
        const from = d.unit.muzzle("P", true), to = spot.clone().add(nearby(i ? 30 : 0));
        d.play(pick(w.snd), .7);
        d.effects.projectile({ from, to, fly: { v: 420, u: 1, a: 675 }, model: w.m, trail: true, size: 3, via: [from.clone().setY(220), to.clone().setY(220)], done: at => {
          d.effects.explosion(at, 15, "toxin");
          d.play(null, .6, "scud");
          if (d.alive) { wound(d, at, SCUD, true); d.count(); }
        } });
      });
    }
  }
};
const FIRING = 6;
const particle = {
  label: "Particle beam", launch: {
    label: "Hold and drag to steer the beam", steer: true, steps: [["un", 1.4], ["deploy", FIRING], ["pack", 1.4]], fire(d, spot) {
      later(d, 1.4, () => {
        const top = here(d).clone().setY(d.unit.size.y * .8), { effects } = d;
        d.play(null, .8, "beam");
        effects.beam(top, top.clone().setY(900), "#5fb4ff", 7, FIRING);
        const beam = effects.beam(spot.clone().setY(900), spot, "#5fb4ff", 12, FIRING, false);
        let t = 0, pulse = 0;
        effects.run(dt => {
          if (!d.alive || d.dead) return false;
          const way = d.aim.clone().setY(0).sub(spot);
          spot.add(way.setLength(Math.min(way.length(), dt * 75)));
          beam.position.set(spot.x, 900, spot.z);
          if (Math.random() < dt * 7) effects.explosion(spot.clone().add(nearby(8)), 8, "neutron");
          if ((pulse += dt) > .2) { pulse = 0; wound(d, spot, BEAM, true); }
          return (t += dt) < FIRING;
        });
      });
    }
  }
};

// --- Who does what ---

const gun = (help, more) => ({ ...base, help, modes: () => [], ...more });
const inside = (codes, label = "Soldiers fire") => ({ modes: () => [{ ...windows, label }], spots: () => squad(codes, 0, 0, { aboard: true }) });
const shootAll = tap => `${tap} the enemy to shoot before they reach you.`;
export const DEFEND = {
  AmericaPatriotBattery: gun(tap => `${tap} tanks, soldiers or aircraft to shoot them.`),
  AmericaFireBase: gun(shootAll, inside(["Ranger", "Ranger", "MissileDefender", "MissileDefender"])),
  AmericaStrategyCenter: gun(shootAll, {
    // The gun only comes out for the bombardment plan
    modes(d) { Object.assign(d.modes[0], { label: "Bombardment", act: "w1" }); d.cargo = "w1"; return []; }
  }),
  AmericaParticleCannonUplink: { ...base, crowd: 1.4, help: tap => `${tap === "Tap" ? "Touch" : "Click"} the ground to fire, then hold and drag to steer the beam.`, modes: () => [particle] },
  ChinaGattlingCannon: gun(tap => `${tap} tanks, soldiers or aircraft to shoot them.`),
  ChinaBunker: gun(shootAll, inside(["RedGuard", "RedGuard", "TankHunter", "RedGuard", "TankHunter"])),
  ChinaNuclearMissileLauncher: { ...base, crowd: 1.6, help: tap => `${tap} where the missile should land.`, modes: () => [nuke] },
  GLATunnelNetwork: gun(shootAll),
  GLAStingerSite: {
    ...base, air: true, help: tap => `${tap} tanks, soldiers or aircraft to shoot them.`,
    modes: d => [{ label: "Stinger missiles", slot: "A", weapon: { slot: "A", k: "missile", air: 1, t: "EXPLOSION", dmg: 30, r1: 8, r: 10, range: 225, gap: 160, clip: 3, reload: 1400, fly: { v: 400, u: 200, a: 900 }, m: "uvrockbug_m", snd: ["bstiweaa", "bstiweab", "bstiweac"], hit: ["gexpifva", "gexpifvb", "gexpifvc"] } }],
    spots: () => [0, 1, 2].map(i => ({ code: "StingerSoldier", x: Math.cos(i * 2.1) * 9, z: Math.sin(i * 2.1) * 9, friend: true, sentry: true })),
    step(d, dt) {
      const crew = d.targets.filter(t => t.sentry);
      // The missiles come from the soldiers, one after another
      if (crew.length) d.unit.muzzle = (slot, up) => crew[d.unit.barrel % crew.length].muzzle("P", up);
      for (const t of crew) {
        const { x, z } = t.group.position;
        t.group.rotation.y = Math.atan2(z - d.aim.z, d.aim.x - x);
        t.group.visible = !d.dead;
        const action = d.firing ? "attack" : "idle";
        if (t.action !== action) { t.action = action; t.update(); }
      }
      step(d, dt);
    }
  },
  GLADemoTrap: {
    // Hidden, as in the game, so nobody shoots at it
    ...base, unseen: true, lives: 8, keep: 6, crowd: .8, help: tap => `Let them come close, then ${tap.toLowerCase()} to blow the trap.`,
    modes: () => [explode("Detonate", bomb(600, 25, 400, 50))],
    goal: d => { const g = goal(d); return { ...g, text: `${blastText(d).replace(/bomb/, "trap")}` }; }
  },
  GLAPalace: gun(shootAll, inside(["Rebel", "RPGTrooper", "RPGTrooper", "Rebel", "RPGTrooper"])),
  GLAScudStorm: { ...base, crowd: 1.6, help: tap => `${tap} where the missiles should land.`, modes(d) { d.modes.length = 0; return [storm]; } }
};

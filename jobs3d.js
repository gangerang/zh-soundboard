// What units without a gun do when you drive them: build, carry supplies and soldiers, steal vehicles, sabotage, blow up or scout
import * as THREE from "three";
import { Unit } from "./unit3d.js";
import { fireAt, weaponsOf } from "./weapons3d.js";
import { DUST } from "./stage3d.js";

const flat = (a, b) => Math.hypot(a.x - b.x, a.z - b.z);
const money = n => "$" + n.toLocaleString("en");
const plural = (n, one, many = one + "s") => `${n} ${n === 1 ? one : many}`;
const here = d => d.unit.group.position;
const gapTo = (d, t) => flat(here(d), t.group.position) - t.radius - Math.max(d.unit.size.x, d.unit.size.z) * .4;
const around = r => new THREE.Vector3((Math.random() - .5) * r * 2, 1, (Math.random() - .5) * r * 2);

// --- Building, repairing and clearing mines ---

const BUILDS = { USA: ["AmericaBarracks", "AmericaPowerPlant", "AmericaSupplyCenter"], China: ["ChinaBarracks", "ChinaPowerPlant", "ChinaSupplyCenter"], GLA: ["GLABarracks", "GLABlackMarket", "GLASupplyStash"] };
const REPAIRS = { USA: ["AmericaStrategyCenter", "AmericaPatriotBattery"], China: ["ChinaPropagandaCenter", "ChinaGattlingCannon"], GLA: ["GLAPalace", "GLATunnelNetwork"] };
const finish = (d, t, note, line) => {
  t.finished = true;
  d.note(note);
  d.say(line, 0);
  d.count();
};
const build = {
  label: "Build and repair", job: "build", ask: "Pick a building to work on, or a minefield to clear.", reach: 10, act: "make",
  good: t => t.task && !t.finished,
  say: d => ({ mines: "ClearMine", repair: "Repair", build: "Build" })[d.job.t.task],
  work(d, { t }, dt) {
    const { clouds } = d.effects, spot = t.group.position.clone().add(around(t.radius * .9));
    if (Math.random() < dt * 10) d.effects.dust(spot, t.task === "mines" ? 4 : 10, DUST[d.stage.place]);
    if (t.task !== "mines" && Math.random() < dt * 7) clouds.flare.add({ at: spot.setY(Math.random() * t.size.y * .6 + 2), life: .12, from: 5, to: 1, colour: [1, .85, .5] });
    if ((d.job.tick += dt) > .9) { d.job.tick = 0; d.play(null, .4, "tick"); }
    if (t.task === "repair") {
      t.health = Math.min(100, t.health + dt * 9);
      if (t.health > 50 && t.damage) { t.damage = 0; t.update(); }
      d.note(`Repairing ${Math.floor(t.health)}%`);
      if (t.health < 100) return false;
      finish(d, t, "Building repaired", "BuildComplete");
    } else {
      t.progress = Math.min(1, t.progress + dt / (t.task === "mines" ? 3.5 : 9));
      d.note(`${t.task === "mines" ? "Clearing mines" : "Building"} ${Math.floor(t.progress * 100)}%`);
      if (t.task === "build") t.rise = t.progress;
      if (t.progress < 1) return false;
      if (t.task === "mines") t.group.visible = false;
      else { t.action = "idle"; t.rise = 1; t.update(); }
      finish(d, t, t.task === "mines" ? "Mines cleared" : "Building finished", t.task === "mines" ? null : "BuildComplete");
    }
    return true;
  }
};
function worksite(d, gap, me) {
  const spots = [], stops = [["build"], ["soldiers"], ["repair", "mines"], ["build", "soldiers"], ["mines", "repair"], ["build"]], turn = { build: 0, repair: 0 }, foe = d.others[0];
  stops.forEach((stop, i) => {
    const x = gap * (i + .7), side = i % 2 ? 1 : -1;
    for (const kind of stop) {
      if (kind === "mines") spots.push({ code: "Mines", x: x + 20, z: -side * 30, friend: true, flat: true, radius: 24, scale: 1.8, task: kind, progress: 0 });
      else if (kind !== "soldiers") spots.push({ code: (kind === "build" ? BUILDS : REPAIRS)[me][turn[kind]++], x, z: side * 45, friend: true, building: true, task: kind, progress: .2, ...(kind === "repair" ? { health: 35, damage: 1 } : { action: "build", rise: .2 }) });
      // Only vehicles can run soldiers over
      else if (d.how !== "walk") for (let n = 0; n < 3; n++) spots.push({ f: foe, code: d.squads[foe][n], x: x + Math.cos(n * 2.1) * 8, z: -side * 25 + Math.sin(n * 2.1) * 8 });
    }
  });
  return spots;
}
function tripMines(d) {
  if (d.flies || Math.abs(d.speed) < 3) return;
  for (const t of d.targets) if (t.task === "mines" && !t.finished && d.job?.t !== t && flat(here(d), t.group.position) < t.radius * .7) {
    t.group.visible = false;
    t.finished = true;
    d.effects.explosion(t.group.position.clone(), 9);
    d.play(null, .8, "boom");
    d.note("You drove over the mines");
    d.hurt(here(d).clone(), { t: "LAND_MINE", dmg: 100, r1: 99 }, true);
    d.count();
  }
}
const worksLeft = d => d.targets.filter(t => t.task && !t.finished).length;

// --- Supplies ---

const DEPOT = { USA: "AmericaSupplyCenter", China: "ChinaSupplyCenter", GLA: "GLASupplyStash" };
// The game pays this for each box
const BOX = 75;
function stacks(me, piles) {
  return [{ code: DEPOT[me], x: -25, z: 75, friend: true, building: true, depot: true }, ...piles.map(([x, z, boxes]) => ({ code: "SupplyPile", x, z, friend: true, building: true, pile: true, boxes, full: boxes }))];
}
// A pile shrinks as its boxes are taken
function shrink(t) {
  const all = t.draws.flatMap(dr => dr.model?.meshes || []);
  all.forEach((m, i) => m.userData.hidden = i >= Math.ceil(all.length * t.boxes / t.full));
}
// The Chinook lowers a net, which comes back up full, or goes down full to unload
const NET = { dock: { lasts: 4, wait: 1.6, hurry: 3 }, drop: { lasts: 3.6, wait: 1.3, hurry: 0 } };
function lower(d, act, pile) {
  const { lasts, wait, hurry } = NET[act];
  Object.assign(d, { net: { act, left: lasts, pile }, cargo: act, handling: wait });
  d.unit.hurry = hurry;
}
function sling(d, dt) {
  if (!d.net) return;
  const { pile } = d.net;
  // Hovers over the pile, unless you fly off
  if (pile && !d.order && Math.abs(d.speed) < 15 && flat(here(d), pile.group.position) < 30) here(d).lerp(pile.group.position.clone().setY(here(d).y), Math.min(1, dt * 2));
  if ((d.net.left -= dt) > 0) return;
  d.net = null;
  d.unit.hurry = 0;
  d.cargo = d.load ? "carry" : null;
}
function haul(d, dt, room) {
  d.load ??= 0;
  d.cash ??= 0;
  d.room = room;
  d.handling = Math.max(0, (d.handling || 0) - dt);
  if (d.dead) return d.net = d.cargo = null;
  if (d.flies) sling(d, dt);
  if (d.handling) return;
  const near = t => d.flies ? Math.abs(d.speed) < 15 && (t.pile ? flat(here(d), t.group.position) < 30 : gapTo(d, t) < 22) : gapTo(d, t) < 12, pile = d.load < room && d.targets.find(t => t.pile && t.boxes && near(t)), depot = d.load && d.targets.find(t => t.depot && near(t));
  if (pile && d.net?.act !== "drop") {
    if (!d.load) d.say("Supply", 2);
    if (d.flies && !d.load && !d.net) return lower(d, "dock", pile);
    d.load++;
    pile.boxes--;
    shrink(pile);
    d.handling = .3;
    d.play(null, .5, "tick");
    d.note(d.load < room ? `Loaded ${d.load} of ${room}` : "Full. Take it back to the base.");
    if (!pile.boxes) d.say("SuppliesDepleted", 0);
  } else if (depot && d.net?.act !== "dock") {
    if (d.flies && !d.net) return lower(d, "drop");
    const paid = d.load * BOX;
    d.cash += paid;
    d.load = 0;
    d.play(null, .8, "cash");
    d.note(`+${money(paid)}`);
  } else return;
  if (d.how === "walk") d.gait = d.load ? "carry" : null;
  else if (!d.net) d.cargo = d.load ? "carry" : null;
  d.count();
}
const boxesLeft = d => d.targets.reduce((n, t) => n + (t.boxes || 0), d.load || 0);
const fetch = { label: "Collect supplies", job: "go", ask: "Pick a supply pile, or your base to unload.", reach: 5, good: (t, d) => t.pile && t.boxes && (d.load || 0) < d.room || t.depot && d.load, work: () => true };

// --- Soldiers who ride along ---

const aboard = d => d.targets.filter(t => t.aboard);
export const squad = (codes, x, z, more) => codes.map((code, n) => ({ code, x: x + Math.cos(n * 2.1) * (5 + n), z: z + Math.sin(n * 2.1) * (5 + n), friend: true, ally: true, ...more }));
function climbIn(d, t) {
  Object.assign(t, { aboard: true, called: false, foe: null });
  t.group.visible = false;
  d.play(null, .4, "tick");
  d.count();
}
function dropOff(d) {
  const out = aboard(d);
  if (!out.length) {
    const away = d.targets.filter(t => t.ally && !t.waiting);
    away.forEach(t => t.called = true);
    d.note(away.length ? "Calling them back" : "Nobody is aboard");
    return;
  }
  out.forEach((t, n) => {
    const a = d.unit.group.rotation.y + Math.PI + (n - (out.length - 1) / 2) * .45, far = Math.max(d.unit.size.x, d.unit.size.z) * .5 + 6;
    t.group.position.set(here(d).x + Math.cos(a) * far, here(d).y, here(d).z - Math.sin(a) * far);
    Object.assign(t, { aboard: false, waiting: false });
    t.group.visible = true;
  });
  if (!d.say("Assault", 0)) d.say("Unload", 0);
  d.count();
}
const drop = { label: "Drop off soldiers", tap: dropOff };
// They look for something to shoot, and otherwise follow you
function lead(d, t, dt, room) {
  if (t.aboard || !t.ally) return;
  const at = t.group.position, home = here(d), w = weaponsOf(t)[0];
  if (at.y > 0) { at.y = Math.max(0, at.y - dt * 26); return; }
  const slow = Math.abs(d.speed) < 25, close = flat(at, home) < Math.max(d.unit.size.x, d.unit.size.z) * .5 + 14;
  if ((t.waiting || t.called) && slow && flat(at, home) < 60 && aboard(d).length < room) {
    if (close) return climbIn(d, t);
    return walk(t, home, dt);
  }
  if (t.waiting) return pose(t, "idle");
  const far = Math.min(110, w.range) * .9;
  if (!t.foe || !d.live(t.foe) || (t.look = (t.look || 0) - dt) < 0) {
    t.look = 1;
    t.foe = d.targets.filter(o => d.live(o) && (!o.air || w.air) && flat(at, o.group.position) < 190).sort((a, b) => flat(at, a.group.position) - flat(at, b.group.position))[0];
  }
  if (t.called || !t.foe) return flat(at, home) > 35 || t.called ? walk(t, home, dt) : pose(t, "idle");
  const to = t.foe.group.position, gap = flat(at, to) - t.foe.radius;
  if (gap > far) return walk(t, to, dt);
  t.group.rotation.y = Math.atan2(at.z - to.z, to.x - at.x);
  pose(t, "attack");
  burst(d, t, t, w, () => Object.assign(t.foe?.centre() || to.clone(), { target: t.foe }), () => !t.aboard && t.foe);
}
function pose(t, action) { if (t.action !== action) { t.action = action; t.update(); } }
function walk(t, to, dt) {
  const at = t.group.position, way = to.clone().sub(at).setY(0);
  if (way.length() < 1) return;
  t.group.rotation.y = Math.atan2(-way.z, way.x);
  at.addScaledVector(way.setLength(1), dt * Math.max(26, t.rules.go.speed));
  pose(t, "move");
}
// One burst from a soldier on your side
function burst(d, t, who, w, aim, more) {
  if (t.shooting || d.clock < (t.next || 0)) return;
  t.shooting = true;
  fireAt({ unit: who, weapon: w, real: true, effects: d.effects, alive: () => d.alive && !d.dead, more: () => !!more(), aim, play: (f, v, k) => d.play(f, v * .5, k), hit: (at, _, r, target, weight) => d.hit(at, r, w, false, target, weight) })
    .then(next => { t.shooting = false; t.next = d.clock + (next || 500) / 1000 * (.9 + Math.random() * .3); });
}
// Passengers shooting out of the windows at whatever you point at
export const windows = { label: "Passengers fire", riders: true };
function broadside(d) {
  const crew = aboard(d);
  d.shot = true;
  if (!crew.length) return d.note("Nobody is aboard to shoot");
  d.say("Attack", 6);
  crew.forEach((t, i) => {
    const w = weaponsOf(t)[0], aim = () => {
      const over = d.targets.filter(o => d.live(o) && !o.air && flat(o.group.position, d.aim) - o.radius < 9).sort((a, b) => flat(a.group.position, d.aim) - flat(b.group.position, d.aim))[0];
      const at = over ? over.centre() : d.aim.clone().setY(1), way = at.clone().sub(here(d)), far = Math.max(90, w.range) + d.girth;
      return way.length() > far ? here(d).clone().add(way.setLength(far)).setY(1) : Object.assign(at, { target: over });
    };
    const muzzle = () => {
      const way = d.aim.clone().sub(here(d)).setY(0).normalize(), side = new THREE.Vector3(-way.z, 0, way.x);
      return here(d).clone().addScaledVector(way, d.unit.size.z * .45).addScaledVector(side, (i - (crew.length - 1) / 2) * (d.still ? 6 : 3.2)).setY(d.unit.size.y * .6);
    };
    burst(d, t, { rules: t.rules, barrel: 0, muzzle }, w, aim, () => d.firing && t.aboard);
  });
}

// --- Getting into vehicles ---

const RIDES = { USA: ["CrusaderTank", "Humvee", "PaladinTank"] };
const enter = (label, ask, line, more) => ({ label, job: "enter", ask, reach: 6, good: (t, d) => t.rules.go && !t.soldier && !t.air && !t.building && !t.flat && (d.live(t) && !t.friend || t.ride), say: () => line, work(d, { t }) { d.ride(t, more); return true; } });

// --- Sabotage and hacking ---

const PLANTS = { USA: ["AmericaPowerPlant", "AmericaSupplyCenter", "AmericaBarracks"], China: ["ChinaPowerPlant", "ChinaSupplyCenter", "ChinaWarFactory"], GLA: ["GLABarracks", "GLASupplyStash", "GLABlackMarket"] };
function bases(d, gap, guarded = true) {
  const spots = [];
  for (let i = 0; i < 6; i++) {
    const f = d.others[i % 2], x = gap * (i + .8), side = i % 2 ? 1 : -1;
    spots.push({ f, code: PLANTS[f][i >> 1], x, z: side * 45, building: true, works: true });
    if (guarded && i > 1 && i % 2) spots.push({ f, code: d.guards[f][0], x: x - 20, z: -side * 25 });
  }
  return spots;
}
const worksStanding = d => d.targets.filter(t => t.works && d.live(t)).length;
const sabotage = {
  label: "Sabotage", job: "sabotage", ask: "Pick a building to sneak into.", reach: 5, good: (t, d) => t.works && d.live(t), say: () => "Attack",
  stop(d) { d.unit.group.visible = true; },
  work(d, job) {
    const { t } = job;
    d.unit.group.visible = false;
    d.note("Inside the building");
    if (job.time < 2) return false;
    t.done = true;
    t.setTeam("#8a8a8a");
    d.play(null, .7, "hack");
    if (/Power/.test(t.name)) {
      const off = d.targets.filter(o => o.side === t.side && !o.building && !o.rules.go && d.live(o));
      off.forEach(o => { o.done = true; o.setTeam("#8a8a8a"); });
      d.note(off.length ? "Power shut down. Their defences are offline." : "Power shut down");
    } else if (/Supply|Market/.test(t.name)) {
      d.cash = (d.cash || 0) + 1000;
      d.play(null, .8, "cash");
      d.note("Stole $1,000");
    } else d.note("Building shut down");
    d.count();
    return true;
  }
};
// Hackers earn ten times what the game pays, so it doesn't take all day
const PAY = [50, 60, 80, 100];
const online = {
  label: "Hack for cash", job: "cash", still: true, steps: ["un"], say: () => "ModeInternet",
  tap(d) {
    if (d.job?.mode === online) return d.cancel();
    d.cancel();
    d.job = { mode: online, t: { group: d.unit.group, health: 1, radius: 0 }, stage: 0, time: 0, tick: -3 };
    d.say("ModeInternet", 0);
    act(d, "un", 3);
    d.play(null, .7, "unpack");
  },
  work(d, job, dt) {
    if (job.time > 3 && d.unit.action === "un") act(d, "hack", 0);
    if ((job.tick += dt) < 2) return false;
    job.tick = 0;
    d.cash = (d.cash || 0) + PAY[d.rank];
    d.play(null, .5, "cash");
    d.note(`+${money(PAY[d.rank])}`);
    d.earn(10);
    d.count();
    return false;
  }
};
function act(d, action, hurry) {
  Object.assign(d.unit, { action, hurry, restart: true });
  d.unit.update();
}

// --- Blowing up ---

export const bomb = (dmg, r1, d2, r2) => ({ k: "bomb", t: "EXPLOSION", dmg, r1, d2, r2 });
// The game's own blasts
const PACK = bomb(500, 18, 300, 50), CAR = bomb(700, 20, 100, 50), TRUCK = bomb(1000, 40, 100, 65), BIG = bomb(2000, 50, 200, 85);
export function blast(d, w) {
  if (d.spent || d.dead) return;
  const at = here(d).clone().setY(0);
  unmask(d);
  d.effects.explosion(at, THREE.MathUtils.clamp(w.r1 * .55, 12, 30));
  for (let i = 0; i < 3; i++) setTimeout(() => d.alive && d.effects.explosion(at.clone().add(around(w.r1 * .6)).setY(0), w.r1 * .3), 90 + i * 110);
  d.play(null, 1, "tank");
  d.play(null, .9, "boom");
  wound(d, at, w);
  d.lives = (d.lives ?? Infinity) - 1;
  d.spent = 2.4;
  Object.assign(d, { firing: false, speed: 0, order: null, job: null });
  // A car bomb takes whoever is driving with it
  if (d.me) d.leave(true);
  d.unit.group.visible = false;
  d.count();
}
// Everything within reach of a blast takes the game's damage, and more on Easy and Medium
export function wound(d, at, w, quiet) {
  let damage = 0, gone = 0;
  for (const t of d.targets.filter(d.live)) {
    const before = t.health, far = Math.max(0, flat(at, t.group.position) - t.radius), lost = t.air ? 0 : d.harm(w, t.rules, far) * [2, 1.4, 1][d.level];
    if (!lost) continue;
    t.health = Math.max(0, before - lost);
    damage += (before - t.health) / 100 * t.rules.hp;
    d.struck(t, before, w, at);
    gone += t.health <= 0;
  }
  damage = Math.round(damage / 10) * 10;
  d.score = (d.score || 0) + damage;
  if (!quiet) d.note(damage ? `${damage.toLocaleString("en")} damage${gone ? `, ${gone} destroyed` : ""}` : "Nothing was close enough");
  return damage;
}
export const explode = (label, w, more) => ({ label, boom: w, ...more });
function comeBack(d, dt) {
  if (!d.spent || (d.spent = Math.max(0, d.spent - dt)) || d.dead) return;
  if (d.lives <= 0) return d.finale();
  if (!d.still) here(d).x -= 70;
  d.unit.group.visible = true;
  d.setHealth(100);
  d.say("Select", 0);
}
async function disguise(d) {
  if (d.mask) return unmask(d);
  const f = d.others[0], [rules] = await d.rulesOf(d.vehicles[f][0]);
  const mask = new Unit(rules, { team: d.teams[f], place: "" });
  await mask.setUpgrades([]);
  if (!d.alive || d.mask || d.spent || d.dead) return mask.dispose();
  d.mask = mask;
  d.stage.scene.add(mask.group);
  d.unit.body.visible = false;
  d.say("Disguise", 0);
  d.note("Disguised. They won't shoot at you.");
  d.targets.forEach(t => t.angry = false);
  hide.label = "Drop the disguise";
  d.onMode();
}
function unmask(d) {
  if (!d.mask) return;
  d.mask.dispose();
  d.mask = null;
  d.unit.body.visible = true;
  hide.label = "Disguise";
  d.onMode();
}
const hide = { label: "Disguise", tap: disguise };
export const blastText = d => `${d.lives === Infinity ? "" : plural(Math.max(0, d.lives), "bomb") + " left, "}${(d.score || 0).toLocaleString("en")} damage`;

// --- Finding hidden enemies ---

function reveal(d, far, quiet) {
  const found = d.targets.filter(t => t.hidden && flat(here(d), t.group.position) < far);
  for (const t of found) {
    t.hidden = false;
    t.group.visible = true;
    d.effects.clouds.ring.add({ at: t.group.position.clone().setY(2), life: .7, from: 4, to: 34, colour: [1, .35, .3] });
  }
  if (found.length) { d.note(`Found ${plural(found.length, "enemy", "enemies")}`); d.count(); }
  else if (!quiet) d.note("Nothing here. Move on and scan again.");
}
const scan = {
  label: "Scan", tap(d) {
    if (d.clock < (d.scanned || 0)) return d.note(`Scanner ready in ${Math.ceil(d.scanned - d.clock)}s`);
    d.scanned = d.clock + 5;
    if (!d.say("UpgradeRadarScan", 0)) d.say("Deploy", 0);
    d.play(null, .6, "hack");
    for (let i = 0; i < 3; i++) setTimeout(() => d.alive && d.effects.clouds.ring.add({ at: here(d).clone().setY(2), life: 1.3, from: 20, to: 520, fade: .7, colour: [.35, 1, .5] }), i * 260);
    setTimeout(() => d.alive && reveal(d, 260), 700);
  }
};
const SHELLS = { k: "shell", t: "ARTILLERY_PIECE", dmg: 150, r1: 20, d2: 60, r2: 35, fly: { v: 420 } }, SCUD = { k: "missile", t: "EXPLOSION", dmg: 400, r1: 25, d2: 150, r2: 50, c: "fire", fly: { v: 380 } };
const strike = (label, w, rounds) => ({ label, strike: w, rounds });
function callIn(d, { strike: w, rounds }) {
  if (d.clock < (d.called || 0)) return d.note(`Next strike in ${Math.ceil(d.called - d.clock)}s`);
  if (flat(d.aim, here(d)) > 280) return d.note("Too far away");
  d.called = d.clock + 5;
  const at = d.aim.clone().setY(0);
  d.effects.clouds.ring.add({ at: at.clone().setY(2), life: 1.2, from: 60, to: 12, colour: [1, .4, .2] });
  d.note("Strike on its way");
  for (let i = 0; i < rounds; i++) setTimeout(() => {
    if (!d.alive) return;
    const to = at.clone().add(around(rounds > 1 ? 16 : 1)).setY(0);
    d.effects.projectile({ from: to.clone().add(new THREE.Vector3(-70, 260, 20)), to, fly: w.fly, model: w.k === "missile" ? "nbnrocket" : undefined, trail: true, size: 2, done: p => { d.effects.explosion(p, 13, w.c); d.play(null, .6, "boom"); d.hit(p, 22, w); } });
  }, 900 + i * 230);
}
function prowl(d) {
  return d.route({ ground: true, armed: true }).map(s => ({ ...s, hidden: true }));
}
const foesLeft = d => d.targets.filter(t => !t.friend && t.health > 0 && !t.done).length;
const scoutText = d => {
  const unseen = d.targets.filter(t => t.hidden).length, left = foesLeft(d);
  return `${plural(left, "enemy", "enemies")} left${unseen ? `, ${unseen} hidden` : ""}`;
};

// --- Prisoners ---

const CELLS = 6;
function roundUp(d, dt) {
  const held = d.targets.filter(t => t.held), camp = d.targets.find(t => t.depot);
  d.handling = Math.max(0, (d.handling || 0) - dt);
  for (const t of d.targets) if (t.prisoner && !t.held && !t.freed) {
    const far = flat(here(d), t.group.position);
    if (far < 65 && !t.gaveUp) { t.gaveUp = true; d.shout(t, "Surrender"); }
    if (far < 45 && Math.abs(d.speed) < 30 && held.length < CELLS) {
      if (far > Math.max(d.unit.size.x, d.unit.size.z) * .5 + 8) { walk(t, here(d), dt); continue; }
      if (!d.handling) {
        d.handling = .25;
        t.held = true;
        t.group.visible = false;
        d.play(null, .5, "tick");
        d.say("PickUpPrisoner", 3);
        if (held.length + 1 === CELLS) d.note("Full. Take them back to the base.");
        d.count();
        return;
      }
    }
    pose(t, "idle");
  }
  if (held.length && camp && gapTo(d, camp) < 12) {
    held.forEach(t => { t.held = false; t.freed = true; d.earn(25); });
    d.say("ReturnPrisoner", 0);
    d.play(null, .7, "cash");
    d.note(`${plural(held.length, "prisoner")} handed over`);
    d.count();
  }
}

// --- Who does what ---

const ferry = (d, dt, room) => { for (const t of d.targets) lead(d, t, dt, room); };
const riding = d => { const n = aboard(d).length; return `${plural(foesLeft(d), "enemy", "enemies")} left, ${n} aboard`; };
const dozer = {
  help: tap => `${tap} a building to build or repair it, or mines to clear them. Run soldiers over.`,
  modes: () => [build],
  spots: (d, gap, me) => worksite(d, gap, me),
  step: tripMines,
  goal(d) { const left = worksLeft(d) + foesLeft(d); return { left, text: `${plural(left, "job")} left`, won: "All done" }; }
};
export const SPECIAL = {
  DozerUSA: dozer, DozerChina: dozer,
  Worker: {
    ...dozer,
    help: tap => `${tap} a building to work on it, mines to clear them, or supplies to carry them back.`,
    modes: () => [{ ...build, label: "Build and repair" }, { ...fetch, label: "Carry supplies" }],
    spots: (d, gap, me) => [...worksite(d, gap, me), ...stacks(me, [[75, 55, 4]])],
    step(d, dt) { tripMines(d); haul(d, dt, 1); },
    goal(d) { const left = worksLeft(d), boxes = boxesLeft(d); return { left: left + boxes, text: `${plural(left, "job")} and ${plural(boxes, "box", "boxes")} left, ${money(d.cash || 0)}`, won: "All done" }; }
  },
  SupplyTruck: {
    help: tap => `${tap} a supply pile to fetch boxes, then your base to unload them.`,
    modes: () => [fetch],
    spots: (d, gap, me) => stacks(me, [[210, -40, 8], [400, 50, 8]]),
    step: (d, dt) => haul(d, dt, 4),
    goal: d => ({ left: boxesLeft(d), text: `${plural(boxesLeft(d), "box", "boxes")} left, ${money(d.cash || 0)}`, won: `${money(d.cash || 0)} collected` })
  },
  Chinook: {
    // High enough for the net to clear the ground
    height: 58,
    help: () => "Hover over supplies or soldiers to pick them up.",
    modes: () => [drop],
    spots: (d, gap, me) => [...stacks(me, [[330, -80, 16]]), ...squad(["Ranger", "Ranger", "MissileDefender", "MissileDefender", "Ranger", "MissileDefender"], 120, 60, { waiting: true }), ...d.route({ ground: true, armed: true, posts: [[], ["soldiers"], ["vehicle"], ["soldiers", "vehicle"], ["vehicle", "soldiers"]] })],
    step(d, dt) { haul(d, dt, 8); ferry(d, dt, 8); },
    goal(d) { const boxes = boxesLeft(d), foes = foesLeft(d); return { left: boxes + foes, text: `${plural(boxes, "box", "boxes")} and ${plural(foes, "enemy", "enemies")} left`, won: "All done" }; }
  },
  TroopCrawler: {
    help: tap => `Drive up to the enemy, then ${tap.toLowerCase()} Drop off soldiers.`,
    modes: () => [drop],
    spots: d => [...squad(["RedGuard", "RedGuard", "TankHunter", "RedGuard", "TankHunter", "RedGuard", "TankHunter", "RedGuard"], 0, 0, { aboard: true }), ...d.route({ ground: true, armed: true })],
    step: (d, dt) => ferry(d, dt, 8),
    goal: d => ({ left: foesLeft(d), text: riding(d), won: "Battlefield cleared" })
  },
  BattleBus: {
    help: tap => `${tap} a target and your passengers shoot. Stop by Rebels to pick them up.`,
    modes: () => [windows, drop],
    spots: (d, gap) => [...squad(["Rebel", "RPGTrooper", "Rebel"], 0, 0, { aboard: true }), ...squad(["RPGTrooper", "Rebel"], 70, -50, { waiting: true }), ...squad(["Rebel", "RPGTrooper", "RPGTrooper"], gap * 2.3, 70, { waiting: true }), ...d.route({ ground: true, armed: true })],
    step: (d, dt) => ferry(d, dt, 8),
    goal: d => ({ left: foesLeft(d), text: riding(d), won: "Battlefield cleared" })
  },
  Hacker: {
    help: tap => `${tap} a building to disable it, or hack for cash wherever you are.`,
    modes: d => [{ label: "Disable building", job: "shutdown", ask: "Pick a building to disable.", steps: ["un", "hack", "pack"], times: [2, 4, 2], reach: 130, xp: 50, good: t => t.building && d.live(t), line: ["ModeHack", "Hack", "HackComplete"] }, online],
    spots: (d, gap) => bases(d, gap),
    goal: d => ({ left: worksStanding(d), text: `${plural(worksStanding(d), "building")} left, ${money(d.cash || 0)}`, won: "Every building disabled" })
  },
  Saboteur: {
    help: tap => `${tap} a building to sneak in. Power plants shut down their defences.`,
    modes: () => [sabotage],
    spots: (d, gap) => bases(d, gap),
    goal: d => ({ left: worksStanding(d), text: `${plural(worksStanding(d), "building")} left, ${money(d.cash || 0)}`, won: "Every building sabotaged" })
  },
  Hijacker: {
    help: tap => `${tap} an enemy vehicle to steal it, then fight in it.`,
    modes: () => [enter("Hijack", "Pick a vehicle to steal.", "EnterHostile")],
    spots: d => d.route({ ground: true, armed: true, posts: [["vehicle"], ["soldiers"], ["vehicle"], ["soldiers", "vehicle"], ["defence"], ["vehicle", "soldiers"]] })
  },
  Pilot: {
    help: tap => `${tap} an empty vehicle to get in. Pilots make their vehicle a veteran.`,
    modes: () => [enter("Get in", "Pick an empty vehicle.", "Enter", { rank: 1 })],
    spots: d => [...RIDES.USA.map((code, i) => ({ code, x: 70 + i * 330, z: i % 2 ? 60 : -35, friend: true, ride: true, grey: true })), ...d.route({ ground: true, armed: true })]
  },
  Terrorist: {
    lives: 5,
    help: tap => `Get close to a target and ${tap.toLowerCase()} to blow up, or turn a vehicle into a car bomb.`,
    modes: () => [explode("Blow up", PACK), enter("Make a car bomb", "Pick a vehicle to take.", "EnterHostile", { boom: CAR })],
    spots: d => d.route({ ground: true, armed: true }),
    goal: d => ({ left: foesLeft(d), text: blastText(d), won: "Battlefield cleared" })
  },
  BombTruck: {
    lives: 4,
    help: tap => `Get close to a target and ${tap.toLowerCase()} to blow up. A disguise stops them shooting.`,
    modes: () => [explode("Bomb", TRUCK), explode("High-explosive bomb", BIG, { up: "Upgrade_GLABombTruckHighExplosiveBomb", line: ["ModeHiEx"] }), hide],
    spots: d => d.route({ ground: true, armed: true }),
    goal: d => ({ left: foesLeft(d), text: blastText(d), won: "Battlefield cleared" })
  },
  ConvoyTruck: {
    lives: 4,
    help: tap => `Get close to a target and ${tap.toLowerCase()} to blow up.`,
    modes: () => [explode("Blow up", TRUCK)],
    spots: d => d.route({ ground: true, armed: true }),
    goal: d => ({ left: foesLeft(d), text: blastText(d), won: "Battlefield cleared" })
  },
  CombatCycle: { modes: () => [explode("Terrorist", CAR, { up: "rider5" })] },
  RadarVan: {
    help: tap => `Scan to find hidden enemies, then ${tap.toLowerCase()} one to call in a strike.`,
    modes: () => [strike("Scud strike", SCUD, 1), scan],
    spots: prowl, step: d => reveal(d, 90, true),
    goal: d => ({ left: foesLeft(d), text: scoutText(d), won: "Every enemy found and destroyed" })
  },
  ListeningOutpost: {
    help: tap => `Scan to find hidden enemies, then ${tap.toLowerCase()} one to attack it.`,
    modes: () => [strike("Artillery strike", SHELLS, 5), { ...windows, label: "Tank Hunters fire" }, scan],
    spots: d => [...squad(["TankHunter", "TankHunter"], 0, 0, { aboard: true }), ...prowl(d)], step: d => reveal(d, 90, true),
    goal: d => ({ left: foesLeft(d), text: scoutText(d), won: "Every enemy found and destroyed" })
  },
  POWTruckUSA: {
    help: () => "Stop beside surrendering soldiers to load them, then take them back to the base.",
    modes: () => [{ label: "Collect prisoners", job: "go", ask: "Pick a prisoner, or your base to hand them over.", reach: 8, good: (t, d) => t.prisoner && !t.held && !t.freed || t.depot && d.targets.some(o => o.held), work: () => true }],
    spots(d, gap) {
      const list = [{ code: "AmericaBarracks", x: -25, z: 70, friend: true, building: true, depot: true }];
      for (let i = 0; i < 4; i++) { const f = d.others[i % 2]; for (let n = 0; n < 3; n++) list.push({ f, code: d.squads[f][n], x: gap * (i * .8 + .7) + Math.cos(n * 2.1) * 9, z: (i % 2 ? 1 : -1) * 35 + Math.sin(n * 2.1) * 9, friend: true, prisoner: true }); }
      return list;
    },
    step: roundUp,
    goal(d) { const left = d.targets.filter(t => t.prisoner && !t.freed).length, held = d.targets.filter(t => t.held).length; return { left, text: `${plural(left, "prisoner")} left, ${held} aboard`, won: "Every prisoner rounded up" }; }
  }
};
export { broadside, callIn, comeBack, unmask };

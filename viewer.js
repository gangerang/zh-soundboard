import * as THREE from "three";
import { fetchAgain } from "./w3d.js";
import { Unit, pick, setSkeletons, arriving, topSpeed } from "./unit3d.js";
import { Effects } from "./effects.js";
import { Stage, DUST } from "./stage3d.js";
import { Drive } from "./drive3d.js";
import { DEFEND } from "./defend3d.js";
import { NAVAL } from "./naval3d.js";
import { fireAt, weaponIn, modesOf, weaponOf, upgradesFor } from "./weapons3d.js";

const FACTIONS = ["USA", "China", "GLA"];
// The multiplayer colours from the game's files
const COLOURS = { Gold: "#dde20d", Red: "#ff0000", Blue: "#4368fe", Green: "#3ed12e", Orange: "#ffa019", "Sky blue": "#32d7e6", Purple: "#9600c8", Pink: "#ff96ff" };
const TEAM = { USA: COLOURS.Blue, China: COLOURS.Red, GLA: COLOURS.Green };
const FIRE = { bomb: "Drop bomb", boom: "Blow up" };
const params = new URLSearchParams(location.search);
// The soundboard shows this page at the top of each unit, where it only needs the battlefield
const host = params.has("embed") && parent !== window ? parent : null;
const tell = detail => host?.dispatchEvent(new host.CustomEvent("scene", { detail }));
// Phones only allow sound from the page that was tapped
const Sound = host ? host.Audio : Audio;
if (host) document.body.classList.add("embed");
const $ = s => document.querySelector(s);
const el = (tag, props = {}, ...kids) => {
  const e = Object.assign(document.createElement(tag), props);
  e.append(...kids);
  return e;
};
const choice = (label, pressed, onclick) => {
  const b = el("button", { textContent: label, onclick });
  b.setAttribute("aria-pressed", pressed);
  return b;
};
const press = (box, on) => [...box.children].forEach((b, i) => b.setAttribute("aria-pressed", i === on));
const sleep = s => new Promise(r => setTimeout(r, s * 1000));
const stored = k => { try { return JSON.parse(localStorage.getItem(k)); } catch { return null; } };
const store = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* private browsing */ } };

const load = f => fetchAgain(f).then(r => { if (!r.ok) throw new Error(`${f} didn't load`); return r.json(); });
const [list, voices, transcripts, models] = await Promise.all(["units.json", "voices.json", "transcripts.json", "models/index.json"].map(load));
setSkeletons(models.skel);
const units = [...list.filter(u => models.units[u["Unit Code"]]).map(u => ({ code: u["Unit Code"], name: u["Unit Name"], faction: u.Faction, image: `images/${u.Image || u["Unit Code"]}.webp` })),
  ...Object.entries(models.units).filter(([, m]) => m.building).map(([code, m]) => ({ code, ...m }))];
const ruleFiles = new Map(), rulesOf = code => {
  if (!ruleFiles.has(code)) ruleFiles.set(code, load(`models/units/${code}.json`));
  return ruleFiles.get(code);
};

const view = $("#view"), stage = new Stage(view), { scene, camera, controls } = stage;
const still = matchMedia("(prefers-reduced-motion: reduce)").matches;
const settings = { place: "desert", night: false, team: null, level: 0, fierce: false, ...stored("viewer") };
if (!["none", ...Object.keys(DUST)].includes(settings.place)) settings.place = "desert";
let current, versions, unit, size = new THREE.Vector3(10, 10, 10), loading = 0, moving = 0, speed = 0, altitude = 0, facing = 0, drive, task = 0, voice, toastTimer, leakTimer = 0;

// --- Sound ---

const playing = new Set();
function sound(file, volume = .7, fallback) {
  file ??= fallback && pick(models.sounds[fallback]);
  if (!file || playing.size > 15) return;
  const a = new Sound(`models/sfx/${file}.mp3`);
  // Quieter on the soundboard, so the unit can be heard
  a.volume = host && !drive ? volume * .35 : volume;
  playing.add(a);
  a.onended = a.onerror = () => playing.delete(a);
  a.play().catch(() => playing.delete(a));
}
const effects = new Effects(scene, sound);
function say(action) {
  const a = voices[versions[0] === unit.rules ? current.code : unit.rules.voice || current.code]?.[action] || voices[current.code]?.[action];
  if (!a) return;
  const file = pick(a.Sounds);
  voice?.pause();
  voice = new Sound(`sounds/${file}.wav`);
  voice.volume = Math.min(1, (+a.Volume || 100) / 120);
  voice.play().catch(e => { if (e.name === "NotAllowedError") toast("Tap the button again to hear it."); });
  $("#line").textContent = transcripts[file]?.text || "";
}

// --- Showing a unit ---

const placeKey = () => current?.building ? (settings.place === "snow" ? "s" : "") + (settings.night ? "n" : "") : "";
const teamOf = u => settings.team || TEAM[u.faction];

async function show(next, version = 0) {
  if (drive) stopDriving();
  const request = ++loading, rules = await rulesOf(next.code);
  if (request !== loading) return;
  const before = current;
  current = next;
  versions = rules;
  await swap(version, request);
  if (request !== loading) { if (!unit) current = before; return; }
  address(version);
  voice?.pause();
  setFaction(next.faction);
  document.querySelectorAll(".unit").forEach(b => b.setAttribute("aria-pressed", b.dataset.code === next.code));
  $("#line").textContent = "";
  $("#sounds").style.visibility = next.building ? "hidden" : "";
  $("#versions").replaceChildren(...rules.map((r, i) => choice(r.name, i === version, () => changeVersion(i))));
  $("#version-set").hidden = rules.length < 2;
}
// The address always links back to what's on show
// People who came from the "Take control" page go from unit to unit, always driving
const playing3d = !host && params.has("drive");
const path3d = version => `${drive ? "play" : "3d"}/${current.code}/${version ? "?version=" + encodeURIComponent(versions[version].name) : ""}`;
function address(version) {
  if (!host) history.replaceState(null, "", path3d(version));
  document.title = `${current.name} in 3D · ZH Soundboard`;
  $("#all-units").hidden = !drive;
}
async function changeVersion(i) {
  if (drive) stopDriving();
  address(i);
  press($("#versions"), i);
  await swap(i, ++loading).catch(fail);
}
// Puts the chosen version on the stage
async function swap(version, request) {
  task++;
  const rules = versions[version], fresh = new Unit(rules, { team: teamOf(current), place: placeKey() });
  fresh.night = settings.night;
  fresh.wires = $("#wires").checked;
  await fresh.setUpgrades([]);
  await Promise.race([fresh.painted(), sleep(4)]);
  if (request !== loading) return fresh.dispose();
  unit?.dispose();
  effects.clear();
  unit = fresh;
  moving = speed = altitude = 0;
  stage.flood(NAVAL[current.code] ? 2 : 0);
  scene.add(unit.group);
  unit.frame(0);
  const box = unit.measure(), centre = box.getCenter(new THREE.Vector3());
  box.getSize(size);
  unit.size = size.clone();
  // Soldiers and vehicles are already centred; some buildings aren't
  if (current.building) unit.group.position.set(-centre.x, 0, -centre.z);
  unit.group.position.y = -Math.max(-2, Math.min(2, box.min.y));
  unit.home = unit.group.position.clone();
  $("#name").textContent = rules.title || current.name;
  $("#turret").value = 0;
  $("#turret").disabled = !unit.hasTurret();
  press($("#damage"), 0);
  upgradeButtons();
  orderButtons();
  resetView();
  unit.preload();
  tell({ shown: current.code, drive: drivable() && driveLabel() });
}

function orderButtons() {
  const button = (label, onclick, className = "") => el("button", { textContent: label, className, onclick });
  // Upgraded weapons turn up once the upgrade is on
  const guns = modesOf(current.code, unit).filter(m => (!m.up || unit.active.has(m.up)) && !(m.up === "" && unit.gear()) && !unit.rules.seqs?.some(s => s.w === m.slot));
  $("#orders").replaceChildren(
    ...["Select", "Move", "Attack"].filter(a => voices[current.code]?.[a]).map(a => button(a, () => order(a))),
    ...guns.map(m => button(guns.length < 2 ? FIRE[m.weapon.k] || "Fire" : m.label, () => shoot(weaponOf(unit, m)), "fire")),
    ...(unit.rules.seqs || []).map(s => button(s.label, () => perform(s), "act")));
  $("#drive").hidden = !drivable();
  $("#drive").textContent = driveLabel();
}
const drivable = () => unit.rules.go || DEFEND[current.code] || NAVAL[current.code];
function driveLabel() {
  return NAVAL[current.code] ? "Sail it" : !unit.rules.go ? "Take control" : ["jet", "heli"].includes(unit.rules.go?.how) ? "Fly it" : unit.rules.go?.how === "walk" ? "Take control" : "Drive it";
}
function upgradeButtons() {
  const options = unit.rules.up?.options || [];
  $("#upgrades").hidden = !options.length;
  $("#upgrades .set").replaceChildren(...options.map(o => {
    const b = choice(o.label, unit.active.has(o.id), () => toggleUpgrade(o));
    b.dataset.id = o.id;
    return b;
  }));
}
// Upgrades in the same group replace each other, like the Overlord's three add-ons
async function toggleUpgrade(o) {
  const active = new Set(unit.active), on = !active.has(o.id);
  for (const x of unit.rules.up.options) if (x.group === o.group) active.delete(x.id);
  if (on) active.add(o.id);
  document.querySelectorAll("#upgrades button").forEach(b => b.setAttribute("aria-pressed", active.has(b.dataset.id)));
  await unit.setUpgrades(active);
  $("#turret").disabled = !unit.hasTurret();
  orderButtons();
}

function resetView() {
  controls.target.set(0, size.y * .45, 0);
  // Leave room for the options beside the model
  const side = host ? (view.clientWidth > 600 ? view.clientWidth * -.2 : 0) : matchMedia("(min-width: 901px)").matches ? $("#options").offsetWidth / 2 : 0;
  const sheet = !side && $("#options").classList.contains("open") ? $("#options").offsetHeight / 2 : 0;
  // On phones a standing soldier has to fit between the name and the buttons
  const tall = host && !side && size.y > Math.max(size.x, size.z);
  const reach = size.length() / 2 / Math.sin(THREE.MathUtils.degToRad(camera.fov / 2)) / Math.min(1.1, camera.aspect, sheet ? .5 : 2) * (tall ? 1.75 : 1.12);
  const drop = host && !side ? view.clientHeight * (tall ? -.04 : -.1) : 0;
  camera.setViewOffset(view.clientWidth, view.clientHeight, side, sheet + drop, view.clientWidth, view.clientHeight);
  camera.position.copy(controls.target).add(new THREE.Vector3(.75, .42, .8).normalize().multiplyScalar(reach));
  controls.minDistance = size.length() * .5;
  controls.maxDistance = reach * 2.5;
  controls.update();
}

// --- Orders ---

function order(action) {
  say(action);
  if (action === "Move") move();
  if (action === "Attack" && weaponIn(unit)) shoot(weaponIn(unit));
}
function move() {
  if (!unit.rules.go || unit.damage > 1 || drive) return;
  if (!moving) sound(unit.rules.snd?.go && pick(unit.rules.snd.go), .5);
  moving = 4.5;
  act("move");
}
async function act(action) {
  if (unit.action === action && action !== "attack") return;
  unit.action = action;
  unit.restart = action === "attack";
  await unit.update();
}
// Shots land in front of the unit, wherever its turret points
function target() {
  const far = Math.min(130, Math.max(42, Math.max(size.x, size.z) * (current.building ? 1.3 : 2)));
  const a = unit.hasTurret() ? unit.turret : 0;
  return new THREE.Vector3(Math.cos(a) * far, altitude > 4 ? altitude * .5 : 1, -Math.sin(a) * far);
}
async function shoot(w) {
  if (unit.damage > 1 || drive) return;
  const mine = ++task, me = unit;
  if (me.rules.deploy) {
    sound(pick(me.rules.snd?.un || [null]));
    me.action = "un";
    await me.update();
    await sleep(me.rules.deploy.un);
    if (mine !== task || me !== unit) return;
  }
  await act("attack");
  // Raise the gun first
  me.engaged = 4;
  for (let i = 0; i < 60 && !me.raised() && me === unit; i++) await sleep(.05);
  if (me.rules.go?.how === "walk") await sleep(Math.min(.35, me.timeLeft()));
  await fireAt({ unit: me, weapon: w, aim: target, effects, play: sound, alive: () => me === unit && unit.damage < 2, explode: () => setDamage(2) });
  await sleep(Math.max(.4, Math.min(2.5, me.timeLeft())));
  if (me.rules.deploy && mine === task && me === unit && unit.damage < 2 && moving <= 0) {
    sound(pick(me.rules.snd?.pack || [null]));
    me.action = "pack";
    await me.update();
    await sleep(me.rules.deploy.pack);
  }
  if (mine === task && me === unit && unit.damage < 2) act(moving > 0 ? "move" : "idle");
}

// Acts out a line from the soundboard
const MOVES = /^(Move|Crush|Ram|Garrison|Enter|Build$|Repair|Supply|ClearMine|AirPatrol|SuperSonic|Salvage|Capture$|Climb|Depart|Arrive|Assault|Unload|CombatDrop|PickUp|Return)/;
const SHOTS = /^(Attack|Snipe|FireStorm|TNT|Riot|Rapid|BaseAttack|Subdue|Hack|Plant|Detox|Heal|ClearBuilding|Paint|Deploy|Drone)/;
let reviving;
async function actOut(actions) {
  if (drive || !unit) return;
  clearTimeout(reviving);
  if (unit.damage) await setDamage(0);
  const me = unit, options = me.rules.up?.options || [], modes = modesOf(current.code, me), [action] = actions;
  const mode = modes.find(m => m.say?.some(s => s && actions.includes(s)));
  const word = action.replace(/^(Mode|Upgrade)/, "").replace("SpeakerTower", "Propaganda").replace(/s$/, "").toLowerCase();
  const extra = /^(Mode|Upgrade)./.test(action) && options.find(o => o.id.toLowerCase().includes(word));
  facing = 4;
  if (mode) {
    await me.setUpgrades(upgradesFor(me, mode));
    if (me === unit) shoot(weaponOf(me, mode));
  } else if (extra) {
    const active = new Set(me.active);
    for (const o of options) if (o.group === extra.group) active.delete(o.id);
    await me.setUpgrades(active.add(extra.id));
  } else if (/^(Die|Falling)/.test(action)) await setDamage(2);
  else if (SHOTS.test(action) && weaponIn(me)) await shoot(weaponIn(me));
  else if (MOVES.test(action)) move();
  if (me === unit && me.damage > 1) reviving = setTimeout(() => me === unit && !drive && setDamage(0), 4500);
}

// Plays one of the game's routines, such as opening a War Factory's doors or launching a nuke
async function perform(s) {
  if (unit.damage > 1 || drive) return;
  const mine = ++task, me = unit, on = () => mine === task && me === unit;
  moving = 0;
  const w = s.w && (weaponIn(me, s.w) || Object.values(me.rules.weapons || {}).flat().find(x => x.slot === s.w));
  // Some doors take half a minute in the game, so nothing here takes longer than this many seconds
  me.hurry = 5;
  for (const [action, hold] of s.steps) {
    me.action = action;
    me.restart = true;
    await me.update();
    if (!on()) return;
    const time = Math.max(hold || 0, hold && me.timeLeft() === 0 ? hold : me.timeLeft(), .3);
    special(s.fx, action, time, on);
    if (w) setTimeout(() => on() && fireAt({ unit: me, weapon: w, aim: () => w.k === "melee" ? target().setLength(10) : target(), effects, play: sound, alive: on }), 350);
    await sleep(time);
    if (!on()) return;
  }
  me.rise = 1;
  me.hurry = 0;
  me.action = "idle";
  await me.update();
}
function special(fx, action, time, on) {
  const spot = new THREE.Vector3(size.x * .5 + 45, 0, size.z * .25);
  if (fx === "construct") {
    let t = 0;
    unit.rise = 0;
    const me = unit;
    effects.run(dt => {
      if (!on()) { me.rise = 1; return false; }
      me.rise = Math.min(1, (t += dt) / time);
      if (Math.random() < dt * 14) effects.dust(new THREE.Vector3((Math.random() - .5) * size.x, 1, (Math.random() - .5) * size.z), 12, DUST[settings.place]);
      return t < time;
    });
  }
  if (fx === "particle" && action === "deploy") {
    const top = unit.measure().max.y, from = unit.group.position.clone().setY(top * .8);
    sound(null, .8, "beam");
    effects.beam(from, from.clone().setY(900), "#5fb4ff", 7, time);
    setTimeout(() => {
      if (!on()) return;
      effects.beam(spot.clone().setY(900), spot, "#5fb4ff", 12, time - 1);
      let t = 0;
      effects.run(dt => {
        if (Math.random() < dt * 5) effects.explosion(spot.clone().add(new THREE.Vector3((Math.random() - .5) * 18, 0, (Math.random() - .5) * 18)), 9, "neutron");
        return on() && (t += dt) < time - 1.4;
      });
    }, 900);
  }
  if (fx === "nuke" && action === "w1") setTimeout(() => {
    if (!on()) return;
    const from = unit.muzzle("P", true), high = Math.max(260, size.y * 4);
    sound(null, .8, "scud");
    effects.puff(from, new THREE.Vector3(0, -1, 0), 12);
    effects.projectile({ from, to: spot, speed: 150, model: "nbnrocket", trail: true, size: 5, via: [from.clone().setY(high), spot.clone().setY(high)], done: at => { effects.mushroom(at, 30); sound(null, 1, "nuke"); } });
  }, 900);
  if (fx === "scud") for (let i = 0; i < 9; i++) setTimeout(() => {
    if (!on()) return;
    unit.barrel = i;
    const w = weaponIn(unit) || {}, from = unit.muzzle("P", true), high = Math.max(200, size.y * 4), to = spot.clone().add(new THREE.Vector3((Math.random() - .5) * 46, 0, (Math.random() - .5) * 46));
    sound(w.snd && pick(w.snd), .7);
    effects.projectile({ from, to, fly: { v: 300, u: 1, a: 675 }, model: w.m, trail: true, size: 3, via: [from.clone().setY(high), to.clone().setY(high)], done: at => { effects.explosion(at, 15, "toxin"); sound(null, .6, "scud"); } });
  }, 2200 + i * 550);
}

async function setDamage(level) {
  if (drive) return;
  const was = unit.damage, me = unit, soldier = unit.rules.go?.how === "walk";
  task++;
  press($("#damage"), level);
  if (level === was) return;
  moving = 0;
  me.damage = level;
  me.rise = 1;
  me.action = level === 2 && soldier ? (me.draws[0].rules.pick["die//0/"] !== undefined ? "die" : "blown") : "idle";
  me.burn(level === 2 && !soldier && !current.building ? 1 : 0);
  if (level === 2 && !soldier) {
    const big = Math.min(34, Math.max(10, size.length() * .28));
    effects.explosion(me.group.position.clone().setY(altitude > 4 ? altitude + size.y : 0), big);
    if (current.building) for (let i = 0; i < 4; i++) setTimeout(() => me === unit && me.damage === 2 && effects.explosion(new THREE.Vector3((Math.random() - .5) * size.x * .7, size.y * .3, (Math.random() - .5) * size.z * .7), big * .7), 180 + i * 220);
    sound(me.rules.snd?.die && pick(me.rules.snd.die), .9, current.building ? "building" : "tank");
  }
  await me.update();
}

// --- Driving ---

// Notes and the unit's lines share a spot. A note stays up at least two seconds.
let noteTimer, noteUntil = 0;
function note(text, spoken) {
  const now = performance.now();
  if (spoken && now < noteUntil) return;
  if (!spoken) noteUntil = now + 2000;
  $("#drive-help").textContent = text;
  clearTimeout(noteTimer);
  noteTimer = setTimeout(() => $("#drive-help").textContent = "", 4000);
}
// Lines while driving, from the unit itself or from an enemy
let shout;
function voiceLine(action, code) {
  const a = voices[code || (versions[0] === unit.rules ? current.code : unit.rules.voice || current.code)]?.[action] || voices[code || current.code]?.[action];
  if (!a) return false;
  const file = pick(a.Sounds), audio = new Sound(`sounds/${file}.wav`);
  audio.volume = Math.min(1, (+a.Volume || 100) / 120) * (code ? .6 : 1);
  if (code) { shout?.pause(); shout = audio; }
  else { voice?.pause(); voice = audio; if (action !== "Select" && transcripts[file]) note(transcripts[file].text, true); }
  audio.play().catch(() => {});
  return true;
}
function showRank(rank, progress, name) {
  const box = $("#rank");
  box.hidden = !(drive?.unit || unit).rules.ranks;
  box.textContent = name || "No rank yet";
  box.style.setProperty("--progress", progress);
}
function showHealth(health, dead) {
  $("#health").hidden = !settings.fierce;
  $("#health").setAttribute("aria-valuenow", Math.ceil(health));
  $("#health").style.setProperty("--full", health / 100);
  $("#health").style.setProperty("--c", health > 60 ? "#5fe070" : health > 30 ? "#ffc94d" : "#ff5a48");
  $("#retry").hidden = !dead;
}
function showReload(part) {
  $("#reload").hidden = part === null;
  if (part !== null) $("#reload").style.setProperty("--full", part);
}
// Both can be switched in the middle of a battle
function ruleButtons() {
  const rule = (label, title, key, value, on) => Object.assign(choice(label, on, () => {
    settings[key] = value;
    save();
    drive?.setRules(settings.level, settings.fierce);
    ruleButtons();
    document.activeElement?.blur();
  }), { title });
  const levels = el("div", { className: "levels" }, ...[["Easy", "Everything blows up quickly"], ["Medium", "Enemies take more damage to destroy"], ["Hard", "Health, armour, damage and reloading as in the game"]].map(([label, title], i) => rule(label, title, "level", i, settings.level === i)));
  levels.setAttribute("role", "group");
  levels.setAttribute("aria-label", "Difficulty");
  const fierce = rule("Enemies shoot back", "Enemies attack you, and you can be destroyed", "fierce", !settings.fierce, settings.fierce);
  fierce.className = "tick";
  $("#rules").replaceChildren(...drive?.modes.length ? [levels, fierce] : []);
}
$("#retry").onclick = () => { stopDriving(); startDriving(); };
function modeButtons() {
  $("#orders").replaceChildren(...(drive.modes.length > 1 || drive.modes[0]?.tap ? drive.modes : []).map((m, i) => choice(m.label, m === drive.mode, () => { drive.setMode(i); document.activeElement?.blur(); })));
}
function endDriving() {
  if (playing3d) location.href = "play/";
  else stopDriving();
}
function startDriving() {
  if (drive) return endDriving();
  if (!drivable()) return;
  task++;
  if (unit.damage) { unit.damage = 0; unit.burn(0); press($("#damage"), 0); }
  effects.clear();
  moving = speed = 0;
  unit.group.position.set(0, 0, 0);
  if (!unit.rules.go) unit.group.position.copy(unit.home);
  unit.rise = 1;
  unit.hurry = 0;
  controls.enabled = false;
  camera.clearViewOffset();
  if (settings.place === "none") setPlace("desert");
  document.body.classList.add("driving");
  canvas.style.touchAction = "none";
  tell({ driving: true });
  $("#drive-help").textContent = matchMedia("(pointer: coarse)").matches ? `Drag the stick to ${NAVAL[current.code] ? "sail" : unit.rules.go ? "drive" : "look around"}.` : NAVAL[current.code] ? "W and S to sail, A and D to turn." : unit.rules.go ? "W and S to drive, A and D to turn." : "A and D to look around.";
  drive = new Drive({ stage, effects, unit, code: current.code, faction: current.faction, radar: $("#radar"), onMode: modeButtons, onNote: note, onRank: showRank, voice: voiceLine, play: sound, hud: $("#hud"), stick: $("#stick"), rulesOf, place: "", night: settings.night, teams: TEAM, armour: models.armor, level: settings.level, fierce: settings.fierce, onHealth: showHealth, onReload: showReload, onEnd: endDriving });
  const touch = matchMedia("(pointer: coarse)").matches;
  if (drive.special?.help) $("#drive-help").textContent += " " + drive.special.help(touch ? "Tap" : "Click");
  else if (drive.mode?.job) $("#drive-help").textContent += ` ${touch ? "Tap" : "Click"} a building to capture it.`;
  else if (drive.flies) $("#drive-help").textContent += ` ${touch ? "Tap" : "Click"} the ground to fly there${drive.mode ? `, or a target to attack it.${touch ? "" : " Space shoots ahead."}` : "."}`;
  else if (drive.mode) $("#drive-help").textContent += touch ? " Tap a target to shoot." : " Aim with the mouse and click to shoot.";
  if (drive.modes.filter(m => !m.tap).length > 1 && !touch) $("#drive-help").textContent += drive.weapon ? " Q changes weapon." : " Q switches jobs.";
  address(versions.indexOf(unit.rules));
  modeButtons();
  ruleButtons();
  drive.ready.catch(fail);
  $("#drive").textContent = "Stop";
  document.activeElement?.blur();
}
// Safari would select text, magnify or zoom when fingers are held on the battlefield
view.addEventListener("touchstart", e => { if (drive && e.cancelable && !e.target.closest("button")) e.preventDefault(); }, { passive: false });
for (const type of ["gesturestart", "gesturechange"]) document.addEventListener(type, e => { if (drive) e.preventDefault(); }, { passive: false });
// Android opens a menu when a finger is held
document.addEventListener("contextmenu", e => { if (drive && matchMedia("(pointer: coarse)").matches) e.preventDefault(); });
function stopDriving() {
  if (!drive) return;
  drive.stop();
  drive = null;
  voice?.pause();
  shout?.pause();
  clearTimeout(noteTimer);
  effects.clear();
  controls.enabled = true;
  altitude = 0;
  unit.group.position.copy(unit.home);
  document.body.classList.remove("driving");
  upgradeButtons();
  orderButtons();
  $("#turret").value = 0;
  resetView();
  address(versions.indexOf(unit.rules));
  if (host) canvas.style.touchAction = "pan-y";
  tell({ driving: false });
}

// --- Options ---

function save() { store("viewer", settings); }
function setPlace(place) {
  settings.place = place;
  $("#place").value = place;
  save();
  stage.setPlace(place, settings.night);
  if (unit) { unit.place = placeKey(); unit.night = settings.night; unit.update().then(() => unit.preload()); }
}
$("#place").onchange = e => setPlace(e.target.value);
$("#night").checked = settings.night;
$("#night").onchange = e => { settings.night = e.target.checked; setPlace(settings.place); };
$("#damage").replaceChildren(...["Intact", "Damaged", "Destroyed"].map((l, i) => choice(l, !i, () => setDamage(i))));
$("#teams").replaceChildren(...Object.entries(COLOURS).map(([name, c]) => {
  const b = choice("", false, () => { settings.team = c; save(); unit.setTeam(c); teamButtons(); });
  b.title = name;
  b.setAttribute("aria-label", name);
  b.style.setProperty("--c", c);
  return b;
}));
const teamButtons = () => press($("#teams"), Object.values(COLOURS).indexOf(teamOf(current)));
$("#spin").checked = !still;
$("#wires").onchange = e => unit.setWires(e.target.checked);
$("#turret").oninput = e => unit.turret = THREE.MathUtils.degToRad(+e.target.value);
$("#reset").onclick = () => { $("#turret").value = unit.turret = 0; resetView(); };
$("#copy-link").onclick = () => {
  const version = versions.indexOf(unit.rules), query = path3d(version);
  navigator.clipboard.writeText(`${location.origin}/${query}`)
    .then(() => toast("Link copied"), () => toast("Couldn't copy the link"));
};
$("#sounds").onclick = () => location.href = "./?unit=" + current.code;
$("#drive").onclick = startDriving;
$("#more").onclick = () => {
  const open = $("#options").classList.toggle("open");
  $("#more").setAttribute("aria-expanded", open);
  if (unit && !drive) resetView();
};

const choose = u => show(u).then(() => { if (playing3d && current === u && !drive) startDriving(); }).catch(fail);
function setFaction(f) {
  teamButtons();
  if (host) return document.body.dataset.faction = f;
  if (document.body.dataset.faction === f) return;
  document.body.dataset.faction = f;
  document.querySelectorAll(".factions button").forEach(b => b.setAttribute("aria-pressed", b.dataset.faction === f));
  const group = building => el("div", { className: "kind" }, ...units.filter(u => u.faction === f && !!u.building === building).map(u => {
    const b = el("button", { className: "unit", title: u.name, onclick: () => choose(u) },
      el("span", { className: "portrait" }, el("img", { src: u.image, alt: "" })));
    b.dataset.code = u.code;
    b.setAttribute("aria-label", u.name);
    return b;
  }));
  $("#strip").replaceChildren(group(false), group(true));
  $("#strip").scrollLeft = 0;
}
for (const f of FACTIONS) {
  const b = el("button", { title: f, onclick: () => choose(units.find(u => u.faction === f)) },
    el("img", { src: `images/faction_${f.toLowerCase()}.webp`, alt: "" }));
  b.dataset.faction = f;
  b.setAttribute("aria-label", f);
  $("#factions").append(b);
}
function toast(text) {
  clearTimeout(toastTimer);
  $(".toast").textContent = text;
  $(".toast").hidden = false;
  toastTimer = setTimeout(() => $(".toast").hidden = true, 2500);
}
const fail = e => { console.error(e); $("#line").textContent = "That model didn't load."; };

new ResizeObserver(() => {
  if (!view.clientWidth) return;
  stage.resize(view.clientWidth, view.clientHeight);
  if (unit && !drive) resetView();
}).observe(view);

// --- Every frame ---

function step(dt) {
  if (!unit) return;
  if (drive) drive.step(dt);
  else {
    const go = unit.rules.go, flies = ["jet", "heli"].includes(go?.how);
    if (moving > 0 && (moving -= dt) <= 0 && unit.action === "move") act("idle");
    speed += ((moving > 0 ? topSpeed(unit) : 0) - speed) * Math.min(1, dt * 2.5);
    unit.speed = speed > .5 ? speed : 0;
    unit.steer = moving > 0 && !still ? Math.sin(moving * 2) * .25 : unit.steer * Math.exp(-4 * dt);
    const before = altitude;
    altitude += ((flies && moving > 0 ? Math.max(10, size.y) : 0) - altitude) * Math.min(1, dt * (unit.damage > 1 ? 4 : 1.2));
    unit.group.position.y = unit.home.y + altitude;
    controls.target.y += altitude - before;
    camera.position.y += (altitude - before) * 1.15;
    stage.slide.x += unit.speed * dt;
    if (unit.speed) effects.slide(unit.speed * dt);
    if (unit.speed > 8 && !flies && go.how !== "walk" && Math.random() < dt * 20)
      effects.dust(new THREE.Vector3(-size.x * .45, 1, (Math.random() - .5) * size.z * .8), size.x * .2, DUST[settings.place]);
    // Smoke and flames come from the bones the game names for each level of damage
    if (unit.damage && (leakTimer += dt) > (unit.damage > 1 ? .1 : .16) && go?.how !== "walk") {
      leakTimer = 0;
      const spots = unit.draws.flatMap(d => (d.current?.smoke || []).map(([b, k]) => [unit.bone(b), k])).filter(([b]) => b), power = THREE.MathUtils.clamp(size.length() * .07, 2, 9);
      const [b, kind] = spots.length ? pick(spots) : [null, unit.damage > 1 && Math.random() < .5 ? "fire" : "smoke"];
      effects.leak(b ? b.getWorldPosition(new THREE.Vector3()) : unit.group.position.clone().add(new THREE.Vector3((Math.random() - .5) * size.x * .4, size.y * .75, (Math.random() - .5) * size.z * .3)), kind, power);
    }
    controls.autoRotate = $("#spin").checked && facing <= 0;
    // Turns the unit towards you while it answers
    if (facing > 0) {
      facing -= dt;
      const off = Math.atan2(Math.sin(.75 - controls.getAzimuthalAngle()), Math.cos(.75 - controls.getAzimuthalAngle()));
      camera.position.sub(controls.target).applyAxisAngle(camera.up, off * Math.min(1, dt * 4)).add(controls.target);
    }
    controls.update(dt);
    stage.follow(new THREE.Vector3(), Math.max(60, Math.max(size.x, size.z) * 1.1 + altitude));
  }
  unit.frame(dt);
  effects.step(dt);
}
const clock = new THREE.Clock();
const loop = () => {
  step(Math.min(clock.getDelta(), .1));
  stage.render();
};
const run = on => stage.renderer.setAnimationLoop(on ? loop : null);
run(true);

stage.setPlace(settings.place, settings.night);
$("#place").value = settings.place;
const canvas = stage.renderer.domElement;
if (host) {
  // Leave the wheel and swipes to scroll the soundboard, and give the keyboard back to it
  controls.enableZoom = false;
  canvas.style.touchAction = "pan-y";
  addEventListener("pointerup", () => drive || host.focus());
}
const wanted = units.find(u => u.code === params.get("unit")) || units.find(u => u.code === "OverlordTank") || units[0];
const version = params.get("version") ? Math.max(0, (await rulesOf(wanted.code)).findIndex(r => r.name === params.get("version"))) : 0;
await show(wanted, version).catch(fail);
Object.assign(window, { viewer: { run, startDriving, stopDriving, actOut, arriving, stage, units, effects, step, show, changeVersion, perform, shoot, move, setDamage, get unit() { return unit; }, get drive() { return drive; }, get current() { return current; } } });
if (host) tell({ ready: true });
else if (params.has("drive")) startDriving();

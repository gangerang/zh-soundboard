import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { parseW3D } from "./w3d.js";

const FACTIONS = ["USA", "China", "GLA"];
// The game paints each player's units in their colour; these are the usual skirmish picks
const TEAM = { USA: 0x2c63d6, China: 0xd2281c, GLA: 0x3c9a3a };
const $ = s => document.querySelector(s);
const pick = a => a[Math.floor(Math.random() * a.length)];
const el = (tag, props = {}, ...kids) => {
  const e = Object.assign(document.createElement(tag), props);
  e.append(...kids);
  return e;
};

const view = $("#view"), scene = new THREE.Scene();
const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
view.prepend(renderer.domElement);
const camera = new THREE.PerspectiveCamera(32, 1, 1, 1200);
const controls = new OrbitControls(camera, renderer.domElement);
Object.assign(controls, { enableDamping: true, enablePan: false, maxPolarAngle: Math.PI * .495, autoRotateSpeed: 1.6 });

scene.add(new THREE.HemisphereLight(0xffffff, 0x8a7a60, 1.5));
const sun = new THREE.DirectionalLight(0xfff2dc, 2.6);
sun.position.set(30, 50, 25);
sun.castShadow = true;
sun.shadow.mapSize.set(2048, 2048);
sun.shadow.normalBias = .1;
scene.add(sun, sun.target);
const ground = new THREE.Mesh(new THREE.CircleGeometry(200, 64), new THREE.ShadowMaterial({ opacity: .35 }));
ground.rotation.x = -Math.PI / 2;
ground.receiveShadow = true;
scene.add(ground);

const load = f => fetch(f).then(r => { if (!r.ok) throw new Error(`${f} didn't load`); return r.json(); });
const [list, voices, transcripts, models] = await Promise.all(["units.json", "voices.json", "transcripts.json", "models/index.json"].map(load));
const units = list.filter(u => models[u["Unit Code"]]).map(u => ({ code: u["Unit Code"], name: u["Unit Name"], faction: u.Faction, image: u.Image || u["Unit Code"], ...models[u["Unit Code"]] }));
const textures = new Map(), loader = new THREE.TextureLoader();
let current, shown, turret, audio, size, barrel, loading = 0, toastTimer;

function texture(name) {
  const key = name.toLowerCase().replace(/\.\w+$/, "");
  if (!textures.has(key)) {
    const t = loader.load(`models/tex/${key}.webp`);
    t.colorSpace = THREE.SRGBColorSpace;
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.anisotropy = 4;
    textures.set(key, t);
  }
  return textures.get(key);
}

function materialFor(mesh, unit) {
  // Light beams, muzzle flashes and marker boxes only show at certain moments in the game.
  // Rotor blur is see-through, so it blends rather than adds.
  if (!mesh.texture || /^(lightbeam|ex)/i.test(mesh.texture) || ![0, 5].includes(mesh.shader.destBlend) || /^(MUZZLE|TURRETFX|FX)|FX\d*$/i.test(mesh.name)) return null;
  const blend = mesh.shader.destBlend === 5;
  const faction = unit.faction;
  const team = /^HOUSECOLOR/i.test(mesh.name) || /^housecolor/i.test(mesh.texture);
  return new THREE.MeshStandardMaterial({
    map: texture(mesh.texture), color: team ? TEAM[faction] : 0xffffff,
    alphaTest: mesh.shader.alphaTest ? .5 : 0, transparent: blend, depthWrite: !blend,
    roughness: .8, metalness: .1, wireframe: $("#wires").checked
  });
}

async function show(unit) {
  const request = ++loading;
  const response = await fetch(`models/${unit.model}.w3d`);
  if (!response.ok) throw new Error(`Couldn't load ${unit.name}`);
  const buffer = await response.arrayBuffer();
  if (request !== loading) return;
  if (shown) {
    scene.remove(shown.model);
    shown.model.traverse(o => { o.geometry?.dispose(); o.material?.dispose(); });
  }
  audio?.pause();
  current = unit;
  history.replaceState(null, "", "?unit=" + unit.code);
  shown = parseW3D(buffer, m => materialFor(m, unit));
  active = new Set();
  shown.model.traverse(o => { o.userData.rest = o.quaternion.clone(); });
  unit.turret ??= ["TURRET01", "TURRET"].find(n => shown.parts[n] && !unit.hide?.includes(n));
  turret = null;
  applyUpgrades();
  const box = visibleBox(shown.model), centre = box.getCenter(new THREE.Vector3());
  shown.model.position.set(-centre.x, -box.min.y, -centre.z);
  size = box.getSize(new THREE.Vector3());
  scene.add(shown.model);
  const reach = Math.max(size.x, size.z) * .8;
  Object.assign(sun.shadow.camera, { left: -reach, right: reach, top: reach, bottom: -reach, near: 1, far: 400 });
  sun.shadow.camera.updateProjectionMatrix();

  $("#turret").value = 0;
  barrel = spinner(unit);

  setFaction(unit.faction);
  document.querySelectorAll(".unit").forEach(b => b.setAttribute("aria-pressed", b.dataset.code === unit.code));
  $("#name").textContent = unit.name;
  $("#line").textContent = "";
  upgradeButtons(unit);
  $("#orders").replaceChildren(...["Select", "Move", "Attack"].filter(a => voices[unit.code]?.[a]).map(a => el("button", { textContent: a, onclick: () => order(a) })),
    ...(unit.fire ? [el("button", { className: "fire", textContent: "Fire", onclick: fire })] : []));
  resetView();
}

function visibleBox(root) {
  const box = new THREE.Box3();
  root.updateMatrixWorld(true);
  // Rotor blur reaches well past the body, so it doesn't count towards the size
  root.traverseVisible(o => { if (o.isMesh && !o.material.transparent) box.expandByObject(o); });
  return box;
}

// --- Upgrades: the game shows and hides parts of the model, or attaches another model ---

let active = new Set(), attached = [];
const modelCache = new Map();
const loadModel = name => {
  if (!modelCache.has(name)) modelCache.set(name, fetch(`models/${name}.w3d`).then(r => r.arrayBuffer()));
  return modelCache.get(name);
};

function upgradeButtons(unit) {
  const options = unit.upgrades?.options || [];
  $("#upgrades").hidden = !options.length;
  $("#upgrades .set").replaceChildren(...options.map(o => {
    const b = el("button", { textContent: o.label.replace(/^(Overlord|Helix) /, ""), onclick: () => toggleUpgrade(o) });
    b.dataset.id = o.id;
    b.setAttribute("aria-pressed", "false");
    return b;
  }));
}

// Upgrades in the same group replace each other, like the Overlord's three add-ons
function toggleUpgrade(o) {
  const on = !active.has(o.id);
  for (const x of current.upgrades.options) if (x.group === o.group) active.delete(x.id);
  if (on) active.add(o.id);
  document.querySelectorAll("#upgrades button").forEach(b => b.setAttribute("aria-pressed", active.has(b.dataset.id)));
  applyUpgrades();
}

async function applyUpgrades() {
  const unit = current, u = unit.upgrades || { rules: [], addons: {} }, hidden = new Set(unit.hide || []);
  let turretName = unit.turret;
  // Rules that need more upgrades are more specific, so they go last and win
  for (const r of [...u.rules].sort((a, b) => a.when.length - b.when.length))
    if (r.when.every(w => active.has(w))) {
      r.show.forEach(n => hidden.delete(n));
      r.hide.forEach(n => hidden.add(n));
      if (r.turret) turretName = r.turret;
    }
  // Hiding a part also hides whatever is mounted on it, like a salvage turret's gun
  const isHidden = o => o && o !== shown.model && (hidden.has(o.name.toUpperCase()) || isHidden(o.parent));
  shown.model.traverse(o => { if (o.isMesh) o.visible = !isHidden(o); });
  // Each salvage level has its own turret, so the slider moves whichever one is showing
  if (turret) turret.quaternion.copy(turret.userData.rest);
  turret = shown.parts[turretName] || null;
  $("#turret").disabled = !turret;
  turnTurret();

  for (const a of attached) { a.parent?.remove(a); a.traverse(o => { o.geometry?.dispose(); o.material?.dispose(); }); }
  attached = [];
  const model = shown.model;
  // A mount is a turret built as its own model, like the Avenger's laser, so it is always there
  const extras = [...(unit.mount ? [["mount", unit.mount]] : []), ...Object.entries(u.addons)];
  const on = id => id === "mount" || active.has(id);
  for (const [id, addon] of extras) {
    if (!on(id)) continue;
    const extra = parseW3D(await loadModel(addon.model), m => materialFor(m, unit));
    if (shown.model !== model || !on(id)) return;
    const root = extra.model.children[0];
    if (addon.turret && extra.parts[addon.turret]) {
      turret = extra.parts[addon.turret];
      turret.userData.rest = turret.quaternion.clone();
      $("#turret").disabled = false;
      turnTurret();
    }
    if (addon.bone) {
      // Add-ons sit on a bone of the vehicle, so they turn with its turret
      root.rotation.set(0, 0, 0);
      (shown.parts[addon.bone] || shown.parts[unit.turret] || model.children[0]).add(root);
      attached.push(root);
    } else {
      // Drones hover beside the vehicle
      const box = visibleBox(extra.model), drone = new THREE.Group();
      extra.model.position.sub(box.getCenter(new THREE.Vector3()));
      drone.add(extra.model);
      drone.position.set(-size.x * .45, size.y * .9 + box.getSize(new THREE.Vector3()).y / 2, size.z * .55);
      drone.userData.hover = drone.position.y;
      model.add(drone);
      attached.push(drone);
    }
  }
}

// A Gattling barrel spins around its longest side
function spinner(unit) {
  const mesh = unit.code === "GattlingTank" && shown.parts.BARREL01?.children.find(o => o.isMesh);
  if (!mesh) return null;
  mesh.geometry.computeBoundingBox();
  const b = mesh.geometry.boundingBox, s = b.getSize(new THREE.Vector3()).toArray(), middle = b.getCenter(new THREE.Vector3());
  mesh.geometry.translate(-middle.x, -middle.y, -middle.z);
  mesh.position.copy(middle);
  return { mesh, axis: "xyz"[s.indexOf(Math.max(...s))], speed: 0 };
}

function resetView() {
  controls.target.set(0, size.y * .45, 0);
  const reach = size.length() / 2 / Math.sin(THREE.MathUtils.degToRad(camera.fov / 2)) / Math.min(1.1, camera.aspect);
  camera.position.copy(controls.target).add(new THREE.Vector3(.75, .42, .8).normalize().multiplyScalar(reach));
  controls.minDistance = size.length() * .6;
  controls.maxDistance = reach * 2.5;
  controls.update();
}

function playFile(src, volume = 1) {
  audio?.pause();
  audio = new Audio(src);
  audio.volume = volume;
  audio.play().catch(e => { if (e.name === "NotAllowedError") toast("Tap the button again to hear it."); });
}
function order(action) {
  const a = voices[current.code][action], file = pick(a.Sounds);
  playFile(`sounds/${file}.wav`, Math.min(1, (+a.Volume || 100) / 120));
  $("#line").textContent = transcripts[file]?.text || "";
  if (action === "Attack" && barrel) barrel.speed = 28;
}
function fire() {
  playFile(`models/sfx/${pick(current.fire)}.wav`, .8);
  if (barrel) barrel.speed = 32;
}

function setFaction(f) {
  if (document.body.dataset.faction === f) return;
  document.body.dataset.faction = f;
  document.querySelectorAll(".factions button").forEach(b => b.setAttribute("aria-pressed", b.dataset.faction === f));
  $("#strip").replaceChildren(el("div", { className: "kind" }, ...units.filter(u => u.faction === f).map(u => {
    const b = el("button", { className: "unit", title: u.name, onclick: () => show(u).catch(fail) },
      el("span", { className: "portrait" }, el("img", { src: `images/${u.image}.webp`, alt: "" })));
    b.dataset.code = u.code;
    b.setAttribute("aria-label", u.name);
    return b;
  })));
  $("#strip").scrollLeft = 0;
}
for (const f of FACTIONS) {
  const b = el("button", { title: f, onclick: () => show(units.find(u => u.faction === f)).catch(fail) },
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

$("#spin").checked = !matchMedia("(prefers-reduced-motion: reduce)").matches;
$("#wires").onchange = e => shown.model.traverse(o => { if (o.material) o.material.wireframe = e.target.checked; });
function turnTurret() {
  turret?.quaternion.copy(turret.userData.rest)
    .multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), THREE.MathUtils.degToRad(+$("#turret").value)));
}
$("#turret").oninput = turnTurret;
$("#reset").onclick = () => {
  $("#turret").value = 0;
  turnTurret();
  resetView();
};
$("#sounds").onclick = () => location.href = "./?unit=" + current.code;

new ResizeObserver(() => {
  const { clientWidth: w, clientHeight: h } = view;
  renderer.setSize(w, h);
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
  if (size) resetView();
}).observe(view);

const clock = new THREE.Clock();
renderer.setAnimationLoop(() => {
  const dt = Math.min(clock.getDelta(), .1);
  controls.autoRotate = $("#spin").checked;
  controls.update(dt);
  for (const a of attached) if (a.userData.hover) a.position.y = a.userData.hover + Math.sin(clock.elapsedTime * 2.2) * .6;
  if (barrel?.speed > .1) {
    barrel.mesh.rotation[barrel.axis] += barrel.speed * dt;
    barrel.speed *= Math.exp(-1.3 * dt);
  }
  renderer.render(scene, camera);
});

const wanted = new URLSearchParams(location.search).get("unit");
await show(units.find(u => u.code === wanted) || units.find(u => u.code === "OverlordTank") || units[0]).catch(fail);
Object.assign(window, { viewer: { scene, camera, units, get shown() { return shown; } } });

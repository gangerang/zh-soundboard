// A unit or building in 3D. models/units/*.json holds the game's own drawing rules: which model and
// animation to show for each action, battlefield, damage level and upgrade.
import * as THREE from "three";
import { loadW3D, Model, versioned } from "./w3d.js";

const Z = new THREE.Vector3(0, 0, 1), Y = new THREE.Vector3(0, 1, 0), FULL = new THREE.Color(1, 1, 1);
const loader = new THREE.TextureLoader(), textures = new Map();
export const pick = a => a[Math.floor(Math.random() * a.length)];

export const arriving = new Map();
export function texture(name) {
  if (!textures.has(name)) {
    let done;
    arriving.set(name, new Promise(r => done = () => { arriving.delete(name); r(); }));
    const t = loader.load(versioned(`models/tex/${name}.webp`), done, undefined, done);
    t.colorSpace = THREE.SRGBColorSpace;
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.anisotropy = 4;
    textures.set(name, t);
  }
  return textures.get(name);
}

// Flashes, headlights and jet flames are part of the model, and only show at the right moment
const FLASH = /MUZZLE|TURRETFX|^FX|FX\d*$/, BURNER = /BURNER/, LIGHT = /LIGHTBEAM|^HEADLIGHT/;
const specialKind = m => BURNER.test(m.name) ? "burner" : LIGHT.test(m.name) || /^(lightbeam|exlightbeam)/.test(m.texture || "") ? "light"
  : FLASH.test(m.name) || /^ex(tnkmzl|muz|lnz|gun)/.test(m.texture || "") ? "flash" : null;

// Soldiers' textures mark their team colour areas with half see-through pixels
function paintTeam(material, team) {
  material.onBeforeCompile = shader => {
    shader.uniforms.team = { value: team };
    shader.fragmentShader = shader.fragmentShader.replace("#include <common>", "#include <common>\nuniform vec3 team;")
      .replace("#include <map_fragment>", `#include <map_fragment>
        float painted = clamp((1. - diffuseColor.a) * 2., 0., 1.);
        diffuseColor.rgb = mix(diffuseColor.rgb, team * max(max(diffuseColor.r, diffuseColor.g), diffuseColor.b) * 1.15, painted);
        diffuseColor.a = 1.;`);
  };
  material.customProgramCacheKey = () => "team";
}

let skeletons = {};
export const setSkeletons = s => skeletons = s;

// Speed in the game, with the upgrades that make a unit faster
export const topSpeed = ({ rules: { go }, active }) => !go ? 0 : go.fast && active.has(go.fast.id) ? go.fast.speed : go.speed;

export class Unit {
  // rules is one version from models/units/*.json
  constructor(rules, { team = 0xffffff, place = "" } = {}) {
    this.rules = rules;
    this.team = new THREE.Color(team);
    this.group = new THREE.Group();
    this.body = new THREE.Group();          // the game's up is Z
    this.body.rotation.x = -Math.PI / 2;
    this.group.add(this.body);
    this.draws = rules.draws.map(d => ({ rules: d, holder: new THREE.Group(), models: new Map(), state: -1 }));
    for (const d of this.draws) this.body.add(d.holder);
    this.extras = [];
    this.active = new Set();
    Object.assign(this, { place, action: "idle", damage: 0, turret: 0, pitch: 0, recoil: 0, barrel: 0, speed: 0, steer: 0, travel: 0, night: false, flash: 0, rise: 1, token: 0, wires: false, char: 0, engaged: 0, high: 0 });
    this.pitch = this.gunAngle();
    this.others = (rules.others || []).map(r => new Unit({ ...r, go: rules.go }, { team, place }));
    this.others.forEach((o, i) => {
      const a = i * 1.26 + .5;
      o.group.position.set(Math.cos(a) * 13, 0, Math.sin(a) * 13);
      o.group.rotation.y = Math.sin(i * 7) * .5;
      this.group.add(o.group);
    });
  }

  // The game picks the state that matches most conditions; the exporter worked that out and left out
  // anything that's the same as the next one down this list
  lookup(d, action = this.action) {
    let [a, place, damage, gear] = [action, this.place, this.damage, this.gear(d)];
    for (;;) {
      const hit = d.rules.pick[[a, place, damage, gear].join("/")];
      if (hit !== undefined) return hit;
      if (gear) gear = "";
      else if (place) place = place.slice(0, -1);
      else if (damage) damage = 0;
      else if (a !== "idle") [a, place, damage, gear] = ["idle", "", 0, ""];
      else return null;
    }
  }
  gear() { return ["crate2", "crate1"].find(c => this.active.has(c)) || [...this.active].find(u => this.rules.weapons?.[u] || this.draws.some(d => d.rules.pick[`idle//0/${u}`] !== undefined)) || ""; }

  async prepare(state) {
    if (!state?.m) return;
    await Promise.all([loadW3D(state.m), skeletons[state.m] && loadW3D(skeletons[state.m]), ...(state.a || []).map(loadW3D)]);
  }
  // Loads everything this unit can do here, so later actions start at once
  async preload() {
    const wanted = this.draws.flatMap(d => [...new Set(Object.entries(d.rules.pick).filter(([k]) => ["", this.place].includes(k.split("/")[1])).map(([, v]) => v).concat((d.rules.trans || []).map(t => t[2])))].map(i => d.rules.states[i]));
    await Promise.allSettled(wanted.map(s => this.prepare(s)));
    await Promise.allSettled(this.others.map(o => o.preload()));
  }

  // Switches to whatever the rules say for the current action, damage, place and upgrades
  async update() {
    const token = ++this.token;
    const next = this.draws.map(d => this.lookup(d));
    await Promise.all([...next.map((i, n) => this.prepare(this.draws[n].rules.states[i])), ...this.others.map(o => { Object.assign(o, { action: this.action, damage: this.damage, place: this.place }); return o.update(); })]);
    if (token !== this.token) return false;
    const trans = this.draws.map((d, n) => {
      const from = d.rules.states[d.state]?.k, to = d.rules.states[next[n]]?.k;
      const t = from && to && from !== to && d.rules.trans?.find(t => t[0] === from && t[1] === to);
      return t ? t[2] : null;
    });
    await Promise.all(trans.map((i, n) => i !== null && this.prepare(this.draws[n].rules.states[i])));
    if (token !== this.token) return false;
    for (const [n, d] of this.draws.entries()) {
      if (d.state === next[n] && !this.restart) { this.applyVisibility(d); continue; }
      await this.enter(d, trans[n] ?? next[n], trans[n] !== null ? next[n] : null);
    }
    this.restart = false;
    this.frame(0);
    return true;
  }

  async enter(d, index, after = null) {
    const state = d.rules.states[index];
    d.state = after ?? index;
    d.current = state;
    d.after = after;
    const file = state.m && await loadW3D(state.m);
    let model = null;
    if (file) {
      if (!d.models.has(state.m)) d.models.set(state.m, new Model(file, skeletons[state.m] && await loadW3D(skeletons[state.m]), m => this.material(m, d)));
      model = d.models.get(state.m);
    }
    if (d.model !== model) {
      d.model?.root.removeFromParent();
      if (model) d.holder.add(model.root);
      d.model = model;
    }
    await this.startClip(d, state);
    this.applyVisibility(d);
  }
  async startClip(d, state) {
    const name = state.a && pick(state.a), file = name && await loadW3D(name), before = d.play;
    if (!file?.clip) { d.play = null; return; }
    // The game plays unpacking by hand, over a set time
    const { clip } = file, set = this.rules.deploy?.[this.action], mode = set ? "once" : state.mode || "once", back = mode.includes("backwards") || set && this.action === "pack";
    d.play = { clip, mode, back, idle: state.idle, frame: back || state.last ? clip.frames - 1 : 0, done: mode === "manual" || clip.frames < 2, rate: set ? clip.frames / set : clip.rate * (state.rate || 1) * (this.hurry ? Math.max(1, clip.frames / clip.rate / this.hurry) : 1) };
    if (before?.clip === clip && (mode === "loop" || state.keep)) d.play.frame = before.frame;
    if (this.rules.go?.how === "walk" && mode === "loop" && !before) d.play.frame = Math.random() * (clip.frames - 1);
  }

  applyVisibility(d) {
    if (!d.model || !d.current) return;
    const hidden = new Set(d.current.h || []);
    for (const n of d.current.s || []) hidden.delete(n);
    for (const r of this.rules.up?.rules || []) if (r.when.every(w => this.active.has(w))) {
      r.show.forEach(n => hidden.delete(n));
      r.hide.forEach(n => hidden.add(n));
    }
    // Hiding a part also hides whatever is mounted on it
    const isHidden = o => o && o !== d.model.root && (hidden.has(o.name) || isHidden(o.parent));
    for (const m of d.model.meshes) m.userData.hidden = isHidden(m);
  }

  material(mesh, d) {
    if (!mesh.texture) return null;
    const blend = mesh.shader.destBlend, special = specialKind(mesh);
    if (![0, 1, 3, 5].includes(blend) && !special) return null;
    const glow = [1, 3].includes(blend) || special;
    if (glow && !special && /^ex/.test(mesh.texture)) return null;
    const house = /^HOUSECOLOR/.test(mesh.name) || /^housecolor/.test(mesh.texture);
    const tread = d?.rules.tracks && /^TREADS/.test(mesh.name);
    let map = texture(mesh.texture);
    if (tread) {
      map = map.clone();
      map.userData = { own: true };
    }
    const options = { map, side: THREE.FrontSide, alphaTest: mesh.shader.alphaTest && !/^zhc/.test(mesh.texture) ? .5 : 0, transparent: !!(glow || blend === 5), depthWrite: !(glow || blend === 5), wireframe: this.wires };
    const material = glow ? new THREE.MeshBasicMaterial({ ...options, alphaTest: 0, blending: blend === 5 ? THREE.NormalBlending : THREE.AdditiveBlending, side: THREE.DoubleSide })
      : new THREE.MeshStandardMaterial({ ...options, roughness: .8, metalness: .1 });
    if (mesh.glow && !glow && mesh.glow !== mesh.texture) Object.assign(material, { emissiveMap: texture(mesh.glow), emissive: new THREE.Color(1, 1, 1) });
    if (/^zhc/.test(mesh.texture)) paintTeam(material, this.team);
    material.userData = { house, special, tread: tread && mesh.name[6] };
    this.tint(material);
    return material;
  }
  tint(m) {
    m.color.copy(m.userData.house ? this.team : FULL);
    // A wreck is burnt black
    if (!m.userData.special) m.color.multiplyScalar(1 - this.char * .78);
  }
  eachModel(f) {
    for (const d of this.draws) for (const m of d.models.values()) f(m, d);
    for (const e of this.extras) f(e.model);
    for (const o of this.others) o.eachModel(f);
  }
  retint() { this.eachModel(m => m.meshes.forEach(x => this.tint(x.material))); }
  setTeam(colour) {
    this.team.set(colour);
    this.others.forEach(o => o.team.set(colour));
    this.retint();
  }
  setWires(on) {
    this.wires = on;
    this.others.forEach(o => o.wires = on);
    this.eachModel(m => m.meshes.forEach(x => x.material.wireframe = on));
  }
  burn(amount) {
    this.char = amount;
    this.others.forEach(o => o.char = amount);
    this.retint();
  }

  // --- Upgrades ---

  async setUpgrades(ids) {
    this.active = new Set(ids);
    this.draws.forEach(d => this.applyVisibility(d));
    await this.update();
    const up = this.rules.up, list = [...(this.rules.mount ? [this.rules.mount] : []), ...[...ids].map(i => up?.addons?.[i]).filter(Boolean)];
    const token = this.extraToken = {};
    const files = await Promise.all(list.map(a => loadW3D(a.model)));
    if (token !== this.extraToken) return;
    for (const e of this.extras) e.model.dispose();
    this.extras = list.map((a, i) => {
      const model = new Model(files[i], null, m => this.material(m));
      return { ...a, model, name: a.model, clip: files[i].clip, turned: 0 };
    });
    for (const e of this.extras) {
      e.model.pose(null, 0);
      if (!e.bone) {
        // Drones hover beside the vehicle
        e.holder = new THREE.Group();
        e.holder.add(e.model.root);
        this.body.add(e.holder);
      }
    }
    this.placed = null;
    this.frame(0);
  }

  // --- Every frame ---

  main() { return this.draws[0].model || this.draws.find(d => d.model)?.model; }
  bone(name) {
    if (!name) return null;
    for (const d of this.draws) if (d.model?.parts[name]) return d.model.parts[name];
    for (const e of this.extras) if (e.model.parts[name]) return e.model.parts[name];
    return null;
  }
  // Muzzles come as MUZZLE, or MUZZLE01, MUZZLE02 and so on when there are several barrels
  numbered(prefix) {
    if (!prefix) return [];
    const all = [];
    for (const d of this.draws) if (d.model) {
      for (let i = 1; d.model.parts[prefix + String(i).padStart(2, "0")]; i++) all.push(d.model.parts[prefix + String(i).padStart(2, "0")]);
      if (!all.length && d.model.parts[prefix]) all.push(d.model.parts[prefix]);
      if (all.length) break;
    }
    return all;
  }
  slot(what, slot) {
    for (const d of this.draws) {
      const names = d.current?.[what], name = names?.[slot === "S" ? "SECONDARY" : slot === "T" ? "TERTIARY" : "PRIMARY"] || names?.PRIMARY;
      if (name) return name;
    }
  }
  hasTurret() { return !!(this.rules.mount?.turret || this.draws.some(d => d.current?.t && d.model?.parts[d.current.t])); }
  // Where the gun should point, in radians: a resting angle, then the game's firing angle or at the target
  gunAngle() {
    const a = this.rules.aim;
    if (!a?.rate) return 0;
    return !this.engaged ? THREE.MathUtils.degToRad(a.rest) : a.fire !== undefined ? THREE.MathUtils.degToRad(a.fire) : Math.max(THREE.MathUtils.degToRad(a.low), this.high);
  }
  raised() { return Math.abs(this.gunAngle() - this.pitch) < .1; }
  // How long until the one-off animations finish, in seconds
  timeLeft() {
    return Math.max(0, ...this.draws.map(d => {
      const p = d.play;
      if (!p || p.done || p.mode.startsWith("loop") || p.idle) return 0;
      return (p.back ? p.frame : p.clip.frames - 1 - p.frame) / p.rate;
    }));
  }

  frame(dt) {
    this.engaged = Math.max(0, this.engaged - dt);
    if (this.rules.aim?.rate) {
      const step = THREE.MathUtils.degToRad(this.rules.aim.rate) * dt;
      this.pitch += THREE.MathUtils.clamp(this.gunAngle() - this.pitch, -step, step);
    }
    const whirl = this.whirl && performance.now() < this.whirl.until ? this.whirl.speed : 0;
    this.recoil *= Math.exp(-7 * dt);
    this.flash = Math.max(0, this.flash - dt);
    this.travel += this.speed * dt;
    for (const d of this.draws) {
      const { model, play, current } = d;
      if (!model) continue;
      if (play && !play.done) {
        play.frame += dt * play.rate * (play.back ? -1 : 1) * (this.slow ?? 1) * (this.rules.go?.how !== "walk" && play.mode === "loop" && whirl ? [1, 3, 6][whirl - 1] : 1);
        const end = play.clip.frames - 1;
        if (play.frame > end || play.frame < 0) {
          if (play.mode.startsWith("loop")) play.frame = ((play.frame % end) + end) % end;
          else {
            play.frame = Math.min(end, Math.max(0, play.frame));
            if (d.after !== null && d.after !== undefined) { this.enter(d, d.after); continue; }
            play.done = true;
            if (play.idle) this.startClip(d, current);
          }
        }
      }
      // A building under construction comes up out of the ground
      d.holder.position.z = current.rise && this.size ? (this.rise - 1) * this.size.y : 0;
      model.pose(play?.clip, play?.frame || 0);
      const turn = (name, axis, angle) => {
        const b = model.parts[name];
        if (b) b.quaternion.multiply(new THREE.Quaternion().setFromAxisAngle(axis, angle));
      };
      if (current.t) turn(current.t, Z, this.turret + THREE.MathUtils.degToRad(current.art || 0));
      if (current.p) turn(current.p, Y, -this.pitch);
      // The battleship has two turrets
      if (current.t2) { turn(current.t2, Z, this.turret); turn(current.p2, Y, -this.pitch); }
      d.rules.tires?.forEach((t, i) => {
        if (i < 2) turn(t, Z, this.steer * .5);
        turn(t, Y, this.travel / 3.2);
      });
      if (this.recoil > .02 && current.recoil) {
        for (const name of current.t2 ? Object.values(current.recoil) : [current.recoil.PRIMARY]) {
          const barrels = this.numbered(name), b = barrels[(current.t2 ? this.barrel >> 1 : this.barrel) % (barrels.length || 1)];
          if (b) b.position.add(new THREE.Vector3(-this.recoil * 3, 0, 0).applyQuaternion(b.quaternion));
        }
      }
      for (const m of model.meshes) {
        const u = m.material.userData;
        const shown = u.special === "flash" ? this.flash > 0 && this.isFiring(m, current) : u.special === "burner" ? this.speed > 5 : u.special === "light" ? this.night && this.damage < 2 : true;
        m.visible = shown && !m.userData.hidden && m.userData.bone.userData.shown;
        if (u.tread) m.material.map.offset.x = -(this.travel + (u.tread === "L" ? -1 : 1) * this.steer * 2) * .06 % 1;
      }
    }
    // A draw can ride on another one, like the Technical's gunner
    for (const d of this.draws) if (d.rules.bone && d.model) {
      const seat = this.draws.find(o => o !== d && o.model?.parts[d.rules.bone])?.model.parts[d.rules.bone];
      if (seat && d.holder.parent !== seat) seat.add(d.holder);
    }
    for (const e of this.extras) {
      const { model } = e;
      const spins = e.clip && e.turret && this.rules.up?.addons?.[[...this.active].find(u => /Gattling/.test(u))]?.model === e.name;
      if (spins && whirl) e.turned = (e.turned + dt * e.clip.rate * whirl * .1) % (e.clip.frames - 1 || 1);
      model.pose(spins ? e.clip : null, spins ? e.turned : 0);
      if (e.turret) model.parts[e.turret]?.quaternion.multiply(new THREE.Quaternion().setFromAxisAngle(Z, this.turret));
      for (const m of model.meshes) m.visible = !m.material.userData.special;
      if (e.bone) {
        const seat = this.bone(e.bone) || this.main()?.bones[0];
        if (seat && model.root.parent !== seat) seat.add(model.root);
      } else if (this.size) {
        e.clock = (e.clock || 0) + dt;
        e.holder.position.set(-this.size.x * .1, -this.size.z * .75, this.size.y * 1.1 + 3 + Math.sin(e.clock * 2.2) * .6);
      }
    }
    for (const o of this.others) {
      Object.assign(o, { speed: this.speed, turret: 0, flash: this.flash, night: this.night });
      o.frame(dt);
    }
  }
  isFiring(mesh, state) {
    const prefix = state.flash?.PRIMARY;
    if (!prefix) return true;
    if (!mesh.name.startsWith(prefix)) return false;
    const n = +mesh.name.slice(prefix.length) || 1, count = this.numbered(state.fx?.PRIMARY).length || 1;
    return count < 2 || (n - 1) % count === this.barrel % count;
  }

  // Where shots leave from, in the world
  muzzle(slot = "P", launch) {
    // Guns added by an upgrade are on their own model
    if (slot === "A") for (const e of this.extras) if (/_g$/.test(e.name || "")) {
      const names = Object.keys(e.model.parts), name = names.find(n => /^(MUZZLE|FIREPOINT|WEAPON)/.test(n)) || e.turret;
      this.group.updateWorldMatrix(true, true);
      return (e.model.parts[name] || e.model.root).getWorldPosition(new THREE.Vector3());
    }
    const names = launch ? [this.slot("launch", slot), this.slot("fx", slot)] : [this.slot("fx", slot), this.slot("launch", slot)];
    let spots = [];
    for (const n of names) if (!spots.length) spots = this.numbered(n);
    this.group.updateWorldMatrix(true, true);
    const at = new THREE.Vector3(), b = spots[this.barrel % (spots.length || 1)];
    if (b) return b.getWorldPosition(at);
    const size = this.size || new THREE.Vector3(10, 10, 10);
    return this.group.localToWorld(at.set(size.x * .45 * Math.cos(this.turret), size.y * .6, -size.x * .45 * Math.sin(this.turret)));
  }
  // Waits for this unit's own textures, so it doesn't appear in black
  painted() {
    const names = this.draws.flatMap(d => d.model ? d.model.meshes.flatMap(m => [m.userData.source.texture, m.userData.source.glow]) : []);
    return Promise.all([...names.map(n => arriving.get(n)), ...this.others.map(o => o.painted())]);
  }
  // The box around the unit as it stands, leaving out flashes and spinning rotors
  measure() {
    const box = new THREE.Box3(), one = new THREE.Box3(), at = new THREE.Vector3();
    this.group.updateMatrixWorld(true);
    for (const d of this.draws) if (d.model) for (const m of d.model.meshes) {
      if (!m.visible || m.material.transparent) continue;
      if (m.isSkinnedMesh) {
        // Props that aren't in use are parked far underground
        for (let i = 0; i < m.geometry.attributes.position.count; i++)
          if (m.getVertexPosition(i, at).applyMatrix4(m.matrixWorld).y > -50) box.expandByPoint(at);
      } else {
        if (!m.geometry.boundingBox) m.geometry.computeBoundingBox();
        box.union(one.copy(m.geometry.boundingBox).applyMatrix4(m.matrixWorld));
      }
    }
    for (const o of this.others) box.union(o.measure());
    return box;
  }
  dispose() {
    this.token++;
    this.extraToken = null;
    this.group.removeFromParent();
    this.eachModel(m => m.dispose());
  }
}

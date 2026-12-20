// Smoke, fire, shots and explosions, drawn with the game's particle textures
import * as THREE from "three";
import { loadW3D, Model } from "./w3d.js";
import { texture, pick } from "./unit3d.js";

const MAX = 500, rnd = (a, b) => a + Math.random() * (b - a), UP = new THREE.Vector3(0, 1, 0);
const spread = n => new THREE.Vector3(rnd(-n, n), rnd(-n, n), rnd(-n, n));
const TINT = { toxin: [.45, 1, .25], nuke: [1, .95, .75], neutron: [.5, .8, 1], fire: [1, .75, .5] };

// The particle cannon's beams, with the widths, colours and textures from the game's files
const LINK = { t: "beam_laser", n: 4, w: [.4, 1.2], c: [[255, 255, 255, 250], [0, 0, 255, 150]], k: 0, s: 0, light: 1 };
const ORBITAL = { t: "beam_noise02", n: 12, w: [.6, 26], c: [[255, 255, 255, 250], [0, 0, 255, 150]], k: .15, s: -1.75, light: 1 };
export const DATA = { t: "beam_binarystream32", n: 1, w: [4, 4], c: [[0, 255, 0, 180], [0, 255, 0, 180]], k: .25, s: -.25, arc: 30 };

// Many see-through squares that always face the camera, drawn in one go
class Cloud {
  constructor(scene, name, glow, flat) {
    const quad = new THREE.PlaneGeometry(1, 1), g = new THREE.InstancedBufferGeometry();
    g.index = quad.index;
    g.setAttribute("position", quad.attributes.position);
    g.setAttribute("uv", quad.attributes.uv);
    this.place = new THREE.InstancedBufferAttribute(new Float32Array(MAX * 4), 4).setUsage(THREE.DynamicDrawUsage);
    this.look = new THREE.InstancedBufferAttribute(new Float32Array(MAX * 4), 4).setUsage(THREE.DynamicDrawUsage);
    this.spin = new THREE.InstancedBufferAttribute(new Float32Array(MAX), 1).setUsage(THREE.DynamicDrawUsage);
    g.setAttribute("place", this.place);
    g.setAttribute("look", this.look);
    g.setAttribute("spin", this.spin);
    this.mesh = new THREE.Mesh(g, new THREE.ShaderMaterial({
      uniforms: { map: { value: texture(name) } }, transparent: true, depthWrite: false, side: THREE.DoubleSide, blending: glow ? THREE.AdditiveBlending : THREE.NormalBlending,
      vertexShader: `attribute vec4 place, look; attribute float spin; varying vec2 spot; varying vec4 tint;
        void main() {
          spot = uv; tint = look;
          vec2 off = mat2(cos(spin), sin(spin), -sin(spin), cos(spin)) * position.xy * place.w;
          vec4 at = viewMatrix * vec4(place.xyz${flat ? " + vec3(off.x, 0., off.y)" : ""}, 1.);
          ${flat ? "" : "at.xy += off;"}
          gl_Position = projectionMatrix * at;
        }`,
      fragmentShader: `uniform sampler2D map; varying vec2 spot; varying vec4 tint;
        void main() {
          gl_FragColor = texture2D(map, spot) * tint;
          ${glow ? "gl_FragColor.rgb *= tint.a;" : ""}
          #include <colorspace_fragment>
        }`
    }));
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = glow ? 3 : 2;
    this.list = [];
    scene.add(this.mesh);
  }
  add(p) { if (this.list.length < MAX) this.list.push({ age: 0, spin: rnd(0, 6.28), turn: rnd(-.6, .6), drag: 1, rise: 0, fade: 1, colour: [1, 1, 1], velocity: new THREE.Vector3(), ...p }); }
  step(dt) {
    this.list = this.list.filter(p => (p.age += dt) < p.life);
    this.list.forEach((p, i) => {
      p.velocity.multiplyScalar(Math.exp(-p.drag * dt));
      p.velocity.y += p.rise * dt;
      p.at.addScaledVector(p.velocity, dt);
      const t = p.age / p.life, size = p.from + (p.to - p.from) * Math.sqrt(t);
      this.place.setXYZW(i, p.at.x, p.at.y, p.at.z, size);
      this.look.setXYZW(i, ...p.colour, p.fade * Math.min(1, p.age / .05) * (1 - t * t));
      this.spin.setX(i, p.spin += p.turn * dt);
    });
    this.mesh.geometry.instanceCount = this.list.length;
    this.mesh.visible = this.list.length > 0;
    for (const a of [this.place, this.look, this.spin]) a.needsUpdate = true;
  }
}

export class Effects {
  constructor(scene, sound) {
    Object.assign(this, { scene, sound, movers: [], marks: [], clouds: {} });
    for (const [n, glow, flat] of [["smoke"], ["soot"], ["dust"], ["debris"], ["water"], ["explo"], ["flame"], ["blast", 1], ["fire", 1], ["flare", 1], ["ring", 1], ["lens", 1], ["ember", 1], ["magma", 1, 1]]) this.clouds[n] = new Cloud(scene, "fx_" + n, glow, flat);
    // Ready for the first shot, which only lasts a moment
    for (const n of ["laser4", "sinewave"]) texture("beam_" + n);
    this.light = new THREE.PointLight(0xffb060, 0, 160, 1.6);
    scene.add(this.light);
  }
  clear() {
    for (const c of Object.values(this.clouds)) c.list = [];
    for (const m of [...this.movers, ...this.marks]) m.end?.();
    this.movers = [];
    this.marks = [];
    this.light.intensity = 0;
  }
  glow(at, power, colour = 0xffb060) {
    this.light.position.copy(at).y += 3;
    this.light.color.set(colour);
    this.light.intensity = Math.max(this.light.intensity, power);
  }
  // When the ground slides under a unit, whatever it left behind goes with it
  slide(x) {
    for (const c of Object.values(this.clouds)) for (const p of c.list) p.at.x -= x;
    this.marks = this.marks.filter(m => {
      m.mesh.position.x -= x;
      // Marks fade out along with the edge of the ground
      m.mesh.material.opacity = .8 * Math.min(1, 2.4 - m.mesh.position.length() / 130);
      if (m.mesh.material.opacity <= 0) m.end();
      return m.mesh.material.opacity > 0;
    });
  }
  // Something that changes every frame until step returns false
  run(step, end) { this.movers.push({ step, end }); }

  step(dt) {
    this.light.intensity *= Math.exp(-9 * dt);
    this.movers = this.movers.filter(m => { const on = m.step(dt) !== false; if (!on) m.end?.(); return on; });
    for (const c of Object.values(this.clouds)) c.step(dt);
  }

  smoke(at, { size = 4, dark = .35, life = 1.8, colour } = {}) {
    this.clouds.smoke.add({ at: at.clone().add(spread(size * .15)), life: life * rnd(.7, 1.2), from: size * .5, to: size * 1.9, rise: 2, velocity: spread(1).setY(rnd(3, 6)), colour: colour || [dark, dark, dark], fade: .6 });
  }
  fire(at, size = 4) {
    this.clouds.fire.add({ at: at.clone().add(spread(size * .2)), life: rnd(.4, .8), from: size, to: size * .3, velocity: spread(.6).setY(rnd(3, 7)), turn: rnd(-2, 2) });
  }
  dust(at, size = 4, colour = [.75, .62, .42]) {
    this.clouds.dust.add({ at: at.clone(), life: rnd(.7, 1.3), from: size * .5, to: size * 1.8, velocity: spread(2).setY(rnd(.5, 2.5)), colour, fade: .45 });
  }
  // What damage looks like at a bone the game names: smoke, fire or steam
  leak(at, kind, size) {
    if (kind === "fire") { this.fire(at, size * 1.2); if (Math.random() < .5) this.smoke(at.clone().setY(at.y + size), { size: size * 1.3, dark: .12 }); }
    else if (kind === "steam") this.smoke(at, { size, dark: .95, life: 1.2 });
    else this.smoke(at, { size, dark: kind === "toxin" ? 0 : .15, colour: kind === "toxin" ? [.3, .7, .15] : null });
  }

  muzzle(at, direction, size = 3) {
    for (let i = 0; i < 3; i++) this.clouds.fire.add({ at: at.clone().addScaledVector(direction, i * size * .35), life: .09, from: size * (1.2 - i * .25), to: size * .8 });
    this.clouds.flare.add({ at: at.clone(), life: .08, from: size * 2.4, to: size * 1.5, colour: [1, .8, .5] });
    this.glow(at, size * 260);
  }
  puff(at, direction, size = 3) {
    for (let i = 0; i < 5; i++) this.clouds.smoke.add({ at: at.clone(), life: rnd(.5, 1), from: size * .5, to: size * 1.8, velocity: direction.clone().multiplyScalar(rnd(4, 20)).add(spread(2)), drag: 3, colour: [.75, .72, .68], fade: .4 });
  }

  explosion(at, size = 8, colour) {
    if (this.wet?.(at) && at.y < 8) return this.splash(at, size);
    const tint = TINT[colour] || [1, 1, 1], air = at.y > size, n = Math.min(14, 5 + size / 3), { blast, explo, fire, smoke, soot, debris, ring, flare } = this.clouds;
    const base = at.clone().setY(Math.max(at.y, size * .25));
    flare.add({ at: base.clone(), life: .18, from: size * 4, to: size * 2, colour: tint });
    blast.add({ at: base.clone(), life: .45, from: size * .8, to: size * 2.2, colour: tint });
    for (let i = 0; i < n; i++) {
      const away = spread(1).setY(rnd(.1, 1)).normalize();
      (i % 2 ? explo : fire).add({ at: base.clone().addScaledVector(away, size * .2), life: rnd(.4, .9), from: size * .6, to: size * 1.3, velocity: away.clone().multiplyScalar(size * rnd(.8, 2)), drag: 3, colour: tint });
      (colour === "toxin" ? smoke : soot).add({ at: base.clone().addScaledVector(away, size * .3), life: rnd(1.2, 2.6), from: size * .5, to: size * 1.5, rise: 2, velocity: away.multiplyScalar(size * rnd(.5, 1.4)), drag: 2, colour: colour === "toxin" ? [.35, .8, .2] : [.5, .47, .44], fade: .7 });
      if (!air) debris.add({ at: base.clone(), life: rnd(.6, 1.2), from: size * .8, to: size * 1.1, velocity: spread(size).setY(rnd(1, 3) * size), rise: -size * 4, drag: .4 });
    }
    ring.add({ at: base.clone(), life: .4, from: size * .6, to: size * 4.5, fade: .5, colour: tint });
    this.glow(base, size * 900, new THREE.Color(...tint).multiply(new THREE.Color(0xffc080)));
    if (!air) this.scorch(at, size * 1.5);
  }
  splash(at, size) {
    const base = at.clone().setY(1);
    for (let i = 0; i < 9; i++) this.clouds.water.add({ at: base.clone().add(spread(size * .4).setY(0)), life: rnd(.6, 1.1), from: size * .4, to: size * 1.3, velocity: spread(size * .5).setY(rnd(1.5, 4) * size), rise: -size * 5, drag: .6, colour: [.9, .97, 1], fade: .8 });
    this.clouds.ring.add({ at: base, life: .7, from: size * .5, to: size * 3, fade: .4, colour: [.8, .9, 1] });
  }
  // A tall cloud for the nuclear missile
  mushroom(at, size = 30) {
    this.explosion(at, size, "nuke");
    let t = 0;
    this.run(dt => {
      t += dt;
      const top = Math.min(1, t / 1.6) * size * 2.6;
      for (let i = 0; i < 2; i++) {
        this.clouds.explo.add({ at: at.clone().add(new THREE.Vector3(rnd(-.15, .15) * size, rnd(0, top), rnd(-.15, .15) * size)), life: .7, from: size * .4, to: size * .7, velocity: new THREE.Vector3(0, size, 0) });
        const a = rnd(0, 6.28);
        this.clouds.smoke.add({ at: at.clone().add(new THREE.Vector3(Math.cos(a) * size * .4, top, Math.sin(a) * size * .4)), life: rnd(1.5, 3), from: size * .6, to: size * 1.5, velocity: new THREE.Vector3(Math.cos(a) * size * .5, size * .2, Math.sin(a) * size * .5), colour: [.85, .6, .42], fade: .8 });
      }
      return t < 2.6;
    });
  }
  scorch(at, size) {
    if (this.wet?.(at)) return;
    const mesh = new THREE.Mesh(new THREE.PlaneGeometry(size * 2, size * 2), new THREE.MeshBasicMaterial({ map: texture("fx_scorch"), transparent: true, depthWrite: false, opacity: .8, polygonOffset: true, polygonOffsetFactor: -2 }));
    mesh.rotation.set(-Math.PI / 2, 0, rnd(0, 6.28));
    mesh.position.set(at.x, .12 + this.marks.length * .004, at.z);
    this.scene.add(mesh);
    const end = () => { mesh.removeFromParent(); mesh.geometry.dispose(); mesh.material.dispose(); };
    this.marks.push({ mesh, end });
    if (this.marks.length > 24) this.marks.shift().end();
  }

  // A laser as the game draws it: strips of a texture on top of each other, each wider than the last, adding light.
  // from and to can be moved while it's on, and it ends when on returns false. width goes from 0 to 1.
  laser(from, to, look, life, on = () => true) {
    const cuts = look.arc ? 20 : 1, spots = [], strips = [], index = [];
    for (let i = 0; i < look.n; i++) for (let j = 0; j <= cuts; j++) for (const side of [-1, 1]) {
      if (j < cuts && side < 0) { const k = spots.length / 3; index.push(k, k + 1, k + 2, k + 1, k + 3, k + 2); }
      spots.push(j / cuts, side, 0);
      strips.push(look.n > 1 ? i / (look.n - 1) : 0);
    }
    const g = new THREE.BufferGeometry(), peak = Math.max(...look.c.flatMap(c => c.slice(0, 3)));
    // Light alone hardly shows on bright sand, so all but the particle cannon's beams also cover what's behind them
    const solid = look.light ? 0 : 1, rgb = ([r, g, b]) => new THREE.Vector3(r, g, b).multiplyScalar(solid ? (look.w[1] > 30 ? .5 : .85) / peak : look.c[0][3] / 255 / 255);
    g.setAttribute("position", new THREE.Float32BufferAttribute(spots, 3));
    g.setAttribute("strip", new THREE.Float32BufferAttribute(strips, 1));
    g.setIndex(index);
    const u = { map: { value: texture(look.t) }, from: { value: from }, to: { value: to }, wide: { value: new THREE.Vector2(...look.w) }, full: { value: 1 }, inner: { value: rgb(look.c[0]) }, outer: { value: rgb(look.c[1]) }, tile: { value: look.k }, roll: { value: 0 }, solid: { value: solid }, arc: { value: look.arc || 0 } };
    const mesh = new THREE.Mesh(g, new THREE.ShaderMaterial({
      uniforms: u, transparent: true, depthWrite: false, side: THREE.DoubleSide, blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor,
      vertexShader: `uniform vec3 from, to, inner, outer; uniform vec2 wide; uniform float full, tile, roll, arc; attribute float strip; varying vec2 spot; varying vec3 tint;
        void main() {
          float t = position.x, width = mix(wide.x, wide.y, strip);
          vec4 at = viewMatrix * vec4(mix(from, to, t) + vec3(0., arc * 4. * t * (1. - t), 0.), 1.);
          vec3 along = mat3(viewMatrix) * (to - from + vec3(0., arc * 4. * (1. - 2. * t), 0.));
          at.xyz += normalize(cross(along, at.xyz)) * position.y * width * full * .5;
          spot = vec2(position.y * .5 + .5, (tile == 0. ? t : t * distance(from, to) / max(width, .5) * tile) + roll);
          tint = mix(inner, outer, strip);
          gl_Position = projectionMatrix * at;
        }`,
      fragmentShader: `uniform sampler2D map; uniform float solid; varying vec2 spot; varying vec3 tint;
        void main() {
          gl_FragColor = vec4(texture2D(map, spot).rgb, 1.);
          #include <colorspace_fragment>
          // The sky is the page showing through, so the light is added to that too
          gl_FragColor.rgb *= tint;
          gl_FragColor.a = solid * max(max(gl_FragColor.r, gl_FragColor.g), gl_FragColor.b);
        }`
    }));
    mesh.frustumCulled = false;
    mesh.renderOrder = 4;
    this.scene.add(mesh);
    let t = 0;
    const ray = { from, to, set width(w) { u.full.value = w; } };
    this.run(dt => {
      u.roll.value = (t += dt) * look.s % 1;
      return t < life && on(t, ray);
    }, () => { mesh.removeFromParent(); g.dispose(); mesh.material.dispose(); });
    return ray;
  }
  // The particle cannon charges up its five nodes, which feed the dish in the middle, then fires into the sky
  uplink(unit, charge, time, on = () => true) {
    const spot = (n, at) => unit.bone(n)?.getWorldPosition(at), { lens } = this.clouds, end = charge + time, dish = new THREE.Vector3();
    const nodes = [1, 2, 3, 4, 5].map(i => ({ name: "FX0" + i, at: new THREE.Vector3() })), middle = new THREE.Vector3(), sky = new THREE.Vector3();
    const follow = () => { unit.group.updateWorldMatrix(true, true); for (const n of nodes) spot(n.name, n.at); spot("FXCONNECTOR", middle); spot("FXMAIN", dish); sky.copy(dish).setY(900); };
    let t = 0, launch = 0, flick = 0;
    this.run(dt => {
      if ((t += dt) > end || !on()) return false;
      follow();
      const power = t < charge * .5 ? 0 : t < charge ? 1 : 2, size = [10, 15, 30][power];
      if ((flick += dt) > .035) {
        flick = 0;
        for (const n of nodes) lens.add({ at: n.at.clone(), life: .08, from: size * rnd(.7, 1), to: size, turn: 0 });
        if (power) lens.add({ at: dish.clone(), life: .08, from: size, to: size * 1.3, turn: 0 });
      }
      if (power === 2 && (launch -= dt) < 0) { launch = 1; for (let i = 0; i < 2; i++) lens.add({ at: dish.clone(), life: 1.6, from: 30, to: 75, fade: .7 }); }
      return true;
    });
    for (const n of nodes) this.laser(n.at, middle, LINK, end, (t, ray) => { ray.width = t < charge * .5 ? 0 : t < charge ? 1 : 1.7; return on(); }).width = 0;
    this.laser(dish, sky, ORBITAL, end, (t, ray) => { ray.width = this.swell(t - charge, time); return on(); }).width = 0;
  }
  // The beam widens as it starts and narrows as it stops
  swell(t, time) { return Math.max(0, Math.min(1, t / (time * .2), (time - t) / .5)); }
  // The beam from orbit. spot can be moved to burn a path across the ground.
  orbital(spot, time, on = () => true) {
    const sky = spot.clone(), { lens, ember, magma, ring } = this.clouds;
    let pulse = 0;
    this.laser(sky, spot, ORBITAL, time, (t, ray) => {
      sky.set(spot.x, 900, spot.z);
      const full = ray.width = this.swell(t, time);
      if (!on()) return false;
      if (Math.random() < .6) this.fire(spot.clone().add(spread(9).setY(2)), 14);
      if (t - pulse > .25 && full > .2) {
        pulse = t;
        const base = spot.clone().setY(2), wet = this.wet?.(spot);
        lens.add({ at: base.clone(), life: .9, from: 30, to: 50, fade: .35 });
        for (let i = 0; i < 12; i++) ember.add({ at: base.clone(), life: rnd(.8, 1.5), from: 3, to: 5, velocity: spread(40).setY(rnd(20, 70)), rise: -70, drag: .3 });
        ring.add({ at: base.clone(), life: .7, from: 5, to: 55, fade: .45, colour: [.77, .73, .46] });
        if (wet) this.splash(spot, 12);
        else {
          for (let i = 0; i < 2; i++) magma.add({ at: spot.clone().add(spread(8).setY(0)).setY(.5 + Math.random() * .3), life: rnd(3, 4.5), from: 20, to: 22, turn: 0, colour: [1, .6, .33] });
          this.smoke(base, { size: 10, dark: .2, life: 2 });
          this.scorch(spot, 13);
        }
        this.glow(base, 9000, 0x8090ff);
      }
      return true;
    }).width = 0;
  }

  // A glowing line between two points, for tracers
  beam(from, to, colour, width, life, fade = true) {
    const length = from.distanceTo(to), group = new THREE.Group();
    const mats = [[colour, width, .7], ["#ffffff", width * .35, .9]].map(([c, w, o]) => {
      const m = new THREE.MeshBasicMaterial({ color: c, transparent: true, opacity: o, blending: c === colour ? THREE.NormalBlending : THREE.AdditiveBlending, depthWrite: false });
      m.userData.full = o;
      group.add(new THREE.Mesh(new THREE.CylinderGeometry(w / 2, w / 2, length, 6, 1, true).translate(0, length / 2, 0), m));
      return m;
    });
    group.position.copy(from);
    group.quaternion.setFromUnitVectors(UP, to.clone().sub(from).normalize());
    this.scene.add(group);
    let t = 0;
    this.run(dt => {
      t += dt;
      if (fade) mats.forEach(m => m.opacity = m.userData.full * Math.max(0, 1 - t / life));
      return t < life;
    }, () => { group.removeFromParent(); group.children.forEach(c => { c.geometry.dispose(); c.material.dispose(); }); });
    return group;
  }
  tracer(from, to, colour = "#ffc860", speed = 600) {
    const direction = to.clone().sub(from), length = direction.length(), streak = Math.min(10, length * .5);
    direction.normalize();
    const beam = this.beam(from, from.clone().addScaledVector(direction, streak), colour, .35, length / speed, false);
    this.run(dt => { beam.position.addScaledVector(direction, speed * dt); return !!beam.parent; });
  }
  spark(at) {
    this.clouds.flare.add({ at: at.clone(), life: .1, from: 4, to: 2, colour: [1, .8, .5] });
    this.dust(at, 3);
  }

  // Shells, missiles, bombs and grenades, flying the way the game's files say (see "fly" in models/units).
  // via is a path to take instead, and track follows a moving target.
  async projectile({ from, to, fly = {}, speed, range = 200, model, trail, size = 1, done, via, track, flat }) {
    const holder = new THREE.Group(), start = from.clone(), end = to.clone();
    holder.position.copy(start);
    this.scene.add(holder);
    if (model) loadW3D(model).then(file => {
      const m = new Model(file, null, x => x.texture && ![1, 3].includes(x.shader.destBlend) ? new THREE.MeshStandardMaterial({ map: texture(x.texture), alphaTest: x.shader.alphaTest ? .5 : 0 }) : null);
      m.root.rotation.x = -Math.PI / 2;
      holder.add(m.root);
    }).catch(() => {});
    const { v: top = speed || 225, u = top, a: gain = 0, min, curve, high } = fly, mix = (p, q, k) => p + (q - p) * k;
    const path = via && new THREE.CatmullRomCurve3([start, ...via, end]), peak = curve && !flat ? Math.max(start.y, end.y) : 0;
    const spot = t => {
      if (path) return path.getPointAt(Math.min(1, t));
      const at = start.clone().lerp(end, t);
      if (curve && !flat) {
        // The same curve the game uses: two heights, and how far along each one comes
        const [h1, h2, i1, i2] = curve, a = 3 * t * (1 - t) ** 2, b = 3 * t * t * (1 - t), c = t ** 3, k = a * i1 + b * i2 + c;
        at.set(mix(start.x, end.x, k), start.y * (1 - t) ** 3 + (peak + h1) * a + (peak + h2) * b + end.y * c, mix(start.z, end.z, k));
      } else if (high && !flat) at.y += Math.max(0, high - Math.max(start.y, end.y)) * 4 * t * (1 - t);
      return at;
    };
    let length = 0;
    for (let i = 1, p = start; i <= 16; i++) { const q = spot(i / 16); length += p.distanceTo(q); p = q; }
    length = Math.max(1, length);
    // Short howitzer shots fly slower
    let pace = min ? mix(min, top, Math.min(1, start.distanceTo(end) / range)) : Math.max(1, u);
    const limit = min ? pace : top;
    let t = 0, puff = 0;
    this.run(dt => {
      pace = Math.min(limit, pace + gain * dt);
      t = Math.min(1, t + pace * dt / length);
      if (track) end.copy(track());
      const at = spot(t), ahead = spot(Math.min(1, t + .01));
      holder.position.copy(at);
      if (t < .99) holder.quaternion.setFromUnitVectors(new THREE.Vector3(1, 0, 0), ahead.sub(at).normalize());
      // Puffs overlap, however fast it flies
      if (trail) for (const far = t * length; puff < far; puff += size * 1.1) {
        const at = spot(puff / length);
        this.clouds.smoke.add({ at: at.clone(), life: rnd(.5, 1.1), from: size, to: size * 2.6, colour: [.8, .8, .8], fade: .55 });
        this.clouds.fire.add({ at: at.clone(), life: .12, from: size * 1.8, to: size * .6 });
      }
      return t < 1;
    }, () => { holder.removeFromParent(); if (t >= 1) done?.(end); });
  }
  // Flamethrowers, toxin sprays and the ambulance's hose
  stream(from, direction, reach, kind) {
    const [cloud, colour, fade] = { fire: ["flame", [1, 1, 1], .9], toxin: ["dust", [.35, 1, .12], .8], water: ["water", [1, 1, 1], .6] }[kind] || ["smoke", [1, 1, 1], .6];
    for (let i = 0; i < 3; i++) this.clouds[cloud].add({ at: from.clone().addScaledVector(direction, rnd(0, 3)), life: rnd(.5, .7), from: 1.2, to: reach * .2, velocity: direction.clone().multiplyScalar(reach * 2).add(spread(reach * .1)), drag: .8, rise: kind === "fire" ? 5 : -14, colour, fade });
    if (kind === "fire") this.glow(from, 900);
  }
}

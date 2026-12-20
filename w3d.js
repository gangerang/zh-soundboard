// Reads the game's W3D models and animations. The layout comes from w3d_file.h in EA's source release.
import * as THREE from "three";

const CHUNK = { MESH: 0x0, VERTICES: 0x2, NORMALS: 0x3, INFLUENCES: 0xE, HEADER: 0x1F, TRIANGLES: 0x20, SHADERS: 0x29, TEXTURES: 0x30,
  TEXTURE: 0x31, TEXTURE_NAME: 0x32, PASS: 0x38, SHADER_IDS: 0x3A, STAGE: 0x48, TEXTURE_IDS: 0x49, TEXCOORDS: 0x4A,
  HIERARCHY: 0x100, PIVOTS: 0x102, ANIMATION: 0x200, ANIM_HEADER: 0x201, CHANNEL: 0x202, BITS: 0x203,
  HLOD: 0x700, LOD_ARRAY: 0x702, SUB_OBJECT: 0x704, AGGREGATES: 0x705 };
const HIDDEN = 0x1000, TWO_SIDED = 0x2000, SKIN = 0x20000, GEOMETRY_TYPE = 0xFF0000;

function* chunks(view, start = 0, end = view.byteLength) {
  for (let at = start; at + 8 <= end;) {
    const size = view.getUint32(at + 4, true) & 0x7FFFFFFF;
    if (at + 8 + size > end) throw new Error("The model file is cut short");
    yield { type: view.getUint32(at, true), start: at + 8, end: at + 8 + size };
    at += 8 + size;
  }
}
const text = (view, at, max) => {
  let s = "";
  for (let i = 0; i < max && view.getUint8(at + i); i++) s += String.fromCharCode(view.getUint8(at + i));
  return s.trim();
};
const floats = (view, { start, end }) => Float32Array.from({ length: (end - start) / 4 }, (_, i) => view.getFloat32(start + i * 4, true));
const uints = (view, { start, end }) => Array.from({ length: (end - start) / 4 }, (_, i) => view.getUint32(start + i * 4, true));

const REFLECTION = "lakedusk";
// A mesh can have several layers of texture, and a different texture for each triangle. It's returned as one mesh per texture.
function readMesh(view, chunk) {
  const mesh = { textures: [], shaders: [] }, layers = [];
  let pass, layer;
  const read = c => {
    for (const k of chunks(view, c.start, c.end)) {
      if (k.type === CHUNK.HEADER) {
        mesh.flags = view.getUint32(k.start + 4, true);
        mesh.name = text(view, k.start + 8, 16).toUpperCase();
      } else if (k.type === CHUNK.VERTICES) mesh.positions = floats(view, k);
      else if (k.type === CHUNK.NORMALS) mesh.normals = floats(view, k);
      else if (k.type === CHUNK.INFLUENCES) mesh.bones = Array.from({ length: (k.end - k.start) / 8 }, (_, i) => view.getUint16(k.start + i * 8, true));
      else if (k.type === CHUNK.TRIANGLES) mesh.index = uints(view, k);
      else if (k.type === CHUNK.SHADERS) {
        for (let at = k.start; at < k.end; at += 16)
          mesh.shaders.push({ destBlend: view.getUint8(at + 3), srcBlend: view.getUint8(at + 7), alphaTest: view.getUint8(at + 12) });
      } else if (k.type === CHUNK.TEXTURE_NAME) mesh.textures.push(text(view, k.start, k.end - k.start).toLowerCase().replace(/\.\w+$/, ""));
      else if (k.type === CHUNK.TEXTURES || k.type === CHUNK.TEXTURE) read(k);
      else if (k.type === CHUNK.PASS) { pass = {}; layer = null; read(k); }
      else if (k.type === CHUNK.SHADER_IDS) pass.shaderIds = uints(view, k);
      else if (k.type === CHUNK.STAGE) { layers.push(layer = { pass }); read(k); }
      else if (k.type === CHUNK.TEXTURE_IDS) layer.ids = uints(view, k);
      else if (k.type === CHUNK.TEXCOORDS) layer.uvs = floats(view, k);
    }
  };
  read(chunk);
  mesh.skin = (mesh.flags & GEOMETRY_TYPE) === SKIN;
  // Skip reflections, which come first on some shiny parts. The other layers only add shine and glow.
  let base = layers.find(l => mesh.textures[l.ids?.[0] ?? 0] !== REFLECTION) || layers[0] || {}, lit;
  // At night, walls are drawn as lit windows first, then the wall added on top
  const over = layers[layers.indexOf(base) + 1], added = over && mesh.shaders[over.pass.shaderIds?.[0] ?? 0];
  if (added?.destBlend === 1 && added.srcBlend === 1 && !(mesh.shaders[base.pass.shaderIds?.[0] ?? 0]?.destBlend)) [lit, base] = [base, over];
  mesh.uvs = base.uvs || layers.find(l => l.uvs)?.uvs;
  const shaderIds = ((lit || base).pass || pass)?.shaderIds || [], at = (list, i) => (list.length > 1 ? list[i] : list[0]) ?? 0, split = new Map();
  for (let i = 0; i < (mesh.index?.length || 0) / 3; i++) {
    const t = at(base.ids || [], i), g = lit && at(lit.ids || [], i), s = at(shaderIds, i), key = [t, g, s].join();
    if (!split.has(key)) split.set(key, { ...mesh, index: [], texture: mesh.textures[t], glow: lit && mesh.textures[g], shader: mesh.shaders[s] || { destBlend: 0, srcBlend: 1, alphaTest: 0 } });
    split.get(key).index.push(mesh.index[i * 3], mesh.index[i * 3 + 1], mesh.index[i * 3 + 2]);
  }
  return [...split.values()];
}

function readAnimation(view, chunk) {
  const clip = { tracks: [], bits: [] };
  for (const k of chunks(view, chunk.start, chunk.end)) {
    if (k.type === CHUNK.ANIM_HEADER) {
      clip.frames = view.getUint32(k.start + 36, true);
      clip.rate = view.getUint32(k.start + 40, true) || 30;
    } else if (k.type === CHUNK.CHANNEL) {
      const u = i => view.getUint16(k.start + i * 2, true), size = u(2), count = u(1) - u(0) + 1;
      if (![0, 1, 2, 6].includes(u(3))) continue;
      clip.tracks.push({ first: u(0), last: u(1), size, kind: u(3), bone: u(4), data: floats(view, { start: k.start + 12, end: k.start + 12 + count * size * 4 }) });
    } else if (k.type === CHUNK.BITS) {
      const u = i => view.getUint16(k.start + i * 2, true);
      clip.bits.push({ first: u(0), last: u(1), bone: u(3), base: view.getUint8(k.start + 8), data: new Uint8Array(view.buffer, k.start + 9, k.end - k.start - 9) });
    }
  }
  return clip;
}

function readFile(buffer) {
  const view = new DataView(buffer), file = { meshes: [], bones: null, boneOf: new Map(), clip: null }, lods = [];
  let aggregates = [];
  for (const c of chunks(view)) {
    if (c.type === CHUNK.MESH) file.meshes.push(...readMesh(view, c));
    if (c.type === CHUNK.ANIMATION) file.clip ??= readAnimation(view, c);
    if (c.type === CHUNK.HIERARCHY) for (const k of chunks(view, c.start, c.end)) if (k.type === CHUNK.PIVOTS) {
      file.bones = [];
      for (let at = k.start; at < k.end; at += 60) {
        const f = i => view.getFloat32(at + i, true);
        file.bones.push({ name: text(view, at, 16).toUpperCase(), parent: view.getUint32(at + 16, true), position: [f(20), f(24), f(28)],
          quaternion: new THREE.Quaternion(f(44), f(48), f(52), f(56)).normalize() });
      }
    }
    if (c.type === CHUNK.HLOD) for (const lod of chunks(view, c.start, c.end)) {
      if (lod.type !== CHUNK.LOD_ARRAY && lod.type !== CHUNK.AGGREGATES) continue;
      const names = [];
      for (const k of chunks(view, lod.start, lod.end)) if (k.type === CHUNK.SUB_OBJECT) {
        const name = text(view, k.start + 4, 32).split(".").pop().toUpperCase();
        file.boneOf.set(name, view.getUint32(k.start, true));
        names.push(name);
      }
      if (lod.type === CHUNK.LOD_ARRAY) lods.push(names);
      else aggregates = names;
    }
  }
  // The last level of detail is the most detailed one
  if (lods.length) {
    const wanted = new Set([...lods.at(-1), ...aggregates]);
    file.meshes = file.meshes.filter(m => wanted.has(m.name));
  }
  file.meshes = file.meshes.filter(m => !(m.flags & HIDDEN) && m.index?.length);
  return file;
}

const files = new Map();
// Models and data carry a version, so a page never mixes them with older ones the browser kept
export const versioned = url => `${url}?v=${document.documentElement.dataset.files}`;
// Files are gzipped, since GitHub Pages doesn't compress them
// GitHub Pages now and then fails to send a file, so try again before giving up
export async function fetchAgain(url, tries = 3) {
  const r = await fetch(versioned(url)).catch(e => { if (tries < 2) throw e; });
  if (r?.ok || tries < 2 || r && r.status < 500) return r;
  await new Promise(done => setTimeout(done, 400));
  return fetchAgain(url, tries - 1);
}
export function loadW3D(name) {
  if (!files.has(name)) files.set(name, fetchAgain(`models/${name}.bin`).then(async r => {
    if (!r.ok) throw new Error(`${name} didn't load`);
    return readFile(await new Response(r.body.pipeThrough(new DecompressionStream("gzip"))).arrayBuffer());
  }).catch(e => { files.delete(name); throw e; }));
  return files.get(name);
}

function geometryOf(m) {
  if (m.geometry) return m.geometry;
  const g = m.geometry = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.BufferAttribute(m.positions, 3));
  if (m.uvs) g.setAttribute("uv", new THREE.BufferAttribute(m.uvs, 2));
  g.setIndex(m.index);
  if (m.normals) g.setAttribute("normal", new THREE.BufferAttribute(m.normals, 3));
  else g.computeVertexNormals();
  if (m.skin) {
    const n = m.positions.length / 3, index = new Uint16Array(n * 4), weight = new Float32Array(n * 4);
    for (let i = 0; i < n; i++) { index[i * 4] = m.bones?.[i] ?? 0; weight[i * 4] = 1; }
    g.setAttribute("skinIndex", new THREE.BufferAttribute(index, 4));
    g.setAttribute("skinWeight", new THREE.BufferAttribute(weight, 4));
  }
  return g;
}

// One copy of a model, ready to pose. materialFor(mesh) gives a material, or nothing to leave the mesh out.
export class Model {
  constructor(file, skeleton, materialFor) {
    this.root = new THREE.Group();
    const pivots = file.bones || skeleton?.bones || [{ name: "ROOT", parent: -1, position: [0, 0, 0], quaternion: new THREE.Quaternion() }];
    this.parts = {};
    this.bones = pivots.map(p => {
      const bone = new THREE.Bone();
      bone.name = p.name;
      bone.position.fromArray(p.position);
      bone.quaternion.copy(p.quaternion);
      Object.assign(bone.userData, { home: bone.position.clone(), rest: p.quaternion, pose: p.quaternion.clone(), shown: true });
      this.parts[p.name] ??= bone;
      return bone;
    });
    pivots.forEach((p, i) => (this.bones[p.parent] && p.parent !== i ? this.bones[p.parent] : this.root).add(this.bones[i]));
    this.meshes = [];
    let pose;
    for (const m of file.meshes) {
      const material = materialFor(m);
      if (!material) continue;
      if (m.flags & TWO_SIDED) material.side = THREE.DoubleSide;
      const bone = this.bones[file.boneOf.get(m.name) ?? 0] || this.bones[0];
      let mesh;
      if (m.skin) {
        // The game stores each vertex in its own bone's space, so no inverse matrices are needed
        mesh = new THREE.SkinnedMesh(geometryOf(m), material);
        pose ??= new THREE.Skeleton(this.bones, this.bones.map(() => new THREE.Matrix4()));
        mesh.bind(pose, new THREE.Matrix4());
        mesh.frustumCulled = false;
        this.root.add(mesh);
      } else {
        mesh = new THREE.Mesh(geometryOf(m), material);
        bone.add(mesh);
      }
      mesh.castShadow = mesh.receiveShadow = !material.transparent;
      mesh.name = m.name;
      mesh.userData = { source: m, bone };
      this.meshes.push(mesh);
    }
  }
  // Moves the bones to a moment in an animation, in frames
  pose(clip, frame) {
    for (const b of this.bones) {
      b.position.copy(b.userData.home);
      b.userData.pose.copy(b.userData.rest);
      b.userData.shown = true;
    }
    if (clip) {
      const p = new THREE.Vector3(), q = new THREE.Quaternion(), next = new THREE.Quaternion(), moves = new Map();
      for (const t of clip.tracks) {
        const bone = this.bones[t.bone];
        if (!bone || frame < t.first) continue;
        const at = Math.min(frame, t.last) - t.first, i = Math.floor(at), j = Math.min(i + 1, t.last - t.first), mix = at - i;
        if (t.kind === 6) {
          q.fromArray(t.data, i * 4).slerp(next.fromArray(t.data, j * 4), mix).normalize();
          bone.userData.pose.multiply(q);
        } else {
          if (!moves.has(bone)) moves.set(bone, [0, 0, 0]);
          moves.get(bone)[t.kind] = t.data[i] + (t.data[j] - t.data[i]) * mix;
        }
      }
      for (const [bone, move] of moves) bone.position.add(p.fromArray(move).applyQuaternion(bone.userData.rest));
      const f = Math.floor(frame);
      for (const b of clip.bits) if (this.bones[b.bone])
        this.bones[b.bone].userData.shown = !!(f < b.first || f > b.last ? b.base : b.data[(f - b.first) >> 3] >> ((f - b.first) & 7) & 1);
    }
    for (const b of this.bones) b.quaternion.copy(b.userData.pose);
  }
  dispose() {
    this.root.removeFromParent();
    for (const m of this.meshes) { m.material.map?.userData.own && m.material.map.dispose(); m.material.dispose(); }
  }
}

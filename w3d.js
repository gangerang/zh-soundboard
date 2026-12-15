// Reads the game's W3D models. The layout comes from w3d_file.h in EA's source release.
import * as THREE from "three";

const CHUNK = { MESH: 0x0, VERTICES: 0x2, NORMALS: 0x3, HEADER: 0x1F, TRIANGLES: 0x20, SHADERS: 0x29, TEXTURES: 0x30,
  TEXTURE: 0x31, TEXTURE_NAME: 0x32, PASS: 0x38, SHADER_IDS: 0x3A, STAGE: 0x48, TEXTURE_IDS: 0x49, TEXCOORDS: 0x4A,
  HIERARCHY: 0x100, PIVOTS: 0x102, HLOD: 0x700, LOD_ARRAY: 0x702, SUB_OBJECT: 0x704, AGGREGATES: 0x705 };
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
  return s;
};
const floats = (view, { start, end }) => Float32Array.from({ length: (end - start) / 4 }, (_, i) => view.getFloat32(start + i * 4, true));
const uints = (view, { start, end }) => Array.from({ length: (end - start) / 4 }, (_, i) => view.getUint32(start + i * 4, true));

function readMesh(view, chunk) {
  const mesh = { textures: [], shaders: [] };
  let passes = 0, stages = 0;
  const read = c => {
    for (const k of chunks(view, c.start, c.end)) {
      if (k.type === CHUNK.HEADER) {
        mesh.flags = view.getUint32(k.start + 4, true);
        mesh.name = text(view, k.start + 8, 16);
      } else if (k.type === CHUNK.VERTICES) mesh.positions = floats(view, k);
      else if (k.type === CHUNK.NORMALS) mesh.normals = floats(view, k);
      else if (k.type === CHUNK.TRIANGLES) {
        mesh.index = [];
        for (let at = k.start; at < k.end; at += 32) for (let i = 0; i < 3; i++) mesh.index.push(view.getUint32(at + i * 4, true));
      } else if (k.type === CHUNK.SHADERS) {
        for (let at = k.start; at < k.end; at += 16)
          mesh.shaders.push({ destBlend: view.getUint8(at + 3), srcBlend: view.getUint8(at + 7), alphaTest: view.getUint8(at + 12) });
      } else if (k.type === CHUNK.TEXTURE_NAME) mesh.textures.push(text(view, k.start, k.end - k.start));
      else if (k.type === CHUNK.TEXTURES || k.type === CHUNK.TEXTURE) read(k);
      // Only the first pass and its first texture stage: later ones add shine and glow
      else if (k.type === CHUNK.PASS && passes++ === 0) read(k);
      else if (k.type === CHUNK.SHADER_IDS) mesh.shaderIds = uints(view, k);
      else if (k.type === CHUNK.STAGE && stages++ === 0) read(k);
      else if (k.type === CHUNK.TEXTURE_IDS) mesh.textureIds = uints(view, k);
      else if (k.type === CHUNK.TEXCOORDS) mesh.uvs ??= floats(view, k);
    }
  };
  read(chunk);
  mesh.shader = mesh.shaders[mesh.shaderIds?.[0] ?? 0] || { destBlend: 0, srcBlend: 1, alphaTest: 0 };
  mesh.texture = mesh.textures[mesh.textureIds?.[0] ?? 0];
  return mesh;
}

// Returns a group with the model standing on the ground, and its parts by name.
// materialFor(mesh) gives a material, or nothing to leave the mesh out.
export function parseW3D(buffer, materialFor) {
  const view = new DataView(buffer), meshes = [], bones = [], parts = {};
  const boneOf = new Map(), lods = [];
  for (const c of chunks(view)) {
    if (c.type === CHUNK.MESH) meshes.push(readMesh(view, c));
    if (c.type === CHUNK.HIERARCHY) for (const k of chunks(view, c.start, c.end)) if (k.type === CHUNK.PIVOTS)
      for (let at = k.start; at < k.end; at += 60) {
        const bone = new THREE.Group(), f = i => view.getFloat32(at + i, true);
        bone.name = text(view, at, 16);
        bone.position.set(f(20), f(24), f(28));
        bone.quaternion.set(f(44), f(48), f(52), f(56)).normalize();
        bones[view.getUint32(at + 16, true)]?.add(bone);
        bones.push(bone);
        parts[bone.name.toUpperCase()] = bone;
      }
    if (c.type === CHUNK.HLOD) for (const lod of chunks(view, c.start, c.end)) {
      if (lod.type !== CHUNK.LOD_ARRAY && lod.type !== CHUNK.AGGREGATES) continue;
      const names = [];
      for (const k of chunks(view, lod.start, lod.end)) if (k.type === CHUNK.SUB_OBJECT) {
        const name = text(view, k.start + 4, 32).split(".").pop();
        boneOf.set(name, view.getUint32(k.start, true));
        names.push(name);
      }
      if (lod.type === CHUNK.LOD_ARRAY) lods.push(names);
      else lods.aggregates = names;
    }
  }
  if (!bones.length) bones.push(new THREE.Group());
  // The last level of detail is the most detailed one
  const wanted = lods.length ? new Set([...lods.at(-1), ...(lods.aggregates || [])]) : null;

  for (const m of meshes) {
    if (wanted && !wanted.has(m.name)) continue;
    if ((m.flags & GEOMETRY_TYPE) === SKIN) continue;
    const material = !(m.flags & HIDDEN) && m.index && materialFor(m);
    if (!material) continue;
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.BufferAttribute(m.positions, 3));
    if (m.normals) g.setAttribute("normal", new THREE.BufferAttribute(m.normals, 3));
    else g.computeVertexNormals();
    if (m.uvs) g.setAttribute("uv", new THREE.BufferAttribute(m.uvs, 2));
    g.setIndex(m.index);
    if (m.flags & TWO_SIDED) material.side = THREE.DoubleSide;
    const mesh = new THREE.Mesh(g, material);
    mesh.castShadow = mesh.receiveShadow = true;
    mesh.name = m.name;
    bones[boneOf.get(m.name) ?? 0].add(mesh);
  }

  const model = new THREE.Group();
  model.add(bones[0]);
  bones[0].rotation.x = -Math.PI / 2;   // the game's up is Z
  model.updateMatrixWorld(true);
  return { model, parts, meshes };
}
